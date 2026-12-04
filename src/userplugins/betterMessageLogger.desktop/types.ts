/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export type LogKind = "all" | "deleted" | "edited";

export interface LogEntry {
    id: string;
    channelId: string;
    authorId: string;
    authorType: "user" | "bot" | "webhook";
    timestamp: number;
    deletedAt: number | null;
    editedAt: number | null;
    pinned: boolean;
    has: string[];
    mentions: string[];
    /** JSON of the message record, including the logger's deleted, editHistory and attachment state */
    data: string;
}

// The query Discord's search bar builds from the filter keywords (from:, in:, has:, before:, ...)
export interface SearchQuery {
    content?: string;
    author_id?: string[];
    author_type?: string[];
    channel_id?: string[];
    mentions?: string[];
    has?: string[];
    pinned?: boolean[];
    min_id?: string;
    max_id?: string;
}

export interface LoggedMessage {
    id: string;
    channelId: string;
    data: string;
    deletedAt: number | null;
    editedAt: number | null;
}

export interface LogPage {
    total: number;
    messages: LoggedMessage[];
}
