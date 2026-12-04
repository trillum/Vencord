/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import ErrorBoundary from "@components/ErrorBoundary";
import { Paragraph } from "@components/Paragraph";
import { RenderModalProps, User } from "@vencord/discord-types";
import { Modal, openModal, TextInput, useState } from "@webpack/common";

import { formatEmoji, parseEmoji } from "../discord";
import { getFakePresence, setFakePresence, STATUS_LABELS } from "../presence";
import { FakePresence, FakeStatus } from "../types";
import { UserRow } from "./UserPicker";

type StatusChoice = FakeStatus | "real";
type CustomChoice = "real" | "custom" | "hidden";

const STATUSES = Object.keys(STATUS_LABELS) as FakeStatus[];

/** "Idle · at school", for lists */
export function describePresence(presence: FakePresence) {
    const parts: string[] = [];
    if (presence.status) parts.push(STATUS_LABELS[presence.status]);
    const custom = presence.customStatus;
    if (custom) {
        const text = [custom.emoji && formatEmoji(custom.emoji), custom.text]
            .filter(Boolean)
            .join(" ");
        parts.push(text ? `"${text}"` : "custom status hidden");
    }
    return parts.join(" · ");
}

function Choices<T extends string>({
    value,
    options,
    onChange,
}: {
    value: T;
    options: { value: T; label: string; dot?: string }[];
    onChange(value: T): void;
}) {
    return (
        <div className="vc-fc-tabs">
            {options.map(o => (
                <button
                    key={o.value}
                    className={o.value === value ? "vc-fc-tab vc-fc-tab-active" : "vc-fc-tab"}
                    onClick={() => onChange(o.value)}
                >
                    {o.dot && <span className={`vc-fc-status vc-fc-status-${o.dot}`} />}
                    {o.label}
                </button>
            ))}
        </div>
    );
}

function StatusModal({ user, modalProps }: { user: User; modalProps: RenderModalProps }) {
    const current = getFakePresence(user.id);
    const currentCustom = current?.customStatus;

    const [status, setStatus] = useState<StatusChoice>(current?.status ?? "real");
    const [customMode, setCustomMode] = useState<CustomChoice>(
        !currentCustom
            ? "real"
            : currentCustom.text || currentCustom.emoji
              ? "custom"
              : "hidden",
    );
    const [text, setText] = useState(currentCustom?.text ?? "");
    const [emoji, setEmoji] = useState(currentCustom?.emoji ? formatEmoji(currentCustom.emoji) : "");

    const save = () => {
        setFakePresence(user.id, {
            status: status === "real" ? undefined : status,
            customStatus:
                customMode === "real"
                    ? undefined
                    : customMode === "hidden"
                      ? { text: "" }
                      : { text, emoji: parseEmoji(emoji) ?? undefined },
        });
        modalProps.onClose();
    };

    const reset = () => {
        setFakePresence(user.id, null);
        modalProps.onClose();
    };

    return (
        <Modal
            {...modalProps}
            size="md"
            title="Fake Status"
            actions={[
                { text: "Cancel", variant: "secondary", onClick: modalProps.onClose },
                ...(current
                    ? [{ text: "Show real status", variant: "secondary", onClick: reset }]
                    : []),
                { text: "Save", variant: "primary", onClick: save },
            ]}
        >
            <div className="vc-fc-composer">
                <UserRow user={user} />

                <div className="vc-fc-field">
                    <Paragraph className="vc-fc-label">Online status</Paragraph>
                    <Choices<StatusChoice>
                        value={status}
                        onChange={setStatus}
                        options={[
                            { value: "real", label: "Real" },
                            ...STATUSES.map(s => ({ value: s, label: STATUS_LABELS[s], dot: s })),
                        ]}
                    />
                </div>

                <div className="vc-fc-field">
                    <Paragraph className="vc-fc-label">Custom status</Paragraph>
                    <Choices<CustomChoice>
                        value={customMode}
                        onChange={setCustomMode}
                        options={[
                            { value: "real", label: "Real" },
                            { value: "custom", label: "Custom" },
                            { value: "hidden", label: "None" },
                        ]}
                    />
                    {customMode === "custom" && (
                        <div className="vc-fc-row">
                            <div style={{ width: 120 }}>
                                <TextInput value={emoji} onChange={setEmoji} placeholder="Emoji" />
                            </div>
                            <div className="vc-fc-grow">
                                <TextInput
                                    value={text}
                                    onChange={setText}
                                    placeholder="What's on their mind?"
                                    maxLength={128}
                                />
                            </div>
                        </div>
                    )}
                </div>

                <Paragraph className="vc-fc-muted">
                    Only you see this. Invisible makes them look offline and hides their activities.
                </Paragraph>
            </div>
        </Modal>
    );
}

export const openStatusModal = (user: User) =>
    openModal(props => (
        <ErrorBoundary>
            <StatusModal user={user} modalProps={props} />
        </ErrorBoundary>
    ));
