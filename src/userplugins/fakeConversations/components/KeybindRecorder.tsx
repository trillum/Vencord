/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { useEffect, useState } from "@webpack/common";

import { eventToKeybind, setRecordingKeybind } from "../fakeMode";

export function KeybindRecorder({
    value,
    onChange,
}: {
    value: string;
    onChange(value: string): void;
}) {
    const [recording, setRecording] = useState(false);

    useEffect(() => {
        if (!recording) return;
        setRecordingKeybind(true);

        const onKeyDown = (e: KeyboardEvent) => {
            e.preventDefault();
            e.stopPropagation();
            if (e.key === "Escape") return setRecording(false);

            const combo = eventToKeybind(e);
            if (!combo) return;
            onChange(combo);
            setRecording(false);
        };

        window.addEventListener("keydown", onKeyDown, true);
        return () => {
            window.removeEventListener("keydown", onKeyDown, true);
            setRecordingKeybind(false);
        };
    }, [recording]);

    return (
        <div className="vc-fc-keybind">
            <kbd className="vc-fc-kbd">{recording ? "Press keys…" : value || "Not set"}</kbd>
            <Button
                size="small"
                variant={recording ? "dangerPrimary" : "secondary"}
                onClick={() => setRecording(!recording)}
            >
                {recording ? "Cancel" : "Change"}
            </Button>
            {value && !recording && (
                <Button size="small" variant="secondary" onClick={() => onChange("")}>
                    Clear
                </Button>
            )}
        </div>
    );
}
