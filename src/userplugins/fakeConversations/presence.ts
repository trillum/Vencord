/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { PresenceStore } from "@webpack/common";

import { logger, unwrapAll, wrapMethod } from "./discord";
import { settings } from "./settings";
import { commit, data, fakesVisible, onChange, version } from "./state";
import { FakeCustomStatus, FakePresence, FakeRelationshipType, FakeStatus } from "./types";

const CUSTOM_STATUS = 4;

const unwraps: (() => void)[] = [];

export const STATUS_LABELS: Record<FakeStatus, string> = {
    online: "Online",
    idle: "Idle",
    dnd: "Do Not Disturb",
    invisible: "Invisible",
};

export const getFakePresence = (userId: string): FakePresence | undefined =>
    data.presences[userId];

/** Pass null to show their real status and custom status again */
export function setFakePresence(userId: string, presence: FakePresence | null) {
    const status = presence?.status;
    const customStatus = presence?.customStatus && {
        text: presence.customStatus.text.trim().slice(0, 128),
        emoji: presence.customStatus.emoji,
    };

    if (!status && !customStatus) delete data.presences[userId];
    else data.presences[userId] = { status, customStatus };
    commit();
}

function statusOverride(userId: string): string | null {
    if (!fakesVisible()) return null;

    const status = data.presences[userId]?.status;
    if (status) return status === "invisible" ? "offline" : status;

    const friendStatus = settings.store.fakeFriendStatus;
    if (friendStatus !== "real" && data.relationships[userId]?.type === FakeRelationshipType.FRIEND)
        return friendStatus;
    return null;
}

const toActivity = (custom: FakeCustomStatus) => ({
    id: "custom",
    name: "Custom Status",
    type: CUSTOM_STATUS,
    state: custom.text || undefined,
    emoji: custom.emoji
        ? { id: custom.emoji.id ?? undefined, name: custom.emoji.name, animated: custom.emoji.animated }
        : undefined,
    created_at: 0,
    flags: 0,
});

// Activities are compared by identity in components, so each result is reused until something changes
const activityCache = new Map<string, { version: number; source: any[]; result: any[] }>();

function overrideActivities(userId: string, activities: any[]) {
    if (!fakesVisible()) return activities;

    const offline = statusOverride(userId) === "offline";
    const custom = data.presences[userId]?.customStatus;
    if (!offline && !custom) return activities;

    const cached = activityCache.get(userId);
    if (cached?.version === version && cached.source === activities) return cached.result;

    let result: any[] = [];
    if (!offline) {
        result = activities.filter(a => a?.type !== CUSTOM_STATUS);
        if (custom && (custom.text || custom.emoji)) result.unshift(toActivity(custom));
    }

    activityCache.set(userId, { version, source: activities, result });
    return result;
}

function startStoreWrappers() {
    const presence = PresenceStore as any;
    const wrapActivities = (name: string) =>
        wrapMethod(
            presence,
            name,
            original =>
                function (this: any, userId: string, ...rest: any[]) {
                    return overrideActivities(userId, original.call(this, userId, ...rest) ?? []);
                },
        );

    unwraps.push(
        wrapMethod(
            presence,
            "getStatus",
            original =>
                function (this: any, userId: string, ...rest: any[]) {
                    return statusOverride(userId) ?? original.call(this, userId, ...rest);
                },
        ),
        wrapMethod(
            presence,
            "isMobileOnline",
            original =>
                function (this: any, userId: string, ...rest: any[]) {
                    return statusOverride(userId) ? false : original.call(this, userId, ...rest);
                },
        ),
        wrapMethod(
            presence,
            "getClientStatus",
            original =>
                function (this: any, userId: string, ...rest: any[]) {
                    const status = statusOverride(userId);
                    if (!status) return original.call(this, userId, ...rest);
                    return status === "offline" ? {} : { desktop: status };
                },
        ),
        // findActivity and getPrimaryActivity go through getActivities
        wrapActivities("getActivities"),
        wrapActivities("getUnfilteredActivities"),
    );
}

export function startPresence() {
    startStoreWrappers();
    unwraps.push(
        onChange(() => {
            try {
                (PresenceStore as any).emitChange();
            } catch (e) {
                logger.error("Failed to refresh statuses", e);
            }
        }),
    );
}

export function stopPresence() {
    unwrapAll(unwraps);
    activityCache.clear();
    (PresenceStore as any).emitChange();
}
