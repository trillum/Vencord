/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Author snapshot in Discord's raw API shape, so it can be fed straight into Discord's message record builder
export interface RawAuthor {
    id: string;
    username: string;
    global_name?: string | null;
    avatar?: string | null;
    discriminator?: string;
    bot?: boolean;
    public_flags?: number;
}

export interface FakeEmbedField {
    name: string;
    value: string;
    inline?: boolean;
}

export interface FakeEmbed {
    title?: string;
    description?: string;
    url?: string;
    color?: number;
    authorName?: string;
    authorIcon?: string;
    authorUrl?: string;
    thumbnail?: string;
    image?: string;
    footerText?: string;
    footerIcon?: string;
    providerName?: string;
    timestamp?: number;
    fields?: FakeEmbedField[];
}

export interface FakeEmoji {
    id: string | null;
    name: string;
    animated?: boolean;
}

export interface FakeReaction {
    emoji: FakeEmoji;
    count: number;
    me: boolean;
}

export interface FakeAttachment {
    url: string;
    filename: string;
    contentType?: string;
    width?: number;
    height?: number;
    size?: number;
}

export interface FakeCallLog {
    durationSeconds: number;
    missed?: boolean;
    /** Set while the call is still ongoing, so Discord renders the "Join call" variant */
    ongoing?: boolean;
}

export interface FakeMessage {
    id: string;
    channelId: string;
    authorId: string;
    author?: RawAuthor;
    content: string;
    timestamp: number;
    editedTimestamp?: number;
    replyTo?: string;
    embeds?: FakeEmbed[];
    reactions?: FakeReaction[];
    attachments?: FakeAttachment[];
    call?: FakeCallLog;
    pinned?: boolean;
    /** Incoming fake that hasn't been seen yet, drives the unread badge */
    unread?: boolean;
}

// Local-only changes to real messages
export interface MessageOverride {
    content?: string;
    editedTimestamp?: number;
    deleted?: boolean;
    /** emoji key -> local adjustment on top of the real reaction */
    reactions?: Record<string, { emoji: FakeEmoji; delta: number; me?: boolean }>;
}

export interface DetachedConversation {
    channelId: string;
    detachedAt: number;
}

export const enum FakeRelationshipType {
    FRIEND = 1,
    PENDING_INCOMING = 3,
    PENDING_OUTGOING = 4,
}

export interface FakeRelationship {
    userId: string;
    type: FakeRelationshipType;
    since: number;
    user?: RawAuthor;
}

export type FakeStatus = "online" | "idle" | "dnd" | "invisible";

export interface FakeCustomStatus {
    text: string;
    emoji?: FakeEmoji;
}

export interface FakePresence {
    status?: FakeStatus;
    /** Replaces their custom status. Empty text without an emoji hides it */
    customStatus?: FakeCustomStatus;
}

export interface FakeData {
    version: 1;
    messages: FakeMessage[];
    overrides: Record<string, Record<string, MessageOverride>>;
    detached: Record<string, DetachedConversation>;
    relationships: Record<string, FakeRelationship>;
    presences: Record<string, FakePresence>;
}
