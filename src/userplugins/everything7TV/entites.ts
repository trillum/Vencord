/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export interface APIResponse {
    data: APIError | unknown;
    status: number;
}

export interface APIError {
    status_code: number;
    status: string;
    error: string;
    error_code: number;
}

export type ConnectionType = "DISCORD" | "TWITCH" | "YOUTUBE";

export type EmoteFormat = "AVIF" | "WEBP";

export type EmoteState = "PERSONAL" | "LISTED";

export interface UserProfile {
    id: string;
    username: string;
    display_name: string;
    avatar_url: string;
    roles: string[];
}

export interface EmoteHostFile {
    name: string;
    static_name: string;
    width: number;
    height: number;
    frrame_count: number;
    size: number;
    format: EmoteFormat;
}

export interface EmoteHost {
    url: string;
    files: EmoteHostFile[];
}

export interface EmoteData {
    id: string;
    name: string;
    flags: number;
    lifecycle: number;
    state: EmoteState[];
    listed: boolean;
    animated: boolean;
    owner: UserProfile;
    host: EmoteHost;
}

export interface Emote {
    id: string;
    name: string;
    flags: number;
    timestamp: number;
    actor_id: string | null;
    data: EmoteData;
}

export interface EmoteSet {
    id: string;
    name: string;
    flags: number;
    tags: string[];
    inmutable: boolean;
    pivileged: boolean;
    emotes?: Emote[];
}

export interface Connection {
    id: string;
    platform: ConnectionType;
    username: string;
    display_name: string;
    linked_at: number;
    emote_capacity: number;
    emote_set_id: number;
    emote_set: EmoteSet;
    user?: User;
}

export interface User extends UserProfile {
    biography: string;
    connections: Connection[];
}

export type GridItem = {
    name: string;
    imageUrl: string;
    tooltip?: string;
    creator: string;
    channelsAmount: number;
};
