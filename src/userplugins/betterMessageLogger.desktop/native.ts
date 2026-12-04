/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { DatabaseSync, SQLInputValue } from "node:sqlite";

import { DATA_DIR } from "@main/utils/constants";
import { IpcMainInvokeEvent } from "electron";
import { mkdirSync } from "fs";
import { dirname, join } from "path";

import type { LogEntry, LoggedMessage, LogKind, LogPage, SearchQuery } from "./types";

interface MessageData {
    content: string;
    deleted?: boolean;
    editHistory?: { timestamp: string; content: string; }[];
    firstEditTimestamp?: string;
    attachments?: { id: string; deleted?: boolean; }[];
}

interface Row {
    data: string;
    deleted_at: number | null;
    edited_at: number | null;
}

const DB_PATH = join(DATA_DIR, "BetterMessageLogger", "messages.db");
const DISCORD_EPOCH = 1420070400000;

let dbPromise: Promise<DatabaseSync> | undefined;

// Imported lazily so a missing node:sqlite can only break this plugin, not the whole main process
async function openDb() {
    const { DatabaseSync } = await import("node:sqlite");

    mkdirSync(dirname(DB_PATH), { recursive: true });
    const db = new DatabaseSync(DB_PATH);
    db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;

        CREATE TABLE IF NOT EXISTS messages (
            id TEXT PRIMARY KEY,
            channel_id TEXT NOT NULL,
            author_id TEXT NOT NULL,
            author_type TEXT NOT NULL,
            timestamp INTEGER NOT NULL,
            deleted_at INTEGER,
            edited_at INTEGER,
            logged_at INTEGER NOT NULL,
            pinned INTEGER NOT NULL,
            has TEXT NOT NULL,
            mentions TEXT NOT NULL,
            search_text TEXT NOT NULL,
            data TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS messages_logged_at ON messages (logged_at);
        CREATE INDEX IF NOT EXISTS messages_author_id ON messages (author_id);
        CREATE INDEX IF NOT EXISTS messages_channel_id ON messages (channel_id);
    `);

    return db;
}

const getDb = () => dbPromise ??= openDb();

const maxOrNull = (a: number | null, b: number | null) => a == null ? b : b == null ? a : Math.max(a, b);

// Discord only keeps edit history and deleted attachments in memory, so after a restart a message only knows its newer edits
function mergeData(prev: MessageData, next: MessageData): MessageData {
    const edits = new Map([...prev.editHistory ?? [], ...next.editHistory ?? []].map(e => [e.timestamp, e]));
    const attachmentIds = new Set(next.attachments?.map(a => a.id));

    return {
        ...next,
        deleted: next.deleted || prev.deleted,
        editHistory: [...edits.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp)),
        firstEditTimestamp: [prev.firstEditTimestamp, next.firstEditTimestamp].filter(Boolean).sort()[0],
        attachments: [
            ...next.attachments ?? [],
            ...prev.attachments?.filter(a => a.deleted && !attachmentIds.has(a.id)) ?? []
        ]
    };
}

export async function saveMessages(_: IpcMainInvokeEvent, entries: LogEntry[]) {
    const db = await getDb();
    const select = db.prepare("SELECT data, deleted_at, edited_at FROM messages WHERE id = ?");
    const upsert = db.prepare(`
        INSERT OR REPLACE INTO messages
            (id, channel_id, author_id, author_type, timestamp, deleted_at, edited_at, logged_at, pinned, has, mentions, search_text, data)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    db.exec("BEGIN");
    try {
        for (const entry of entries) {
            const existing = select.get(entry.id) as Row | undefined;
            const data: MessageData = existing
                ? mergeData(JSON.parse(existing.data), JSON.parse(entry.data))
                : JSON.parse(entry.data);

            const deletedAt = existing?.deleted_at ?? entry.deletedAt;
            const editedAt = maxOrNull(existing?.edited_at ?? null, entry.editedAt);
            const searchText = [data.content, ...data.editHistory?.map(e => e.content) ?? []].join("\n").toLowerCase();

            upsert.run(
                entry.id,
                entry.channelId,
                entry.authorId,
                entry.authorType,
                entry.timestamp,
                deletedAt,
                editedAt,
                maxOrNull(deletedAt, editedAt) ?? Date.now(),
                entry.pinned ? 1 : 0,
                JSON.stringify(entry.has),
                JSON.stringify(entry.mentions),
                searchText,
                JSON.stringify(data)
            );
        }
        db.exec("COMMIT");
    } catch (e) {
        db.exec("ROLLBACK");
        throw e;
    }
}

const snowflakeToTimestamp = (id: string) => Number(BigInt(id) >> 22n) + DISCORD_EPOCH;
const placeholders = (values: unknown[]) => values.map(() => "?").join(", ");

export async function queryMessages(_: IpcMainInvokeEvent, query: SearchQuery, kind: LogKind, offset: number, limit: number): Promise<LogPage> {
    const db = await getDb();
    const where: string[] = [];
    const params: SQLInputValue[] = [];

    const add = (sql: string, ...values: SQLInputValue[]) => {
        where.push(sql);
        params.push(...values);
    };
    const addList = (column: string, values: string[]) => {
        const included = values.filter(v => !v.startsWith("-"));
        const excluded = values.filter(v => v.startsWith("-")).map(v => v.slice(1));
        if (included.length) add(`${column} IN (${placeholders(included)})`, ...included);
        if (excluded.length) add(`${column} NOT IN (${placeholders(excluded)})`, ...excluded);
    };

    if (kind === "deleted") add("deleted_at IS NOT NULL");
    if (kind === "edited") add("edited_at IS NOT NULL");

    if (query.author_id) addList("author_id", query.author_id);
    if (query.channel_id) addList("channel_id", query.channel_id);
    if (query.author_type) addList("author_type", query.author_type);

    if (query.mentions?.length)
        add(`EXISTS (SELECT 1 FROM json_each(mentions) WHERE value IN (${placeholders(query.mentions)}))`, ...query.mentions);

    for (const has of query.has ?? []) {
        const negated = has.startsWith("-");
        add(`${negated ? "NOT " : ""}EXISTS (SELECT 1 FROM json_each(has) WHERE value = ?)`, negated ? has.slice(1) : has);
    }

    if (query.pinned?.length) add("pinned = ?", query.pinned.some(Boolean) ? 1 : 0);
    if (query.min_id) add("timestamp > ?", snowflakeToTimestamp(query.min_id));
    if (query.max_id) add("timestamp < ?", snowflakeToTimestamp(query.max_id));

    for (const word of query.content?.toLowerCase().replaceAll('"', "").split(/\s+/) ?? []) {
        if (word) add("instr(search_text, ?) > 0", word);
    }

    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const { total } = db.prepare(`SELECT COUNT(*) AS total FROM messages ${whereSql}`).get(...params) as { total: number; };
    const messages = db.prepare(`
        SELECT id, channel_id AS channelId, data, deleted_at AS deletedAt, edited_at AS editedAt FROM messages ${whereSql}
        ORDER BY logged_at DESC LIMIT ? OFFSET ?
    `).all(...params, limit, offset) as unknown as LoggedMessage[];

    return { total, messages };
}

export async function deleteMessage(_: IpcMainInvokeEvent, id: string) {
    const db = await getDb();
    db.prepare("DELETE FROM messages WHERE id = ?").run(id);
}

export async function clearMessages() {
    const db = await getDb();
    db.exec("DELETE FROM messages");
}
