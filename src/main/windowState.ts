/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { BrowserWindow, Rectangle, screen } from "electron";

/** Pixels of rounding error allowed when checking whether the window fills the screen (display scaling). */
const SLACK = 2;

const fills = (a: Rectangle, b: Rectangle) =>
    Math.abs(a.x - b.x) <= SLACK && Math.abs(a.y - b.y) <= SLACK &&
    Math.abs(a.width - b.width) <= SLACK && Math.abs(a.height - b.height) <= SLACK;

/**
 * On Windows, Electron can't natively maximize or fullscreen a translucent window
 * (`transparent: true` or a `backgroundMaterial`), so it fakes both by resizing the window.
 * That emulation breaks the window in two ways:
 *  - maximize and fullscreen share one saved "restore" size, so after leaving fullscreen
 *    the window restores to the wrong size and can no longer shrink back down;
 *  - isMaximized() compares the bounds to the work area exactly, which fails with display
 *    scaling, so the maximize button keeps maximizing instead of restoring.
 * This tracks the normal bounds and the maximized state itself and restores them.
 */
export function fixTranslucentWindowStates(win: BrowserWindow) {
    let normalBounds = win.getBounds();
    let maximized = false;
    let fullscreen = false;
    let restoring = false;

    const display = () => screen.getDisplayMatching(win.getBounds());

    const rememberNormalBounds = () => {
        if (restoring || maximized || fullscreen || win.isMinimized()) return;

        const bounds = win.getBounds();
        const { bounds: screenBounds, workArea } = display();
        // Electron's own emulated maximize/fullscreen resizes must never be remembered as the normal size
        if (fills(bounds, workArea) || fills(bounds, screenBounds)) return;

        normalBounds = bounds;
    };

    win.on("resize", rememberNormalBounds);
    win.on("move", rememberNormalBounds);

    win.on("enter-full-screen", () => {
        fullscreen = true;
    });
    win.on("leave-full-screen", () => {
        fullscreen = false;
        restoring = true;
        // Electron applies its own (possibly wrong) saved size right after this event, so correct it afterwards
        setTimeout(() => {
            win.setBounds(maximized ? display().workArea : normalBounds);
            restoring = false;
        }, 0);
    });

    const nativeMaximize = win.maximize.bind(win);
    const nativeUnmaximize = win.unmaximize.bind(win);
    const nativeIsMaximized = win.isMaximized.bind(win);

    win.isMaximized = () => maximized;

    win.maximize = () => {
        if (maximized) return;
        rememberNormalBounds();
        maximized = true;

        // Takes effect once the window leaves fullscreen
        if (fullscreen) return void win.emit("maximize");

        // Electron resizes the window to the work area and emits "maximize"
        nativeMaximize();
    };

    win.unmaximize = () => {
        if (!maximized) return;
        maximized = false;

        if (fullscreen) return void win.emit("unmaximize");

        restoring = true;
        if (nativeIsMaximized()) nativeUnmaximize();
        else win.emit("unmaximize");
        win.setBounds(normalBounds);
        restoring = false;
    };
}

/**
 * Mirrors the window state onto the page as `<html data-vc-window-state="normal|maximized|fullscreen">`
 * so themes can style each state, e.g. `html[data-vc-window-state="fullscreen"] { ... }`.
 */
export function exposeWindowState(win: BrowserWindow) {
    let fullscreen = false;

    const apply = () => {
        if (win.isDestroyed()) return;

        const state = fullscreen ? "fullscreen" : win.isMaximized() ? "maximized" : "normal";
        win.webContents
            .executeJavaScript(`document.documentElement.dataset.vcWindowState = ${JSON.stringify(state)};`)
            .catch(() => { });
    };

    win.on("enter-full-screen", () => {
        fullscreen = true;
        apply();
    });
    win.on("leave-full-screen", () => {
        fullscreen = false;
        apply();
    });
    win.on("maximize", apply);
    win.on("unmaximize", apply);
    win.webContents.on("dom-ready", apply);
}
