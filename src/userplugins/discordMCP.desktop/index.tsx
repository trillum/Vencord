/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { Devs } from "@utils/index";
import definePlugin from "@utils/types";

import { handleMcpMessage, startServer, stopServer } from "./bridge";
import { settings } from "./settings";

export default definePlugin({
    name: "DiscordMCP",
    description: "Runs an MCP server inside Discord so AI agents can message people, read chats and look up users and servers through your account",
    authors: [Devs.trillum],
    settings,

    start: startServer,
    stop: stopServer,

    // Called by native.ts for every MCP message the HTTP server receives
    handleMcpMessage
});
