/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { OptionType } from "@utils/types";

import { SettingsPanel } from "./components/SettingsPanel";

// Every option is rendered by SettingsPanel, grouped into the categories below, so the default list hides them
const hidden = true;

export const settings = definePluginSettings({
    panel: {
        type: OptionType.COMPONENT,
        component: () => (
            <ErrorBoundary>
                <SettingsPanel />
            </ErrorBoundary>
        ),
    },

    // General
    showOutsideFakeMode: {
        type: OptionType.BOOLEAN,
        description: "Show fake messages, reactions and friends even when Fake Mode is off",
        default: false,
        hidden,
    },
    chatButton: {
        type: OptionType.SELECT,
        description: "When to show the Fake Conversations button in the chat bar",
        options: [
            {
                label: "Only when Fake Mode is off (keeps Fake Mode identical to normal Discord)",
                value: "outside",
                default: true,
            },
            { label: "Always", value: "always" },
            { label: "Never", value: "never" },
        ],
        hidden,
    },
    contextMenus: {
        type: OptionType.SELECT,
        description: "When to add the Fake Conversations entries to right-click menus",
        options: [
            { label: "Always", value: "always", default: true },
            { label: "Only when Fake Mode is off", value: "outside" },
            { label: "Only in Fake Mode", value: "inside" },
            { label: "Never", value: "never" },
        ],
        hidden,
    },
    controlCenterKeybind: {
        type: OptionType.STRING,
        description: "Opens the Control Center, which manages everything in one place",
        default: "Shift+F6",
        hidden,
    },
    composerKeybind: {
        type: OptionType.STRING,
        description: "Opens the fake message composer for the current channel",
        default: "Ctrl+F6",
        hidden,
    },

    // Fake Mode
    toggleKeybind: {
        type: OptionType.STRING,
        description: "Turns Fake Mode on and off",
        default: "F6",
        hidden,
    },
    rememberFakeMode: {
        type: OptionType.BOOLEAN,
        description: "Stay in Fake Mode after restarting Discord",
        default: false,
        hidden,
    },
    fakeModeActive: {
        type: OptionType.BOOLEAN,
        description: "Whether Fake Mode is currently on",
        default: false,
        hidden,
    },
    toggleSound: {
        type: OptionType.SELECT,
        description: "Sound played when toggling Fake Mode",
        options: [
            { label: "Message ping", value: "message1", default: true },
            { label: "Push to talk start", value: "ptt_start" },
            { label: "Mute", value: "mute" },
            { label: "Unmute", value: "unmute" },
            { label: "None", value: "none" },
        ],
        hidden,
    },
    toggleSoundOff: {
        type: OptionType.BOOLEAN,
        description: "Also play the sound when turning Fake Mode off",
        default: true,
        hidden,
    },
    toggleVolume: {
        type: OptionType.SLIDER,
        description: "Volume of the toggle sound",
        markers: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
        default: 15,
        stickToMarkers: false,
        hidden,
    },
    showFooterLabel: {
        type: OptionType.BOOLEAN,
        description:
            "Show a label in the version info at the bottom of the settings sidebar while in Fake Mode",
        default: true,
        hidden,
    },
    footerLabel: {
        type: OptionType.STRING,
        description: "Text of the version info label",
        default: "Fake Mode",
        hidden,
    },

    // Conversations
    realSendInFakeMode: {
        type: OptionType.SELECT,
        description:
            "What happens when you send a message in Fake Mode to a conversation that isn't detached",
        options: [
            { label: "Ask me every time", value: "ask", default: true },
            { label: "Detach the conversation and keep the message local", value: "detach" },
            { label: "Send it to the real person", value: "real" },
        ],
        hidden,
    },
    localReactions: {
        type: OptionType.BOOLEAN,
        description:
            "In Fake Mode, reactions you add or remove in DMs stay on this device, even in conversations that aren't detached",
        default: true,
        hidden,
    },
    detachOutsideFakeMode: {
        type: OptionType.BOOLEAN,
        description:
            "Keep detached conversations detached when Fake Mode is off. When disabled, messages you send there go to the real person again",
        default: false,
        hidden,
    },
    hideRealAfterDetach: {
        type: OptionType.BOOLEAN,
        description: "Hide real messages the other person sends after a conversation was detached",
        default: true,
        hidden,
    },
    incomingSound: {
        type: OptionType.BOOLEAN,
        description: "Play the message sound when a fake message from someone else arrives",
        default: true,
        hidden,
    },
    incomingVolume: {
        type: OptionType.SLIDER,
        description: "Volume of the incoming message sound",
        markers: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
        default: 100,
        stickToMarkers: false,
        hidden,
    },
    unreadBadges: {
        type: OptionType.BOOLEAN,
        description: "Show unread badges for fake messages you haven't seen yet",
        default: true,
        hidden,
    },
    simulateTyping: {
        type: OptionType.BOOLEAN,
        description: 'Show "is typing…" before fake messages from other people arrive',
        default: true,
        hidden,
    },
    typingCharsPerSecond: {
        type: OptionType.NUMBER,
        description: "Typing speed used to calculate how long the typing indicator shows",
        default: 7,
        isValid: (v: number) => v > 0 || "Must be above 0",
        hidden,
    },
    typingMinSeconds: {
        type: OptionType.NUMBER,
        description: "Shortest time the typing indicator shows, in seconds",
        default: 1.5,
        isValid: (v: number) => v >= 0 || "Must not be negative",
        hidden,
    },
    typingMaxSeconds: {
        type: OptionType.NUMBER,
        description: "Longest time the typing indicator shows, in seconds",
        default: 9,
        isValid: (v: number) => v >= 0 || "Must not be negative",
        hidden,
    },

    // Friends
    outgoingRequests: {
        type: OptionType.SELECT,
        description: "What happens when you send a friend request in Fake Mode",
        options: [
            { label: "They accept instantly (fake)", value: "accept", default: true },
            { label: "It shows as pending (fake)", value: "pending" },
            { label: "Send a real friend request", value: "real" },
        ],
        hidden,
    },
    fakeFriendStatus: {
        type: OptionType.SELECT,
        description: "Online status fake friends appear with",
        options: [
            { label: "Their real status", value: "real" },
            { label: "Online", value: "online", default: true },
            { label: "Idle", value: "idle" },
            { label: "Do Not Disturb", value: "dnd" },
            { label: "Offline", value: "offline" },
        ],
        hidden,
    },

    // Calls
    fakeAllCalls: {
        type: OptionType.BOOLEAN,
        description:
            "In Fake Mode, fake every call you start from a DM, not just in detached conversations. Nobody is ever rung",
        default: true,
        hidden,
    },
    outgoingOutcome: {
        type: OptionType.SELECT,
        description: "What happens when you call someone",
        options: [
            { label: "They answer", value: "answer", default: true },
            { label: "They decline", value: "decline" },
            { label: "Nobody answers", value: "noAnswer" },
            {
                label: "Keep ringing until I decide (Control Center or admin panel)",
                value: "manual",
            },
        ],
        hidden,
    },
    answerDelay: {
        type: OptionType.NUMBER,
        description: "Seconds until the other person answers or declines",
        default: 6,
        isValid: (v: number) => v >= 0 || "Must not be negative",
        hidden,
    },
    ringTimeout: {
        type: OptionType.NUMBER,
        description: "Seconds an unanswered call rings before it counts as missed",
        default: 30,
        isValid: (v: number) => v >= 5 || "Must be at least 5 seconds",
        hidden,
    },
    simulateSpeaking: {
        type: OptionType.BOOLEAN,
        description:
            "Make the other person's avatar light up as if they were talking during fake calls",
        default: true,
        hidden,
    },
    logCalls: {
        type: OptionType.BOOLEAN,
        description:
            'Add call entries ("started a call that lasted…", missed calls) to the conversation',
        default: true,
        hidden,
    },
    callAudioEnabled: {
        type: OptionType.BOOLEAN,
        description:
            "Play your audio file as the other person's voice after you both joined a fake call",
        default: true,
        hidden,
    },
    callAudioDelay: {
        type: OptionType.NUMBER,
        description: "Seconds after joining before the audio file starts",
        default: 3,
        isValid: (v: number) => v >= 0 || "Must not be negative",
        hidden,
    },
    callAudioVolume: {
        type: OptionType.SLIDER,
        description:
            "Volume of the audio file. Their user volume, your deafen and output volume apply too",
        markers: [0, 25, 50, 75, 100, 125, 150, 175, 200],
        default: 100,
        stickToMarkers: false,
        hidden,
    },

    // Admin panel
    adminEnabled: {
        type: OptionType.BOOLEAN,
        description: "Start the admin panel web server whenever Fake Mode is on (desktop app only)",
        default: false,
        hidden,
    },
    adminHost: {
        type: OptionType.SELECT,
        description: "Who can reach the admin panel",
        options: [
            {
                label: "Devices on my network, e.g. my phone (0.0.0.0)",
                value: "0.0.0.0",
                default: true,
            },
            { label: "This computer only (127.0.0.1)", value: "127.0.0.1" },
        ],
        hidden,
    },
    adminPort: {
        type: OptionType.NUMBER,
        description: "Port of the admin panel",
        default: 7350,
        isValid: (v: number) =>
            (Number.isInteger(v) && v >= 1024 && v <= 65535) ||
            "Must be a port between 1024 and 65535",
        hidden,
    },
    adminToken: {
        type: OptionType.STRING,
        description: "Access code the admin panel asks for. Generated automatically",
        default: "",
        hidden,
    },
});

export type SettingKey = Exclude<keyof typeof settings.def, "panel">;

export interface SettingsCategory {
    id: string;
    name: string;
    description: string;
    keys: SettingKey[];
    /** Extra component rendered below the options */
    extra?: "admin" | "data" | "fakeMode" | "calls";
}

export const keybindSettings = new Set<SettingKey>([
    "toggleKeybind",
    "controlCenterKeybind",
    "composerKeybind",
]);

export const categories: SettingsCategory[] = [
    {
        id: "general",
        name: "General",
        description: "Where Fake Conversations shows up",
        keys: [
            "showOutsideFakeMode",
            "chatButton",
            "contextMenus",
            "controlCenterKeybind",
            "composerKeybind",
        ],
    },
    {
        id: "fakeMode",
        name: "Fake Mode",
        description:
            "Fake Mode looks identical to normal Discord. Everything fake only exists while it's on",
        keys: [
            "toggleKeybind",
            "rememberFakeMode",
            "toggleSound",
            "toggleSoundOff",
            "toggleVolume",
            "showFooterLabel",
            "footerLabel",
        ],
        extra: "fakeMode",
    },
    {
        id: "conversations",
        name: "Conversations",
        description:
            "Detached conversations are local copies. Whatever you send there never reaches the real person",
        keys: [
            "realSendInFakeMode",
            "localReactions",
            "detachOutsideFakeMode",
            "hideRealAfterDetach",
            "incomingSound",
            "incomingVolume",
            "unreadBadges",
            "simulateTyping",
            "typingCharsPerSecond",
            "typingMinSeconds",
            "typingMaxSeconds",
        ],
    },
    {
        id: "friends",
        name: "Friends",
        description:
            "Fake friends, friend requests and statuses appear everywhere like real ones. Set someone's status from their right-click menu or the Control Center",
        keys: ["outgoingRequests", "fakeFriendStatus"],
    },
    {
        id: "calls",
        name: "Calls",
        description:
            "Fake calls use Discord's real call screens and sounds without connecting to anyone",
        keys: [
            "fakeAllCalls",
            "outgoingOutcome",
            "answerDelay",
            "ringTimeout",
            "simulateSpeaking",
            "logCalls",
            "callAudioEnabled",
            "callAudioDelay",
            "callAudioVolume",
        ],
        extra: "calls",
    },
    {
        id: "admin",
        name: "Admin Panel",
        description:
            "Control conversations from another device, like your phone. Only runs while Fake Mode is on",
        keys: ["adminEnabled", "adminHost", "adminPort"],
        extra: "admin",
    },
    {
        id: "data",
        name: "Data",
        description: "Everything fake is stored locally on this device and never uploaded",
        keys: [],
        extra: "data",
    },
];
