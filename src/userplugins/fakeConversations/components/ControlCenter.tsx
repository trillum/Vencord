/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Paragraph } from "@components/Paragraph";
import { RenderModalProps, User } from "@vencord/discord-types";
import { Modal, openModal, showToast, useEffect, UserStore, useState } from "@webpack/common";

import { getAdminStatus, onAdminStatus } from "../admin";
import { getCallAudioInfo, isCallAudioPlaying } from "../callAudio";
import {
    acceptIncoming,
    answerOutgoing,
    declineOutgoing,
    endCall,
    getActiveCall,
    playClip,
    startIncomingCall,
    startOutgoingCall,
    stopClip,
} from "../calls";
import {
    formatDuration,
    getConversationName,
    getCurrentChannelId,
    getDisplayName,
    getDmRecipientId,
} from "../discord";
import { setFakeMode } from "../fakeMode";
import { removeFakeRelationship, setFakeRelationship } from "../friends";
import { clearChannel } from "../messages";
import { setFakePresence } from "../presence";
import { data, isFakeMode, setDetached } from "../state";
import { FakeRelationshipType } from "../types";
import { openComposer } from "./Composer";
import { useVersion } from "./SettingsPanel";
import { describePresence, openStatusModal } from "./StatusModal";
import { UserPicker, UserRow } from "./UserPicker";

type Tab = "conversations" | "call" | "friends" | "statuses";

const TAB_NAMES: Record<Tab, string> = {
    conversations: "Conversations",
    call: "Call",
    friends: "Friends",
    statuses: "Statuses",
};

async function tryRun(fn: () => unknown) {
    try {
        await fn();
    } catch (e) {
        showToast({ text: e instanceof Error ? e.message : String(e), variant: "critical" });
    }
}

export function openControlCenter() {
    openModal(props => (
        <ErrorBoundary>
            <ControlCenter modalProps={props} />
        </ErrorBoundary>
    ));
}

function ConversationsTab({ close }: { close(): void }) {
    const current = getCurrentChannelId();
    const counts = new Map<string, number>();
    for (const message of data.messages)
        counts.set(message.channelId, (counts.get(message.channelId) ?? 0) + 1);
    const channels = [
        ...new Set([
            ...Object.keys(data.detached),
            ...counts.keys(),
            ...Object.keys(data.overrides),
        ]),
    ];

    return (
        <>
            {current && (
                <div className="vc-fc-box">
                    <Paragraph>
                        <b>This conversation: {getConversationName(current)}</b>
                    </Paragraph>
                    <Paragraph className="vc-fc-muted">
                        {data.detached[current]
                            ? "Detached. What you send, react, edit or delete here stays on this device."
                            : "Real. Detach it to make a local copy where nothing reaches the other person."}
                    </Paragraph>
                    <div className="vc-fc-row">
                        <Button
                            size="small"
                            variant={data.detached[current] ? "secondary" : "primary"}
                            onClick={() => setDetached(current, !data.detached[current])}
                        >
                            {data.detached[current] ? "Reattach" : "Detach"}
                        </Button>
                        <Button
                            size="small"
                            variant="secondary"
                            onClick={() => {
                                close();
                                openComposer({ channelId: current });
                            }}
                        >
                            Fake message
                        </Button>
                        <Button
                            size="small"
                            variant="secondary"
                            onClick={() => clearChannel(current)}
                        >
                            Clear fakes here
                        </Button>
                    </div>
                </div>
            )}

            {channels.length === 0 && (
                <Paragraph className="vc-fc-muted">Nothing fake yet.</Paragraph>
            )}
            {channels.map(channelId => (
                <div key={channelId} className="vc-fc-row vc-fc-list-row">
                    <span className="vc-fc-grow">{getConversationName(channelId)}</span>
                    {data.detached[channelId] && <span className="vc-fc-tag">Detached</span>}
                    <span className="vc-fc-muted">{counts.get(channelId) ?? 0} fake</span>
                    {data.detached[channelId] && (
                        <Button
                            size="small"
                            variant="secondary"
                            onClick={() => setDetached(channelId, false)}
                        >
                            Reattach
                        </Button>
                    )}
                    <Button
                        size="small"
                        variant="secondary"
                        onClick={() => clearChannel(channelId)}
                    >
                        Clear
                    </Button>
                </div>
            ))}
        </>
    );
}

function CallTab() {
    const call = getActiveCall();
    const [, setTick] = useState(0);
    useEffect(() => {
        const timer = setInterval(() => setTick(t => t + 1), 1000);
        return () => clearInterval(timer);
    }, []);

    const current = getCurrentChannelId();
    const recipient = getDmRecipientId(current);
    const audio = getCallAudioInfo();

    if (!call) {
        return (
            <div className="vc-fc-box">
                <Paragraph>No fake call right now.</Paragraph>
                {recipient && current ? (
                    <div className="vc-fc-row">
                        <Button
                            size="small"
                            onClick={() => tryRun(() => startIncomingCall({ channelId: current }))}
                        >
                            {getDisplayName(recipient)} calls me
                        </Button>
                        <Button
                            size="small"
                            variant="secondary"
                            onClick={() => tryRun(() => startOutgoingCall(current))}
                        >
                            I call {getDisplayName(recipient)}
                        </Button>
                    </div>
                ) : (
                    <Paragraph className="vc-fc-muted">
                        Open a DM to start a fake call from here, or use the composer's Incoming
                        call tab.
                    </Paragraph>
                )}
            </div>
        );
    }

    const ringing = call.phase === "ringing";
    const since = call.connectedAt ?? call.startedAt;
    return (
        <div className="vc-fc-box">
            <Paragraph>
                <b>{getDisplayName(call.otherId)}</b> ·{" "}
                {call.direction === "incoming" ? "incoming" : "outgoing"} ·{" "}
                {ringing ? "ringing" : `${formatDuration(Math.round((Date.now() - since) / 1000))}`}
            </Paragraph>
            <div className="vc-fc-row">
                {ringing && call.direction === "incoming" && (
                    <Button size="small" variant="positive" onClick={acceptIncoming}>
                        Accept
                    </Button>
                )}
                {ringing && call.direction === "outgoing" && (
                    <>
                        <Button size="small" variant="positive" onClick={answerOutgoing}>
                            They answer
                        </Button>
                        <Button size="small" variant="secondary" onClick={declineOutgoing}>
                            They decline
                        </Button>
                    </>
                )}
                <Button size="small" variant="dangerPrimary" onClick={() => endCall()}>
                    End call
                </Button>
            </div>
            {audio && call.otherJoined && call.connectedAt != null && (
                <div className="vc-fc-row">
                    <span className="vc-fc-grow vc-fc-muted">Audio file: {audio.name}</span>
                    {isCallAudioPlaying() ? (
                        <Button size="small" variant="secondary" onClick={() => tryRun(stopClip)}>
                            Stop audio
                        </Button>
                    ) : (
                        <Button size="small" variant="secondary" onClick={() => tryRun(playClip)}>
                            Play audio now
                        </Button>
                    )}
                </div>
            )}
        </div>
    );
}

const RELATIONSHIP_LABELS: Record<FakeRelationshipType, string> = {
    [FakeRelationshipType.FRIEND]: "Friend",
    [FakeRelationshipType.PENDING_INCOMING]: "Incoming request",
    [FakeRelationshipType.PENDING_OUTGOING]: "Outgoing request",
};

function FriendsTab() {
    const [picked, setPicked] = useState<User | null>(null);

    const add = async (type: FakeRelationshipType) => {
        if (!picked) return;
        try {
            await setFakeRelationship(picked.id, type);
            setPicked(null);
        } catch (e) {
            showToast({ text: e instanceof Error ? e.message : String(e), variant: "critical" });
        }
    };

    return (
        <>
            <UserPicker user={picked} onChange={setPicked} label="Add someone" />
            {picked && (
                <div className="vc-fc-row">
                    <Button size="small" onClick={() => add(FakeRelationshipType.FRIEND)}>
                        Add as friend
                    </Button>
                    <Button
                        size="small"
                        variant="secondary"
                        onClick={() => add(FakeRelationshipType.PENDING_INCOMING)}
                    >
                        They sent me a request
                    </Button>
                    <Button
                        size="small"
                        variant="secondary"
                        onClick={() => add(FakeRelationshipType.PENDING_OUTGOING)}
                    >
                        I sent them a request
                    </Button>
                </div>
            )}
            {Object.values(data.relationships).map(r => {
                const user = UserStore.getUser(r.userId);
                if (!user)
                    return (
                        <Paragraph key={r.userId}>
                            {r.user?.username ?? r.userId} · {RELATIONSHIP_LABELS[r.type]}
                        </Paragraph>
                    );
                return (
                    <UserRow key={r.userId} user={user}>
                        <span className="vc-fc-muted">{RELATIONSHIP_LABELS[r.type]}</span>
                        <Button
                            size="small"
                            variant="secondary"
                            onClick={() => removeFakeRelationship(r.userId)}
                        >
                            Remove
                        </Button>
                    </UserRow>
                );
            })}
        </>
    );
}

function StatusesTab() {
    const entries = Object.entries(data.presences);

    return (
        <>
            <UserPicker
                user={null}
                onChange={user => user && openStatusModal(user)}
                label="Set someone's status"
            />
            {entries.length === 0 && (
                <Paragraph className="vc-fc-muted">
                    No fake statuses yet. You can also right-click anyone and pick Set Fake Status.
                </Paragraph>
            )}
            {entries.map(([userId, presence]) => {
                const user = UserStore.getUser(userId);
                if (!user) return null;
                return (
                    <UserRow key={userId} user={user}>
                        <span className="vc-fc-muted">{describePresence(presence)}</span>
                        <Button
                            size="small"
                            variant="secondary"
                            onClick={() => openStatusModal(user)}
                        >
                            Edit
                        </Button>
                        <Button
                            size="small"
                            variant="secondary"
                            onClick={() => setFakePresence(userId, null)}
                        >
                            Reset
                        </Button>
                    </UserRow>
                );
            })}
        </>
    );
}

function ControlCenter({ modalProps }: { modalProps: RenderModalProps }) {
    useVersion();
    const [tab, setTab] = useState<Tab>(getActiveCall() ? "call" : "conversations");
    const [admin, setAdmin] = useState(getAdminStatus());
    useEffect(() => onAdminStatus(setAdmin), []);

    const active = isFakeMode();
    return (
        <Modal
            {...modalProps}
            size="md"
            title="Fake Conversations"
            actions={[{ text: "Done", variant: "primary", onClick: modalProps.onClose }]}
        >
            <div className="vc-fc-composer">
                <div className="vc-fc-row">
                    <span className={active ? "vc-fc-dot vc-fc-dot-on" : "vc-fc-dot"} />
                    <span className="vc-fc-grow">
                        Fake Mode is {active ? "on" : "off"}
                        {admin.running ? ` · admin panel at ${admin.urls[0]}` : ""}
                    </span>
                    <Button
                        size="small"
                        variant={active ? "secondary" : "primary"}
                        onClick={() => setFakeMode(!active)}
                    >
                        {active ? "Turn off" : "Turn on"}
                    </Button>
                </div>
                <div className="vc-fc-tabs">
                    {(Object.keys(TAB_NAMES) as Tab[]).map(t => (
                        <button
                            key={t}
                            className={t === tab ? "vc-fc-tab vc-fc-tab-active" : "vc-fc-tab"}
                            onClick={() => setTab(t)}
                        >
                            {TAB_NAMES[t]}
                        </button>
                    ))}
                </div>
                {tab === "conversations" && <ConversationsTab close={modalProps.onClose} />}
                {tab === "call" && <CallTab />}
                {tab === "friends" && <FriendsTab />}
                {tab === "statuses" && <StatusesTab />}
            </div>
        </Modal>
    );
}
