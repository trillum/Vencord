/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { sleep } from "@utils/misc";
import type { Channel } from "@vencord/discord-types";
import { PermissionsBits, PermissionStore, SnowflakeUtils, UserStore } from "@webpack/common";

import type { RequestContext } from "./mcp/types";
import { settings } from "./settings";
import {
    api, assertCanWrite, assertCanWriteDm, assertCanWriteGuild, checkRateLimit, confirmAction, defineTool,
    describeChannel, getChannel, markSent, notifyWrite, openChannel, recordSend, snowflake
} from "./utils";

const MentionModes = {
    users: { parse: ["users"] },
    roles: { parse: ["users", "roles"] },
    all: { parse: ["users", "roles", "everyone"] },
    none: { parse: [], replied_user: false }
};

const SUPPRESS_NOTIFICATIONS = 1 << 12;

function prepareContent(content: string) {
    if (!content.trim()) throw new Error("Message content must not be empty");

    const { signature, maxMessageLength } = settings.store;
    const full = signature ? `${content}\n${signature}` : content;
    if (full.length > maxMessageLength)
        throw new Error(`Message is ${full.length} characters long${signature ? " including the user's signature" : ""}, but the limit is ${maxMessageLength}. Split it into multiple messages`);

    return full;
}

async function fetchOwnMessage(channel: Channel, messageId: string) {
    const [message] = await api("get", `/channels/${channel.id}/messages`, { query: { limit: 1, around: messageId } });
    if (message?.id !== messageId)
        throw new Error(`Message ${messageId} not found in this channel`);
    if (message.author.id !== UserStore.getCurrentUser().id)
        throw new Error("You can only change messages sent by the user");
    return message;
}

interface SendArgs {
    channel_id: string;
    content: string;
    reply_to_message_id?: string;
}

async function sendMessage(channel: Channel, { content, reply_to_message_id }: SendArgs, ctx: RequestContext, needsConfirm: boolean) {
    const full = prepareContent(content);
    checkRateLimit();

    const target = describeChannel(channel);
    if (needsConfirm) {
        await confirmAction({ ctx, title: "Send message?", action: `send a message to ${target}:`, preview: full, confirmText: "Send" });
    }

    const { silentMessages, simulateTyping, allowedMentions } = settings.store;

    if (simulateTyping) {
        await api("post", `/channels/${channel.id}/typing`);
        await sleep(Math.min(Math.max(full.length * 50, 1000), 8000));
    }

    const message = await api("post", `/channels/${channel.id}/messages`, {
        body: {
            content: full,
            nonce: SnowflakeUtils.fromTimestamp(Date.now()),
            tts: false,
            flags: silentMessages ? SUPPRESS_NOTIFICATIONS : 0,
            allowed_mentions: MentionModes[allowedMentions as keyof typeof MentionModes],
            message_reference: reply_to_message_id
                ? { channel_id: channel.id, message_id: reply_to_message_id, fail_if_not_exists: false }
                : undefined
        }
    });

    recordSend();
    markSent(channel.id, message.id);
    notifyWrite(ctx, `Sent a message to ${target}`, () => openChannel(channel, message.id));

    return { success: true, message_id: message.id, channel_id: channel.id, sent_to: target };
}

const sendSchema = (channelDescription: string) => ({
    type: "object",
    properties: {
        channel_id: snowflake(channelDescription),
        content: { type: "string", minLength: 1, description: "Message text. Supports Discord markdown and mentions like <@user_id>" },
        reply_to_message_id: snowflake("Optional ID of a message in this channel to reply to")
    },
    required: ["channel_id", "content"],
    additionalProperties: false
}) as const;

const messageSchema = (extra: Record<string, any> = {}) => ({
    type: "object",
    properties: {
        channel_id: snowflake("ID of the channel the message is in"),
        message_id: snowflake("ID of the message"),
        ...extra
    },
    required: ["channel_id", "message_id", ...Object.keys(extra)],
    additionalProperties: false
}) as const;

function encodeEmoji(emoji: string) {
    const custom = /^<?a?:?(\w+):(\d+)>?$/.exec(emoji.trim());
    return encodeURIComponent(custom ? `${custom[1]}:${custom[2]}` : emoji.trim());
}

const emojiArg = { type: "string", minLength: 1, description: "A unicode emoji like 👍, or a custom emoji as name:id or <:name:id>" } as const;

export const messagingTools = [
    defineTool<SendArgs>({
        name: "send_dm",
        title: "Send DM",
        category: "Messaging",
        defaultEnabled: true,
        description: "Send a message in a DM or group DM as the user. Takes a DM channel ID, which you can get from list_dms, or open_dm with a user ID",
        inputSchema: sendSchema("ID of the DM or group DM channel (not a user ID)"),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
        run(args, ctx) {
            const channel = getChannel(args.channel_id);
            assertCanWriteDm(channel);
            return sendMessage(channel, args, ctx, settings.store.confirmDms);
        }
    }),
    defineTool<SendArgs>({
        name: "send_guild_message",
        title: "Send server message",
        category: "Messaging",
        defaultEnabled: true,
        description: "Send a message in a server text channel or thread as the user. Find channel IDs with list_guilds and list_channels",
        inputSchema: sendSchema("ID of the server channel or thread"),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
        run(args, ctx) {
            const channel = getChannel(args.channel_id);
            assertCanWriteGuild(channel);

            const permission = channel.isThread() ? PermissionsBits.SEND_MESSAGES_IN_THREADS : PermissionsBits.SEND_MESSAGES;
            if (!PermissionStore.can(permission, channel))
                throw new Error("The user does not have permission to send messages in this channel");

            return sendMessage(channel, args, ctx, settings.store.confirmGuildMessages);
        }
    }),
    defineTool<{ channel_id: string; message_id: string; content: string; }>({
        name: "edit_message",
        title: "Edit message",
        category: "Messaging",
        defaultEnabled: false,
        description: "Edit a message the user sent. Replaces its whole content",
        inputSchema: messageSchema({ content: { type: "string", minLength: 1, description: "The new message text" } }),
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
        async run({ channel_id, message_id, content }, ctx) {
            const channel = getChannel(channel_id);
            assertCanWrite(channel);
            await fetchOwnMessage(channel, message_id);

            const full = prepareContent(content);
            const target = describeChannel(channel);
            if (settings.store.confirmEdits) {
                await confirmAction({ ctx, title: "Edit message?", action: `edit your message in ${target} to:`, preview: full, confirmText: "Edit" });
            }

            await api("patch", `/channels/${channel.id}/messages/${message_id}`, { body: { content: full } });
            notifyWrite(ctx, `Edited a message in ${target}`, () => openChannel(channel, message_id));
            return { success: true, message_id };
        }
    }),
    defineTool<{ channel_id: string; message_id: string; }>({
        name: "delete_message",
        title: "Delete message",
        category: "Messaging",
        defaultEnabled: false,
        description: "Delete a message the user sent",
        inputSchema: messageSchema(),
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
        async run({ channel_id, message_id }, ctx) {
            const channel = getChannel(channel_id);
            assertCanWrite(channel);
            const message = await fetchOwnMessage(channel, message_id);

            const target = describeChannel(channel);
            if (settings.store.confirmEdits) {
                await confirmAction({ ctx, title: "Delete message?", action: `delete your message in ${target}:`, preview: message.content, confirmText: "Delete" });
            }

            await api("del", `/channels/${channel.id}/messages/${message_id}`);
            notifyWrite(ctx, `Deleted a message in ${target}`, () => openChannel(channel));
            return { success: true };
        }
    }),
    defineTool<{ channel_id: string; message_id: string; emoji: string; }>({
        name: "add_reaction",
        title: "Add reaction",
        category: "Messaging",
        defaultEnabled: true,
        description: "React to a message with an emoji",
        inputSchema: messageSchema({ emoji: emojiArg }),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
        async run({ channel_id, message_id, emoji }, ctx) {
            const channel = getChannel(channel_id);
            assertCanWrite(channel);

            if (settings.store.confirmOther) {
                await confirmAction({ ctx, title: "Add reaction?", action: `react with ${emoji} to a message in ${describeChannel(channel)}`, confirmText: "React" });
            }

            await api("put", `/channels/${channel.id}/messages/${message_id}/reactions/${encodeEmoji(emoji)}/@me`);
            return { success: true };
        }
    }),
    defineTool<{ channel_id: string; message_id: string; emoji: string; }>({
        name: "remove_reaction",
        title: "Remove reaction",
        category: "Messaging",
        defaultEnabled: true,
        description: "Remove the user's own reaction from a message",
        inputSchema: messageSchema({ emoji: emojiArg }),
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
        async run({ channel_id, message_id, emoji }, ctx) {
            const channel = getChannel(channel_id);
            assertCanWrite(channel);

            if (settings.store.confirmOther) {
                await confirmAction({ ctx, title: "Remove reaction?", action: `remove your ${emoji} reaction from a message in ${describeChannel(channel)}`, confirmText: "Remove" });
            }

            await api("del", `/channels/${channel.id}/messages/${message_id}/reactions/${encodeEmoji(emoji)}/@me`);
            return { success: true };
        }
    })
];
