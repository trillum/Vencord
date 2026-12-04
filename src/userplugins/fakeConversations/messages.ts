/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import {
    ChannelStore,
    FluxDispatcher,
    MessageStore,
    SelectedChannelStore,
    UserStore,
    WindowStore,
} from "@webpack/common";

import {
    compareSnowflakes,
    createMessageRecord,
    emojiKey,
    getMyId,
    logger,
    makeSnowflake,
    playDiscordSound,
    randomBetween,
    ReadStateStore,
    ReferencedMessageStore,
    toRawAuthor,
    unwrapAll,
    wrapMethod,
} from "./discord";
import { settings } from "./settings";
import {
    commit,
    data,
    ensureOverride,
    fakesVisible,
    getFakeMessage,
    getFakeMessagesForChannel,
    getOverride,
    isDetached,
    onChange,
    version,
} from "./state";
import {
    FakeAttachment,
    FakeEmbed,
    FakeEmoji,
    FakeMessage,
    FakeReaction,
    MessageOverride,
    RawAuthor,
} from "./types";

const unwraps: (() => void)[] = [];

// Message types
const DEFAULT = 0;
const CALL = 3;
const REPLY = 19;

const MENTION_RE = /<@!?(\d{15,21})>/g;
const ROLE_MENTION_RE = /<@&(\d{15,21})>/g;

const extractIds = (re: RegExp, text: string) => Array.from(text.matchAll(re), m => m[1]);
const iso = (ms: number) => new Date(ms).toISOString();

function resolveAuthor(fake: FakeMessage): RawAuthor {
    const user = UserStore.getUser(fake.authorId);
    if (user) return toRawAuthor(user);
    return (
        fake.author ?? { id: fake.authorId, username: "unknown", discriminator: "0", avatar: null }
    );
}

function toRawEmbed(embed: FakeEmbed) {
    const media = (url: string | undefined, width: number, height: number) =>
        url ? { url, proxy_url: url, width, height } : undefined;

    return {
        type: "rich",
        title: embed.title || undefined,
        description: embed.description || undefined,
        url: embed.url || undefined,
        color: embed.color,
        timestamp: embed.timestamp ? iso(embed.timestamp) : undefined,
        author: embed.authorName
            ? {
                  name: embed.authorName,
                  url: embed.authorUrl,
                  icon_url: embed.authorIcon,
                  proxy_icon_url: embed.authorIcon,
              }
            : undefined,
        footer: embed.footerText
            ? {
                  text: embed.footerText,
                  icon_url: embed.footerIcon,
                  proxy_icon_url: embed.footerIcon,
              }
            : undefined,
        provider: embed.providerName ? { name: embed.providerName } : undefined,
        thumbnail: media(embed.thumbnail, 80, 80),
        image: media(embed.image, 400, 225),
        fields: embed.fields?.filter(f => f.name || f.value) ?? [],
    };
}

const toRawAttachment = (attachment: FakeAttachment, i: number) => ({
    id: String(i + 1),
    filename: attachment.filename,
    size: attachment.size ?? 0,
    url: attachment.url,
    proxy_url: attachment.url,
    width: attachment.width,
    height: attachment.height,
    content_type: attachment.contentType,
});

const toRawReaction = (reaction: FakeReaction) => ({
    emoji: reaction.emoji,
    count: reaction.count,
    me: reaction.me,
    me_burst: false,
    burst_count: 0,
    count_details: { burst: 0, normal: reaction.count },
    burst_colors: [],
});

export function buildRawMessage(fake: FakeMessage) {
    const channel = ChannelStore.getChannel(fake.channelId);
    const raw: Record<string, any> = {
        id: fake.id,
        channel_id: fake.channelId,
        guild_id: channel?.guild_id ?? undefined,
        author: resolveAuthor(fake),
        content: fake.content,
        timestamp: iso(fake.timestamp),
        edited_timestamp: fake.editedTimestamp ? iso(fake.editedTimestamp) : null,
        type: fake.call ? CALL : fake.replyTo ? REPLY : DEFAULT,
        flags: 0,
        tts: false,
        pinned: Boolean(fake.pinned),
        mention_everyone: /@(everyone|here)\b/.test(fake.content),
        mentions: extractIds(MENTION_RE, fake.content).map(id => ({ id })),
        mention_roles: extractIds(ROLE_MENTION_RE, fake.content),
        embeds: fake.embeds?.map(toRawEmbed) ?? [],
        attachments: fake.attachments?.map(toRawAttachment) ?? [],
        reactions: fake.reactions?.filter(r => r.count > 0).map(toRawReaction) ?? [],
        components: [],
        sticker_items: [],
    };

    if (fake.replyTo && !fake.call) {
        raw.message_reference = {
            type: 0,
            channel_id: fake.channelId,
            message_id: fake.replyTo,
            guild_id: raw.guild_id,
        };
    }

    if (fake.call) {
        const myId = getMyId();
        raw.content = "";
        raw.call = {
            participants: fake.call.missed ? [fake.authorId] : [...new Set([fake.authorId, myId])],
            ended_timestamp: fake.call.ongoing
                ? null
                : iso(fake.timestamp + fake.call.durationSeconds * 1000),
        };
    }

    return raw;
}

const recordCache = new Map<string, { version: number; record: any }>();

export function getFakeRecord(fake: FakeMessage) {
    const cached = recordCache.get(fake.id);
    if (cached?.version === version) return cached.record;

    try {
        const record = createMessageRecord(buildRawMessage(fake));
        record._fakeConversations = true;
        recordCache.set(fake.id, { version, record });
        return record;
    } catch (e) {
        logger.error("Failed to build fake message", fake, e);
        return null;
    }
}

function applyReactionOverrides(
    reactions: any[],
    overrides: NonNullable<MessageOverride["reactions"]>,
) {
    const result = reactions.map(r => ({ ...r }));

    for (const [key, change] of Object.entries(overrides)) {
        let reaction = result.find(r => emojiKey(r.emoji) === key);
        if (!reaction) {
            reaction = {
                emoji: change.emoji,
                count: 0,
                me: false,
                me_burst: false,
                burst_count: 0,
                count_details: { burst: 0, normal: 0 },
                burst_colors: [],
            };
            result.push(reaction);
        }

        reaction.count = Math.max(0, reaction.count + change.delta);
        reaction.count_details = { ...reaction.count_details, normal: reaction.count };
        if (change.me != null) reaction.me = change.me;
    }

    return result.filter(r => r.count > 0 || r.burst_count > 0);
}

const overrideCache = new WeakMap<object, { version: number; record: any }>();

function applyOverride(message: any, override: MessageOverride) {
    const cached = overrideCache.get(message);
    if (cached?.version === version) return cached.record;

    const changes: Record<string, any> = {};
    if (override.content != null) changes.content = override.content;
    if (override.editedTimestamp) changes.editedTimestamp = new Date(override.editedTimestamp);
    if (override.reactions)
        changes.reactions = applyReactionOverrides(message.reactions ?? [], override.reactions);

    const record =
        typeof message.merge === "function"
            ? message.merge(changes)
            : Object.assign(Object.create(Object.getPrototypeOf(message)), message, changes);
    overrideCache.set(message, { version, record });
    return record;
}

/** The messages of a channel as they should currently appear, real and fake merged */
function mergeChannel(channelId: string, realMessages: any[]) {
    const overrides = data.overrides[channelId];
    const detached =
        isDetached(channelId) && settings.store.hideRealAfterDetach
            ? data.detached[channelId]
            : null;
    const myId = getMyId();

    const result: any[] = [];
    for (const message of realMessages) {
        if (!message) continue;

        if (detached && message.author?.id !== myId && +message.timestamp > detached.detachedAt)
            continue;

        const override = overrides?.[message.id];
        if (override?.deleted) continue;
        result.push(override ? applyOverride(message, override) : message);
    }

    const fakes = getFakeMessagesForChannel(channelId);
    if (!fakes.length) return result;

    for (const fake of fakes) {
        const record = getFakeRecord(fake);
        if (record) result.push(record);
    }

    return result.sort((a, b) => compareSnowflakes(a.id, b.id));
}

const hasChanges = (channelId: string) =>
    getFakeMessagesForChannel(channelId).length > 0 ||
    data.overrides[channelId] != null ||
    data.detached[channelId] != null;

const proxyCache = new WeakMap<object, { version: number; proxy: any }>();

function wrapCollection(collection: any) {
    const channelId = collection?.channelId;
    if (!channelId || !fakesVisible() || !hasChanges(channelId)) return collection;

    const cached = proxyCache.get(collection);
    if (cached?.version === version) return cached.proxy;

    let array: any[] | null = null;
    let map: Record<string, any> | null = null;
    const getArray = () => (array ??= mergeChannel(channelId, collection._array ?? []));
    const getMap = () => (map ??= Object.fromEntries(getArray().map(m => [m.id, m])));

    // Only the backing fields are swapped. ChannelMessages' own methods read them through `this`, so they all see the merged list
    const proxy = new Proxy(collection, {
        get(target, prop, receiver) {
            if (prop === "_array") return getArray();
            if (prop === "_map") return getMap();
            return Reflect.get(target, prop, receiver);
        },
    });

    proxyCache.set(collection, { version, proxy });
    return proxy;
}

export function getChannelMessages(channelId: string): any[] {
    return (MessageStore.getMessages(channelId) as any)?.toArray?.() ?? [];
}

export function findMessage(channelId: string, messageId: string) {
    return MessageStore.getMessage(channelId, messageId);
}

// --- mutations ---------------------------------------------------------------

export interface FakeMessageInput {
    channelId: string;
    authorId: string;
    author?: RawAuthor;
    content: string;
    timestamp?: number;
    replyTo?: string;
    embeds?: FakeEmbed[];
    reactions?: FakeReaction[];
    attachments?: FakeAttachment[];
    call?: FakeMessage["call"];
}

export function addFakeMessage(input: FakeMessageInput) {
    const timestamp = input.timestamp ?? Date.now();
    const user = UserStore.getUser(input.authorId);
    const message: FakeMessage = {
        id: makeSnowflake(timestamp),
        channelId: input.channelId,
        authorId: input.authorId,
        author: input.author ?? (user ? toRawAuthor(user) : undefined),
        content: input.content,
        timestamp,
        replyTo: input.replyTo || undefined,
        embeds: input.embeds?.length ? input.embeds : undefined,
        reactions: input.reactions?.length ? input.reactions : undefined,
        attachments: input.attachments?.length ? input.attachments : undefined,
        call: input.call,
    };

    const isIncoming = message.authorId !== getMyId() && !message.call;
    if (isIncoming && timestamp >= Date.now() - 5000 && !isChannelInView(message.channelId)) {
        message.unread = true;
    }

    data.messages.push(message);
    commit();

    if (isIncoming && Math.abs(timestamp - Date.now()) < 5000) notifyIncoming(message);
    return message;
}

export function updateFakeMessage(id: string, changes: Partial<FakeMessage>) {
    const message = getFakeMessage(id);
    if (!message) return null;

    const retimed =
        changes.timestamp != null && Math.abs(changes.timestamp - message.timestamp) >= 1000;
    Object.assign(message, changes);

    // Messages are ordered by ID, so a message moved in time needs a new one
    if (retimed) {
        const newId = makeSnowflake(message.timestamp);
        for (const other of data.messages) if (other.replyTo === id) other.replyTo = newId;
        message.id = newId;
    }

    commit();
    return message;
}

export function removeFakeMessage(id: string) {
    const index = data.messages.findIndex(m => m.id === id);
    if (index === -1) return false;
    data.messages.splice(index, 1);
    commit();
    return true;
}

export function clearChannel(channelId: string) {
    data.messages = data.messages.filter(m => m.channelId !== channelId);
    delete data.overrides[channelId];
    commit();
}

/** Edits a fake message, or locally edits a real one */
export function editMessageLocally(channelId: string, messageId: string, content: string) {
    if (getFakeMessage(messageId)) {
        updateFakeMessage(messageId, { content, editedTimestamp: Date.now() });
        return;
    }

    const override = ensureOverride(channelId, messageId);
    override.content = content;
    override.editedTimestamp = Date.now();
    commit();
}

/** Removes a fake message, or locally hides a real one */
export function deleteMessageLocally(channelId: string, messageId: string) {
    if (removeFakeMessage(messageId)) return;
    ensureOverride(channelId, messageId).deleted = true;
    commit();
}

export function restoreRealMessage(channelId: string, messageId: string) {
    if (!data.overrides[channelId]?.[messageId]) return;
    delete data.overrides[channelId][messageId];
    if (!Object.keys(data.overrides[channelId]).length) delete data.overrides[channelId];
    commit();
}

/**
 * Adds or removes a reaction on any message.
 * byMe toggles your own reaction, otherwise it changes how many other people reacted
 */
export function setReaction(
    channelId: string,
    messageId: string,
    emoji: FakeEmoji,
    change: { byMe?: boolean; add: boolean; amount?: number },
) {
    const amount = Math.max(1, change.amount ?? 1);
    const key = emojiKey(emoji);
    const fake = getFakeMessage(messageId);

    if (fake) {
        const reactions = (fake.reactions ??= []);
        let reaction = reactions.find(r => emojiKey(r.emoji) === key);
        if (!reaction) {
            if (!change.add) return;
            reaction = { emoji, count: 0, me: false };
            reactions.push(reaction);
        }

        if (change.byMe) {
            if (reaction.me === change.add) return;
            reaction.me = change.add;
            reaction.count += change.add ? 1 : -1;
        } else {
            reaction.count += change.add ? amount : -amount;
        }

        reaction.count = Math.max(0, reaction.count);
        fake.reactions = reactions.filter(r => r.count > 0);
        commit();
        return;
    }

    const real = MessageStore.getMessage(channelId, messageId);
    const realReaction = real?.reactions?.find((r: any) => emojiKey(r.emoji) === key);
    const override = ensureOverride(channelId, messageId);
    const reactions = (override.reactions ??= {});
    const current = reactions[key] ?? { emoji, delta: 0 };

    if (change.byMe) {
        const realMe = Boolean(realReaction?.me);
        const currentMe = current.me ?? realMe;
        if (currentMe === change.add) return;

        current.me = change.add;
        current.delta += change.add ? 1 : -1;
        if (current.me === realMe) delete current.me;
    } else {
        current.delta += change.add ? amount : -amount;
    }

    if (current.delta === 0 && current.me == null) delete reactions[key];
    else reactions[key] = current;

    if (!Object.keys(reactions).length) delete override.reactions;
    commit();
}

// --- incoming realism ----------------------------------------------------------

const typingTimers = new Set<ReturnType<typeof setTimeout>>();
const typingQueues = new Map<string, Promise<unknown>>();
// Discord hides a typing indicator after about 10 seconds unless it's repeated
const TYPING_REFRESH_MS = 8000;

export function typingDurationFor(content: string) {
    const { typingCharsPerSecond, typingMinSeconds, typingMaxSeconds } = settings.store;
    const seconds = content.length / Math.max(0.1, typingCharsPerSecond) + randomBetween(0, 1.2);
    return Math.min(Math.max(seconds, typingMinSeconds), typingMaxSeconds) * 1000;
}

export function startFakeTyping(channelId: string, userId: string) {
    FluxDispatcher.dispatch({ type: "TYPING_START", channelId, userId });
}

export function stopFakeTyping(channelId: string, userId: string) {
    FluxDispatcher.dispatch({ type: "TYPING_STOP", channelId, userId });
}

function typeThenAdd(input: FakeMessageInput) {
    const { channelId, authorId } = input;
    startFakeTyping(channelId, authorId);
    const refresh = setInterval(() => startFakeTyping(channelId, authorId), TYPING_REFRESH_MS);

    return new Promise<FakeMessage>(resolve => {
        const timer = setTimeout(() => {
            typingTimers.delete(timer);
            clearInterval(refresh);
            stopFakeTyping(channelId, authorId);
            resolve(addFakeMessage({ ...input, timestamp: Date.now() }));
        }, typingDurationFor(input.content));
        typingTimers.add(timer);
        typingTimers.add(refresh);
    });
}

/** Shows the other person typing for a realistic amount of time, then adds the message. Messages from the same person arrive in order */
export function sendAsOther(input: FakeMessageInput, options: { typing?: boolean } = {}) {
    const typing = options.typing ?? settings.store.simulateTyping;
    if (!typing || input.call) return Promise.resolve(addFakeMessage(input));

    const key = `${input.channelId}:${input.authorId}`;
    const next = (typingQueues.get(key) ?? Promise.resolve()).then(() => typeThenAdd(input));
    typingQueues.set(key, next);
    void next.finally(() => {
        if (typingQueues.get(key) === next) typingQueues.delete(key);
    });
    return next;
}

function isChannelInView(channelId: string) {
    return SelectedChannelStore.getChannelId() === channelId && WindowStore.isFocused();
}

function notifyIncoming(message: FakeMessage) {
    if (!fakesVisible() || !settings.store.incomingSound) return;
    if (isChannelInView(message.channelId)) return;

    try {
        playDiscordSound("message1", settings.store.incomingVolume / 100);
    } catch (e) {
        logger.error("Failed to play message sound", e);
    }
}

export function getUnreadCount(channelId: string) {
    if (!fakesVisible() || !settings.store.unreadBadges) return 0;
    let count = 0;
    for (const message of data.messages) {
        if (message.unread && message.channelId === channelId) count++;
    }
    return count;
}

function getUnreadChannelIds() {
    if (!fakesVisible() || !settings.store.unreadBadges) return [];
    return [...new Set(data.messages.filter(m => m.unread).map(m => m.channelId))];
}

export function markChannelRead(channelId: string | null | undefined) {
    if (!channelId) return;
    let changed = false;
    for (const message of data.messages) {
        if (message.unread && message.channelId === channelId) {
            delete message.unread;
            changed = true;
        }
    }
    if (changed) commit();
}

// --- store wrapping ------------------------------------------------------------

function emitStores() {
    try {
        MessageStore.emitChange();
        ReferencedMessageStore.emitChange();
        ReadStateStore.emitChange();
    } catch (e) {
        logger.error("Failed to refresh stores", e);
    }
}

export function startMessages() {
    const store = MessageStore as any;

    unwraps.push(
        wrapMethod(
            store,
            "getMessages",
            original =>
                function (this: any, channelId: string) {
                    return wrapCollection(original.call(this, channelId));
                },
        ),
        wrapMethod(
            store,
            "getMessage",
            original =>
                function (this: any, channelId: string, messageId: string) {
                    if (fakesVisible() && hasChanges(channelId)) {
                        const merged = (store.getMessages(channelId) as any)?._map?.[messageId];
                        if (merged) return merged;

                        const fake = getFakeMessage(messageId);
                        if (fake?.channelId === channelId) return getFakeRecord(fake);
                        if (getOverride(channelId, messageId)?.deleted) return undefined;
                    }
                    return original.call(this, channelId, messageId);
                },
        ),
        wrapMethod(
            ReferencedMessageStore,
            "getMessageByReference",
            original =>
                function (this: any, reference: any) {
                    const result = original.call(this, reference);
                    if (!reference?.message_id || !fakesVisible()) return result;

                    const fake = getFakeMessage(reference.message_id);
                    if (fake) return { state: 0, message: getFakeRecord(fake) };

                    if (result?.state !== 0 && hasChanges(reference.channel_id)) {
                        const message = MessageStore.getMessage(
                            reference.channel_id,
                            reference.message_id,
                        );
                        if (message) return { state: 0, message };
                    }

                    if (result?.state === 0 && result.message) {
                        const override = getOverride(reference.channel_id, reference.message_id);
                        if (override?.deleted) return { state: 2 };
                        if (override)
                            return { ...result, message: applyOverride(result.message, override) };
                    }

                    return result;
                },
        ),
        wrapMethod(
            ReadStateStore,
            "getMentionCount",
            original =>
                function (this: any, channelId: string, ...rest: any[]) {
                    return original.call(this, channelId, ...rest) + getUnreadCount(channelId);
                },
        ),
        wrapMethod(
            ReadStateStore,
            "hasUnread",
            original =>
                function (this: any, channelId: string, ...rest: any[]) {
                    return original.call(this, channelId, ...rest) || getUnreadCount(channelId) > 0;
                },
        ),
        wrapMethod(
            ReadStateStore,
            "hasUnreadOrMentions",
            original =>
                function (this: any, channelId: string, ...rest: any[]) {
                    return original.call(this, channelId, ...rest) || getUnreadCount(channelId) > 0;
                },
        ),
        wrapMethod(
            ReadStateStore,
            "getMentionChannelIds",
            original =>
                function (this: any, ...args: any[]) {
                    const result = original.apply(this, args);
                    const extra = getUnreadChannelIds();
                    if (!extra.length) return result;
                    if (Array.isArray(result)) return [...new Set([...result, ...extra])];
                    if (result instanceof Set) return new Set([...result, ...extra]);
                    return result;
                },
        ),
    );

    unwraps.push(onChange(emitStores));

    const onSelect = ({ channelId }: { channelId?: string }) => {
        if (WindowStore.isFocused()) markChannelRead(channelId);
    };
    const onFocus = ({ focused }: { focused: boolean }) => {
        if (focused) markChannelRead(SelectedChannelStore.getChannelId());
    };
    FluxDispatcher.subscribe("CHANNEL_SELECT", onSelect);
    FluxDispatcher.subscribe("WINDOW_FOCUS", onFocus);
    unwraps.push(
        () => FluxDispatcher.unsubscribe("CHANNEL_SELECT", onSelect),
        () => FluxDispatcher.unsubscribe("WINDOW_FOCUS", onFocus),
    );

    emitStores();
}

export function stopMessages() {
    for (const timer of typingTimers) clearTimeout(timer);
    typingTimers.clear();
    typingQueues.clear();
    unwrapAll(unwraps);
    recordCache.clear();
    emitStores();
}
