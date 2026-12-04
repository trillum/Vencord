/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import {
    AuthenticationStore,
    CallStore,
    ChannelStore,
    FluxDispatcher,
    MediaEngineStore,
    RTCConnectionStore,
    SelectedChannelStore,
    VoiceStateStore,
} from "@webpack/common";

import { getCallAudioInfo, isCallAudioPlaying, playCallAudio, stopCallAudio } from "./callAudio";
import {
    CallActions,
    DM_CHANNEL,
    ensureDmChannel,
    GatewaySocketHolder,
    getDmRecipientId,
    getMyId,
    logger,
    makeSnowflake,
    playDiscordSound,
    randomBetween,
    unwrapAll,
    VoiceActions,
    VoiceStateRecord,
    wrapMethod,
} from "./discord";
import { addFakeMessage, removeFakeMessage, updateFakeMessage } from "./messages";
import { settings } from "./settings";
import { isDetached, isFakeMode, notifyChange } from "./state";

export type CallDirection = "outgoing" | "incoming";
export type CallPhase = "ringing" | "connected";

export interface FakeCall {
    channelId: string;
    otherId: string;
    direction: CallDirection;
    phase: CallPhase;
    startedAt: number;
    connectedAt?: number;
    /** The other person is in the call */
    otherJoined: boolean;
    messageId: string;
    logMessageId?: string;
}

const REGION = "us-east";

let call: FakeCall | null = null;
const timers = new Set<ReturnType<typeof setTimeout>>();
const pluginUnwraps: (() => void)[] = [];
const connectedUnwraps: (() => void)[] = [];
let speakingTimer: ReturnType<typeof setTimeout> | undefined;
let voiceStateVersion = 0;
let otherSessionId = "";

export const getActiveCall = () => call;
export const isFakeCallChannel = (channelId: string | null | undefined) =>
    channelId != null && call?.channelId === channelId;

/** Whether you are in the fake call, not just being rung */
const isJoined = () => connectedUnwraps.length > 0;

function later(fn: () => void, ms: number) {
    const timer = setTimeout(() => {
        timers.delete(timer);
        try {
            fn();
        } catch (e) {
            logger.error("Fake call timer failed", e);
        }
    }, ms);
    timers.add(timer);
}

function clearTimers() {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    clearTimeout(speakingTimer);
}

function dispatch(event: Record<string, any>) {
    try {
        FluxDispatcher.dispatch(event as any);
    } catch {
        // We may be inside another dispatch, e.g. when a store handler triggered us
        setTimeout(() => FluxDispatcher.dispatch(event as any), 0);
    }
}

function playSound(name: string) {
    try {
        playDiscordSound(name, 1);
    } catch (e) {
        logger.error(`Failed to play ${name}`, e);
    }
}

function emitCallStores() {
    for (const store of [
        SelectedChannelStore,
        VoiceStateStore,
        RTCConnectionStore,
        CallStore,
    ] as any[]) {
        try {
            store.emitChange();
        } catch (e) {
            logger.error("Failed to refresh call stores", e);
        }
    }
    notifyChange();
}

// --- making this client look connected -----------------------------------------
// Joining for real would send a voice state update to the gateway and ring the other person,
// so instead the stores that describe "this client is in a call" are answered locally

let myStateCache: { key: string; state: any } | null = null;

function getMyVoiceState(channelId: string) {
    const selfMute = MediaEngineStore.isSelfMute();
    const selfDeaf = MediaEngineStore.isSelfDeaf();
    const key = `${channelId}:${selfMute}:${selfDeaf}`;
    if (myStateCache?.key === key) return myStateCache.state;

    const state = new VoiceStateRecord({
        userId: getMyId(),
        channelId,
        sessionId: AuthenticationStore.getSessionId(),
        selfMute,
        selfDeaf,
        connectedAt: call?.startedAt,
    });
    myStateCache = { key, state };
    return state;
}

function installConnectedState(channelId: string) {
    if (connectedUnwraps.length) return;

    const me = getMyId();
    const isMine = (userId?: string) => userId == null || userId === me;
    const isPrivate = (guildId?: string | null) => guildId == null || guildId === "@me";
    let ping = Math.round(randomBetween(24, 48));

    const voice = VoiceStateStore as any;
    const rtc = RTCConnectionStore as any;
    connectedUnwraps.push(
        wrapMethod(SelectedChannelStore as any, "getVoiceChannelId", () => () => channelId),

        wrapMethod(
            voice,
            "getVoiceStateVersion",
            original =>
                function (this: any) {
                    return original.call(this) + voiceStateVersion;
                },
        ),
        wrapMethod(
            voice,
            "getAllVoiceStates",
            original =>
                function (this: any) {
                    const all = original.call(this);
                    return { ...all, "@me": { ...all["@me"], [me]: getMyVoiceState(channelId) } };
                },
        ),
        wrapMethod(
            voice,
            "getVoiceStates",
            original =>
                function (this: any, guildId?: string | null) {
                    const states = original.call(this, guildId);
                    return isPrivate(guildId)
                        ? { ...states, [me]: getMyVoiceState(channelId) }
                        : states;
                },
        ),
        wrapMethod(
            voice,
            "getVoiceStatesForChannel",
            original =>
                function (this: any, id: string) {
                    const states = original.call(this, id);
                    return id === channelId
                        ? { ...states, [me]: getMyVoiceState(channelId) }
                        : states;
                },
        ),
        wrapMethod(
            voice,
            "getVoiceStateForChannel",
            original =>
                function (this: any, id: string, userId?: string) {
                    return id === channelId && isMine(userId)
                        ? getMyVoiceState(channelId)
                        : original.call(this, id, userId);
                },
        ),
        wrapMethod(
            voice,
            "getVoiceStateForUser",
            original =>
                function (this: any, userId: string) {
                    return userId === me ? getMyVoiceState(channelId) : original.call(this, userId);
                },
        ),
        wrapMethod(
            voice,
            "getVoiceStateForSession",
            original =>
                function (this: any, userId: string, sessionId?: string) {
                    return userId === me && sessionId === AuthenticationStore.getSessionId()
                        ? getMyVoiceState(channelId)
                        : original.call(this, userId, sessionId);
                },
        ),
        wrapMethod(
            voice,
            "getCurrentClientVoiceChannelId",
            original =>
                function (this: any, guildId?: string | null) {
                    return isPrivate(guildId) ? channelId : original.call(this, guildId);
                },
        ),
        wrapMethod(voice, "isCurrentClientInVoiceChannel", () => () => true),
        wrapMethod(
            voice,
            "isInChannel",
            original =>
                function (this: any, id: string, userId?: string) {
                    return id === channelId && isMine(userId)
                        ? true
                        : original.call(this, id, userId);
                },
        ),

        wrapMethod(rtc, "getState", () => () => "RTC_CONNECTED"),
        wrapMethod(rtc, "isConnected", () => () => true),
        wrapMethod(rtc, "isDisconnected", () => () => false),
        wrapMethod(rtc, "getChannelId", () => () => channelId),
        wrapMethod(rtc, "getGuildId", () => () => null),
        wrapMethod(rtc, "getQuality", () => () => "fine"),
        wrapMethod(rtc, "getHostname", () => () => "c-iad-04.discord.media"),
        wrapMethod(rtc, "getWasEverRtcConnected", () => () => true),
        wrapMethod(rtc, "getAveragePing", () => () => ping),
        wrapMethod(rtc, "getLastPing", () => () => {
            ping = Math.max(18, Math.min(80, ping + Math.round(randomBetween(-3, 3))));
            return ping;
        }),
    );

    // Mute and deafen toggles change our voice state
    const onMediaChange = () => {
        voiceStateVersion++;
        (VoiceStateStore as any).emitChange();
    };
    MediaEngineStore.addChangeListener(onMediaChange);
    connectedUnwraps.push(() => MediaEngineStore.removeChangeListener(onMediaChange));

    voiceStateVersion++;
    myStateCache = null;
}

function removeConnectedState() {
    unwrapAll(connectedUnwraps);
    myStateCache = null;
    voiceStateVersion++;
}

// --- the other person ------------------------------------------------------------

function setOtherInCall(inCall: boolean) {
    if (!call || call.otherJoined === inCall) return;
    call.otherJoined = inCall;

    dispatch({
        type: "VOICE_STATE_UPDATES",
        voiceStates: [
            {
                userId: call.otherId,
                guildId: null,
                channelId: inCall ? call.channelId : null,
                sessionId: otherSessionId,
                selfMute: false,
                selfDeaf: false,
                mute: false,
                deaf: false,
                suppress: false,
                selfVideo: false,
                selfStream: false,
                connectedAt: Date.now(),
            },
        ],
    });

    if (inCall) startTalking();
    else stopSpeaking();
}

/** Once you and the other person are both in the call, they start talking */
function startTalking() {
    if (!call?.otherJoined || !isJoined()) return;
    startSpeaking();

    const { callAudioEnabled, callAudioDelay } = settings.store;
    if (callAudioEnabled && getCallAudioInfo())
        later(() => playClip(), Math.max(0, callAudioDelay) * 1000);
}

/** Plays the audio file as the other person's voice */
export function playClip() {
    if (!call?.otherJoined || !isJoined()) throw new Error("Join the call with them first");
    if (!getCallAudioInfo()) throw new Error("Choose an audio file in the Calls settings first");

    const userId = call.otherId;
    stopSpeaking();
    playCallAudio({
        userId,
        onSpeaking: speaking => setSpeaking(userId, speaking),
        onEnd: () => {
            if (call?.otherId === userId && call.otherJoined && isJoined()) startSpeaking();
        },
    });
}

export function stopClip() {
    if (!isCallAudioPlaying()) return;
    stopCallAudio();
    if (call?.otherJoined && isJoined()) startSpeaking();
}

function setSpeaking(userId: string, speaking: boolean) {
    dispatch({ type: "SPEAKING", context: "default", userId, speakingFlags: speaking ? 1 : 0 });
}

function startSpeaking() {
    clearTimeout(speakingTimer);
    if (!settings.store.simulateSpeaking || !call || isCallAudioPlaying()) return;

    const userId = call.otherId;
    let speaking = false;
    const tick = () => {
        if (!call?.otherJoined || isCallAudioPlaying()) return;
        speaking = !speaking;
        setSpeaking(userId, speaking);
        speakingTimer = setTimeout(
            tick,
            speaking ? randomBetween(600, 4000) : randomBetween(400, 3500),
        );
    };
    speakingTimer = setTimeout(tick, randomBetween(800, 2000));
}

function stopSpeaking() {
    clearTimeout(speakingTimer);
    if (call) setSpeaking(call.otherId, false);
}

// --- call lifecycle --------------------------------------------------------------

function ringPayload(): Record<string, string> {
    if (!call || call.phase !== "ringing") return {};
    const me = getMyId();
    return call.direction === "incoming" ? { [me]: call.otherId } : { [call.otherId]: me };
}

function updateCall(type: "CALL_CREATE" | "CALL_UPDATE") {
    if (!call) return;
    dispatch({
        type,
        channelId: call.channelId,
        messageId: call.messageId,
        region: REGION,
        ongoingRings: ringPayload(),
    });
}

function stopRinging() {
    if (!call) return;
    const wasRinging = call.phase === "ringing";
    call.phase = "connected";
    if (wasRinging) updateCall("CALL_UPDATE");
}

function createLog(authorId: string) {
    if (!settings.store.logCalls || !call) return;
    const log = addFakeMessage({
        channelId: call.channelId,
        authorId,
        content: "",
        timestamp: call.startedAt,
        call: { durationSeconds: 0, ongoing: true },
    });
    call.logMessageId = log.id;
    call.messageId = log.id;
}

export function shouldFakeCall(channelId: string | null | undefined) {
    if (!channelId || ChannelStore.getChannel(channelId)?.type !== DM_CHANNEL) return false;
    // A detached conversation never rings the real person, even outside Fake Mode
    return isDetached(channelId) || (isFakeMode() && settings.store.fakeAllCalls);
}

let selectRealVoiceChannel: ((channelId: string | null) => unknown) | null = null;

// Joining a call on Discord leaves whatever voice channel you were in
function leaveRealVoice() {
    if (isJoined() || !SelectedChannelStore.getVoiceChannelId()) return;
    try {
        selectRealVoiceChannel?.(null);
    } catch (e) {
        logger.error("Failed to leave voice", e);
    }
}

function beginCall(channelId: string, direction: CallDirection) {
    const otherId = getDmRecipientId(channelId);
    if (!otherId) throw new Error("Fake calls only work in DMs");
    if (call) endCall();

    otherSessionId = makeSnowflake().slice(-12);
    call = {
        channelId,
        otherId,
        direction,
        phase: "ringing",
        startedAt: Date.now(),
        otherJoined: false,
        messageId: makeSnowflake(),
    };
    createLog(direction === "outgoing" ? getMyId() : otherId);
}

export function startOutgoingCall(channelId: string) {
    beginCall(channelId, "outgoing");
    leaveRealVoice();
    installConnectedState(channelId);
    updateCall("CALL_CREATE");
    emitCallStores();

    const { outgoingOutcome, answerDelay, ringTimeout } = settings.store;
    const delay = Math.max(0, answerDelay) * 1000 + randomBetween(0, 1500);

    if (outgoingOutcome === "answer") later(() => answerOutgoing(), delay);
    else if (outgoingOutcome === "decline") later(() => declineOutgoing(), delay);
    if (outgoingOutcome !== "manual") later(() => declineOutgoing(), ringTimeout * 1000);
}

/** The other person picks up an outgoing call */
export function answerOutgoing() {
    if (call?.direction !== "outgoing" || call.phase !== "ringing") return;
    stopRinging();
    call.connectedAt = Date.now();
    setOtherInCall(true);
    emitCallStores();
}

/** The other person declines or doesn't pick up, you stay in the call alone like on Discord */
export function declineOutgoing() {
    if (call?.direction !== "outgoing" || call.phase !== "ringing") return;
    stopRinging();
    emitCallStores();
}

export async function startIncomingCall(target: { channelId?: string; userId?: string }) {
    const channelId =
        target.channelId ?? (target.userId ? await ensureDmChannel(target.userId) : null);
    if (!channelId) throw new Error("Couldn't find a DM with that person");

    beginCall(channelId, "incoming");
    setOtherInCall(true);
    updateCall("CALL_CREATE");
    emitCallStores();

    later(() => {
        if (call?.direction === "incoming" && call.phase === "ringing") missIncoming();
    }, settings.store.ringTimeout * 1000);
}

/** You accept an incoming call */
export function acceptIncoming() {
    if (call?.direction !== "incoming" || call.phase !== "ringing") return;
    leaveRealVoice();
    installConnectedState(call.channelId);
    stopRinging();
    call.connectedAt = Date.now();
    startTalking();
    emitCallStores();
}

function missIncoming() {
    endCall({ missed: true });
}

/** Hangs up. Without a connection the call log shows as missed */
export function endCall(options: { missed?: boolean; silent?: boolean } = {}) {
    if (!call) return;
    const ended = call;
    const wasConnected = connectedUnwraps.length > 0;

    clearTimers();
    stopCallAudio();
    stopSpeaking();
    setOtherInCall(false);
    call = null;

    dispatch({ type: "CALL_DELETE", channelId: ended.channelId });
    removeConnectedState();
    emitCallStores();

    if (wasConnected && !options.silent) playSound("disconnect");

    if (ended.logMessageId) {
        const missed =
            options.missed ?? (ended.direction === "incoming" && ended.connectedAt == null);
        const durationSeconds = Math.round((Date.now() - ended.startedAt) / 1000);
        if (missed && ended.direction === "outgoing") removeFakeMessage(ended.logMessageId);
        else updateFakeMessage(ended.logMessageId, { call: { durationSeconds, missed } });
    }
}

// --- intercepting Discord's call actions ---------------------------------------------

function startActionWrappers() {
    pluginUnwraps.push(
        wrapMethod(
            CallActions,
            "call",
            original =>
                function (this: any, channelId: string, ...rest: any[]) {
                    if (!shouldFakeCall(channelId)) return original.call(this, channelId, ...rest);

                    try {
                        if (!isFakeCallChannel(channelId)) startOutgoingCall(channelId);
                        const callback = rest[3];
                        if (typeof callback === "function") callback(channelId);
                    } catch (e) {
                        logger.error("Failed to start fake call", e);
                    }
                },
        ),
        wrapMethod(
            CallActions,
            "ring",
            original =>
                function (this: any, channelId: string, ...rest: any[]) {
                    if (isFakeCallChannel(channelId) || shouldFakeCall(channelId)) return;
                    return original.call(this, channelId, ...rest);
                },
        ),
        wrapMethod(
            CallActions,
            "stopRinging",
            original =>
                function (this: any, channelId: string, ...rest: any[]) {
                    if (!isFakeCallChannel(channelId))
                        return original.call(this, channelId, ...rest);

                    if (call?.direction === "incoming" && call.phase === "ringing") missIncoming();
                    return Promise.resolve({ ok: true, status: 204, body: null });
                },
        ),
        wrapMethod(VoiceActions, "selectVoiceChannel", original => {
            selectRealVoiceChannel = channelId => original.call(VoiceActions, channelId);
            return function (this: any, channelId: string | null, ...rest: any[]) {
                    if (call) {
                        if (channelId === call.channelId) {
                            if (call.direction === "incoming" && call.phase === "ringing")
                                acceptIncoming();
                            return;
                        }
                        // Leaving, or joining a real voice channel, ends the fake call first
                        endCall();
                        if (channelId == null) return;
                    } else if (channelId != null && shouldFakeCall(channelId)) {
                        startOutgoingCall(channelId);
                        return;
                    }
                    return original.call(this, channelId, ...rest);
                };
        }),
    );
    pluginUnwraps.push(() => (selectRealVoiceChannel = null));
}

// Last line of defense: never let a voice state update for a fake call reach Discord
function startGatewayGuard() {
    const install = () => {
        const socket = GatewaySocketHolder.getSocket?.();
        if (!socket || socket.__fakeConversationsGuard) return;

        socket.__fakeConversationsGuard = true;
        const unwrap = wrapMethod(
            socket,
            "send",
            original =>
                function (this: any, op: number, payload: any, ...rest: any[]) {
                    if (op === 4 && isFakeCallChannel(payload?.channel_id)) {
                        logger.info("Blocked voice state update for a fake call");
                        return;
                    }
                    return original.call(this, op, payload, ...rest);
                },
        );
        pluginUnwraps.push(() => {
            unwrap();
            delete socket.__fakeConversationsGuard;
        });
    };

    try {
        install();
    } catch (e) {
        logger.error("Failed to install gateway guard", e);
    }
    FluxDispatcher.subscribe("CONNECTION_OPEN", install);
    pluginUnwraps.push(() => FluxDispatcher.unsubscribe("CONNECTION_OPEN", install));
}

export function startCalls() {
    startGatewayGuard();
    startActionWrappers();
}

export function stopCalls() {
    endCall({ silent: true });
    unwrapAll(pluginUnwraps);
}
