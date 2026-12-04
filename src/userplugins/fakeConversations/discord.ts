/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "@utils/Logger";
import { ModalCheckboxProps } from "@vencord/discord-types";
import {
    findByCodeLazy,
    findByPropsLazy,
    findComponentByCodeLazy,
    findLazy,
    findStoreLazy,
} from "@webpack";
import {
    AuthenticationStore,
    ChannelStore,
    SelectedChannelStore,
    SnowflakeUtils,
    UserStore,
    UserUtils,
} from "@webpack/common";

import { RawAuthor } from "./types";

export const logger = new Logger("FakeConversations", "#f47fff");

export const MessageActions: Record<string, any> = findByPropsLazy(
    "_sendMessage",
    "editMessage",
    "deleteMessage",
);
export const TypingActions: Record<string, any> = findByPropsLazy("startTyping", "stopTyping");
export const CallActions: Record<string, any> = findByPropsLazy("call", "ring", "stopRinging");
export const VoiceActions: Record<string, any> = findByPropsLazy(
    "selectVoiceChannel",
    "selectPrivateChannel",
    "disconnect",
);
export const RelationshipActions: Record<string, any> = findByPropsLazy(
    "addRelationship",
    "removeRelationship",
    "acceptFriendRequest",
);
export const RestAPI: Record<string, any> = findLazy(
    m => typeof m === "object" && m.del && m.put && m.patch,
);
export const GatewaySocketHolder: { getSocket(): any } = findByPropsLazy("getSocket");
export const PrivateChannelActions: Record<string, any> = findByPropsLazy(
    "getOrEnsurePrivateChannel",
    "openPrivateChannel",
);

export const createMessageRecord: (raw: any) => any = findByCodeLazy(
    ".createFromServer(",
    ".isBlockedForMessage",
    "messageReference:",
);
export const playDiscordSound: (name: string, volume?: number) => any = findByCodeLazy(
    "Unable to find sound for pack name",
);
export const VoiceStateRecord: new (props: any) => any = findLazy(
    m => m?.prototype?.isVoiceMuted && m.prototype.isVoiceDeafened,
);

export const ModalCheckbox = findComponentByCodeLazy<ModalCheckboxProps>(
    ".actionBarCheckbox",
    ".MODAL_DONT_SHOW_AGAIN",
);

export const ReferencedMessageStore: any = findStoreLazy("ReferencedMessageStore");
export const ReadStateStore: any = findStoreLazy("ReadStateStore");

export const DM_CHANNEL = 1;

type Unwrap = () => void;

/**
 * Replaces obj[key] with a wrapper that receives the original. Returns a function restoring the original.
 * Restoring is skipped when someone else wrapped on top of us in the meantime, the wrapper just becomes a passthrough
 */
export function wrapMethod<T extends Record<string, any>, K extends keyof T>(
    obj: T,
    key: K,
    make: (original: T[K]) => T[K],
): Unwrap {
    const original = obj[key];
    if (typeof original !== "function") {
        logger.warn(`Can't wrap ${String(key)}, it is not a function`);
        return () => {};
    }

    let active = true;
    const hadOwn = Object.prototype.hasOwnProperty.call(obj, key);
    const wrapped = make(original);
    const wrapper = function (this: any, ...args: any[]) {
        return active ? (wrapped as any).apply(this, args) : (original as any).apply(this, args);
    } as any;

    obj[key] = wrapper;
    return () => {
        active = false;
        if (obj[key] !== wrapper) return;
        if (hadOwn) obj[key] = original;
        else delete obj[key];
    };
}

export function unwrapAll(list: Unwrap[]) {
    for (const unwrap of list.splice(0)) {
        try {
            unwrap();
        } catch (e) {
            logger.error("Failed to unwrap", e);
        }
    }
}

export function makeSnowflake(timestamp = Date.now()) {
    const base = BigInt(SnowflakeUtils.fromTimestamp(timestamp));
    return (base + BigInt(Math.floor(Math.random() * 4096))).toString();
}

export function compareSnowflakes(a: string, b: string) {
    if (a.length !== b.length) return a.length - b.length;
    return a < b ? -1 : a > b ? 1 : 0;
}

export const getMyId = () => AuthenticationStore.getId() ?? UserStore.getCurrentUser()?.id;

export function toRawAuthor(user: any): RawAuthor {
    return {
        id: user.id,
        username: user.username,
        global_name: user.globalName ?? user.global_name ?? null,
        avatar: user.avatar ?? null,
        discriminator: user.discriminator ?? "0",
        bot: Boolean(user.bot),
        public_flags: user.publicFlags ?? user.public_flags ?? 0,
    };
}

export async function resolveUser(userId: string) {
    return UserStore.getUser(userId) ?? (await UserUtils.getUser(userId).catch(() => null));
}

export function getDisplayName(userId: string, fallback?: RawAuthor) {
    const user = UserStore.getUser(userId);
    return (
        user?.globalName ??
        user?.username ??
        fallback?.global_name ??
        fallback?.username ??
        "Unknown User"
    );
}

export function getAvatarUrl(userId: string, fallback?: RawAuthor, size = 128) {
    const user = UserStore.getUser(userId);
    if (user) return user.getAvatarURL(void 0, size, false);

    if (fallback?.avatar)
        return `https://cdn.discordapp.com/avatars/${userId}/${fallback.avatar}.png?size=${size}`;
    const index = Number((BigInt(userId) >> 22n) % 6n);
    return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

export function getDmRecipientId(channelId: string | null | undefined) {
    if (!channelId) return null;
    const channel = ChannelStore.getChannel(channelId);
    if (channel?.type !== DM_CHANNEL) return null;
    return channel.recipients?.[0] ?? null;
}

/** The name Discord shows for a DM or group DM */
export function getConversationName(channelId: string) {
    const channel = ChannelStore.getChannel(channelId);
    if (!channel) return "Unknown conversation";

    const recipient = getDmRecipientId(channelId);
    if (recipient) return getDisplayName(recipient);
    return (
        channel.name ||
        channel.recipients?.map((id: string) => getDisplayName(id)).join(", ") ||
        "Conversation"
    );
}

export async function ensureDmChannel(userId: string): Promise<string | null> {
    const existing = ChannelStore.getDMFromUserId(userId);
    if (existing) return existing;

    // Creates the DM on Discord's side, which the other person can't see until a message is sent
    try {
        return (await PrivateChannelActions.getOrEnsurePrivateChannel(userId)) ?? null;
    } catch (e) {
        logger.error("Failed to open DM channel", e);
        return null;
    }
}

export const getCurrentChannelId = () => SelectedChannelStore.getChannelId();

export function parseEmoji(
    input: string,
): { id: string | null; name: string; animated?: boolean } | null {
    const text = input.trim();
    if (!text) return null;

    const custom = /^<(a)?:(\w+):(\d+)>$/.exec(text) ?? /^(a)?:?(\w+):(\d+)$/.exec(text);
    if (custom) return { id: custom[3], name: custom[2], animated: Boolean(custom[1]) };

    return { id: null, name: text };
}

export const emojiKey = (emoji: { id: string | null; name: string }) => emoji.id ?? emoji.name;

/** The text form parseEmoji reads back: the emoji itself or <a:name:id> */
export const formatEmoji = (emoji: { id: string | null; name: string; animated?: boolean }) =>
    emoji.id ? `<${emoji.animated ? "a" : ""}:${emoji.name}:${emoji.id}>` : emoji.name;

export function formatDuration(totalSeconds: number) {
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor(totalSeconds / 60) % 60;
    const s = totalSeconds % 60;
    const pad = (n: number) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** "5:30", "1:02:03" or plain minutes */
export function parseDuration(input: string) {
    const text = input.trim();
    if (!text) return 0;
    if (!text.includes(":")) return Math.max(0, Math.round((parseFloat(text) || 0) * 60));
    return text.split(":").reduce((total, part) => total * 60 + (parseInt(part, 10) || 0), 0);
}

export function randomBetween(min: number, max: number) {
    return min + Math.random() * Math.max(0, max - min);
}
