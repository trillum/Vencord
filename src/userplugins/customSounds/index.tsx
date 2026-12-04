/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { Paragraph } from "@components/Paragraph";
import { Devs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import { useForceUpdater } from "@utils/react";
import definePlugin, { OptionType } from "@utils/types";
import { chooseFile } from "@utils/web";
import { findByCodeLazy } from "@webpack";
import { showToast } from "@webpack/common";

const cl = classNameFactory("vc-custom-sounds-");
const logger = new Logger("CustomSounds");

// ids are Discord's internal sound names
const SOUNDS = [
    { id: "message1", label: "New Message" },
    { id: "message3", label: "New Message in Current Channel" },
    { id: "call_ringing", label: "Incoming Ring" },
    { id: "deafen", label: "Deafen" },
    { id: "undeafen", label: "Undeafen" },
    { id: "mute", label: "Mute" },
    { id: "unmute", label: "Unmute" },
    { id: "camera_on", label: "Camera On" },
    { id: "camera_off", label: "Camera Off" },
    { id: "disconnect", label: "Voice Disconnected" },
    { id: "ptt_start", label: "PTT Activate" },
    { id: "ptt_stop", label: "PTT Deactivate" },
    { id: "user_join", label: "User Join" },
    { id: "user_leave", label: "User Leave" },
    { id: "user_moved", label: "User Moved" },
    { id: "call_calling", label: "Outgoing Ring" },
    { id: "stream_started", label: "Stream Started" },
    { id: "stream_ended", label: "Stream Stopped" },
    { id: "stream_user_joined", label: "Viewer Join" },
    { id: "stream_user_left", label: "Viewer Leave" },
    { id: "activity_launch", label: "Activity Start" },
    { id: "activity_end", label: "Activity End" },
    { id: "activity_user_left", label: "Activity User Leave" },
    { id: "stage_waiting", label: "Invited to Speak" },
];

// Discord plays both names for the same event, but only ships activity_user_left.mp3
const ALIASES: Record<string, string> = {
    activity_user_leave: "activity_user_left"
};

interface SavedSound {
    fileName: string;
    blob: Blob;
}

interface DiscordSound {
    name: string;
    vcSoundId?: string;
    stop(): void;
}

const playSound: (name: string) => DiscordSound | undefined = findByCodeLazy("Unable to find sound for pack name");

const soundStore = DataStore.createStore("VencordCustomSounds", "sounds");
const customSounds = new Map<string, { fileName: string; url: string; }>();
let preview: DiscordSound | undefined;

function setCustomSound(id: string, sound: SavedSound | null) {
    const previous = customSounds.get(id);
    if (previous) URL.revokeObjectURL(previous.url);

    if (sound) customSounds.set(id, { fileName: sound.fileName, url: URL.createObjectURL(sound.blob) });
    else customSounds.delete(id);
}

async function loadCustomSounds() {
    try {
        const entries = await DataStore.entries<string, SavedSound>(soundStore);
        for (const [id, sound] of entries) setCustomSound(id, sound);
    } catch (e) {
        logger.error("Failed to load custom sounds", e);
    }
}

function validateAudio(blob: Blob) {
    const url = URL.createObjectURL(blob);
    const audio = new Audio();
    return new Promise<void>((resolve, reject) => {
        audio.onloadeddata = () => resolve();
        audio.onerror = () => reject();
        audio.src = url;
    }).finally(() => URL.revokeObjectURL(url));
}

async function importSound(id: string) {
    const file = await chooseFile("audio/*");
    if (!file) return;

    try {
        await validateAudio(file);
    } catch {
        showToast({ text: `${file.name} could not be played as audio.`, variant: "critical" });
        return;
    }

    try {
        // copy the bytes so the sound survives the original file being moved or deleted
        const sound: SavedSound = {
            fileName: file.name,
            blob: new Blob([await file.arrayBuffer()], { type: file.type })
        };
        await DataStore.set(id, sound, soundStore);
        setCustomSound(id, sound);
        showToast({ text: `Imported ${file.name}`, variant: "success" });
    } catch (e) {
        logger.error("Failed to save custom sound", e);
        showToast({ text: "Failed to save the sound.", variant: "critical" });
    }
}

async function resetSound(id: string) {
    try {
        await DataStore.del(id, soundStore);
        setCustomSound(id, null);
    } catch (e) {
        logger.error("Failed to reset custom sound", e);
        showToast({ text: "Failed to reset the sound.", variant: "critical" });
    }
}

function previewSound(id: string) {
    try {
        preview?.stop();
        preview = playSound(id);
    } catch (e) {
        logger.error("Failed to preview sound", e);
        showToast({ text: "Failed to play the sound.", variant: "critical" });
    }
}

function SoundSettings() {
    const forceUpdate = useForceUpdater();

    return (
        <div className={cl("list")}>
            {SOUNDS.map(({ id, label }) => {
                const custom = customSounds.get(id);

                return (
                    <div key={id} className={cl("row")}>
                        <div className={cl("info")}>
                            <Paragraph weight="semibold">{label}</Paragraph>
                            <Paragraph size="xs" className={cl("file")}>{custom?.fileName ?? "Default"}</Paragraph>
                        </div>
                        <Button size="small" variant="secondary" onClick={() => previewSound(id)}>Play</Button>
                        <Button size="small" onClick={() => importSound(id).then(forceUpdate)}>Import</Button>
                        <Button
                            size="small"
                            variant="dangerSecondary"
                            disabled={!custom}
                            onClick={() => resetSound(id).then(forceUpdate)}
                        >
                            Reset
                        </Button>
                    </div>
                );
            })}
        </div>
    );
}

const settings = definePluginSettings({
    sounds: {
        type: OptionType.COMPONENT,
        component: () => <SoundSettings />
    }
});

export default definePlugin({
    name: "CustomSounds",
    description: "Replace Discord's sounds with your own audio files",
    authors: [Devs.trillum],
    settings,

    patches: [
        {
            find: "ensureAudio(){",
            replacement: [
                {
                    // The constructor receives the sound's logical name (e.g. "message1") next to the
                    // sound pack's file name (e.g. "lofi_message1"), but discards it. Keep it
                    match: /constructor\(\i,(\i).{0,30}?\{(?=this\.name=)/,
                    replace: "$&this.vcSoundId=$1;"
                },
                {
                    // Load the custom file instead of the bundled mp3
                    match: /(?<=\.src=)(?=\i\(\d+\)\(`\.\/\$\{this\.name\}\.mp3`\))/,
                    replace: "$self.getSoundUrl(this)??"
                }
            ]
        }
    ],

    getSoundUrl(sound: DiscordSound) {
        const id = sound.vcSoundId ?? sound.name;
        return customSounds.get(ALIASES[id] ?? id)?.url;
    },

    start: loadCustomSounds
});
