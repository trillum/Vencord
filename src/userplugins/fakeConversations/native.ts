/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { timingSafeEqual } from "crypto";
import { IpcMainInvokeEvent, WebContents } from "electron";
import panelHtml from "file://panel.html";
import { createServer, IncomingMessage, Server, ServerResponse } from "http";
import { networkInterfaces } from "os";

interface ServerOptions {
    host: string;
    port: number;
    token: string;
}

interface ServerStatus {
    running: boolean;
    urls: string[];
    error?: string;
}

const MAX_BODY_BYTES = 256 * 1024;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const WAIT_TIMEOUT_MS = 25_000;
const MAX_FAILED_LOGINS = 8;
const LOCKOUT_MS = 60_000;

let server: Server | null = null;
let options: ServerOptions | null = null;
let renderer: WebContents | null = null;
let lastError: string | undefined;
let currentVersion = 0;
const waiters = new Set<{ since: number; resolve: (version: number) => void }>();
const failedLogins = new Map<string, { count: number; until: number }>();
// An uploaded audio file waiting for Discord to pick it up, too big to pass through executeJavaScript
let pendingUpload: { name: string; type: string; data: Buffer } | null = null;

function getUrls(opts: ServerOptions) {
    if (opts.host !== "0.0.0.0") return [`http://${opts.host}:${opts.port}`];

    const urls: string[] = [];
    for (const addresses of Object.values(networkInterfaces())) {
        for (const address of addresses ?? []) {
            if (address.family === "IPv4" && !address.internal)
                urls.push(`http://${address.address}:${opts.port}`);
        }
    }
    urls.push(`http://127.0.0.1:${opts.port}`);
    return urls;
}

function getStatus(): ServerStatus {
    return {
        running: server != null,
        urls: server && options ? getUrls(options) : [],
        error: lastError,
    };
}

function send(res: ServerResponse, status: number, body: unknown, type = "application/json") {
    res.writeHead(status, {
        "Content-Type": type,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
    });
    res.end(type === "application/json" ? JSON.stringify(body) : body);
}

function readBody(req: IncomingMessage, limit: number) {
    return new Promise<Buffer | null>((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        req.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size <= limit) chunks.push(chunk);
        });
        req.on("end", () => resolve(size > limit ? null : Buffer.concat(chunks)));
        req.on("error", reject);
    });
}

function decodeFileName(header: string | string[] | undefined) {
    try {
        return decodeURIComponent(String(header ?? "")).slice(0, 200) || "audio.mp3";
    } catch {
        return "audio.mp3";
    }
}

function isAuthorized(req: IncomingMessage) {
    const match = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization ?? "");
    if (!match || !options?.token) return false;

    const given = Buffer.from(match[1].toUpperCase());
    const expected = Buffer.from(options.token.toUpperCase());
    return given.length === expected.length && timingSafeEqual(given, expected);
}

function isSameOrigin(origin: string, host: string | undefined) {
    try {
        return host != null && new URL(origin).host === host;
    } catch {
        return false;
    }
}

function isLockedOut(ip: string) {
    const entry = failedLogins.get(ip);
    return entry != null && entry.count >= MAX_FAILED_LOGINS && entry.until > Date.now();
}

function recordFailedLogin(ip: string) {
    const entry = failedLogins.get(ip);
    if (!entry || entry.until < Date.now())
        failedLogins.set(ip, { count: 1, until: Date.now() + LOCKOUT_MS });
    else entry.count++;
}

async function callRenderer(action: string, body: unknown) {
    if (!renderer || renderer.isDestroyed()) return { error: "Discord isn't running" };

    const result = await renderer.executeJavaScript(
        `window.Vencord?.Plugins.plugins.FakeConversations?.started
            ? Vencord.Plugins.plugins.FakeConversations.handleAdminRequest(${JSON.stringify(action)}, ${JSON.stringify(body)})
            : { error: "Fake Conversations is not running" }`,
    );
    return result ?? { error: "No response" };
}

function waitForVersion(since: number) {
    if (currentVersion !== since) return Promise.resolve(currentVersion);

    return new Promise<number>(resolve => {
        const waiter = { since, resolve };
        waiters.add(waiter);
        setTimeout(() => {
            if (waiters.delete(waiter)) resolve(currentVersion);
        }, WAIT_TIMEOUT_MS);
    });
}

async function onRequest(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://localhost");
    const ip = req.socket.remoteAddress ?? "unknown";

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        return send(res, 200, panelHtml, "text/html; charset=utf-8");
    }

    if (!url.pathname.startsWith("/api/")) return send(res, 404, { error: "Not found" });

    // Browsers send Origin on cross-site requests. Only the panel itself may call the API
    const { origin, host } = req.headers;
    if (origin && !isSameOrigin(origin, host)) return send(res, 403, { error: "Forbidden" });

    if (isLockedOut(ip))
        return send(res, 429, { error: "Too many wrong codes, try again in a minute" });
    if (!isAuthorized(req)) {
        recordFailedLogin(ip);
        return send(res, 401, { error: "Wrong access code" });
    }
    failedLogins.delete(ip);

    const action = url.pathname.slice("/api/".length);

    if (action === "wait") {
        const since = Number(url.searchParams.get("since")) || 0;
        return send(res, 200, { version: await waitForVersion(since) });
    }

    if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });

    if (action === "audio-upload") {
        const data = await readBody(req, MAX_UPLOAD_BYTES);
        if (data == null) return send(res, 413, { error: "The file is larger than 25 MB" });

        pendingUpload = {
            name: decodeFileName(req.headers["x-file-name"]),
            type: (req.headers["content-type"] ?? "").split(";")[0].trim().slice(0, 100),
            data,
        };
        const result = await callRenderer("audio", { action: "uploaded" });
        pendingUpload = null;
        return send(res, result?.error ? 400 : 200, result);
    }

    if (!req.headers["content-type"]?.includes("application/json"))
        return send(res, 415, { error: "Expected JSON" });

    const raw = await readBody(req, MAX_BODY_BYTES);
    if (raw == null) return send(res, 413, { error: "Request too large" });

    let body: unknown;
    try {
        body = raw.length ? JSON.parse(raw.toString("utf8")) : {};
    } catch {
        return send(res, 400, { error: "Invalid JSON" });
    }

    const result = await callRenderer(action, body);
    send(res, result?.error ? 400 : 200, result);
}

export async function stopServer(): Promise<ServerStatus> {
    for (const waiter of waiters) waiter.resolve(currentVersion);
    waiters.clear();

    const current = server;
    server = null;
    if (current) {
        await new Promise<void>(resolve => {
            current.close(() => resolve());
            current.closeAllConnections();
        });
    }
    return getStatus();
}

export async function startServer(
    e: IpcMainInvokeEvent,
    opts: ServerOptions,
): Promise<ServerStatus> {
    renderer = e.sender;
    const needsRestart = !server || options?.host !== opts.host || options?.port !== opts.port;
    options = opts;
    if (!needsRestart) return getStatus();

    await stopServer();

    const instance = createServer((req, res) => {
        onRequest(req, res).catch(err => {
            if (res.headersSent) res.end();
            else send(res, 500, { error: String(err) });
        });
    });

    try {
        await new Promise<void>((resolve, reject) => {
            instance.once("error", reject);
            instance.listen(opts.port, opts.host, () => {
                instance.off("error", reject);
                resolve();
            });
        });
        server = instance;
        lastError = undefined;
    } catch (err: any) {
        lastError =
            err?.code === "EADDRINUSE"
                ? `Port ${opts.port} is already in use`
                : String(err?.message ?? err);
    }

    return getStatus();
}

export function takeAudioUpload(_: IpcMainInvokeEvent) {
    const upload = pendingUpload;
    pendingUpload = null;
    return upload;
}

export function getServerStatus() {
    return getStatus();
}

export function notifyVersion(_: IpcMainInvokeEvent, version: number) {
    currentVersion = version;
    for (const waiter of waiters) {
        if (waiter.since !== version) {
            waiters.delete(waiter);
            waiter.resolve(version);
        }
    }
}
