/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ChannelStore, FluxDispatcher, GuildStore, TypingStore, UserStore } from "@webpack/common";

import { settings } from "./settings";
import {
    api, compareIds, defineTool, describeChannel, formatMessage, getLastSeen, getReadableChannel, isBlocked, isPrivate,
    isVisibleMessage, markSeen, snowflake
} from "./utils";

const MAX_FOLLOW_UP_MULTIPLIER = 3;
// Discord shows a typing indicator for 10 seconds after each typing event
const TYPING_DURATION_MS = 10_000;

interface ReadArgs {
    channel_id: string;
    limit?: number;
    before?: string;
    after?: string;
    around?: string;
}

interface SearchArgs {
    query?: string;
    guild_id?: string;
    channel_id?: string;
    author_id?: string;
    limit?: number;
    offset?: number;
}

interface WaitArgs {
    channel_id?: string;
    user_id?: string;
    dms_only?: boolean;
    timeout_seconds?: number;
}

/** Messages in a channel that arrived after the newest one agents have seen, oldest first */
async function fetchUnseen(channelId: string): Promise<any[]> {
    const since = getLastSeen(channelId);
    if (!since) return [];

    const messages: any[] = await api("get", `/channels/${channelId}/messages`, { query: { after: since, limit: 50 } }).catch(() => []);
    return messages.sort((a, b) => compareIds(a.id, b.id));
}

function canRead(channelId: string) {
    try {
        getReadableChannel(channelId);
        return true;
    } catch {
        return false;
    }
}

export const readingTools = [
    defineTool<ReadArgs>({
        name: "read_messages",
        title: "Read messages",
        category: "Reading",
        defaultEnabled: true,
        description: "Read messages in a DM or server channel, oldest first. Without before/after/around this returns the most recent messages",
        inputSchema: {
            type: "object",
            properties: {
                channel_id: snowflake("ID of the channel"),
                limit: { type: "integer", minimum: 1, maximum: 100, description: "How many messages to fetch. Defaults to 25, may be capped by the user" },
                before: snowflake("Only fetch messages before this message ID"),
                after: snowflake("Only fetch messages after this message ID"),
                around: snowflake("Fetch messages around this message ID")
            },
            required: ["channel_id"],
            additionalProperties: false
        },
        annotations: { readOnlyHint: true, openWorldHint: true },
        async run({ channel_id, limit = 25, before, after, around }) {
            const channel = getReadableChannel(channel_id);

            const messages: any[] = await api("get", `/channels/${channel.id}/messages`, {
                query: { limit: Math.min(limit, settings.store.maxMessagesPerRead), before, after, around }
            });

            messages.sort((a, b) => compareIds(a.id, b.id));
            if (messages.length) markSeen(channel.id, messages[messages.length - 1].id);

            return {
                channel: describeChannel(channel),
                messages: messages.filter(isVisibleMessage).map(formatMessage)
            };
        }
    }),
    defineTool<SearchArgs>({
        name: "search_messages",
        title: "Search messages",
        category: "Reading",
        defaultEnabled: true,
        description: "Search messages in a server or a single channel using Discord search. Provide guild_id to search a whole server or channel_id to search one channel or DM",
        inputSchema: {
            type: "object",
            properties: {
                query: { type: "string", description: "Text to search for" },
                guild_id: snowflake("ID of the server to search"),
                channel_id: snowflake("ID of the channel or DM to search"),
                author_id: snowflake("Only find messages sent by this user"),
                limit: { type: "integer", minimum: 1, maximum: 25, description: "Maximum results, defaults to 25" },
                offset: { type: "integer", minimum: 0, maximum: 9975, description: "Skip this many results, for pagination" }
            },
            additionalProperties: false
        },
        annotations: { readOnlyHint: true, openWorldHint: true },
        async run({ query, guild_id, channel_id, author_id, limit = 25, offset }) {
            const params: Record<string, unknown> = { content: query, author_id, limit, offset };
            let url: string;

            if (channel_id) {
                const channel = getReadableChannel(channel_id);
                if (isPrivate(channel)) {
                    url = `/channels/${channel.id}/messages/search`;
                } else {
                    url = `/guilds/${channel.guild_id}/messages/search`;
                    params.channel_id = channel.id;
                }
            } else if (guild_id) {
                if (!GuildStore.getGuild(guild_id) || isBlocked(guild_id))
                    throw new Error(`Unknown server ${guild_id}`);
                if (!settings.store.readGuilds)
                    throw new Error("The user does not allow agents to read server messages");
                url = `/guilds/${guild_id}/messages/search`;
            } else {
                throw new Error("Provide either guild_id or channel_id");
            }

            const res = await api("get", url, { query: params });
            if (!res?.messages)
                throw new Error("Discord is still indexing these messages. Try again in a few seconds");

            // Each result is an array with the matching message
            const messages = res.messages
                .map((hit: any) => Array.isArray(hit) ? hit[0] : hit)
                .filter((m: any) => isVisibleMessage(m) && !isBlocked(m.channel_id) && (!guild_id || canRead(m.channel_id)));

            return {
                total_results: res.total_results,
                messages: messages.map(formatMessage)
            };
        }
    }),
    defineTool<WaitArgs>({
        name: "wait_for_message",
        title: "Wait for message",
        category: "Reading",
        defaultEnabled: true,
        description: "Wait until someone sends a new message, then return it along with any follow-up messages they send right after, since people often split one thought over several messages. With channel_id, messages that arrived since you last read or waited on that channel are returned right away, so nothing is missed between calls. By default this waits for any DM",
        inputSchema: {
            type: "object",
            properties: {
                channel_id: snowflake("Only wait for messages in this channel"),
                user_id: snowflake("Only wait for messages from this user"),
                dms_only: { type: "boolean", description: "Ignore server messages when no channel_id is given. Defaults to true" },
                timeout_seconds: { type: "integer", minimum: 1, maximum: 3600, description: "How long to wait for the first message. Defaults to 60, may be capped by the user" }
            },
            additionalProperties: false
        },
        annotations: { readOnlyHint: true, openWorldHint: true },
        async run({ channel_id, user_id, dms_only = true, timeout_seconds = 60 }) {
            const timeout = Math.min(timeout_seconds, settings.store.maxWaitSeconds);
            const followUpMs = settings.store.followUpSeconds * 1000;
            const myId = UserStore.getCurrentUser().id;

            let channel = channel_id ? getReadableChannel(channel_id) : undefined;
            // Oldest first, with the local time each message arrived
            const collected: Array<{ message: any; receivedAt: number; }> = [];
            let timer: ReturnType<typeof setTimeout>;
            let finished = false;
            let resolve!: (result: unknown) => void;
            const result = new Promise(r => resolve = r);

            function accepts(message: any) {
                if (message.author?.id === myId || !isVisibleMessage(message)) return false;

                // After the first message, only collect follow-ups from the same person in the same channel
                const first = collected[0]?.message;
                if (first) return message.channel_id === first.channel_id && message.author.id === first.author.id;

                if (channel_id && message.channel_id !== channel_id) return false;
                if (user_id && message.author.id !== user_id) return false;

                const c = ChannelStore.getChannel(message.channel_id);
                if (!c || !channel_id && dms_only && !isPrivate(c) || !canRead(c.id)) return false;

                channel = c;
                return true;
            }

            function add(message: any, receivedAt: number) {
                if (finished || collected.some(c => c.message.id === message.id) || !accepts(message)) return false;

                collected.push({ message, receivedAt });
                collected.sort((a, b) => compareIds(a.message.id, b.message.id));
                return true;
            }

            // Every follow-up makes the wait longer, up to MAX_FOLLOW_UP_MULTIPLIER times, and it lasts as long as they're typing
            function scheduleFinish(typing: boolean) {
                if (finished) return;
                clearTimeout(timer);
                if (!followUpMs) return finish();

                const last = collected[collected.length - 1];
                const followUpWindow = followUpMs * Math.min(collected.length, MAX_FOLLOW_UP_MULTIPLIER);
                timer = setTimeout(finish, Math.max(followUpWindow - (Date.now() - last.receivedAt), typing ? TYPING_DURATION_MS : 0));
            }

            function onMessage({ message, optimistic }: any) {
                if (!optimistic && add(message, Date.now())) scheduleFinish(false);
            }

            function onTyping({ channelId, userId }: any) {
                const first = collected[0]?.message;
                if (first && channelId === first.channel_id && userId === first.author.id) scheduleFinish(true);
            }

            function finish() {
                if (finished) return;
                finished = true;
                clearTimeout(timer);
                FluxDispatcher.unsubscribe("MESSAGE_CREATE", onMessage);
                FluxDispatcher.unsubscribe("TYPING_START", onTyping);

                if (!collected.length) return resolve({ timed_out: true, waited_seconds: timeout });

                markSeen(channel!.id, collected[collected.length - 1].message.id);
                resolve({ channel: describeChannel(channel!), messages: collected.map(c => formatMessage(c.message)) });
            }

            // Subscribe before catching up, so messages sent in the meantime aren't missed
            FluxDispatcher.subscribe("MESSAGE_CREATE", onMessage);
            FluxDispatcher.subscribe("TYPING_START", onTyping);
            timer = setTimeout(finish, timeout * 1000);

            if (channel) {
                const unseen = await fetchUnseen(channel.id);
                const added = unseen.filter(m => add(m, Date.parse(m.timestamp)));
                if (added.length) {
                    const { author } = collected[collected.length - 1].message;
                    scheduleFinish(TypingStore.isTyping(channel.id, author.id));
                }
            }

            return result;
        }
    })
];
