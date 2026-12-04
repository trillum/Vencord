/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { guildTools } from "./guildTools";
import { messagingTools } from "./messagingTools";
import { readingTools } from "./readingTools";
import { settings } from "./settings";
import { userTools } from "./userTools";
import { DiscordTool, isWriteTool } from "./utils";

export const allTools: DiscordTool[] = [...messagingTools, ...readingTools, ...userTools, ...guildTools];

export const isToolEnabled = (tool: DiscordTool) =>
    !(settings.store.readOnly && isWriteTool(tool)) && (settings.store.toolStates?.[tool.name] ?? tool.defaultEnabled);

export const getEnabledTools = () => allTools.filter(isToolEnabled);
