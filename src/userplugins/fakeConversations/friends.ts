/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { RelationshipStore, UserStore } from "@webpack/common";

import {
    logger,
    RelationshipActions,
    resolveUser,
    toRawAuthor,
    unwrapAll,
    wrapMethod,
} from "./discord";
import { settings } from "./settings";
import { commit, data, fakesVisible, isFakeMode, onChange, version } from "./state";
import { FakeRelationship, FakeRelationshipType } from "./types";

const unwraps: (() => void)[] = [];

const getFake = (userId: string | null | undefined): FakeRelationship | undefined =>
    userId && fakesVisible() ? data.relationships[userId] : undefined;

const fakeList = () => (fakesVisible() ? Object.values(data.relationships) : []);

export const isFakeRelationship = (userId: string) => data.relationships[userId] != null;

export async function setFakeRelationship(userId: string, type: FakeRelationshipType) {
    const user = await resolveUser(userId);
    if (!user) throw new Error("Couldn't find that user");

    data.relationships[userId] = {
        userId,
        type,
        since: data.relationships[userId]?.since ?? Date.now(),
        user: toRawAuthor(user),
    };
    commit();
}

export function removeFakeRelationship(userId: string) {
    if (!data.relationships[userId]) return false;
    delete data.relationships[userId];
    commit();
    return true;
}

// Fake friends need to be in the UserStore to render in the friends list
async function hydrateUsers() {
    for (const userId of Object.keys(data.relationships)) {
        if (!UserStore.getUser(userId)) await resolveUser(userId);
    }
    RelationshipStore.emitChange();
}

let mergedCache: { key: string; map: Map<string, number> } | null = null;

function mergedRelationships(real: Map<string, number>) {
    const key = `${version}:${RelationshipStore.getVersion?.()}:${real.size}`;
    if (mergedCache?.key === key) return mergedCache.map;

    const map = new Map(real);
    for (const fake of fakeList()) map.set(fake.userId, fake.type);
    mergedCache = { key, map };
    return map;
}

const countType = (type: FakeRelationshipType, realType: (id: string) => number) =>
    fakeList().filter(f => f.type === type && realType(f.userId) !== type).length;

function startStoreWrappers() {
    const store = RelationshipStore as any;

    let originalGetType: (id: string) => number = () => 0;
    unwraps.push(
        wrapMethod(store, "getRelationshipType", original => {
            originalGetType = id => original.call(store, id);
            return function (this: any, userId: string) {
                return getFake(userId)?.type ?? original.call(this, userId);
            };
        }),
        wrapMethod(
            store,
            "isFriend",
            original =>
                function (this: any, userId: string) {
                    const fake = getFake(userId);
                    return fake
                        ? fake.type === FakeRelationshipType.FRIEND
                        : original.call(this, userId);
                },
        ),
        wrapMethod(
            store,
            "isUnfilteredPendingIncoming",
            original =>
                function (this: any, userId: string) {
                    const fake = getFake(userId);
                    return fake
                        ? fake.type === FakeRelationshipType.PENDING_INCOMING
                        : original.call(this, userId);
                },
        ),
        wrapMethod(
            store,
            "getMutableRelationships",
            original =>
                function (this: any) {
                    const real = original.call(this);
                    return fakeList().length ? mergedRelationships(real) : real;
                },
        ),
        wrapMethod(
            store,
            "getFriendIDs",
            original =>
                function (this: any) {
                    const real: string[] = original.call(this);
                    const fakes = fakeList();
                    if (!fakes.length) return real;

                    const ids = new Set(
                        real.filter(
                            id =>
                                !getFake(id) || getFake(id)!.type === FakeRelationshipType.FRIEND,
                        ),
                    );
                    for (const fake of fakes)
                        if (fake.type === FakeRelationshipType.FRIEND) ids.add(fake.userId);
                    return [...ids];
                },
        ),
        wrapMethod(
            store,
            "getFriendCount",
            original =>
                function (this: any) {
                    return (
                        original.call(this) +
                        countType(FakeRelationshipType.FRIEND, originalGetType)
                    );
                },
        ),
        wrapMethod(
            store,
            "getPendingCount",
            original =>
                function (this: any) {
                    return (
                        original.call(this) +
                        countType(FakeRelationshipType.PENDING_INCOMING, originalGetType)
                    );
                },
        ),
        wrapMethod(
            store,
            "getOutgoingCount",
            original =>
                function (this: any) {
                    return (
                        original.call(this) +
                        countType(FakeRelationshipType.PENDING_OUTGOING, originalGetType)
                    );
                },
        ),
        wrapMethod(
            store,
            "getRelationshipCount",
            original =>
                function (this: any) {
                    return (
                        original.call(this) +
                        fakeList().filter(f => !originalGetType(f.userId)).length
                    );
                },
        ),
        wrapMethod(
            store,
            "getSince",
            original =>
                function (this: any, userId: string) {
                    const fake = getFake(userId);
                    return fake ? new Date(fake.since).toISOString() : original.call(this, userId);
                },
        ),
    );
}

function startActionWrappers() {
    const actions = RelationshipActions;
    const fakeOutgoing = () => isFakeMode() && settings.store.outgoingRequests !== "real";

    const requestFake = async (userId: string) => {
        const type =
            settings.store.outgoingRequests === "pending"
                ? FakeRelationshipType.PENDING_OUTGOING
                : FakeRelationshipType.FRIEND;
        await setFakeRelationship(userId, type);
        return { ok: true, status: 204, body: null };
    };

    unwraps.push(
        wrapMethod(
            actions,
            "addRelationship",
            original =>
                function (this: any, options: any, ...rest: any[]) {
                    const userId = options?.userId;
                    const fake = getFake(userId);

                    if (fake?.type === FakeRelationshipType.PENDING_INCOMING) {
                        fake.type = FakeRelationshipType.FRIEND;
                        fake.since = Date.now();
                        commit();
                        rest.find(a => typeof a === "function")?.();
                        return Promise.resolve({ ok: true, status: 204, body: null });
                    }
                    if (fake) return Promise.resolve({ ok: true, status: 204, body: null });
                    if (userId && fakeOutgoing() && !RelationshipStore.isFriend(userId))
                        return requestFake(userId);

                    return original.call(this, options, ...rest);
                },
        ),
        wrapMethod(
            actions,
            "sendRequest",
            original =>
                async function (this: any, options: any, ...rest: any[]) {
                    if (fakeOutgoing() && typeof options?.discordTag === "string") {
                        const [username, discriminator] = options.discordTag.split("#");
                        const user =
                            UserStore.findByTag?.(username, discriminator) ??
                            Object.values(UserStore.getUsers()).find(
                                u => u.username.toLowerCase() === username.toLowerCase(),
                            );
                        if (user) return requestFake(user.id);
                        throw {
                            ok: false,
                            status: 400,
                            body: { code: 80004, message: "No users with DiscordTag exist" },
                        };
                    }
                    return original.call(this, options, ...rest);
                },
        ),
        wrapMethod(
            actions,
            "removeRelationship",
            original =>
                function (this: any, userId: string, context: any, callback?: () => void) {
                    if (getFake(userId)) {
                        removeFakeRelationship(userId);
                        callback?.();
                        return Promise.resolve();
                    }
                    return original.call(this, userId, context, callback);
                },
        ),
    );
}

export function startFriends() {
    startStoreWrappers();
    startActionWrappers();
    unwraps.push(
        onChange(() => {
            try {
                RelationshipStore.emitChange();
            } catch (e) {
                logger.error("Failed to refresh relationships", e);
            }
        }),
    );
    hydrateUsers().catch(e => logger.error("Failed to load fake friends", e));
}

export function stopFriends() {
    unwrapAll(unwraps);
    mergedCache = null;
    RelationshipStore.emitChange();
}
