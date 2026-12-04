/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

import { syncServer } from "./bridge";
import { ServerStatusPanel, ToolsPanel } from "./components";

// Arrow function since bridge.ts imports this file, so syncServer isn't defined yet when this runs
const onServerSettingChange = () => syncServer();

const isValidIdList = (value: string) => /^[\d\s,]*$/.test(value) || "Must be a comma separated list of IDs";

export const settings = definePluginSettings({
    // Server
    status: {
        type: OptionType.COMPONENT,
        component: () => <ServerStatusPanel />
    },
    port: {
        type: OptionType.NUMBER,
        description: "Port the MCP server listens on",
        default: 7462,
        isValid: (v: number) => Number.isInteger(v) && v >= 1 && v <= 65535 || "Must be a port between 1 and 65535",
        onChange: onServerSettingChange
    },
    bindAddress: {
        type: OptionType.SELECT,
        description: "Which network interfaces the server is reachable from",
        options: [
            { label: "This computer only (127.0.0.1)", value: "127.0.0.1", default: true },
            { label: "Every device on your network (0.0.0.0). Dangerous, keep authentication on", value: "0.0.0.0" }
        ],
        onChange: onServerSettingChange
    },
    requireAuth: {
        type: OptionType.BOOLEAN,
        description: "Require agents to send the access token as a bearer token. Strongly recommended, any program on your computer could use your account otherwise",
        default: true,
        onChange: onServerSettingChange
    },
    authToken: {
        type: OptionType.STRING,
        description: "Access token agents must send in the Authorization header. Generated automatically when empty",
        default: "",
        onChange: onServerSettingChange
    },
    allowedOrigins: {
        type: OptionType.STRING,
        description: "Comma separated browser origins allowed to connect, e.g. http://localhost:6274 for MCP Inspector. All other websites are always blocked",
        default: "",
        onChange: onServerSettingChange
    },
    instructions: {
        type: OptionType.STRING,
        description: "Extra instructions sent to agents when they connect, e.g. how to write messages on your behalf",
        default: "",
        multiline: true
    },

    // Tools
    tools: {
        type: OptionType.COMPONENT,
        component: () => <ToolsPanel />
    },
    readOnly: {
        type: OptionType.BOOLEAN,
        description: "Read-only mode: hide every tool that sends, edits, deletes or changes anything",
        default: false
    },

    // Access
    readDms: {
        type: OptionType.BOOLEAN,
        description: "Allow agents to read your DMs and group DMs",
        default: true
    },
    readGuilds: {
        type: OptionType.BOOLEAN,
        description: "Allow agents to read messages in servers",
        default: true
    },
    allowGroupDms: {
        type: OptionType.BOOLEAN,
        description: "Allow agents to send messages in group DMs, not just 1 on 1 DMs",
        default: true
    },
    dmFriendsOnly: {
        type: OptionType.BOOLEAN,
        description: "Only allow agents to message friends in DMs",
        default: false
    },
    dmAllowlist: {
        type: OptionType.STRING,
        description: "User IDs agents may message in DMs, comma separated. Empty allows everyone",
        default: "",
        isValid: isValidIdList
    },
    guildAllowlist: {
        type: OptionType.STRING,
        description: "Server IDs where agents may send messages, comma separated. Empty allows every server",
        default: "",
        isValid: isValidIdList
    },
    channelAllowlist: {
        type: OptionType.STRING,
        description: "Server channel IDs where agents may send messages, comma separated. Empty allows every channel in allowed servers",
        default: "",
        isValid: isValidIdList
    },
    blocklist: {
        type: OptionType.STRING,
        description: "User, channel or server IDs agents can never see or message, comma separated",
        default: "",
        isValid: isValidIdList
    },

    // Confirmation
    confirmDms: {
        type: OptionType.BOOLEAN,
        description: "Ask you before an agent sends a DM",
        default: true
    },
    confirmGuildMessages: {
        type: OptionType.BOOLEAN,
        description: "Ask you before an agent sends a message in a server",
        default: true
    },
    confirmEdits: {
        type: OptionType.BOOLEAN,
        description: "Ask you before an agent edits or deletes a message",
        default: true
    },
    confirmOther: {
        type: OptionType.BOOLEAN,
        description: "Ask you before an agent reacts, opens a DM or changes your status",
        default: false
    },
    confirmTimeout: {
        type: OptionType.NUMBER,
        description: "Seconds before an unanswered confirmation is automatically denied",
        default: 120,
        isValid: (v: number) => v >= 5 || "Must be at least 5 seconds"
    },

    // Sending
    signature: {
        type: OptionType.STRING,
        description: "Text added to the end of every message an agent sends, e.g. \"-# sent by my AI assistant\"",
        default: ""
    },
    silentMessages: {
        type: OptionType.BOOLEAN,
        description: "Send agent messages as @silent, so they don't cause push notifications",
        default: false
    },
    allowedMentions: {
        type: OptionType.SELECT,
        description: "Which mentions in agent messages actually ping",
        options: [
            { label: "Users only", value: "users", default: true },
            { label: "Users and roles", value: "roles" },
            { label: "Everything, including @everyone and @here", value: "all" },
            { label: "Nothing", value: "none" }
        ]
    },
    simulateTyping: {
        type: OptionType.BOOLEAN,
        description: "Show a typing indicator for a moment before sending, based on message length",
        default: false
    },
    maxMessageLength: {
        type: OptionType.NUMBER,
        description: "Maximum length of messages agents may send. Discord's limit is 2000, or 4000 with Nitro",
        default: 2000,
        isValid: (v: number) => v >= 1 && v <= 4000 || "Must be between 1 and 4000"
    },
    messagesPerMinute: {
        type: OptionType.NUMBER,
        description: "Maximum messages agents may send per minute. 0 for unlimited",
        default: 10,
        isValid: (v: number) => v >= 0 || "Must not be negative"
    },

    // Reading
    maxMessagesPerRead: {
        type: OptionType.SLIDER,
        description: "Maximum messages agents may fetch per request",
        markers: [10, 25, 50, 75, 100],
        default: 50,
        stickToMarkers: true
    },
    includeAttachments: {
        type: OptionType.BOOLEAN,
        description: "Include attachment links in messages agents read",
        default: true
    },
    includeEmbeds: {
        type: OptionType.BOOLEAN,
        description: "Include embed contents in messages agents read",
        default: false
    },
    includePresence: {
        type: OptionType.BOOLEAN,
        description: "Include online status and activities (games, Spotify, custom status) in user info",
        default: true
    },
    maxWaitSeconds: {
        type: OptionType.NUMBER,
        description: "Longest time in seconds an agent may wait for a new message",
        default: 300,
        isValid: (v: number) => v >= 1 || "Must be at least 1 second"
    },
    followUpSeconds: {
        type: OptionType.NUMBER,
        description: "After a message arrives, keep waiting this many seconds for follow-up messages from the same person. Each follow-up restarts the wait and makes it longer, up to 3 times as long. 0 returns right away",
        default: 5,
        isValid: (v: number) => v >= 0 || "Must not be negative"
    },

    // Feedback
    notifyOnWrite: {
        type: OptionType.BOOLEAN,
        description: "Show a notification whenever an agent sends, edits or deletes a message",
        default: true
    },
    notifyOnConnect: {
        type: OptionType.BOOLEAN,
        description: "Show a notification when an agent connects",
        default: true
    },
    logToolCalls: {
        type: OptionType.BOOLEAN,
        description: "Log every tool call to the console",
        default: false
    }
}).withPrivateSettings<{
    /** Tool name -> enabled. Tools that aren't in here use their default */
    toolStates?: Record<string, boolean>;
}>();

export const parseIds = (list: string) => new Set(list.split(/[\s,]+/).filter(Boolean));
