/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// MCP Streamable HTTP transport (https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
// Responses are always sent as plain JSON. GET is answered with 405 since we never send server-initiated messages

import { randomUUID, timingSafeEqual } from "crypto";
import { createServer, IncomingMessage, Server, ServerResponse } from "http";

import {
    ErrorCode, isRequest, JsonRpcMessage, JsonRpcNotification, JsonRpcRequest, JsonRpcResponse, MCP_PATH,
    RequestContext, rpcError, ServerStatus, SessionInfo, SUPPORTED_PROTOCOL_VERSIONS, TransportOptions
} from "./types";

export type MessageHandler = (message: JsonRpcRequest | JsonRpcNotification, ctx: RequestContext) => Promise<JsonRpcResponse | undefined>;

const MAX_BODY_BYTES = 4 * 1024 * 1024;

const isJsonRpcMessage = (m: any): m is JsonRpcMessage =>
    typeof m === "object" && m !== null && m.jsonrpc === "2.0" && (typeof m.method === "string" || "result" in m || "error" in m);

function sendJson(res: ServerResponse, status: number, body: unknown) {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
}

const sendError = (res: ServerResponse, status: number, message: string, code = ErrorCode.InvalidRequest) =>
    sendJson(res, status, rpcError(null, code, message));

function readBody(req: IncomingMessage) {
    return new Promise<string | null>((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        req.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size <= MAX_BODY_BYTES) chunks.push(chunk);
        });
        req.on("end", () => resolve(size > MAX_BODY_BYTES ? null : Buffer.concat(chunks).toString("utf8")));
        req.on("error", reject);
    });
}

function isAuthorized(req: IncomingMessage, token: string) {
    if (!token) return true;

    const match = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization ?? "");
    if (!match) return false;

    const given = Buffer.from(match[1]);
    const expected = Buffer.from(token);
    return given.length === expected.length && timingSafeEqual(given, expected);
}

function sanitizeClientInfo(info: any) {
    const str = (v: unknown, fallback = "") => typeof v === "string" ? v.slice(0, 100) : fallback;
    return {
        name: str(info?.name, "Unknown client"),
        version: str(info?.version),
        title: str(info?.title) || undefined
    };
}

export function createStreamableHttpServer(handle: MessageHandler) {
    let server: Server | null = null;
    let options: TransportOptions | null = null;
    let lastError: string | undefined;
    const sessions = new Map<string, SessionInfo>();

    async function dispatch(message: JsonRpcRequest | JsonRpcNotification, ctx: RequestContext) {
        try {
            return await handle(message, ctx);
        } catch (e) {
            return isRequest(message)
                ? rpcError(message.id, ErrorCode.InternalError, e instanceof Error ? e.message : String(e))
                : undefined;
        }
    }

    async function handlePost(req: IncomingMessage, res: ServerResponse) {
        if (!req.headers["content-type"]?.includes("application/json"))
            return sendError(res, 415, "Content-Type must be application/json");

        const raw = await readBody(req);
        if (raw === null)
            return sendError(res, 413, "Request body too large");

        let body: unknown;
        try {
            body = JSON.parse(raw);
        } catch {
            return sendError(res, 400, "Parse error", ErrorCode.ParseError);
        }

        // Batches were removed in 2025-06-18 but older clients may still send them
        const isBatch = Array.isArray(body);
        const messages = isBatch ? body as unknown[] : [body];
        if (!messages.length || !messages.every(isJsonRpcMessage))
            return sendError(res, 400, "Invalid JSON-RPC message");

        const init = messages.find(m => isRequest(m) && m.method === "initialize") as JsonRpcRequest | undefined;
        let session: SessionInfo | undefined;

        if (init) {
            if (messages.length > 1)
                return sendError(res, 400, "The initialize request must not be part of a batch");

            const now = Date.now();
            session = {
                id: randomUUID(),
                client: sanitizeClientInfo(init.params?.clientInfo),
                protocolVersion: "",
                createdAt: now,
                lastSeen: now
            };
        } else {
            const sessionId = req.headers["mcp-session-id"];
            if (typeof sessionId !== "string")
                return sendError(res, 400, "Missing Mcp-Session-Id header. Send an initialize request first");

            session = sessions.get(sessionId);
            if (!session)
                return sendError(res, 404, "Session not found. Start a new session with an initialize request");

            const version = req.headers["mcp-protocol-version"];
            if (typeof version === "string" && !SUPPORTED_PROTOCOL_VERSIONS.includes(version))
                return sendError(res, 400, `Unsupported MCP-Protocol-Version: ${version}`);

            session.lastSeen = Date.now();
        }

        const ctx: RequestContext = { sessionId: session.id, client: session.client };

        // Responses from the client are ignored since this server never sends requests
        const results = await Promise.all(
            messages
                .filter((m): m is JsonRpcRequest | JsonRpcNotification => "method" in m)
                .map(m => dispatch(m, ctx))
        );
        const responses = results.filter(r => r != null);

        if (init) {
            const result = responses[0]?.result as { protocolVersion?: string; } | undefined;
            if (result) {
                session.protocolVersion = result.protocolVersion ?? "";
                sessions.set(session.id, session);
                res.setHeader("Mcp-Session-Id", session.id);
            }
        }

        if (!responses.length) {
            res.writeHead(202);
            return res.end();
        }

        sendJson(res, 200, isBatch ? responses : responses[0]);
    }

    function handleDelete(req: IncomingMessage, res: ServerResponse) {
        const sessionId = req.headers["mcp-session-id"];
        if (typeof sessionId !== "string")
            return sendError(res, 400, "Missing Mcp-Session-Id header");
        if (!sessions.delete(sessionId))
            return sendError(res, 404, "Session not found");

        res.writeHead(204);
        res.end();
    }

    async function onRequest(req: IncomingMessage, res: ServerResponse) {
        const opts = options!;
        const { origin } = req.headers;

        // Browsers always send Origin. Rejecting unknown ones blocks websites and DNS rebinding attacks
        if (origin) {
            if (!opts.allowedOrigins.includes(origin))
                return sendError(res, 403, `Origin ${origin} is not allowed`);

            res.setHeader("Access-Control-Allow-Origin", origin);
            res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");
            res.setHeader("Vary", "Origin");
        }

        if (new URL(req.url ?? "/", "http://localhost").pathname.replace(/\/+$/, "") !== MCP_PATH)
            return sendError(res, 404, "Not found");

        if (req.method === "OPTIONS") {
            res.writeHead(204, {
                "Access-Control-Allow-Methods": "POST, DELETE, OPTIONS",
                "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
                "Access-Control-Max-Age": "86400"
            });
            return res.end();
        }

        if (!isAuthorized(req, opts.token)) {
            res.setHeader("WWW-Authenticate", 'Bearer realm="Discord MCP"');
            return sendError(res, 401, "Missing or invalid bearer token");
        }

        switch (req.method) {
            case "POST":
                return handlePost(req, res);
            case "DELETE":
                return handleDelete(req, res);
            default:
                res.setHeader("Allow", "POST, DELETE");
                return sendError(res, 405, "Method not allowed");
        }
    }

    function stop() {
        sessions.clear();

        const current = server;
        server = null;
        if (!current) return Promise.resolve();

        return new Promise<void>(resolve => {
            current.close(() => resolve());
            current.closeAllConnections();
        });
    }

    function getStatus(): ServerStatus {
        const address = options && (options.host === "0.0.0.0" ? "127.0.0.1" : options.host);
        return {
            running: server != null,
            url: server && options ? `http://${address}:${options.port}${MCP_PATH}` : undefined,
            error: lastError,
            sessions: [...sessions.values()]
        };
    }

    async function start(opts: TransportOptions) {
        const needsRestart = !server || options?.host !== opts.host || options?.port !== opts.port;
        options = opts;
        if (!needsRestart) return getStatus();

        await stop();

        const instance = createServer((req, res) => {
            onRequest(req, res).catch(e => {
                if (res.headersSent) res.end();
                else sendError(res, 500, String(e), ErrorCode.InternalError);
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
        } catch (e: any) {
            lastError = e?.code === "EADDRINUSE"
                ? `Port ${opts.port} is already in use`
                : String(e?.message ?? e);
        }

        return getStatus();
    }

    return { start, stop, getStatus };
}
