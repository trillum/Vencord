/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { showNotification } from "@api/Notifications";
import { ConfirmModal } from "@components/ConfirmModal";
import { Paragraph } from "@components/Paragraph";
import { classNameFactory } from "@utils/css";
import type { Channel } from "@vencord/discord-types";
import {
    ChannelStore, closeModal, GuildStore, NavigationRouter, openModal, PresenceStore, RelationshipStore, RestAPI,
    SnowflakeUtils, UserStore
} from "@webpack/common";

import type { ToolDefinition } from "./mcp/server";
import type { RequestContext } from "./mcp/types";
import { parseIds, settings } from "./settings";

export const cl = classNameFactory("vc-mcp-");

export type ToolCategory = "Messaging" | "Reading" | "Users" | "Servers" | "Account";

export interface DiscordTool<Args = any> extends ToolDefinition<Args> {
    category: ToolCategory;
    defaultEnabled: boolean;
}

/** Tools without readOnlyHint change something and are hidden in read-only mode */
export const isWriteTool = (tool: DiscordTool) => !tool.annotations?.readOnlyHint;

export const defineTool = <Args,>(tool: DiscordTool<Args>) => tool;

// The pattern also stops IDs from being abused to reach other API endpoints, e.g. "../../guilds/..."
export const snowflake = (description: string) => ({ type: "string", pattern: "^\\d{15,25}$", description }) as const;

export const clientName = (ctx: RequestContext) => ctx.client.title || ctx.client.name;

export const toIso = (id: string) => new Date(SnowflakeUtils.extractTimestamp(id)).toISOString();

export async function api<T = any>(method: "get" | "post" | "patch" | "put" | "del", url: string, data?: { body?: unknown; query?: Record<string, unknown>; }): Promise<T> {
    const query = data?.query && Object.fromEntries(Object.entries(data.query).filter(([, v]) => v != null));

    try {
        const res = await RestAPI[method]({ url, ...data, query, oldFormErrors: true } as any);
        return res.body;
    } catch (e: any) {
        const message = e?.body?.message ?? e?.message ?? "Unknown error";
        throw new Error(`Discord API error${e?.status ? ` ${e.status}` : ""}: ${message}`);
    }
}

// Access rules

export const isPrivate = (channel: Channel) => channel.isDM() || channel.isGroupDM();

export const isBlocked = (...ids: Array<string | null | undefined>) => {
    const blocked = parseIds(settings.store.blocklist);
    return ids.some(id => id && blocked.has(id));
};

const channelIds = (channel: Channel) => [channel.id, channel.guild_id, channel.parent_id, ...(channel.recipients ?? [])];

export function getChannel(id: string) {
    const channel = ChannelStore.getChannel(id);
    if (!channel || isBlocked(...channelIds(channel)))
        throw new Error(`Unknown channel ${id}. Use list_dms, open_dm or list_channels to find channel IDs`);
    return channel;
}

export function assertCanRead(channel: Channel) {
    if (isPrivate(channel) ? !settings.store.readDms : !settings.store.readGuilds)
        throw new Error(`The user does not allow agents to read ${isPrivate(channel) ? "DMs" : "server messages"}`);
}

export function getReadableChannel(id: string) {
    const channel = getChannel(id);
    assertCanRead(channel);
    return channel;
}

export function assertCanWriteDm(channel: Channel) {
    if (!isPrivate(channel))
        throw new Error("This is a server channel. Use send_guild_message for server channels");

    const { allowGroupDms, dmAllowlist, dmFriendsOnly } = settings.store;
    if (channel.isGroupDM() && !allowGroupDms)
        throw new Error("The user does not allow agents to message group DMs");

    const allowed = parseIds(dmAllowlist);
    if (allowed.size && !channel.recipients.every(id => allowed.has(id)))
        throw new Error("The user does not allow agents to message this person");

    if (dmFriendsOnly && !channel.recipients.every(id => RelationshipStore.isFriend(id)))
        throw new Error("The user only allows agents to message friends");
}

export function assertCanWriteGuild(channel: Channel) {
    if (isPrivate(channel))
        throw new Error("This is a DM channel. Use send_dm for DMs");

    const guilds = parseIds(settings.store.guildAllowlist);
    if (guilds.size && !guilds.has(channel.guild_id))
        throw new Error("The user does not allow agents to send messages in this server");

    const channels = parseIds(settings.store.channelAllowlist);
    if (channels.size && !channels.has(channel.id) && !channels.has(channel.parent_id))
        throw new Error("The user does not allow agents to send messages in this channel");
}

export function assertCanWrite(channel: Channel) {
    if (isPrivate(channel)) assertCanWriteDm(channel);
    else assertCanWriteGuild(channel);
}

// Message tracking. Lets wait_for_message return messages that arrived while the agent was busy

export const compareIds = (a: string, b: string) => BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0;

const seenIds = new Map<string, string>();
const sentIds = new Map<string, string>();

function markNewest(map: Map<string, string>, channelId: string, messageId: string) {
    const current = map.get(channelId);
    if (!current || compareIds(messageId, current) > 0) map.set(channelId, messageId);
}

export const markSeen = (channelId: string, messageId: string) => markNewest(seenIds, channelId, messageId);
export const markSent = (channelId: string, messageId: string) => markNewest(sentIds, channelId, messageId);

/** The newest message agents have seen in a channel, or else the newest one they sent */
export const getLastSeen = (channelId: string) => seenIds.get(channelId) ?? sentIds.get(channelId);

// Rate limit

const sentAt: number[] = [];

export function checkRateLimit() {
    const limit = settings.store.messagesPerMinute;
    if (!limit) return;

    const now = Date.now();
    while (sentAt.length && now - sentAt[0] > 60_000) sentAt.shift();

    if (sentAt.length >= limit) {
        const wait = Math.ceil((60_000 - (now - sentAt[0])) / 1000);
        throw new Error(`Rate limit reached: the user allows at most ${limit} messages per minute. Try again in ${wait} seconds`);
    }
}

export const recordSend = () => sentAt.push(Date.now());

// User feedback

export function describeChannel(channel: Channel) {
    if (channel.isDM()) {
        const user = UserStore.getUser(channel.getRecipientId()!);
        return user ? `@${user.username}` : "a DM";
    }
    if (channel.isGroupDM()) {
        return channel.name || channel.recipients.map(id => UserStore.getUser(id)?.username ?? id).join(", ");
    }
    return `#${channel.name} in ${GuildStore.getGuild(channel.guild_id)?.name ?? "a server"}`;
}

export const openChannel = (channel: Channel, messageId?: string) =>
    NavigationRouter.transitionTo(`/channels/${channel.guild_id ?? "@me"}/${channel.id}${messageId ? `/${messageId}` : ""}`);

interface ConfirmOptions {
    ctx: RequestContext;
    title: string;
    action: string;
    preview?: string;
    confirmText: string;
}

/** Asks the user to approve an action. Throws if they deny it or don't answer in time */
export async function confirmAction({ ctx, title, action, preview, confirmText }: ConfirmOptions) {
    const approved = await new Promise<boolean>(resolve => {
        const key = openModal(props => (
            <ConfirmModal
                {...props}
                title={title}
                variant="primary"
                confirmText={confirmText}
                cancelText="Deny"
                onConfirm={() => resolve(true)}
                onCancel={() => resolve(false)}
                onCloseCallback={() => resolve(false)}
            >
                <Paragraph>
                    <strong>{clientName(ctx)}</strong> wants to {action}
                </Paragraph>
                {preview != null && <div className={cl("preview")}>{preview}</div>}
            </ConfirmModal>
        ));

        setTimeout(() => {
            resolve(false);
            closeModal(key);
        }, settings.store.confirmTimeout * 1000);
    });

    if (!approved) throw new Error("The user denied this action");
}

export function notifyWrite(ctx: RequestContext, body: string, onClick?: () => void) {
    if (!settings.store.notifyOnWrite) return;

    showNotification({
        title: `Discord MCP · ${clientName(ctx)}`,
        body,
        onClick
    });
}

// Formatting for agents

export function formatUser(user: any) {
    if (!user) return null;
    return {
        id: user.id,
        username: user.username,
        display_name: user.global_name ?? user.globalName ?? undefined,
        bot: user.bot || undefined
    };
}

const ActivityTypes = ["playing", "streaming", "listening", "watching", "custom_status", "competing"];

export function getPresence(userId: string) {
    if (!settings.store.includePresence) return {};

    return {
        status: PresenceStore.getStatus(userId),
        activities: PresenceStore.getActivities(userId).map(a => ({
            type: ActivityTypes[a.type] ?? a.type,
            name: a.name,
            details: a.details || undefined,
            state: a.state || undefined,
            emoji: a.emoji?.name || undefined
        }))
    };
}

export function relationshipOf(userId: string) {
    if (RelationshipStore.isFriend(userId)) return "friend";
    if (RelationshipStore.isBlocked(userId)) return "blocked";

    switch (RelationshipStore.getRelationshipType(userId)) {
        case 3: return "incoming_friend_request";
        case 4: return "outgoing_friend_request";
        default: return "none";
    }
}

/** Formats a raw API message */
export function formatMessage(m: any) {
    const { includeAttachments, includeEmbeds } = settings.store;

    return {
        id: m.id,
        channel_id: m.channel_id,
        author: formatUser(m.author),
        content: m.content,
        timestamp: m.timestamp,
        edited_timestamp: m.edited_timestamp ?? undefined,
        // 0 is a normal message, 19 a reply
        type: m.type === 0 || m.type === 19 ? undefined : m.type,
        reply_to: m.message_reference?.message_id,
        forwarded: m.message_snapshots?.length
            ? m.message_snapshots.map((s: any) => ({ content: s.message?.content }))
            : undefined,
        attachments: includeAttachments && m.attachments?.length
            ? m.attachments.map((a: any) => ({ filename: a.filename, url: a.url, content_type: a.content_type, size: a.size }))
            : undefined,
        embeds: includeEmbeds && m.embeds?.length
            ? m.embeds.map((e: any) => ({
                title: e.title,
                description: e.description,
                url: e.url,
                author: e.author?.name,
                fields: e.fields?.map((f: any) => ({ name: f.name, value: f.value })),
                footer: e.footer?.text
            }))
            : undefined,
        stickers: m.sticker_items?.map((s: any) => s.name),
        reactions: m.reactions?.map((r: any) => ({
            emoji: r.emoji.id ? `${r.emoji.name}:${r.emoji.id}` : r.emoji.name,
            count: r.count,
            me: r.me || undefined
        }))
    };
}

/** Whether a raw API message may be shown to agents */
export const isVisibleMessage = (m: any) => !isBlocked(m.author?.id);
