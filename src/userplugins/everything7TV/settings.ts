/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

import { onChannelChange } from "./utils";

export const settings = definePluginSettings({
    enabled: {
        type: OptionType.BOOLEAN,
        description: "Whether the plugin is enabled",
        default: true,
        hidden: false
    },
    provider: {
        type: OptionType.SELECT,
        description: "Emote provider",
        options: [
            { label: "Twitch Channel", value: "channel", default: true },
            { label: "7TV Emote Sets", value: "sets" },
        ] as const,
    },
    channel: {
        type: OptionType.STRING,
        description: "The twitch channel that emotes will be pulled from",
        default: "xqc",
        hidden: false,
        onChange: onChannelChange
    },
});
