/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import {
    ErrorCode, isRequest, JsonRpcMessage, JsonRpcRequest, JsonRpcResponse, LATEST_PROTOCOL_VERSION,
    RequestContext, rpcError, rpcResult, SUPPORTED_PROTOCOL_VERSIONS
} from "./types";

export interface JsonSchema {
    type?: "string" | "number" | "integer" | "boolean" | "array" | "object";
    description?: string;
    properties?: Record<string, JsonSchema>;
    required?: readonly string[];
    items?: JsonSchema;
    enum?: readonly (string | number)[];
    minimum?: number;
    maximum?: number;
    minLength?: number;
    maxLength?: number;
    pattern?: string;
    default?: unknown;
    additionalProperties?: boolean;
}

export interface ToolAnnotations {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
}

export interface ToolDefinition<Args = any> {
    name: string;
    title: string;
    description: string;
    inputSchema: JsonSchema & { type: "object"; };
    annotations?: ToolAnnotations;
    /** The returned value is sent to the agent, as is for strings and as JSON otherwise. Throw to report an error */
    run(args: Args, ctx: RequestContext): unknown;
}

export interface McpServerOptions {
    info: { name: string; title: string; version: string; };
    getInstructions(): string | undefined;
    getTools(): ToolDefinition[];
    onInitialize?(ctx: RequestContext): void;
    onToolCall?(tool: ToolDefinition, args: unknown, ctx: RequestContext, error?: unknown): void;
}

function typeOf(value: unknown) {
    if (Array.isArray(value)) return "array";
    if (value === null) return "null";
    return typeof value;
}

function validate(schema: JsonSchema, value: unknown, path = ""): string | undefined {
    const type = typeOf(value);
    const name = path || "arguments";

    switch (schema.type) {
        case "integer":
            if (!Number.isInteger(value)) return `${name} must be an integer`;
            break;
        case "number":
            if (type !== "number") return `${name} must be a number`;
            break;
        case undefined:
            break;
        default:
            if (type !== schema.type) return `${name} must be of type ${schema.type}, got ${type}`;
    }

    if (schema.enum && !schema.enum.includes(value as any))
        return `${name} must be one of ${schema.enum.map(v => JSON.stringify(v)).join(", ")}`;

    if (typeof value === "number") {
        if (schema.minimum != null && value < schema.minimum) return `${name} must be >= ${schema.minimum}`;
        if (schema.maximum != null && value > schema.maximum) return `${name} must be <= ${schema.maximum}`;
    }

    if (typeof value === "string") {
        if (schema.minLength != null && value.length < schema.minLength) return `${name} must be at least ${schema.minLength} characters`;
        if (schema.maxLength != null && value.length > schema.maxLength) return `${name} must be at most ${schema.maxLength} characters`;
        if (schema.pattern != null && !new RegExp(schema.pattern).test(value)) return `${name} must match ${schema.pattern}`;
    }

    if (Array.isArray(value) && schema.items) {
        for (let i = 0; i < value.length; i++) {
            const error = validate(schema.items, value[i], `${path}[${i}]`);
            if (error) return error;
        }
    }

    if (type === "object" && schema.properties) {
        const obj = value as Record<string, unknown>;
        for (const key of schema.required ?? []) {
            if (obj[key] == null) return `Missing required argument ${path ? `${path}.` : ""}${key}`;
        }
        for (const [key, propSchema] of Object.entries(schema.properties)) {
            if (obj[key] == null) continue;
            const error = validate(propSchema, obj[key], path ? `${path}.${key}` : key);
            if (error) return error;
        }
    }
}

const textResult = (text: string, isError = false) => ({
    content: [{ type: "text", text }],
    ...(isError && { isError })
});

export function createMcpServer(options: McpServerOptions) {
    const findTool = (name: unknown) => options.getTools().find(t => t.name === name);

    async function callTool(req: JsonRpcRequest, ctx: RequestContext) {
        const { name, arguments: args = {} } = req.params ?? {};
        const tool = findTool(name);
        if (!tool)
            return rpcError(req.id, ErrorCode.InvalidParams, `Unknown or disabled tool: ${name}`);

        // Invalid arguments are reported as tool errors (not protocol errors) so the model can correct itself
        const invalid = validate(tool.inputSchema, args);
        if (invalid) {
            options.onToolCall?.(tool, args, ctx, invalid);
            return rpcResult(req.id, textResult(`Invalid arguments: ${invalid}`, true));
        }

        try {
            const result = await tool.run(args, ctx);
            options.onToolCall?.(tool, args, ctx);
            return rpcResult(req.id, textResult(typeof result === "string" ? result : JSON.stringify(result ?? null)));
        } catch (e) {
            options.onToolCall?.(tool, args, ctx, e);
            return rpcResult(req.id, textResult(e instanceof Error ? e.message : String(e), true));
        }
    }

    function initialize(req: JsonRpcRequest, ctx: RequestContext) {
        const requested = req.params?.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION;

        options.onInitialize?.(ctx);

        return rpcResult(req.id, {
            protocolVersion,
            capabilities: { tools: { listChanged: false } },
            serverInfo: options.info,
            instructions: options.getInstructions()
        });
    }

    async function handleRequest(req: JsonRpcRequest, ctx: RequestContext): Promise<JsonRpcResponse> {
        switch (req.method) {
            case "initialize":
                return initialize(req, ctx);
            case "ping":
                return rpcResult(req.id, {});
            case "tools/list":
                return rpcResult(req.id, {
                    tools: options.getTools().map(({ name, title, description, inputSchema, annotations }) => ({
                        name,
                        title,
                        description,
                        inputSchema,
                        annotations: { title, ...annotations }
                    }))
                });
            case "tools/call":
                return callTool(req, ctx);
            default:
                return rpcError(req.id, ErrorCode.MethodNotFound, `Method not found: ${req.method}`);
        }
    }

    /** Handles one JSON-RPC message. Returns a response for requests and undefined for notifications */
    return async function handleMessage(message: JsonRpcMessage, ctx: RequestContext) {
        if (!isRequest(message)) return;

        try {
            return await handleRequest(message, ctx);
        } catch (e) {
            return rpcError(message.id, ErrorCode.InternalError, e instanceof Error ? e.message : String(e));
        }
    };
}
