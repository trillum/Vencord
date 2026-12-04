/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./LogsModal.css";

import { getUserSettingLazy } from "@api/UserSettings";
import { TextButton } from "@components/Button";
import { ConfirmModal } from "@components/ConfirmModal";
import ErrorBoundary from "@components/ErrorBoundary";
import { classNameFactory } from "@utils/css";
import { getIntlMessage } from "@utils/discord";
import { classes } from "@utils/misc";
import { useAwaiter, useForceUpdater } from "@utils/react";
import { PluginNative } from "@utils/types";
import { BasicMessage, Channel, Message, Paginator as PaginatorType, RenderModalProps, User } from "@vencord/discord-types";
import { DefaultExtractAndLoadChunksRegex, extractAndLoadChunksLazy, findByPropsLazy, findComponentByCodeLazy, findLazy, findStoreLazy } from "@webpack";
import { ChannelStore, ComponentDispatch, FluxDispatcher, GuildStore, Modal, moment, NavigationRouter, openModal, openModalLazy, TabBar, useEffect, useLayoutEffect, useMemo, useRef, UserStore, useState, useStateFromStores } from "@webpack/common";
import { ComponentProps, ComponentType } from "react";

import { parseEditContent } from ".";
import type { LoggedMessage, LogKind, LogPage, SearchQuery } from "./types";

interface SearchBarProps {
    className?: string;
    searchContext: { type: string; };
    isSearching: boolean;
    hasResults: boolean;
    keyboardModeEnabled: boolean;
    placeholder: string;
    onSearch(event: { query: SearchQuery; }): void;
}

export interface LogFilter {
    text: string;
    query: SearchQuery;
}

const Native = VencordNative.pluginHelpers.BetterMessageLogger as PluginNative<typeof import("./native")>;

const cl = classNameFactory("vc-bml-");
const PAGE_SIZE = 25;

// The DMS context autocompletes from: with every cached user and in: with your DMs. It is keyed by its type
const SEARCH_CONTEXT = { type: "DMS" };
const SEARCH_CONTEXT_ID = "DMS";
// Global events every mounted search bar listens to, e.g. when picking an autocomplete result
const SEARCH_EVENTS = ["PERFORM_SEARCH", "SET_SEARCH_QUERY", "FOCUS_SEARCH"];

const SearchQueryStore = findStoreLazy("SearchQueryStore");
const AutocompleteActions = findByPropsLazy("initializeAutocomplete", "updateAutocompleteQuery");
const requireSearchBar = extractAndLoadChunksLazy(['name:"Search"', "webpackId:"]);

const Paginator = findComponentByCodeLazy<ComponentProps<PaginatorType>>('rel:"prev",children:');
const requirePaginator = extractAndLoadChunksLazy(['name:"SearchResults"'], new RegExp(`name:"StageChannelCall",renderLoader:.+?(?:${DefaultExtractAndLoadChunksRegex.source}).{0,30}?name:"SearchResults"`));

const ChannelMessage = findComponentByCodeLazy("childrenExecutedCommand:", ".hideAccessories");
const MessageRecord: new (data: any) => Message = findLazy(m => m.prototype?.addReactionBatch && m.prototype.isFirstMessageInForumPost);
const MessageDisplayCompact = getUserSettingLazy<boolean>("textAndImages", "messageDisplayCompact")!;

let SearchBar: ComponentType<SearchBarProps> | undefined;
export function setSearchBar(component: ComponentType<SearchBarProps>) {
    SearchBar = component;
}

export const filterByUser = (id: string): LogFilter => ({
    text: `${getIntlMessage("SEARCH_FILTER_FROM")}:${id} `,
    query: { author_id: [id] }
});

export const filterByChannel = (id: string): LogFilter => ({
    text: `${getIntlMessage("SEARCH_FILTER_IN")}:${id} `,
    query: { channel_id: [id] }
});

const setQueryText = (queryText: string) => FluxDispatcher.dispatch({ type: "SEARCH_QUERY_TEXT_CHANGE", id: SEARCH_CONTEXT_ID, queryText });

export function openLogsModal(filter?: LogFilter) {
    // The DMS search context is shared with Discord's cross-DM search, so give its text back afterwards
    const previousText = SearchQueryStore.getQueryText(SEARCH_CONTEXT_ID) ?? "";
    setQueryText(filter?.text ?? "");

    openModalLazy(async () => {
        await Promise.all([requireSearchBar(), requirePaginator()]);
        return props => (
            <ErrorBoundary>
                <LogsModal modalProps={props} initialQuery={filter?.query ?? {}} />
            </ErrorBoundary>
        );
    }, { onCloseCallback: () => setQueryText(previousText) });
}

function reviveMessage(data: string): Message {
    const UserRecord = UserStore.getCurrentUser().constructor as new (data: any) => User;
    const BasicMessageRecord = Object.getPrototypeOf(MessageRecord) as new (data: any) => BasicMessage;

    const json = JSON.parse(data);
    const date = (value: string | null | undefined) => value == null ? null : new Date(value);
    const withDates = (message: any) => ({ ...message, timestamp: date(message.timestamp), editedTimestamp: date(message.editedTimestamp) });

    return new MessageRecord({
        ...withDates(json),
        author: new UserRecord(json.author),
        firstEditTimestamp: date(json.firstEditTimestamp),
        editHistory: json.editHistory?.map(edit => ({ ...edit, timestamp: date(edit.timestamp) })),
        interaction: json.interaction && { ...json.interaction, user: new UserRecord(json.interaction.user) },
        poll: json.poll && { ...json.poll, expiry: moment(json.poll.expiry) },
        messageSnapshots: json.messageSnapshots?.map(snapshot => ({ ...snapshot, message: new BasicMessageRecord(withDates(snapshot.message)) }))
    });
}

function getChannelLabel(channel: Channel | undefined) {
    if (!channel) return "Unknown channel";

    const username = (id: string) => UserStore.getUser(id)?.username ?? id;
    if (channel.isDM()) return `@${username(channel.recipients[0])}`;
    if (channel.isGroupDM()) return channel.name || channel.recipients.map(username).join(", ");

    const guild = GuildStore.getGuild(channel.guild_id);
    return guild ? `#${channel.name} · ${guild.name}` : `#${channel.name}`;
}

function LogsSearchBar({ hasFilter, onSearch }: { hasFilter: boolean; onSearch(query: SearchQuery): void; }) {
    const queryText = useStateFromStores([SearchQueryStore], () => SearchQueryStore.getQueryText(SEARCH_CONTEXT_ID) ?? "");

    useEffect(() => {
        AutocompleteActions.initializeAutocomplete(SEARCH_CONTEXT);
    }, []);

    // Mute the channel's search bar behind the modal so it doesn't run its own search too.
    // Layout effects run before the search bar subscribes in its passive effect
    useLayoutEffect(() => {
        const { emitter } = ComponentDispatch;
        const muted = SEARCH_EVENTS.map(event => [event, emitter.listeners(event)] as const);
        for (const [event, listeners] of muted) listeners.forEach(listener => emitter.off(event, listener));

        return () => {
            for (const [event, listeners] of muted) listeners.forEach(listener => emitter.on(event, listener));
        };
    }, []);

    // Discord's search bar only searches when pressing enter, so reset the filters once the text is cleared
    useEffect(() => {
        if (!queryText && hasFilter) onSearch({});
    }, [queryText]);

    if (!SearchBar) return null;

    return (
        <SearchBar
            className={cl("search")}
            searchContext={SEARCH_CONTEXT}
            isSearching={false}
            hasResults={hasFilter}
            keyboardModeEnabled={false}
            placeholder="Search logged messages"
            onSearch={({ query }) => onSearch(query)}
        />
    );
}

const LoggedMessageEntry = ErrorBoundary.wrap(({ entry, onRemove, onJump }: { entry: LoggedMessage; onRemove(): void; onJump(): void; }) => {
    const message = useMemo(() => reviveMessage(entry.data), [entry.data]) as Message & { deleted?: boolean; };
    const channel = useStateFromStores([ChannelStore], () => ChannelStore.getChannel(message.channel_id));
    const compact = MessageDisplayCompact.useSetting();

    const status = entry.deletedAt != null
        ? `Deleted ${moment(entry.deletedAt).calendar()}`
        : `Edited ${moment(entry.editedAt).calendar()}`;

    return (
        <div className={cl("entry")}>
            <div className={cl("entry-header")}>
                <span className={cl("channel")}>{getChannelLabel(channel)}</span>
                <span>{status}</span>
                <div className={cl("entry-actions")}>
                    {channel && <TextButton variant="link" onClick={onJump}>Jump</TextButton>}
                    <TextButton variant="danger" onClick={onRemove}>Remove</TextButton>
                </div>
            </div>
            <div className={classes(cl("message"), message.deleted && "messagelogger-deleted")}>
                {channel
                    ? (
                        <ChannelMessage
                            id={`vc-bml-${message.id}`}
                            message={message}
                            channel={channel}
                            subscribeToComponentDispatch={false}
                            compact={compact}
                        />
                    )
                    : (
                        <div className={cl("fallback")}>
                            <span className={cl("fallback-author")}>{message.author.username}</span>
                            {parseEditContent(message.content, message)}
                        </div>
                    )
                }
            </div>
        </div>
    );
});

function LogsModal({ modalProps, initialQuery }: { modalProps: RenderModalProps; initialQuery: SearchQuery; }) {
    const [query, setQuery] = useState(initialQuery);
    const [kind, setKind] = useState<LogKind>("all");
    const [page, setPage] = useState(1);
    const [signal, refetch] = useForceUpdater(true);
    const scrollerRef = useRef<HTMLDivElement>(null);

    const [result, error] = useAwaiter<LogPage | null>(
        () => Native.queryMessages(query, kind, (page - 1) * PAGE_SIZE, PAGE_SIZE),
        { fallbackValue: null, deps: [query, kind, page, signal] }
    );

    const changeFilter = (update: () => void) => {
        update();
        setPage(1);
        scrollerRef.current?.scrollTo({ top: 0 });
    };

    const confirmClear = () => openModal(props => (
        <ConfirmModal
            {...props}
            title="Clear message logs?"
            subtitle="This permanently deletes every logged message from the database."
            confirmText="Clear Logs"
            onConfirm={async () => {
                await Native.clearMessages();
                changeFilter(refetch);
            }}
        />
    ));

    return (
        <Modal
            {...modalProps}
            size="lg"
            title="Message Logs"
            subtitle={result && `${result.total} logged ${result.total === 1 ? "message" : "messages"}`}
            scrollerRef={scrollerRef}
            input={
                <div className={cl("controls")}>
                    <LogsSearchBar
                        hasFilter={Object.keys(query).length > 0}
                        onSearch={q => changeFilter(() => setQuery(q))}
                    />
                    <TabBar
                        type="top"
                        look="brand"
                        className={cl("tab-bar")}
                        selectedItem={kind}
                        onItemSelect={(k: LogKind) => changeFilter(() => setKind(k))}
                    >
                        <TabBar.Item id="all" className="vc-settings-tab-bar-item">All</TabBar.Item>
                        <TabBar.Item id="deleted" className="vc-settings-tab-bar-item">Deleted</TabBar.Item>
                        <TabBar.Item id="edited" className="vc-settings-tab-bar-item">Edited</TabBar.Item>
                    </TabBar>
                </div>
            }
            actions={[{ text: "Clear Logs", variant: "critical-primary", onClick: confirmClear }]}
        >
            <div className={cl("results")}>
                {error && <div className={cl("empty")}>Failed to load the logs: {String(error)}</div>}
                {result?.total === 0 && <div className={cl("empty")}>No logged messages</div>}

                {result?.messages.map(entry => (
                    <LoggedMessageEntry
                        key={entry.id}
                        entry={entry}
                        onRemove={async () => {
                            await Native.deleteMessage(entry.id);
                            refetch();
                        }}
                        onJump={() => {
                            const channel = ChannelStore.getChannel(entry.channelId);
                            NavigationRouter.transitionTo(`/channels/${channel.guild_id ?? "@me"}/${entry.channelId}/${entry.id}`);
                            modalProps.onClose();
                        }}
                    />
                ))}

                {result && result.total > PAGE_SIZE && (
                    <Paginator
                        currentPage={page}
                        maxVisiblePages={9}
                        pageSize={PAGE_SIZE}
                        totalCount={result.total}
                        onPageChange={p => {
                            setPage(p);
                            scrollerRef.current?.scrollTo({ top: 0 });
                        }}
                    />
                )}
            </div>
        </Modal>
    );
}
