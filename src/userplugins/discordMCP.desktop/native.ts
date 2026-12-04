/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { IpcMainInvokeEvent, WebContents } from "electron";

import { createStreamableHttpServer } from "./mcp/httpTransport";
import { isRequest, TransportOptions } from "./mcp/types";

let renderer: WebContents | null = null;

// The MCP server itself runs in the renderer, where all of Discord's data lives. Every message is forwarded to it
const server = createStreamableHttpServer(async (message, ctx) => {
    const response = await renderer?.executeJavaScript(
        `typeof Vencord !== "undefined" && Vencord.Plugins.plugins.DiscordMCP?.started
            ? Vencord.Plugins.plugins.DiscordMCP.handleMcpMessage(${JSON.stringify(message)}, ${JSON.stringify(ctx)})
            : null`
    );

    if (isRequest(message) && !response)
        throw new Error("The Discord MCP plugin is not running. Discord may be reloading or the plugin was disabled");

    return response ?? undefined;
});

export function startServer(e: IpcMainInvokeEvent, options: TransportOptions) {
    renderer = e.sender;
    return server.start(options);
}

export function stopServer() {
    renderer = null;
    return server.stop();
}

export function getServerStatus() {
    return server.getStatus();
}
