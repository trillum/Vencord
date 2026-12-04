/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { Text } from "@components/Text";
import { debounce } from "@shared/debounce";
import { Queue } from "@utils/Queue";
import definePlugin, { OptionType } from "@utils/types";
import type { Channel } from "@vencord/discord-types";
import { DraftType, MessageType } from "@vencord/discord-types/enums";
import { AuthenticationStore, ChannelStore, Constants, DraftStore, MessageStore, Parser, React, RelationshipStore, RestAPI, useEffect, useMemo, UserStore } from "@webpack/common";
import type { ReactNode } from "react";

import managedStyle from "./style.css?managed";
import { Devs } from "@utils/index";

const DRAFTS_KEY = "DraftHistory_drafts";
const LAST_MESSAGES_KEY = "DraftHistory_lastMessages";

interface LastMessage {
    // Newest message in the channel, even if it has no text, so we know the preview is current
    id: string;
    authorId: string;
    content: string;
}

// Works on both raw API messages and MessageStore records
interface AnyMessage {
    id: string;
    type: number;
    author: { id: string; };
    content: string;
    attachments?: { filename: string; }[];
    sticker_items?: { name: string; }[];
    stickerItems?: { name: string; }[];
    message_snapshots?: { message: Omit<AnyMessage, "id" | "author">; }[];
    messageSnapshots?: { message: Omit<AnyMessage, "id" | "author">; }[];
}

const settings = definePluginSettings({
    fetchLastMessages: {
        type: OptionType.BOOLEAN,
        description: "Fetch the newest messages of DMs that got messages while their chat wasn't loaded, so the preview is never outdated",
        default: true
    }
});

// userId -> channelId -> draft. Discord drops drafts on logout, when closing a DM and when it can't find the channel
let drafts: Record<string, Record<string, string>> = {};
let lastMessages: Partial<Record<string, LastMessage>> = {};

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
};
const notify = () => listeners.forEach(listener => listener());

const saveDrafts = debounce(() => DataStore.set(DRAFTS_KEY, drafts), 1000);
const saveLastMessages = debounce(() => DataStore.set(LAST_MESSAGES_KEY, lastMessages), 1000);

const fetchQueue = new Queue();
// channelId:lastMessageId pairs that were fetched, so deleted messages don't cause refetches
const fetchedFor = new Set<string>();
// Rendered DM rows with an outdated preview: channelId -> lastMessageId
const outdated = new Map<string, string>();
const queued = new Set<string>();

const parserOptions = {
    allowLinks: false,
    allowEmojiLinks: false,
    allowHeading: false,
    allowList: false,
    formatInline: true,
    noStyleAndInteraction: true,
    disableAnimatedEmoji: true,
    disableAutoBlockNewlines: true,
    unknownUserMentionPlaceholder: true,
    disablePressableChannelMention: true
};

function setDraft(channelId: string, draft: string) {
    const userId = AuthenticationStore.getId();
    if (!userId) return;

    const userDrafts = drafts[userId] ??= {};
    if (draft === (userDrafts[channelId] ?? "")) return;

    if (draft.trim()) userDrafts[channelId] = draft;
    else delete userDrafts[channelId];

    notify();
    saveDrafts();
}

// Also back up drafts that were written before the plugin was enabled
function importDiscordDrafts() {
    const userId = AuthenticationStore.getId();
    const userDrafts = DraftStore.getState()[userId];
    if (!userDrafts) return;

    for (const [channelId, channelDrafts] of Object.entries(userDrafts)) {
        const draft = channelDrafts?.[DraftType.ChannelMessage]?.draft;
        if (draft) setDraft(channelId, draft);
    }
}

// Only regular messages and replies; system messages like group renames also have content
function getText(message: Omit<AnyMessage, "id" | "author">): string {
    if (message.type !== MessageType.DEFAULT && message.type !== MessageType.REPLY) return "";

    const forwarded = (message.message_snapshots ?? message.messageSnapshots)?.[0]?.message;
    if (forwarded) return getText({ ...forwarded, type: MessageType.DEFAULT });

    if (message.content) return message.content;

    const attachment = message.attachments?.[0];
    if (attachment) return `📎 ${attachment.filename}`;

    const sticker = (message.sticker_items ?? message.stickerItems)?.[0];
    return sticker ? `Sticker: ${sticker.name}` : "";
}

// Keeps showing the previous text if the newest message has none, like a call
function setLastMessage(channelId: string, newest: AnyMessage, withText = getText(newest) ? newest : undefined) {
    lastMessages[channelId] = withText
        ? { id: newest.id, authorId: withText.author.id, content: getText(withText).slice(0, 500) }
        : { ...lastMessages[channelId] ?? { authorId: newest.author.id, content: "" }, id: newest.id };

    notify();
    saveLastMessages();
}

function updateFromMessageStore(channelId: string) {
    const messages = MessageStore.getMessages(channelId);
    if (!messages.ready || messages.hasMoreAfter || !messages._array.length) return;

    const newestFirst = [...messages._array].reverse() as unknown as AnyMessage[];
    setLastMessage(channelId, newestFirst[0], newestFirst.find(m => getText(m)));
}

// Discord also renders rows just outside the list, and covered rows aren't visible either
function isOnScreen(channelId: string) {
    const link = document.querySelector(`a[href="/channels/@me/${channelId}"]`);
    if (!link) return false;

    const { left, top, width, height } = link.getBoundingClientRect();
    return link.contains(document.elementFromPoint(left + width / 2, top + height / 2));
}

// Rows mount and scroll by constantly while scrolling, so wait until the list settles
const fetchVisibleSoon = debounce(() => {
    for (const channelId of outdated.keys()) {
        if (queued.has(channelId) || !isOnScreen(channelId)) continue;

        queued.add(channelId);
        fetchQueue.push(() => fetchLastMessage(channelId));
    }
}, 500);

const onScroll = () => {
    if (outdated.size) fetchVisibleSoon();
};

async function fetchLastMessage(channelId: string) {
    queued.delete(channelId);

    // The row may have been scrolled away while waiting in the queue
    const lastMessageId = outdated.get(channelId);
    if (!lastMessageId || !isOnScreen(channelId)) return;

    outdated.delete(channelId);
    fetchedFor.add(`${channelId}:${lastMessageId}`);

    const res = await RestAPI.get({
        url: Constants.Endpoints.MESSAGES(channelId),
        query: { limit: 10 },
        retries: 2
    }).catch(() => null);

    const messages: AnyMessage[] | undefined = res?.body;
    if (messages?.length) setLastMessage(channelId, messages[0], messages.find(m => getText(m)));
}

function useFetchLastMessage(channel: Channel, lastMessage: LastMessage | undefined) {
    const { id, lastMessageId } = channel;

    useEffect(() => {
        if (!settings.store.fetchLastMessages || channel.isSystemDM() || !lastMessageId || lastMessage?.id === lastMessageId) return;
        if (fetchedFor.has(`${id}:${lastMessageId}`)) return;

        outdated.set(id, lastMessageId);
        fetchVisibleSoon();
        return () => void outdated.delete(id);
    }, [id, lastMessageId, lastMessage?.id]);
}

function getName(userId: string) {
    if (userId === AuthenticationStore.getId()) return "You";

    const user = UserStore.getUser(userId);
    return RelationshipStore.getNickname(userId) || user?.globalName || user?.username || "Unknown";
}

function Preview({ channelId, label, content }: { channelId: string; label: ReactNode; content: string; }) {
    const parsed = useMemo(() => Parser.parseInlineReply(content, true, { channelId, ...parserOptions }), [channelId, content]);

    return (
        <Text tag="span" size="xs" weight="medium" defaultColor={false} className="vc-drafthistory-preview">
            {label} {parsed}
        </Text>
    );
}

function SubText({ channel, fallback }: { channel: Channel; fallback: ReactNode; }) {
    const draft = React.useSyncExternalStore(subscribe, () => DraftStore.getDraft(channel.id, DraftType.ChannelMessage));
    const lastMessage = React.useSyncExternalStore(subscribe, () => lastMessages[channel.id]);
    useFetchLastMessage(channel, lastMessage);

    if (channel.isSystemDM()) return fallback;

    if (draft.trim())
        return <Preview channelId={channel.id} label={<span className="vc-drafthistory-draft">Draft:</span>} content={draft} />;

    if (lastMessage?.content && !RelationshipStore.isBlockedOrIgnored(lastMessage.authorId))
        return <Preview channelId={channel.id} label={`${getName(lastMessage.authorId)}:`} content={lastMessage.content} />;

    return fallback;
}

function onDraftChange({ channelId, draft, draftType }: { channelId: string; draft: string; draftType: DraftType; }) {
    if (draftType === DraftType.ChannelMessage) setDraft(channelId, draft);
}

const isPrivate = (channelId: string) => ChannelStore.getChannel(channelId)?.isPrivate() === true;

export default definePlugin({
    name: "DraftHistory",
    description: "Keeps your drafts per channel across sessions, even after closing a DM or logging out, and shows the draft or the last message under each name in your DM list",
    authors: [Devs.trillum],
    settings,
    managedStyle,

    patches: [
        // Fall back to our saved draft when Discord dropped its own
        {
            find: 'persistKey="DraftStore"',
            replacement: {
                match: /(getDraft\((\i),(\i)\){.{0,200}?)return""}/,
                replace: "$1return $self.getSavedDraft($2,$3)}"
            }
        },
        // Show the draft or last message under the name in the DM list
        {
            find: "PrivateChannel.renderAvatar",
            replacement: {
                match: /subText:((\i)\.isSystemDM\(\).+?)(?=,name:)/,
                replace: "subText:$self.renderSubText({channel:$2,fallback:$1})"
            }
        }
    ],

    async start() {
        // Scroll events don't bubble, so listen while they go down to the DM list
        document.addEventListener("scroll", onScroll, { capture: true, passive: true });

        drafts = await DataStore.get(DRAFTS_KEY) ?? {};
        lastMessages = await DataStore.get(LAST_MESSAGES_KEY) ?? {};
        notify();
    },

    stop() {
        document.removeEventListener("scroll", onScroll, { capture: true });
    },

    flux: {
        CONNECTION_OPEN: importDiscordDrafts,

        DRAFT_CHANGE: onDraftChange,
        DRAFT_SAVE: onDraftChange,
        DRAFT_CLEAR({ channelId, draftType }: { channelId: string; draftType: DraftType; }) {
            if (draftType === DraftType.ChannelMessage) setDraft(channelId, "");
        },

        MESSAGE_CREATE({ channelId, message, optimistic }: { channelId: string; message: AnyMessage; optimistic: boolean; }) {
            if (!optimistic && isPrivate(channelId)) setLastMessage(channelId, message);
        },
        MESSAGE_UPDATE({ message }: { message: AnyMessage & { channel_id: string; }; }) {
            const lastMessage = lastMessages[message.channel_id];
            if (lastMessage?.id !== message.id || message.content == null) return;

            lastMessages[message.channel_id] = { ...lastMessage, content: getText(message).slice(0, 500) || lastMessage.content };
            notify();
            saveLastMessages();
        },
        MESSAGE_DELETE({ channelId, id }: { channelId: string; id: string; }) {
            if (lastMessages[channelId]?.id !== id) return;

            delete lastMessages[channelId];
            updateFromMessageStore(channelId);
            notify();
            saveLastMessages();
        },
        LOAD_MESSAGES_SUCCESS({ channelId }: { channelId: string; }) {
            if (isPrivate(channelId)) updateFromMessageStore(channelId);
        }
    },

    getSavedDraft(channelId: string, draftType: DraftType) {
        const userId = AuthenticationStore?.getId();
        return draftType === DraftType.ChannelMessage && userId && drafts[userId]?.[channelId] || "";
    },

    renderSubText: ErrorBoundary.wrap(SubText, { noop: true })
});
