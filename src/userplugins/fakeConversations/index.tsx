/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ChatBarButton, ChatBarButtonFactory } from "@api/ChatButtons";
import {
    ApplicationCommandInputType,
    ApplicationCommandOptionType,
    findOption,
    sendBotMessage,
} from "@api/Commands";
import { Devs } from "@utils/index";
import definePlugin, { IconComponent } from "@utils/types";
import { UserStore, UserUtils } from "@webpack/common";

import { handleAdminRequest, startAdmin, stopAdmin } from "./admin";
import { loadCallAudio, stopCallAudio } from "./callAudio";
import { startCalls, stopCalls } from "./calls";
import { openComposer } from "./components/Composer";
import { openControlCenter } from "./components/ControlCenter";
import { confirmRealSend } from "./components/SendConfirm";
import { useVersion } from "./components/SettingsPanel";
import { contextMenus } from "./contextMenus";
import { logger, parseDuration } from "./discord";
import { setKeybindHandler, startFakeMode, stopFakeMode } from "./fakeMode";
import { startFriends, stopFriends } from "./friends";
import { startInterceptors, stopInterceptors } from "./interceptors";
import { addFakeMessage, startMessages, stopMessages } from "./messages";
import { startPresence, stopPresence } from "./presence";
import { settings } from "./settings";
import { isFakeMode, loadData } from "./state";
import managedStyle from "./styles.css?managed";

const FakeConversationsIcon: IconComponent = ({ height = 20, width = 20, className }) => (
    <svg
        width={width}
        height={height}
        viewBox="0 0 24 24"
        fill="currentColor"
        className={className}
        aria-hidden="true"
    >
        <path
            d="M4 3h11a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H9.5L6 18v-3H4a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z"
            opacity=".55"
        />
        <path d="M20 8a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3h-1v3l-3.5-3H10a3 3 0 0 1-3-3v-1h8a4 4 0 0 0 4-4V8h1Z" />
    </svg>
);

const ChatButton: ChatBarButtonFactory = ({ channel, isMainChat }) => {
    const { chatButton } = settings.use(["chatButton"]);
    useVersion();

    if (!isMainChat || chatButton === "never") return null;
    if (chatButton === "outside" && isFakeMode()) return null;

    return (
        <ChatBarButton
            tooltip="Fake Conversations"
            onClick={() => openComposer({ channelId: channel.id })}
            onContextMenu={() => openControlCenter()}
        >
            <FakeConversationsIcon />
        </ChatBarButton>
    );
};

async function getUser(id: string) {
    return UserStore.getUser(id) ?? (await UserUtils.getUser(id));
}

export default definePlugin({
    name: "FakeConversations",
    description:
        "Fake whole conversations: messages, replies, reactions, embeds, friends, statuses and calls. Fake Mode turns them all on with one silent keybind, and an admin panel lets you control everything from your phone",
    tags: ["Chat", "Fun", "Friends", "Voice"],
    authors: [Devs.trillum],
    dependencies: ["ChatInputButtonAPI", "ContextMenuAPI", "CommandsAPI", "MessageEventsAPI"],
    settings,
    managedStyle,
    contextMenus,

    chatBarButton: {
        icon: FakeConversationsIcon,
        render: ChatButton,
    },

    commands: [
        {
            inputType: ApplicationCommandInputType.BUILT_IN,
            name: "fakemessage",
            description: "Add a fake message from someone to this channel. Only you see it",
            options: [
                {
                    name: "user",
                    description: "Who sends the message",
                    type: ApplicationCommandOptionType.USER,
                    required: true,
                },
                {
                    name: "content",
                    description: "The message",
                    type: ApplicationCommandOptionType.STRING,
                    required: true,
                },
                {
                    name: "minutes-ago",
                    description: "How long ago it was sent, 0 = now",
                    type: ApplicationCommandOptionType.INTEGER,
                },
            ],
            async execute(opts, ctx) {
                try {
                    const user = await getUser(findOption(opts, "user", ""));
                    if (!user)
                        return sendBotMessage(ctx.channel.id, {
                            content: "Couldn't find that user.",
                        });

                    const minutesAgo = Math.max(0, Number(findOption(opts, "minutes-ago", 0)) || 0);
                    addFakeMessage({
                        channelId: ctx.channel.id,
                        authorId: user.id,
                        content: findOption(opts, "content", ""),
                        timestamp: Date.now() - minutesAgo * 60_000,
                    });
                } catch (e) {
                    sendBotMessage(ctx.channel.id, { content: `Failed: ${e}` });
                }
            },
        },
        {
            inputType: ApplicationCommandInputType.BUILT_IN,
            name: "fakecall",
            description: "Add a fake call entry to this conversation. Only you see it",
            options: [
                {
                    name: "user",
                    description: "Who started the call",
                    type: ApplicationCommandOptionType.USER,
                    required: true,
                },
                {
                    name: "duration",
                    description: "mm:ss or minutes, default 5:00",
                    type: ApplicationCommandOptionType.STRING,
                },
                {
                    name: "missed",
                    description: "Show it as a missed call",
                    type: ApplicationCommandOptionType.BOOLEAN,
                },
                {
                    name: "minutes-ago",
                    description: "How long ago the call started, 0 = now",
                    type: ApplicationCommandOptionType.INTEGER,
                },
            ],
            async execute(opts, ctx) {
                try {
                    const user = await getUser(findOption(opts, "user", ""));
                    if (!user)
                        return sendBotMessage(ctx.channel.id, {
                            content: "Couldn't find that user.",
                        });

                    const missed = Boolean(findOption(opts, "missed", false));
                    const durationSeconds = missed
                        ? 0
                        : parseDuration(String(findOption(opts, "duration", "5:00")));
                    const minutesAgo = Math.max(0, Number(findOption(opts, "minutes-ago", 0)) || 0);
                    addFakeMessage({
                        channelId: ctx.channel.id,
                        authorId: user.id,
                        content: "",
                        timestamp: Date.now() - minutesAgo * 60_000 - durationSeconds * 1000,
                        call: { durationSeconds, missed },
                    });
                } catch (e) {
                    sendBotMessage(ctx.channel.id, { content: `Failed: ${e}` });
                }
            },
        },
    ],

    toolboxActions: {
        "Fake Conversations Control Center": openControlCenter,
    },

    handleAdminRequest,
    onBeforeMessageSend: confirmRealSend,

    async start() {
        startMessages();
        startInterceptors();
        startCalls();
        startFakeMode();
        setKeybindHandler("controlCenterKeybind", openControlCenter);
        setKeybindHandler("composerKeybind", () => openComposer());

        await Promise.all([loadData(), loadCallAudio()]);
        if (!this.started) return;

        startFriends();
        startPresence();
        startAdmin();
        logger.info("Started");
    },

    async stop() {
        await stopAdmin();
        stopFakeMode();
        stopCalls();
        stopCallAudio();
        stopInterceptors();
        stopPresence();
        stopFriends();
        stopMessages();
    },
});
