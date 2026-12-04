/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Channel } from "@vencord/discord-types";
import {
    ChannelStore, GuildChannelStore, GuildMemberCountStore, GuildMemberStore, GuildRoleStore, GuildStore,
    PermissionsBits, PermissionStore, ReadStateStore, UserStore
} from "@webpack/common";

import { defineTool, formatUser, getChannel, isBlocked, isPrivate, snowflake, toIso } from "./utils";

const ChannelTypes: Record<number, string> = {
    0: "text",
    1: "dm",
    2: "voice",
    3: "group_dm",
    4: "category",
    5: "announcement",
    10: "announcement_thread",
    11: "thread",
    12: "private_thread",
    13: "stage",
    15: "forum",
    16: "media"
};

function getGuild(guildId: string) {
    const guild = GuildStore.getGuild(guildId);
    if (!guild || isBlocked(guildId))
        throw new Error(`Unknown server ${guildId}. Use list_guilds to find server IDs`);
    return guild;
}

function formatGuildChannel(channel: Channel) {
    const permission = channel.isThread() ? PermissionsBits.SEND_MESSAGES_IN_THREADS : PermissionsBits.SEND_MESSAGES;
    return {
        id: channel.id,
        name: channel.name,
        type: ChannelTypes[channel.type] ?? channel.type,
        category: channel.parent_id ? ChannelStore.getChannel(channel.parent_id)?.name : undefined,
        topic: channel.topic || undefined,
        nsfw: channel.nsfw || undefined,
        can_send: PermissionStore.can(permission, channel)
    };
}

const guildSchema = {
    type: "object",
    properties: { guild_id: snowflake("ID of the server") },
    required: ["guild_id"],
    additionalProperties: false
} as const;

export const guildTools = [
    defineTool<{}>({
        name: "list_guilds",
        title: "List servers",
        category: "Servers",
        defaultEnabled: true,
        description: "List the servers the user is in",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, openWorldHint: false },
        run() {
            const myId = UserStore.getCurrentUser().id;
            return Object.values(GuildStore.getGuilds())
                .filter(g => !isBlocked(g.id))
                .map(g => ({
                    id: g.id,
                    name: g.name,
                    member_count: GuildMemberCountStore.getMemberCount(g.id),
                    owner: g.ownerId === myId || undefined
                }));
        }
    }),
    defineTool<{ guild_id: string; }>({
        name: "get_guild",
        title: "Get server",
        category: "Servers",
        defaultEnabled: true,
        description: "Get details about a server, including the user's nickname and roles in it",
        inputSchema: guildSchema,
        annotations: { readOnlyHint: true, openWorldHint: false },
        run({ guild_id }) {
            const guild = getGuild(guild_id);
            const me = GuildMemberStore.getSelfMember(guild_id);

            return {
                id: guild.id,
                name: guild.name,
                description: guild.description || undefined,
                owner_id: guild.ownerId,
                created_at: toIso(guild.id),
                member_count: GuildMemberCountStore.getMemberCount(guild.id),
                boost_tier: guild.premiumTier,
                boost_count: guild.premiumSubscriberCount,
                vanity_invite: guild.vanityURLCode || undefined,
                joined_at: guild.joinedAt,
                your_nickname: me?.nick || undefined,
                your_roles: me?.roles.map(id => GuildRoleStore.getRole(guild_id, id)?.name ?? id)
            };
        }
    }),
    defineTool<{ guild_id: string; }>({
        name: "list_channels",
        title: "List channels",
        category: "Servers",
        defaultEnabled: true,
        description: "List the text and voice channels the user can see in a server. Use the IDs with read_messages and send_guild_message",
        inputSchema: guildSchema,
        annotations: { readOnlyHint: true, openWorldHint: false },
        run({ guild_id }) {
            getGuild(guild_id);
            const { SELECTABLE, VOCAL } = GuildChannelStore.getChannels(guild_id);

            return [...SELECTABLE, ...VOCAL]
                .map((c: any) => c.channel as Channel)
                .filter(c => !isBlocked(c.id, c.parent_id))
                .map(formatGuildChannel);
        }
    }),
    defineTool<{ channel_id: string; }>({
        name: "get_channel",
        title: "Get channel",
        category: "Servers",
        defaultEnabled: true,
        description: "Get details about any channel or DM by ID",
        inputSchema: {
            type: "object",
            properties: { channel_id: snowflake("ID of the channel") },
            required: ["channel_id"],
            additionalProperties: false
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
        run({ channel_id }) {
            const channel = getChannel(channel_id);
            const common = {
                last_message_at: channel.lastMessageId ? toIso(channel.lastMessageId) : undefined,
                unread: ReadStateStore.hasUnread(channel.id),
                mentions: ReadStateStore.getMentionCount(channel.id) || undefined
            };

            if (isPrivate(channel)) {
                return {
                    id: channel.id,
                    type: ChannelTypes[channel.type],
                    name: channel.name || undefined,
                    recipients: channel.recipients.map(id => formatUser(UserStore.getUser(id)) ?? { id }),
                    ...common
                };
            }

            return {
                ...formatGuildChannel(channel),
                guild: { id: channel.guild_id, name: GuildStore.getGuild(channel.guild_id)?.name },
                slowmode_seconds: channel.rateLimitPerUser || undefined,
                ...common
            };
        }
    })
];
