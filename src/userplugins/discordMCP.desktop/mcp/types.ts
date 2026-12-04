/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Shared by the renderer (MCP server) and main process (HTTP transport), so this must not import anything

export const LATEST_PROTOCOL_VERSION = "2025-11-25";
export const SUPPORTED_PROTOCOL_VERSIONS = [LATEST_PROTOCOL_VERSION, "2025-06-18", "2025-03-26", "2024-11-05"];

export const enum ErrorCode {
    ParseError = -32700,
    InvalidRequest = -32600,
    MethodNotFound = -32601,
    InvalidParams = -32602,
    InternalError = -32603,
}

export type JsonRpcId = string | number;

export interface JsonRpcRequest {
    jsonrpc: "2.0";
    id: JsonRpcId;
    method: string;
    params?: Record<string, any>;
}

export interface JsonRpcNotification {
    jsonrpc: "2.0";
    method: string;
    params?: Record<string, any>;
}

export interface JsonRpcError {
    code: number;
    message: string;
    data?: unknown;
}

export interface JsonRpcResponse {
    jsonrpc: "2.0";
    id: JsonRpcId | null;
    result?: unknown;
    error?: JsonRpcError;
}

export type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse;

export interface ClientInfo {
    name: string;
    version: string;
    title?: string;
}

/** Passed from the transport to the server with every message */
export interface RequestContext {
    sessionId: string;
    client: ClientInfo;
}

export interface TransportOptions {
    host: string;
    port: number;
    /** Empty string disables authentication */
    token: string;
    allowedOrigins: string[];
}

export interface SessionInfo {
    id: string;
    client: ClientInfo;
    protocolVersion: string;
    createdAt: number;
    lastSeen: number;
}

export interface ServerStatus {
    running: boolean;
    url?: string;
    error?: string;
    sessions: SessionInfo[];
}

export const MCP_PATH = "/mcp";

export const isRequest = (m: JsonRpcMessage): m is JsonRpcRequest => "method" in m && "id" in m && m.id != null;
export const isNotification = (m: JsonRpcMessage): m is JsonRpcNotification => "method" in m && !("id" in m && m.id != null);

export const rpcError = (id: JsonRpcId | null, code: number, message: string, data?: unknown): JsonRpcResponse =>
    ({ jsonrpc: "2.0", id, error: data === undefined ? { code, message } : { code, message, data } });

export const rpcResult = (id: JsonRpcId, result: unknown): JsonRpcResponse =>
    ({ jsonrpc: "2.0", id, result });
