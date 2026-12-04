/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { getUserSettingLazy } from "@api/UserSettings";
import { sleep } from "@utils/misc";
import type { User } from "@vencord/discord-types";
import {
    ChannelStore, GuildMemberStore, GuildRoleStore, GuildStore, ReadStateStore, RelationshipStore, UserStore
} from "@webpack/common";

import { settings } from "./settings";
import {
    api, confirmAction, defineTool, formatUser, getPresence, isBlocked, notifyWrite, relationshipOf,
    snowflake, toIso
} from "./utils";

const StatusSetting = getUserSettingLazy<string>("status", "status")!;

function roleNames(guildId: string, roleIds: string[] = []) {
    return roleIds.map(id => GuildRoleStore.getRole(guildId, id)?.name ?? id);
}

function formatMember(guildId: string, userId: string, fetched?: any) {
    const member = GuildMemberStore.getMember(guildId, userId);
    if (member) {
        return { nick: member.nick ?? undefined, roles: roleNames(guildId, member.roles), joined_at: member.joinedAt };
    }
    if (fetched) {
        return { nick: fetched.nick ?? undefined, roles: roleNames(guildId, fetched.roles), joined_at: fetched.joined_at };
    }
    return null;
}

function userSummary(user: User) {
    return {
        ...formatUser(user),
        relationship: relationshipOf(user.id),
        friend_nickname: RelationshipStore.getNickname(user.id) || undefined,
        dm_channel_id: ChannelStore.getDMFromUserId(user.id) || undefined
    };
}

function searchScore(query: string, values: Array<string | null | undefined>) {
    let best = 0;
    for (const value of values) {
        const v = value?.toLowerCase();
        if (!v) continue;
        if (v === query) return 3;
        if (v.startsWith(query)) best = Math.max(best, 2);
        else if (v.includes(query)) best = Math.max(best, 1);
    }
    return best;
}

export const userTools = [
    defineTool<{}>({
        name: "get_current_user",
        title: "Get current user",
        category: "Users",
        defaultEnabled: true,
        description: "Get the Discord account you are acting as",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, openWorldHint: false },
        run() {
            const me = UserStore.getCurrentUser();
            return {
                ...formatUser(me),
                created_at: toIso(me.id),
                friend_count: RelationshipStore.getFriendCount(),
                server_count: GuildStore.getGuildCount(),
                ...getPresence(me.id)
            };
        }
    }),
    defineTool<{ user_id: string; guild_id?: string; }>({
        name: "get_user",
        title: "Get user",
        category: "Users",
        defaultEnabled: true,
        description: "Get a user's profile: names, bio, pronouns, connections, mutual servers, friendship, DM channel and online status. Pass guild_id to also get their nickname and roles in that server",
        inputSchema: {
            type: "object",
            properties: {
                user_id: snowflake("ID of the user"),
                guild_id: snowflake("Optional server ID to include their membership in")
            },
            required: ["user_id"],
            additionalProperties: false
        },
        annotations: { readOnlyHint: true, openWorldHint: true },
        async run({ user_id, guild_id }) {
            if (isBlocked(user_id) || guild_id && isBlocked(guild_id))
                throw new Error(`Unknown user ${user_id}`);

            // Profiles can't be fetched for users you share nothing with, so fall back to the cache
            const profile = await api("get", `/users/${user_id}/profile`, {
                query: { with_mutual_guilds: true, with_mutual_friends_count: false, guild_id }
            }).catch(() => null);

            const user = profile?.user ?? UserStore.getUser(user_id);
            if (!user) throw new Error(`Unknown user ${user_id}`);

            return {
                ...formatUser(user),
                created_at: toIso(user_id),
                avatar_url: user.avatar ? `https://cdn.discordapp.com/avatars/${user_id}/${user.avatar}.png` : undefined,
                relationship: relationshipOf(user_id),
                friend_nickname: RelationshipStore.getNickname(user_id) || undefined,
                dm_channel_id: ChannelStore.getDMFromUserId(user_id) || undefined,
                bio: profile?.user_profile?.bio || profile?.user?.bio || undefined,
                pronouns: profile?.user_profile?.pronouns || undefined,
                connections: profile?.connected_accounts?.map((c: any) => ({ type: c.type, name: c.name, verified: c.verified })),
                mutual_servers: profile?.mutual_guilds
                    ?.filter((g: any) => !isBlocked(g.id))
                    .map((g: any) => ({ id: g.id, name: GuildStore.getGuild(g.id)?.name, nick: g.nick ?? undefined })),
                server_member: guild_id ? formatMember(guild_id, user_id, profile?.guild_member) : undefined,
                ...getPresence(user_id),
                profile_unavailable: profile ? undefined : true
            };
        }
    }),
    defineTool<{ query: string; guild_id?: string; limit?: number; }>({
        name: "search_users",
        title: "Search users",
        category: "Users",
        defaultEnabled: true,
        description: "Find users by username, display name, friend nickname or server nickname. Searches friends, DMs and every user Discord has loaded. Friends are ranked first",
        inputSchema: {
            type: "object",
            properties: {
                query: { type: "string", minLength: 1, description: "Name to search for" },
                guild_id: snowflake("Only search members of this server"),
                limit: { type: "integer", minimum: 1, maximum: 50, description: "Maximum results, defaults to 10" }
            },
            required: ["query"],
            additionalProperties: false
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
        run({ query, guild_id, limit = 10 }) {
            const q = query.toLowerCase().replace(/^@/, "");
            const users = guild_id
                ? GuildMemberStore.getMemberIds(guild_id).map(id => UserStore.getUser(id)).filter(Boolean)
                : Object.values(UserStore.getUsers());

            return users
                .filter(user => !isBlocked(user.id))
                .map(user => {
                    let score = searchScore(q, [
                        user.username,
                        user.globalName,
                        RelationshipStore.getNickname(user.id),
                        guild_id && GuildMemberStore.getNick(guild_id, user.id)
                    ]);
                    if (score && RelationshipStore.isFriend(user.id)) score += 0.5;
                    return { user, score };
                })
                .filter(r => r.score > 0)
                .sort((a, b) => b.score - a.score)
                .slice(0, limit)
                .map(r => userSummary(r.user));
        }
    }),
    defineTool<{ include_pending?: boolean; }>({
        name: "list_friends",
        title: "List friends",
        category: "Users",
        defaultEnabled: true,
        description: "List the user's friends with their online status",
        inputSchema: {
            type: "object",
            properties: {
                include_pending: { type: "boolean", description: "Also include incoming and outgoing friend requests" }
            },
            additionalProperties: false
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
        run({ include_pending = false }) {
            const ids = [...RelationshipStore.getMutableRelationships()]
                .filter(([, type]) => type === 1 || include_pending && (type === 3 || type === 4))
                .map(([id]) => id);

            return ids
                .filter(id => !isBlocked(id))
                .map(id => UserStore.getUser(id))
                .filter(Boolean)
                .sort((a, b) => a.username.localeCompare(b.username))
                .map(user => ({ ...userSummary(user), ...getPresence(user.id) }));
        }
    }),
    defineTool<{ limit?: number; unread_only?: boolean; }>({
        name: "list_dms",
        title: "List DMs",
        category: "Users",
        defaultEnabled: true,
        description: "List DM and group DM channels, most recently active first. Use the channel IDs with send_dm and read_messages",
        inputSchema: {
            type: "object",
            properties: {
                limit: { type: "integer", minimum: 1, maximum: 200, description: "Maximum results, defaults to 25" },
                unread_only: { type: "boolean", description: "Only list DMs with unread messages" }
            },
            additionalProperties: false
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
        run({ limit = 25, unread_only = false }) {
            return ChannelStore.getSortedPrivateChannels()
                .filter(c => !isBlocked(c.id, ...c.recipients))
                .filter(c => !unread_only || ReadStateStore.hasUnread(c.id))
                .slice(0, limit)
                .map(c => ({
                    channel_id: c.id,
                    type: c.isDM() ? "dm" : "group_dm",
                    name: c.isGroupDM() ? c.name || undefined : undefined,
                    recipients: c.recipients.map(id => formatUser(UserStore.getUser(id)) ?? { id }),
                    last_message_at: c.lastMessageId ? toIso(c.lastMessageId) : undefined,
                    unread: ReadStateStore.hasUnread(c.id),
                    mentions: ReadStateStore.getMentionCount(c.id) || undefined
                }));
        }
    }),
    defineTool<{ user_id: string; }>({
        name: "open_dm",
        title: "Open DM",
        category: "Users",
        defaultEnabled: true,
        description: "Get the DM channel ID for a user, creating the DM if it doesn't exist yet. Use it with send_dm",
        inputSchema: {
            type: "object",
            properties: { user_id: snowflake("ID of the user") },
            required: ["user_id"],
            additionalProperties: false
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
        async run({ user_id }, ctx) {
            if (isBlocked(user_id)) throw new Error(`Unknown user ${user_id}`);

            const existing = ChannelStore.getDMFromUserId(user_id);
            if (existing) return { channel_id: existing, created: false };

            if (settings.store.confirmOther) {
                const name = UserStore.getUser(user_id)?.username ?? user_id;
                await confirmAction({ ctx, title: "Open DM?", action: `open a DM with @${name}`, confirmText: "Open" });
            }

            const channel = await api("post", "/users/@me/channels", { body: { recipients: [user_id] } });

            // The channel reaches the store through the gateway, which can lag slightly behind the response
            for (let i = 0; i < 50 && !ChannelStore.getChannel(channel.id); i++) await sleep(100);

            return { channel_id: channel.id, created: true };
        }
    }),
    defineTool<{ status: string; }>({
        name: "set_status",
        title: "Set status",
        category: "Account",
        defaultEnabled: false,
        description: "Change the user's online status",
        inputSchema: {
            type: "object",
            properties: {
                status: { type: "string", enum: ["online", "idle", "dnd", "invisible"], description: "The new status. dnd is Do Not Disturb" }
            },
            required: ["status"],
            additionalProperties: false
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
        async run({ status }, ctx) {
            if (settings.store.confirmOther) {
                await confirmAction({ ctx, title: "Change status?", action: `change your status to ${status}`, confirmText: "Change" });
            }

            await StatusSetting.updateSetting(status);
            notifyWrite(ctx, `Changed your status to ${status}`);
            return { success: true, status };
        }
    })
];
