/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { PluginNative } from "@utils/types";
import {
    ChannelStore,
    MessageStore,
    PresenceStore,
    PrivateChannelSortStore,
    UserStore,
} from "@webpack/common";

import {
    getCallAudioInfo,
    isCallAudioPlaying,
    removeCallAudio,
    setCallAudio,
} from "./callAudio";
import {
    acceptIncoming,
    answerOutgoing,
    declineOutgoing,
    endCall,
    getActiveCall,
    playClip,
    startIncomingCall,
    startOutgoingCall,
    stopClip,
} from "./calls";
import {
    formatEmoji,
    getAvatarUrl,
    getConversationName,
    getDisplayName,
    getDmRecipientId,
    getMyId,
    logger,
    MessageActions,
    parseEmoji,
    resolveUser,
} from "./discord";
import { onFakeModeChange, setFakeMode } from "./fakeMode";
import { removeFakeRelationship, setFakeRelationship } from "./friends";
import {
    addFakeMessage,
    clearChannel,
    deleteMessageLocally,
    editMessageLocally,
    getUnreadCount,
    sendAsOther,
    setReaction,
    startFakeTyping,
    stopFakeTyping,
} from "./messages";
import { setFakePresence } from "./presence";
import { settings } from "./settings";
import { data, isFakeMode, notifyChange, onChange, setDetached, version } from "./state";
import { FakeEmbed, FakeRelationshipType, FakeStatus } from "./types";

const Native = VencordNative.pluginHelpers.FakeConversations as
    | PluginNative<typeof import("./native")>
    | undefined;

export const isAdminSupported = () => Native != null;

export interface AdminStatus {
    running: boolean;
    urls: string[];
    error?: string;
}

let status: AdminStatus = { running: false, urls: [] };
const statusListeners = new Set<(status: AdminStatus) => void>();

export const getAdminStatus = () => status;
export function onAdminStatus(listener: (status: AdminStatus) => void) {
    statusListeners.add(listener);
    return () => void statusListeners.delete(listener);
}

function setStatus(next: AdminStatus) {
    status = next;
    for (const listener of statusListeners) listener(status);
}

export function ensureAdminToken() {
    if (settings.store.adminToken) return settings.store.adminToken;

    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    const token = Array.from(bytes, b => alphabet[b % alphabet.length]).join("");
    settings.store.adminToken = token;
    return token;
}

export function regenerateAdminToken() {
    settings.store.adminToken = "";
    ensureAdminToken();
    return syncAdminServer();
}

/** Starts or stops the server so it runs exactly while Fake Mode is on and the panel is enabled */
export async function syncAdminServer() {
    if (!Native) return status;

    const shouldRun = isFakeMode() && settings.store.adminEnabled;
    try {
        if (shouldRun) {
            setStatus(
                await Native.startServer({
                    host: settings.store.adminHost,
                    port: settings.store.adminPort,
                    token: ensureAdminToken(),
                }),
            );
        } else if (status.running) {
            setStatus(await Native.stopServer());
        }
    } catch (e) {
        logger.error("Failed to update admin panel server", e);
        setStatus({ running: false, urls: [], error: String(e) });
    }
    return status;
}

// --- API used by the panel -------------------------------------------------------

const CUSTOM_STATUS = 4;

function describeUser(userId: string) {
    const custom = PresenceStore.findActivity(userId, a => a.type === CUSTOM_STATUS);
    const fake = data.presences[userId];
    return {
        id: userId,
        name: getDisplayName(userId),
        avatar: getAvatarUrl(userId, undefined, 64),
        status: PresenceStore.getStatus(userId),
        customStatus: custom
            ? [custom.emoji && formatEmoji(custom.emoji as any), custom.state]
                  .filter(Boolean)
                  .join(" ")
            : null,
        fakeStatus: fake
            ? {
                  status: fake.status ?? null,
                  customText: fake.customStatus?.text ?? null,
                  customEmoji: fake.customStatus?.emoji
                      ? formatEmoji(fake.customStatus.emoji)
                      : null,
              }
            : null,
    };
}

function describeConversation(channelId: string) {
    const channel = ChannelStore.getChannel(channelId);
    if (!channel) return null;

    const recipientId = getDmRecipientId(channelId);

    return {
        channelId,
        name: getConversationName(channelId),
        avatar: recipientId ? getAvatarUrl(recipientId, undefined, 64) : null,
        recipientId,
        recipient: recipientId ? describeUser(recipientId) : null,
        detached: data.detached[channelId] != null,
        unread: getUnreadCount(channelId),
    };
}

function getState() {
    const detached = Object.keys(data.detached);
    const recent: string[] = (PrivateChannelSortStore as any).getPrivateChannelIds?.() ?? [];
    const ids = [...new Set([...detached, ...recent.slice(0, 40)])];
    const active = getActiveCall();

    return {
        fakeMode: isFakeMode(),
        version,
        me: describeUser(getMyId()),
        call: active && {
            ...active,
            joined: active.otherJoined && active.connectedAt != null,
            other: describeUser(active.otherId),
        },
        audio: {
            file: getCallAudioInfo(),
            playing: isCallAudioPlaying(),
            enabled: settings.store.callAudioEnabled,
            delay: settings.store.callAudioDelay,
            volume: settings.store.callAudioVolume,
        },
        conversations: ids.map(describeConversation).filter(Boolean),
        relationships: Object.values(data.relationships).map(r => ({
            ...describeUser(r.userId),
            type: r.type,
            since: r.since,
        })),
        statuses: Object.keys(data.presences).map(describeUser),
    };
}

function describeMessage(message: any) {
    const authorId = message.author?.id;
    const reference = message.messageReference?.message_id;
    const replied = reference ? MessageStore.getMessage(message.channel_id, reference) : null;

    return {
        id: message.id,
        authorId,
        authorName: authorId ? getDisplayName(authorId) : "Unknown",
        avatar: authorId ? getAvatarUrl(authorId, undefined, 64) : null,
        mine: authorId === getMyId(),
        content: message.content ?? "",
        timestamp: +message.timestamp,
        edited: message.editedTimestamp != null,
        fake: Boolean(message._fakeConversations),
        type: message.type,
        replyTo: reference
            ? {
                  id: reference,
                  authorName: replied?.author ? getDisplayName(replied.author.id) : null,
                  content: replied?.content?.slice(0, 120) ?? null,
              }
            : null,
        reactions: (message.reactions ?? []).map((r: any) => ({
            emoji: r.emoji.id ? `:${r.emoji.name}:` : r.emoji.name,
            emojiUrl: r.emoji.id
                ? `https://cdn.discordapp.com/emojis/${r.emoji.id}.${r.emoji.animated ? "gif" : "webp"}?size=48`
                : null,
            raw: formatEmoji(r.emoji),
            count: r.count,
            me: r.me,
        })),
        attachments: (message.attachments ?? []).map((a: any) => ({
            url: a.url,
            filename: a.filename,
            image: /\.(png|jpe?g|gif|webp)(\?|$)/i.test(a.url),
        })),
        embeds: (message.embeds ?? []).map((e: any) => ({
            title: e.rawTitle ?? null,
            description: e.rawDescription ?? null,
        })),
        call: message.call
            ? {
                  duration: message.call.duration?.asSeconds?.() ?? null,
                  missed: !message.call.participants?.includes(getMyId()),
              }
            : null,
    };
}

function getMessages(channelId: string, limit = 60) {
    const collection: any = MessageStore.getMessages(channelId);
    if (collection && !collection.ready && !collection.loadingMore) {
        MessageActions.fetchMessages({ channelId, limit: 50 });
    }

    const messages: any[] = collection?.toArray?.() ?? [];
    return {
        version,
        channel: describeConversation(channelId),
        loading: !collection?.ready,
        messages: messages.slice(-limit).map(describeMessage),
    };
}

function resolveAuthorId(channelId: string, as: string | undefined) {
    if (!as || as === "them") {
        const recipient = getDmRecipientId(channelId);
        if (!recipient) throw new Error("Pick who sends the message, this isn't a DM");
        return recipient;
    }
    if (as === "me") return getMyId();
    if (!/^\d{15,21}$/.test(as)) throw new Error("Invalid user");
    return as;
}

function searchUsers(query: string) {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return Object.values(UserStore.getUsers())
        .filter(
            u =>
                u.id === q ||
                u.username.toLowerCase().includes(q) ||
                u.globalName?.toLowerCase().includes(q),
        )
        .slice(0, 12)
        .map(u => ({ ...describeUser(u.id), username: u.username }));
}

type Body = Record<string, any>;

const actions: Record<string, (body: Body) => any> = {
    state: () => getState(),
    messages: body => getMessages(String(body.channelId), Number(body.limit) || 60),

    async send(body) {
        const channelId = String(body.channelId);
        const content = String(body.content ?? "");
        const embeds: FakeEmbed[] | undefined = Array.isArray(body.embeds)
            ? body.embeds
            : undefined;
        const attachments = Array.isArray(body.images)
            ? body.images
                  .filter((url: unknown) => typeof url === "string" && /^https?:\/\//.test(url))
                  .map((url: string) => ({
                      url,
                      filename: url.split("/").pop()?.split("?")[0] || "image.png",
                      width: 400,
                      height: 300,
                  }))
            : undefined;
        if (!content.trim() && !embeds?.length && !attachments?.length)
            throw new Error("Message is empty");

        const authorId = resolveAuthorId(channelId, body.as);
        const input = {
            channelId,
            authorId,
            content,
            replyTo: body.replyTo || undefined,
            embeds,
            attachments,
        };
        const message =
            authorId === getMyId()
                ? addFakeMessage(input)
                : await sendAsOther(input, {
                      typing: body.typing !== false && settings.store.simulateTyping,
                  });
        return { id: message.id };
    },

    react(body) {
        const emoji = parseEmoji(String(body.emoji ?? ""));
        if (!emoji) throw new Error("Invalid emoji");
        const byMe = body.as === "me";
        setReaction(String(body.channelId), String(body.messageId), emoji, {
            byMe,
            add: !body.remove,
            amount: Number(body.amount) || 1,
        });
        return { ok: true };
    },

    edit(body) {
        editMessageLocally(
            String(body.channelId),
            String(body.messageId),
            String(body.content ?? ""),
        );
        return { ok: true };
    },

    delete(body) {
        deleteMessageLocally(String(body.channelId), String(body.messageId));
        return { ok: true };
    },

    typing(body) {
        const channelId = String(body.channelId);
        const userId = resolveAuthorId(channelId, body.as);
        if (body.stop) stopFakeTyping(channelId, userId);
        else startFakeTyping(channelId, userId);
        return { ok: true };
    },

    detach(body) {
        setDetached(String(body.channelId), Boolean(body.detached));
        return { ok: true };
    },

    clear(body) {
        clearChannel(String(body.channelId));
        return { ok: true };
    },

    async call(body) {
        switch (body.action) {
            case "incoming":
                await startIncomingCall({ channelId: body.channelId, userId: body.userId });
                break;
            case "outgoing":
                startOutgoingCall(String(body.channelId));
                break;
            case "answer":
                if (getActiveCall()?.direction === "incoming") acceptIncoming();
                else answerOutgoing();
                break;
            case "decline":
                if (getActiveCall()?.direction === "incoming") endCall({ missed: true });
                else declineOutgoing();
                break;
            case "end":
                endCall();
                break;
            default:
                throw new Error("Unknown call action");
        }
        return { ok: true };
    },

    async friend(body) {
        const userId = String(body.userId);
        if (body.remove) {
            removeFakeRelationship(userId);
        } else {
            const type = [1, 3, 4].includes(body.type)
                ? (body.type as FakeRelationshipType)
                : FakeRelationshipType.FRIEND;
            await setFakeRelationship(userId, type);
        }
        return { ok: true };
    },

    presence(body) {
        const userId = String(body.userId);
        if (!/^\d{15,21}$/.test(userId)) throw new Error("Invalid user");
        if (body.reset) {
            setFakePresence(userId, null);
            return { ok: true };
        }

        const statuses: FakeStatus[] = ["online", "idle", "dnd", "invisible"];
        const status = statuses.includes(body.status) ? (body.status as FakeStatus) : undefined;
        const text = typeof body.customText === "string" ? body.customText : null;
        setFakePresence(userId, {
            status,
            customStatus:
                text == null
                    ? undefined
                    : { text, emoji: parseEmoji(String(body.customEmoji ?? "")) ?? undefined },
        });
        return { ok: true };
    },

    async audio(body) {
        switch (body.action) {
            case "settings":
                if (typeof body.enabled === "boolean")
                    settings.store.callAudioEnabled = body.enabled;
                if (Number.isFinite(body.delay) && body.delay >= 0)
                    settings.store.callAudioDelay = body.delay;
                if (Number.isFinite(body.volume))
                    settings.store.callAudioVolume = Math.max(0, Math.min(200, body.volume));
                // Settings aren't fake data, so tell the panel about the change ourselves
                notifyChange();
                break;
            case "uploaded": {
                const upload = await Native?.takeAudioUpload();
                if (!upload) throw new Error("No upload received");
                const bytes = upload.data;
                await setCallAudio({
                    name: upload.name,
                    type: upload.type,
                    data: bytes.buffer.slice(
                        bytes.byteOffset,
                        bytes.byteOffset + bytes.byteLength,
                    ) as ArrayBuffer,
                });
                break;
            }
            case "remove":
                await removeCallAudio();
                break;
            case "play":
                playClip();
                break;
            case "stop":
                stopClip();
                break;
            default:
                throw new Error("Unknown audio action");
        }
        return { ok: true };
    },

    async user(body) {
        const query = String(body.query ?? "");
        if (/^\d{15,21}$/.test(query)) {
            const user = await resolveUser(query);
            return user ? [{ ...describeUser(user.id), username: user.username }] : [];
        }
        return searchUsers(query);
    },

    fakeMode(body) {
        setFakeMode(Boolean(body.active));
        return { ok: true };
    },
};

export async function handleAdminRequest(action: string, body: Body) {
    if (!isFakeMode()) return { error: "Fake Mode is off" };

    const handler = actions[action];
    if (!handler) return { error: "Unknown action" };

    try {
        return { result: await handler(body ?? {}) };
    } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
    }
}

let unsubscribers: (() => void)[] = [];

export function startAdmin() {
    unsubscribers.push(
        onFakeModeChange(() => void syncAdminServer()),
        onChange(() => {
            if (status.running) Native?.notifyVersion(version);
        }),
    );
    void syncAdminServer();
}

export async function stopAdmin() {
    unsubscribers.forEach(u => u());
    unsubscribers = [];
    if (Native && status.running) setStatus(await Native.stopServer());
}
