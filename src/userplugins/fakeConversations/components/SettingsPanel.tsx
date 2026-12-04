/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Settings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Paragraph } from "@components/Paragraph";
import { OptionComponentMap } from "@components/settings/tabs/plugins/components";
import { SettingsSection } from "@components/settings/tabs/plugins/components/Common";
import { copyWithToast } from "@utils/discord";
import { PluginSettingDef } from "@utils/types";
import { Alerts, showToast, useEffect, useRef, useState } from "@webpack/common";

import {
    getAdminStatus,
    isAdminSupported,
    onAdminStatus,
    regenerateAdminToken,
    syncAdminServer,
} from "../admin";
import {
    getCallAudioInfo,
    isCallAudioPlaying,
    playCallAudio,
    removeCallAudio,
    setCallAudio,
    stopCallAudio,
} from "../callAudio";
import { formatDuration } from "../discord";
import { setFakeMode } from "../fakeMode";
import { categories, keybindSettings, SettingKey, settings } from "../settings";
import { data, emptyData, isFakeMode, onChange, replaceData } from "../state";
import { openControlCenter } from "./ControlCenter";
import { KeybindRecorder } from "./KeybindRecorder";

const ADMIN_KEYS = new Set<SettingKey>(["adminEnabled", "adminHost", "adminPort"]);

export function useVersion() {
    const [, setTick] = useState(0);
    useEffect(() => onChange(() => setTick(t => t + 1)), []);
}

function Option({ id }: { id: SettingKey }) {
    const pluginSettings = Settings.plugins.FakeConversations;
    const def = settings.def[id] as PluginSettingDef;
    const [value, setValue] = useState<string>(pluginSettings[id] ?? "");

    const onChangeValue = (newValue: any) => {
        pluginSettings[id] = newValue;
        if (ADMIN_KEYS.has(id)) void syncAdminServer();
    };

    if (keybindSettings.has(id) && "description" in def) {
        return (
            <SettingsSection id={id} description={def.description} inlineSetting>
                <KeybindRecorder
                    value={value}
                    onChange={v => {
                        setValue(v);
                        onChangeValue(v);
                    }}
                />
            </SettingsSection>
        );
    }

    const Component = OptionComponentMap[def.type];
    return (
        <Component
            id={id}
            setting={def}
            onChange={onChangeValue}
            pluginSettings={pluginSettings}
            definedSettings={settings}
            closePluginSettings={() => {}}
        />
    );
}

function FakeModeExtra() {
    useVersion();
    const active = isFakeMode();
    return (
        <div className="vc-fc-extra">
            <Paragraph>
                Fake Mode is <b>{active ? "on" : "off"}</b>. Press{" "}
                <kbd className="vc-fc-kbd">{settings.store.toggleKeybind || "your keybind"}</kbd>{" "}
                anywhere in Discord to toggle it silently.
            </Paragraph>
            <Button
                size="small"
                variant={active ? "secondary" : "primary"}
                onClick={() => setFakeMode(!active)}
            >
                {active ? "Turn off Fake Mode" : "Turn on Fake Mode"}
            </Button>
        </div>
    );
}

function CallAudioExtra() {
    useVersion();
    const input = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const audio = getCallAudioInfo();

    const choose = async (file: File | undefined) => {
        if (!file) return;
        setBusy(true);
        try {
            await setCallAudio({ name: file.name, type: file.type, data: await file.arrayBuffer() });
            showToast({ text: "Audio file saved", variant: "success" });
        } catch (e) {
            showToast({ text: e instanceof Error ? e.message : String(e), variant: "critical" });
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="vc-fc-extra">
            <Paragraph>
                {audio ? (
                    <>
                        Audio file: <b>{audio.name}</b> (
                        {Number.isFinite(audio.duration)
                            ? formatDuration(Math.round(audio.duration))
                            : "unknown length"}
                        , {(audio.size / 1024 / 1024).toFixed(1)} MB)
                    </>
                ) : (
                    "No audio file yet. Pick an MP3 and it plays as the other person's voice once you're both in a fake call."
                )}
            </Paragraph>
            <input
                ref={input}
                type="file"
                accept="audio/*,.mp3"
                style={{ display: "none" }}
                onChange={e => {
                    void choose(e.currentTarget.files?.[0]);
                    e.currentTarget.value = "";
                }}
            />
            <div className="vc-fc-row">
                <Button size="small" disabled={busy} onClick={() => input.current?.click()}>
                    {busy ? "Saving…" : audio ? "Replace audio file" : "Choose audio file"}
                </Button>
                {audio &&
                    (isCallAudioPlaying() ? (
                        <Button size="small" variant="secondary" onClick={stopCallAudio}>
                            Stop
                        </Button>
                    ) : (
                        <Button size="small" variant="secondary" onClick={() => playCallAudio()}>
                            Preview
                        </Button>
                    ))}
                {audio && (
                    <Button
                        size="small"
                        variant="dangerSecondary"
                        onClick={() => void removeCallAudio()}
                    >
                        Remove
                    </Button>
                )}
            </div>
        </div>
    );
}

function AdminExtra() {
    const [status, setStatus] = useState(getAdminStatus());
    const { adminToken } = settings.use(["adminToken"]);
    useEffect(() => onAdminStatus(setStatus), []);

    if (!isAdminSupported()) {
        return (
            <Paragraph className="vc-fc-extra">
                The admin panel needs the Discord desktop app or Vesktop, browsers can't host a web
                server.
            </Paragraph>
        );
    }

    return (
        <div className="vc-fc-extra">
            <Paragraph>
                {status.running
                    ? "The admin panel is running. Open one of these addresses on a device in the same network:"
                    : isFakeMode()
                      ? settings.store.adminEnabled
                          ? "The admin panel isn't running."
                          : "Enable the admin panel above to start it."
                      : "The admin panel starts automatically when you turn on Fake Mode."}
            </Paragraph>
            {status.error && <Paragraph className="vc-fc-error">{status.error}</Paragraph>}
            {status.urls.map(url => (
                <div key={url} className="vc-fc-row">
                    <code className="vc-fc-code">{url}</code>
                    <Button size="small" variant="secondary" onClick={() => copyWithToast(url)}>
                        Copy
                    </Button>
                </div>
            ))}
            <div className="vc-fc-row">
                <Paragraph>Access code:</Paragraph>
                <code className="vc-fc-code">
                    {adminToken || "generated when the panel starts"}
                </code>
                {adminToken && (
                    <Button
                        size="small"
                        variant="secondary"
                        onClick={() => copyWithToast(adminToken)}
                    >
                        Copy
                    </Button>
                )}
                <Button size="small" variant="secondary" onClick={() => regenerateAdminToken()}>
                    New code
                </Button>
            </div>
            <Paragraph className="vc-fc-muted">
                Anyone with the code can read the conversations listed in the panel and control fake
                ones, so only share it with devices you trust.
            </Paragraph>
        </div>
    );
}

function DataExtra() {
    useVersion();

    const exportData = () =>
        copyWithToast(JSON.stringify(data), "Copied all fake data to your clipboard");
    const importData = async () => {
        try {
            const parsed = JSON.parse(await navigator.clipboard.readText());
            if (parsed?.version !== 1 || !Array.isArray(parsed.messages))
                throw new Error("Not Fake Conversations data");
            replaceData(parsed);
            showToast({ text: "Imported fake data", variant: "success" });
        } catch (e) {
            showToast({
                text: `Import failed: ${e instanceof Error ? e.message : e}`,
                variant: "critical",
            });
        }
    };
    const clearAll = () =>
        Alerts.show({
            title: "Delete all fake data?",
            body: "This removes every fake message, local edit, detached conversation, fake friend and fake status. It can't be undone.",
            confirmText: "Delete everything",
            confirmColor: "vc-fc-danger-btn",
            cancelText: "Cancel",
            onConfirm: () => replaceData(emptyData()),
        });

    return (
        <div className="vc-fc-extra">
            <Paragraph>
                {data.messages.length} fake messages, {Object.keys(data.overrides).length}{" "}
                conversations with local edits, {Object.keys(data.detached).length} detached
                conversations, {Object.keys(data.relationships).length} fake friends and{" "}
                {Object.keys(data.presences).length} fake statuses.
            </Paragraph>
            <div className="vc-fc-row">
                <Button size="small" onClick={() => openControlCenter()}>
                    Open Control Center
                </Button>
                <Button size="small" variant="secondary" onClick={exportData}>
                    Export to clipboard
                </Button>
                <Button size="small" variant="secondary" onClick={importData}>
                    Import from clipboard
                </Button>
                <Button size="small" variant="dangerPrimary" onClick={clearAll}>
                    Delete everything
                </Button>
            </div>
        </div>
    );
}

const EXTRAS = {
    admin: AdminExtra,
    calls: CallAudioExtra,
    data: DataExtra,
    fakeMode: FakeModeExtra,
};

export function SettingsPanel() {
    const [active, setActive] = useState(categories[0].id);
    const category = categories.find(c => c.id === active) ?? categories[0];
    const Extra = category.extra && EXTRAS[category.extra];

    return (
        <div className="vc-fc-settings">
            <div className="vc-fc-tabs" role="tablist">
                {categories.map(c => (
                    <button
                        key={c.id}
                        role="tab"
                        aria-selected={c.id === active}
                        className={c.id === active ? "vc-fc-tab vc-fc-tab-active" : "vc-fc-tab"}
                        onClick={() => setActive(c.id)}
                    >
                        {c.name}
                    </button>
                ))}
            </div>
            <Paragraph className="vc-fc-muted">{category.description}</Paragraph>
            {category.keys.map(key => (
                <ErrorBoundary noop key={key}>
                    <Option id={key} />
                </ErrorBoundary>
            ))}
            {Extra && (
                <ErrorBoundary noop>
                    <Extra />
                </ErrorBoundary>
            )}
        </div>
    );
}
