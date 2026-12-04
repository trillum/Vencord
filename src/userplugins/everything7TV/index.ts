/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";

import { Everything7TVChatBarIcon, SevenTVIcon } from "./Everything7TVIcon";
import { settings } from "./settings";
import { getEmote, onChannelChange } from "./utils";

export default definePlugin({
    name: "Everything7TV",
    description: "emotes 4 life",
    authors: [Devs.trillum],
    settings,
    patches: [],
    start() {
        onChannelChange();
    },
    chatBarButton: {
        icon: SevenTVIcon,
        render: Everything7TVChatBarIcon
    },
    async onBeforeMessageSend(_, message) {
        if (!settings.store.enabled) return;
        if (!message.content) return;

        const emote = await getEmote(message.content);
        if (emote) {
            console.log("Translated to " + emote);
        }

        message.content = emote ?? message.content;
    },
});
