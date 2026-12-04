/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { isPluginEnabled } from "@api/PluginManager";
import { Button } from "@components/Button";
import { Card } from "@components/Card";
import { CodeBlock } from "@components/CodeBlock";
import { Flex } from "@components/Flex";
import { FormSwitch } from "@components/FormSwitch";
import { Heading } from "@components/Heading";
import { Margins } from "@components/margins";
import { Paragraph } from "@components/Paragraph";
import { copyWithToast } from "@utils/discord";
import { moment, useEffect, useState } from "@webpack/common";

import { generateToken, Native, restartServer } from "./bridge";
import type { ServerStatus } from "./mcp/types";
import { settings } from "./settings";
import { allTools } from "./tools";
import { cl, isWriteTool } from "./utils";

function useServerStatus() {
    const [status, setStatus] = useState<ServerStatus | null>(null);

    useEffect(() => {
        const update = () => Native.getServerStatus().then(setStatus);
        update();
        const interval = setInterval(update, 2000);
        return () => clearInterval(interval);
    }, []);

    return [status, setStatus] as const;
}

function getClientConfigs(url: string, token: string) {
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;

    return {
        claudeCode: `claude mcp add --transport http discord ${url}${token ? ` --header "Authorization: Bearer ${token}"` : ""}`,
        json: JSON.stringify({ mcpServers: { discord: { type: "http", url, headers } } }, null, 2)
    };
}

export function ServerStatusPanel() {
    const [status, setStatus] = useServerStatus();
    const { authToken, requireAuth } = settings.use(["authToken", "requireAuth"]);

    if (!isPluginEnabled("DiscordMCP")) {
        return <Card variant="info">Enable the plugin to start the MCP server.</Card>;
    }

    if (!status) return null;

    const token = requireAuth ? authToken : "";
    const configs = status.url && getClientConfigs(status.url, token);

    return (
        <div className={cl("panel")}>
            <Card variant={status.running ? "success" : "danger"}>
                <Heading tag="h4">{status.running ? "Server running" : "Server not running"}</Heading>
                <Paragraph>
                    {status.running ? status.url : status.error ?? "The server is starting or was stopped."}
                </Paragraph>
                {status.running && !requireAuth && (
                    <Paragraph className={Margins.top8}>
                        Authentication is off. Any program on this computer can use your Discord account.
                    </Paragraph>
                )}
            </Card>

            <Flex gap="0.5em" flexWrap="wrap" className={Margins.top16}>
                {configs && <>
                    <Button size="small" onClick={() => copyWithToast(status.url!)}>Copy URL</Button>
                    <Button size="small" variant="secondary" onClick={() => copyWithToast(configs.claudeCode)}>Copy Claude Code command</Button>
                    <Button size="small" variant="secondary" onClick={() => copyWithToast(configs.json)}>Copy JSON config</Button>
                </>}
                {token && <Button size="small" variant="secondary" onClick={() => copyWithToast(token, "Token copied!")}>Copy token</Button>}
                <Button
                    size="small"
                    variant="dangerSecondary"
                    onClick={() => {
                        settings.store.authToken = generateToken();
                        copyWithToast(settings.store.authToken, "New token copied! Update it in your agents");
                    }}
                >
                    Regenerate token
                </Button>
                <Button size="small" variant="secondary" onClick={() => restartServer().then(setStatus)}>Restart server</Button>
            </Flex>

            {configs && (
                <>
                    <Heading tag="h5" className={Margins.top16}>Connecting an agent</Heading>
                    <Paragraph>
                        Use the Streamable HTTP transport. Claude Code, Cursor, VS Code and most other clients accept this config:
                    </Paragraph>
                    <CodeBlock lang="json" content={token ? configs.json.replace(token, "<your token>") : configs.json} />
                </>
            )}

            <Heading tag="h5" className={Margins.top16}>Connected agents</Heading>
            {status.sessions.length
                ? status.sessions.map(s => (
                    <Paragraph key={s.id}>
                        <strong>{s.client.title || s.client.name}</strong> {s.client.version} · active {moment(s.lastSeen).fromNow()}
                    </Paragraph>
                ))
                : <Paragraph>No agents connected.</Paragraph>
            }
        </div>
    );
}

export function ToolsPanel() {
    const { toolStates = {}, readOnly } = settings.use(["toolStates", "readOnly"]);

    const categories = Object.groupBy(allTools, t => t.category);

    return (
        <div className={cl("panel")}>
            <Heading tag="h4">Tools</Heading>
            <Paragraph>
                Choose what agents can do. Agents may need to reconnect to see changes.
                {readOnly && " Read-only mode is on, so tools that change anything are disabled."}
            </Paragraph>

            {Object.entries(categories).map(([category, tools]) => (
                <section key={category} className={Margins.top16}>
                    <Heading tag="h5" className={Margins.bottom8}>{category}</Heading>
                    {tools!.map(tool => {
                        const blocked = readOnly && isWriteTool(tool);
                        return (
                            <FormSwitch
                                key={tool.name}
                                title={<>{tool.title} <code className={cl("tool-name")}>{tool.name}</code></>}
                                description={tool.description}
                                value={!blocked && (toolStates[tool.name] ?? tool.defaultEnabled)}
                                disabled={blocked}
                                onChange={enabled => {
                                    settings.store.toolStates = { ...settings.store.toolStates, [tool.name]: enabled };
                                }}
                            />
                        );
                    })}
                </section>
            ))}
        </div>
    );
}
