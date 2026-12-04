/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { MediaEngineStore } from "@webpack/common";

import { logger } from "./discord";
import { settings } from "./settings";
import { notifyChange } from "./state";

const AUDIO_KEY = "FakeConversations_callAudio";
const MAX_BYTES = 25 * 1024 * 1024;

// How loud the clip has to be to count as talking, and how long the ring stays lit after
const SPEAKING_THRESHOLD = 0.02;
const SPEAKING_HOLD_MS = 250;

export interface CallAudioFile {
    name: string;
    type: string;
    data: ArrayBuffer;
}

export interface CallAudioInfo {
    name: string;
    size: number;
    duration: number;
}

interface StoredAudio extends CallAudioFile {
    duration: number;
}

let stored: StoredAudio | null = null;
let objectUrl: string | null = null;

export const getCallAudioInfo = (): CallAudioInfo | null =>
    stored && { name: stored.name, size: stored.data.byteLength, duration: stored.duration };

function getUrl() {
    if (!stored) return null;
    return (objectUrl ??= URL.createObjectURL(
        new Blob([stored.data], { type: stored.type || "audio/mpeg" }),
    ));
}

function resetUrl() {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
}

function readDuration(file: CallAudioFile) {
    const url = URL.createObjectURL(new Blob([file.data], { type: file.type || "audio/mpeg" }));
    const audio = new Audio();
    return new Promise<number>((resolve, reject) => {
        audio.onloadedmetadata = () => resolve(audio.duration);
        audio.onerror = () => reject(new Error("Discord can't play this file. Try an MP3"));
        audio.src = url;
    }).finally(() => URL.revokeObjectURL(url));
}

export async function loadCallAudio() {
    try {
        stored = (await DataStore.get<StoredAudio>(AUDIO_KEY)) ?? null;
    } catch (e) {
        logger.error("Failed to load call audio", e);
    }
    notifyChange();
}

export async function setCallAudio(file: CallAudioFile) {
    if (!file.data.byteLength) throw new Error("The file is empty");
    if (file.data.byteLength > MAX_BYTES) throw new Error("The file is larger than 25 MB");

    const duration = await readDuration(file);
    const next: StoredAudio = { ...file, duration };
    await DataStore.set(AUDIO_KEY, next);

    stopCallAudio();
    resetUrl();
    stored = next;
    notifyChange();
}

export async function removeCallAudio() {
    stopCallAudio();
    await DataStore.del(AUDIO_KEY);
    resetUrl();
    stored = null;
    notifyChange();
}

interface PlayOptions {
    /** Whose voice it is. Their user volume and local mute apply */
    userId?: string;
    onSpeaking?(speaking: boolean): void;
    /** Called when the clip finished or failed, not when it's stopped */
    onEnd?(): void;
}

let playback: {
    audio: HTMLAudioElement;
    context: AudioContext;
    stop(): void;
} | null = null;

export const isCallAudioPlaying = () => playback != null;

export function playCallAudio({ userId, onSpeaking, onEnd }: PlayOptions = {}) {
    stopCallAudio();
    const url = getUrl();
    if (!url) return false;

    const audio = new Audio(url);
    const context = new AudioContext();
    const source = context.createMediaElementSource(audio);
    const analyser = context.createAnalyser();
    const gain = context.createGain();
    analyser.fftSize = 512;
    // The analyser sits before the volume so muting them locally doesn't stop their speaking ring, like on Discord
    source.connect(analyser);
    analyser.connect(gain);
    gain.connect(context.destination);

    const updateVolume = () => {
        const muted =
            MediaEngineStore.isSelfDeaf() ||
            (userId != null && MediaEngineStore.isLocalMute(userId));
        const userVolume = userId != null ? MediaEngineStore.getLocalVolume(userId) / 100 : 1;
        const outputVolume = MediaEngineStore.getOutputVolume() / 100;
        gain.gain.value = muted
            ? 0
            : (settings.store.callAudioVolume / 100) * userVolume * outputVolume;
    };
    updateVolume();
    MediaEngineStore.addChangeListener(updateVolume);

    const samples = new Uint8Array(analyser.fftSize);
    let speaking = false;
    let lastLoud = 0;
    const meter = setInterval(() => {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) {
            const value = (sample - 128) / 128;
            sum += value * value;
        }

        const now = performance.now();
        if (Math.sqrt(sum / samples.length) > SPEAKING_THRESHOLD) lastLoud = now;
        const next = now - lastLoud < SPEAKING_HOLD_MS;
        if (next !== speaking) {
            speaking = next;
            onSpeaking?.(speaking);
        }
    }, 50);

    const current = {
        audio,
        context,
        stop() {
            clearInterval(meter);
            MediaEngineStore.removeChangeListener(updateVolume);
            audio.pause();
            void context.close().catch(() => {});
            if (speaking) onSpeaking?.(false);
        },
    };
    playback = current;

    const finish = () => {
        if (playback !== current) return;
        stopCallAudio();
        onEnd?.();
    };
    audio.addEventListener("ended", finish);
    void context.resume().catch(() => {});
    audio.play().catch(e => {
        logger.error("Failed to play call audio", e);
        finish();
    });

    notifyChange();
    return true;
}

export function stopCallAudio() {
    if (!playback) return;
    const current = playback;
    playback = null;
    current.stop();
    notifyChange();
}
