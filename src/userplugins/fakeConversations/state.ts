/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { Settings } from "@api/Settings";

import { logger, makeSnowflake } from "./discord";
import { settings } from "./settings";
import { FakeData, FakeMessage } from "./types";

const DATA_KEY = "FakeConversations_data";

export const emptyData = (): FakeData => ({
    version: 1,
    messages: [],
    overrides: {},
    detached: {},
    relationships: {},
    presences: {},
});

export let data: FakeData = emptyData();
let loaded = false;

// Bumped on every change, used for caches and so the admin panel can poll cheaply
export let version = 0;

let fakeMode = false;

export const isFakeMode = () => fakeMode;
export const setFakeModeFlag = (value: boolean) => {
    fakeMode = value;
    notifyChange();
};

/** Whether fake content (messages, overrides, friends) is currently shown */
export const fakesVisible = () => fakeMode || settings.store.showOutsideFakeMode;

export function isDetached(channelId: string | null | undefined) {
    if (!channelId || !data.detached[channelId]) return false;
    return fakeMode || settings.store.detachOutsideFakeMode;
}

export function setDetached(channelId: string, detached: boolean) {
    if (detached) data.detached[channelId] = { channelId, detachedAt: Date.now() };
    else delete data.detached[channelId];
    commit();
}

const listeners = new Set<() => void>();

export function onChange(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
}

export function notifyChange() {
    version++;
    for (const listener of listeners) {
        try {
            listener();
        } catch (e) {
            logger.error("Change listener failed", e);
        }
    }
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

/** Call after mutating data */
export function commit() {
    notifyChange();
    if (!loaded) return;

    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
        DataStore.set(DATA_KEY, data).catch(e => logger.error("Failed to save data", e));
    }, 250);
}

export async function loadData() {
    try {
        const stored = await DataStore.get<FakeData>(DATA_KEY);
        data = { ...emptyData(), ...stored };
    } catch (e) {
        logger.error("Failed to load data", e);
        data = emptyData();
    }

    loaded = true;
    if (migrateFakeMessage()) commit();
    else notifyChange();
}

export function replaceData(next: FakeData) {
    data = { ...emptyData(), ...next };
    commit();
}

// Imports messages from the old FakeMessage plugin once
function migrateFakeMessage() {
    const old = Settings.plugins.FakeMessage as Record<string, any> | undefined;
    if (typeof old?.fakeMessages !== "string" || old.fakeConversationsMigrated) return false;

    try {
        const parsed = JSON.parse(old.fakeMessages);
        if (!Array.isArray(parsed)) return false;

        for (const fake of parsed) {
            if (!fake?.channelId || !fake.authorId) continue;
            data.messages.push({
                id: makeSnowflake(fake.timestamp ?? Date.now()),
                channelId: fake.channelId,
                authorId: fake.authorId,
                author: fake.author && {
                    id: fake.author.id,
                    username: fake.author.username,
                    global_name: fake.author.globalName,
                    avatar: fake.author.avatar,
                    discriminator: fake.author.discriminator,
                    bot: fake.author.bot,
                    public_flags: fake.author.publicFlags,
                },
                content: fake.content ?? "",
                timestamp: fake.timestamp ?? Date.now(),
                call: fake.call,
            });
        }

        old.fakeConversationsMigrated = true;
        logger.info(`Imported ${parsed.length} messages from FakeMessage`);
        return parsed.length > 0;
    } catch (e) {
        logger.error("Failed to import FakeMessage data", e);
        return false;
    }
}

const messageIndex = new Map<string, FakeMessage>();
let indexedVersion = -1;

export function getFakeMessage(id: string) {
    if (indexedVersion !== version) {
        messageIndex.clear();
        for (const message of data.messages) messageIndex.set(message.id, message);
        indexedVersion = version;
    }
    return messageIndex.get(id);
}

export const isFakeMessageId = (id: string) => getFakeMessage(id) != null;

export function getFakeMessagesForChannel(channelId: string) {
    return data.messages.filter(m => m.channelId === channelId);
}

export function getOverride(channelId: string, messageId: string) {
    return data.overrides[channelId]?.[messageId];
}

export function ensureOverride(channelId: string, messageId: string) {
    const channel = (data.overrides[channelId] ??= {});
    return (channel[messageId] ??= {});
}
