/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ChannelStore, FluxDispatcher, MessageStore } from "@webpack/common";

import { isFakeCallChannel } from "./calls";
import {
    getMyId,
    logger,
    MessageActions,
    parseEmoji,
    RestAPI,
    TypingActions,
    unwrapAll,
    wrapMethod,
} from "./discord";
import { isFakeRelationship } from "./friends";
import {
    addFakeMessage,
    buildRawMessage,
    deleteMessageLocally,
    editMessageLocally,
    setReaction,
} from "./messages";
import { settings } from "./settings";
import { getFakeMessage, isDetached, isFakeMessageId, isFakeMode } from "./state";
import { FakeAttachment } from "./types";

const unwraps: (() => void)[] = [];

const ok = (body: any = null, status = body == null ? 204 : 200) =>
    Promise.resolve({
        ok: true,
        status,
        body,
        headers: {},
        text: body == null ? "" : JSON.stringify(body),
    });

const stickerAttachment = (id: string): FakeAttachment => ({
    url: `https://media.discordapp.net/stickers/${id}.webp?size=160`,
    filename: `${id}.webp`,
    contentType: "image/webp",
    width: 160,
    height: 160,
});

/** A DM or group DM that isn't detached, so in Fake Mode anything you send there would reach real people */
export function isRealConversationInFakeMode(channelId: string) {
    return (
        isFakeMode() &&
        !isDetached(channelId) &&
        Boolean(ChannelStore.getChannel(channelId)?.isPrivate())
    );
}

/** Whether something you send to this channel should stay local */
function shouldKeepLocal(channelId: string, replyTo?: string) {
    return isDetached(channelId) || (replyTo != null && isFakeMessageId(replyTo));
}

function sendLocally(channelId: string, content: string, replyTo?: string, stickerIds?: string[]) {
    const fake = addFakeMessage({
        channelId,
        authorId: getMyId(),
        content,
        replyTo,
        attachments: stickerIds?.map(stickerAttachment),
    });
    return buildRawMessage(fake);
}

// Undo Discord's optimistic reaction update on the real message, the local override replaces it
function revertOptimisticReaction(
    type: "MESSAGE_REACTION_ADD" | "MESSAGE_REACTION_REMOVE",
    channelId: string,
    messageId: string,
    emoji: any,
) {
    if (getFakeMessage(messageId) || !MessageStore.getMessage(channelId, messageId)) return;

    Promise.resolve().then(() =>
        FluxDispatcher.dispatch({
            type,
            channelId,
            messageId,
            userId: getMyId(),
            emoji,
            optimistic: true,
            colors: [],
            reactionType: 0,
        } as any),
    );
}

const MESSAGES_PATH = /^\/channels\/(\d+)\/messages$/;
const MESSAGE_PATH = /^\/channels\/(\d+)\/messages\/(\d+)$/;
const REACTION_PATH = /^\/channels\/(\d+)\/messages\/(\d+)\/reactions\/([^/]+)(?:\/\d+)?\/@me$/;
const CHANNEL_PATH = /^\/channels\/(\d+)(?:\/|$)/;
const RELATIONSHIP_PATH = /^\/users\/@me\/relationships\/(\d+)$/;
const ID_IN_PATH = /\/(\d{17,20})(?=\/|$)/g;

function decodeEmoji(segment: string) {
    return parseEmoji(decodeURIComponent(segment));
}

/**
 * Handles a mutating API request that would leak a detached conversation, a fake message, a fake call or a fake friend.
 * Returns undefined to let the request through
 */
function interceptRequest(method: string, options: any): Promise<any> | undefined {
    const url = typeof options === "string" ? options : options?.url;
    if (typeof url !== "string") return;

    const path = url
        .replace(/^https?:\/\/[^/]+/, "")
        .replace(/^\/api(\/v\d+)?/, "")
        .split("?")[0];
    const body = options?.body;

    const relationship = RELATIONSHIP_PATH.exec(path);
    if (relationship) return isFakeRelationship(relationship[1]) ? ok() : undefined;

    const channelId = CHANNEL_PATH.exec(path)?.[1];
    if (!channelId) return;

    const touchesFake = Array.from(path.matchAll(ID_IN_PATH), m => m[1]).some(isFakeMessageId);
    const reaction = REACTION_PATH.exec(path);
    const localReaction =
        reaction != null &&
        settings.store.localReactions &&
        isRealConversationInFakeMode(channelId);
    if (!(touchesFake || localReaction || isDetached(channelId) || isFakeCallChannel(channelId)))
        return;

    if (reaction && (method === "put" || method === "del")) {
        const [, , messageId, emojiSegment] = reaction;
        const emoji = decodeEmoji(emojiSegment);
        if (emoji) {
            const add = method === "put";
            setReaction(channelId, messageId, emoji, { byMe: true, add });
            revertOptimisticReaction(
                add ? "MESSAGE_REACTION_REMOVE" : "MESSAGE_REACTION_ADD",
                channelId,
                messageId,
                emoji,
            );
        }
        return ok();
    }

    if (method === "post" && MESSAGES_PATH.test(path)) {
        const replyTo = body?.message_reference?.message_id;
        return ok(sendLocally(channelId, body?.content ?? "", replyTo, body?.sticker_ids));
    }

    const message = MESSAGE_PATH.exec(path);
    if (message && method === "patch" && typeof body?.content === "string") {
        editMessageLocally(channelId, message[2], body.content);
        return ok(null);
    }
    if (message && method === "del") {
        deleteMessageLocally(channelId, message[2]);
        return ok();
    }

    // Read receipts for real messages are harmless and keep unread state correct
    if (path.endsWith("/ack") && !touchesFake) return;

    if (path.includes("/attachments")) {
        return Promise.reject({
            ok: false,
            status: 400,
            body: { message: "Uploads aren't supported here" },
        });
    }

    // Typing, call rings, pins and anything else: pretend it worked
    return ok();
}

function startRestGuard() {
    for (const method of ["post", "put", "patch", "del"] as const) {
        unwraps.push(
            wrapMethod(
                RestAPI,
                method,
                original =>
                    function (this: any, options: any, ...rest: any[]) {
                        let intercepted: Promise<any> | undefined;
                        try {
                            intercepted = interceptRequest(method, options);
                        } catch (e) {
                            logger.error("Request interception failed", e);
                        }
                        return intercepted ?? original.call(this, options, ...rest);
                    },
            ),
        );
    }
}

function startActionWrappers() {
    unwraps.push(
        wrapMethod(
            MessageActions,
            "_sendMessage",
            original =>
                function (
                    this: any,
                    channelId: string,
                    message: any,
                    options: any,
                    ...rest: any[]
                ) {
                    const replyTo = options?.messageReference?.message_id;
                    if (!shouldKeepLocal(channelId, replyTo))
                        return original.call(this, channelId, message, options, ...rest);

                    try {
                        return ok(
                            sendLocally(
                                channelId,
                                message?.content ?? "",
                                replyTo,
                                options?.stickerIds,
                            ),
                        );
                    } catch (e) {
                        logger.error("Failed to send locally", e);
                        return ok();
                    }
                },
        ),
        wrapMethod(
            MessageActions,
            "editMessage",
            original =>
                function (
                    this: any,
                    channelId: string,
                    messageId: string,
                    edit: any,
                    ...rest: any[]
                ) {
                    if (!isDetached(channelId) && !isFakeMessageId(messageId))
                        return original.call(this, channelId, messageId, edit, ...rest);

                    editMessageLocally(channelId, messageId, edit?.content ?? "");
                    MessageActions.endEditMessage(channelId);
                    return Promise.resolve();
                },
        ),
        wrapMethod(
            MessageActions,
            "deleteMessage",
            original =>
                function (this: any, channelId: string, messageId: string, ...rest: any[]) {
                    if (!isDetached(channelId) && !isFakeMessageId(messageId))
                        return original.call(this, channelId, messageId, ...rest);

                    deleteMessageLocally(channelId, messageId);
                    return Promise.resolve();
                },
        ),
        wrapMethod(
            TypingActions,
            "startTyping",
            original =>
                function (this: any, channelId: string, ...rest: any[]) {
                    // Until you decide whether to send for real, nobody should see you typing
                    const undecided =
                        isRealConversationInFakeMode(channelId) &&
                        settings.store.realSendInFakeMode !== "real";
                    if (isDetached(channelId) || undecided) return;
                    return original.call(this, channelId, ...rest);
                },
        ),
    );
}

export function startInterceptors() {
    startRestGuard();
    startActionWrappers();
}

export function stopInterceptors() {
    unwrapAll(unwraps);
}
