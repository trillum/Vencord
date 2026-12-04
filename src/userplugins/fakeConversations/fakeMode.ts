/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { plugins } from "@api/PluginManager";

import { endCall } from "./calls";
import { logger, playDiscordSound, unwrapAll, wrapMethod } from "./discord";
import { settings } from "./settings";
import { isFakeMode, setFakeModeFlag } from "./state";

const unwraps: (() => void)[] = [];
const modeListeners = new Set<(active: boolean) => void>();

export function onFakeModeChange(listener: (active: boolean) => void) {
    modeListeners.add(listener);
    return () => void modeListeners.delete(listener);
}

export function setFakeMode(active: boolean, options: { silent?: boolean } = {}) {
    if (isFakeMode() === active) return;

    // Leaving Fake Mode should never leave a fake call on screen
    if (!active) endCall({ silent: true });

    setFakeModeFlag(active);
    settings.store.fakeModeActive = active;

    if (!options.silent && (active || settings.store.toggleSoundOff)) playToggleSound();

    for (const listener of modeListeners) {
        try {
            listener(active);
        } catch (e) {
            logger.error("Fake Mode listener failed", e);
        }
    }
}

export const toggleFakeMode = () => setFakeMode(!isFakeMode());

function playToggleSound() {
    const { toggleSound, toggleVolume } = settings.store;
    if (toggleSound === "none" || toggleVolume <= 0) return;

    try {
        playDiscordSound(toggleSound, toggleVolume / 100);
    } catch (e) {
        logger.error("Failed to play toggle sound", e);
    }
}

// --- keybinds -----------------------------------------------------------------

const MODIFIERS = ["Control", "Shift", "Alt", "Meta"];

/** Turns a keyboard event into a string like "Ctrl+Shift+F6". Uses physical keys so layouts don't matter */
export function eventToKeybind(e: KeyboardEvent) {
    if (MODIFIERS.includes(e.key)) return null;

    const parts: string[] = [];
    if (e.ctrlKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    if (e.metaKey) parts.push("Meta");

    const key = e.code.startsWith("Key")
        ? e.code.slice(3)
        : e.code.startsWith("Digit")
          ? e.code.slice(5)
          : e.code || e.key;
    parts.push(key);
    return parts.join("+");
}

const keybindHandlers = new Map<
    "toggleKeybind" | "controlCenterKeybind" | "composerKeybind",
    () => void
>();

export function setKeybindHandler(
    setting: "controlCenterKeybind" | "composerKeybind",
    handler: () => void,
) {
    keybindHandlers.set(setting, handler);
}

let recording = false;
/** Pauses keybinds while a keybind recorder is listening */
export const setRecordingKeybind = (value: boolean) => void (recording = value);

function onKeyDown(e: KeyboardEvent) {
    if (recording || e.repeat) return;

    const combo = eventToKeybind(e);
    if (!combo) return;

    for (const [setting, handler] of keybindHandlers) {
        const bound = settings.store[setting];
        if (!bound || bound.toLowerCase() !== combo.toLowerCase()) continue;

        e.preventDefault();
        e.stopPropagation();
        try {
            handler();
        } catch (err) {
            logger.error(`Keybind ${setting} failed`, err);
        }
        return;
    }
}

// --- settings footer ------------------------------------------------------------

function startFooterLabel() {
    const settingsPlugin = plugins.Settings as any;
    if (typeof settingsPlugin?.getInfoRows !== "function") return;

    unwraps.push(
        wrapMethod(
            settingsPlugin,
            "getInfoRows",
            original =>
                function (this: any, ...args: any[]) {
                    const rows: string[] = original.apply(this, args);
                    const { showFooterLabel, footerLabel } = settings.store;
                    if (!isFakeMode() || !showFooterLabel || !footerLabel.trim()) return rows;
                    return [...rows, footerLabel.trim()];
                },
        ),
    );
}

export function startFakeMode() {
    keybindHandlers.set("toggleKeybind", toggleFakeMode);
    window.addEventListener("keydown", onKeyDown, true);
    unwraps.push(() => window.removeEventListener("keydown", onKeyDown, true));
    startFooterLabel();

    if (settings.store.rememberFakeMode && settings.store.fakeModeActive)
        setFakeMode(true, { silent: true });
    else settings.store.fakeModeActive = false;
}

export function stopFakeMode() {
    setFakeMode(false, { silent: true });
    unwrapAll(unwraps);
    keybindHandlers.clear();
}
