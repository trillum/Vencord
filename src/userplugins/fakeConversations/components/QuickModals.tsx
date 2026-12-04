/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Paragraph } from "@components/Paragraph";
import { Message, RenderModalProps } from "@vencord/discord-types";
import { Modal, openModal, TextArea, TextInput, useState } from "@webpack/common";

import { parseEmoji } from "../discord";
import { editMessageLocally, setReaction } from "../messages";

const QUICK_EMOJI = ["😭", "😂", "❤️", "💀", "👍", "🔥", "😍", "🙏", "👀", "🥺", "✨", "💯"];

function ReactionModal({
    message,
    modalProps,
}: {
    message: Message;
    modalProps: RenderModalProps;
}) {
    const [emoji, setEmoji] = useState("");
    const [amount, setAmount] = useState("1");
    const parsed = parseEmoji(emoji);

    const apply = (add: boolean, byMe: boolean) => {
        if (!parsed) return;
        setReaction(message.channel_id, message.id, parsed, {
            add,
            byMe,
            amount: parseInt(amount, 10) || 1,
        });
        modalProps.onClose();
    };

    return (
        <Modal
            {...modalProps}
            size="sm"
            title="Fake Reaction"
            actions={[{ text: "Close", variant: "secondary", onClick: modalProps.onClose }]}
        >
            <div className="vc-fc-composer">
                <div className="vc-fc-emoji-grid">
                    {QUICK_EMOJI.map(e => (
                        <button
                            key={e}
                            className={
                                e === emoji ? "vc-fc-emoji vc-fc-emoji-active" : "vc-fc-emoji"
                            }
                            onClick={() => setEmoji(e)}
                        >
                            {e}
                        </button>
                    ))}
                </div>
                <TextInput value={emoji} onChange={setEmoji} placeholder="Emoji or <:name:id>" />
                <TextInput
                    value={amount}
                    onChange={v => setAmount(v.replace(/\D/g, ""))}
                    placeholder="How many other people"
                />
                <div className="vc-fc-row">
                    <Button size="small" disabled={!parsed} onClick={() => apply(true, false)}>
                        Add from others
                    </Button>
                    <Button
                        size="small"
                        variant="secondary"
                        disabled={!parsed}
                        onClick={() => apply(false, false)}
                    >
                        Remove from others
                    </Button>
                    <Button
                        size="small"
                        variant="secondary"
                        disabled={!parsed}
                        onClick={() => apply(true, true)}
                    >
                        Add mine
                    </Button>
                    <Button
                        size="small"
                        variant="secondary"
                        disabled={!parsed}
                        onClick={() => apply(false, true)}
                    >
                        Remove mine
                    </Button>
                </div>
            </div>
        </Modal>
    );
}

function LocalEditModal({
    message,
    modalProps,
}: {
    message: Message;
    modalProps: RenderModalProps;
}) {
    const [content, setContent] = useState(message.content);
    return (
        <Modal
            {...modalProps}
            size="md"
            title="Edit Locally"
            actions={[
                { text: "Cancel", variant: "secondary", onClick: modalProps.onClose },
                {
                    text: "Save",
                    variant: "primary",
                    onClick: () => {
                        editMessageLocally(message.channel_id, message.id, content);
                        modalProps.onClose();
                    },
                },
            ]}
        >
            <div className="vc-fc-composer">
                <Paragraph className="vc-fc-muted">
                    Only you see this edit. The real message stays unchanged.
                </Paragraph>
                <TextArea value={content} onChange={setContent} rows={5} />
            </div>
        </Modal>
    );
}

export const openReactionModal = (message: Message) =>
    openModal(props => (
        <ErrorBoundary>
            <ReactionModal message={message} modalProps={props} />
        </ErrorBoundary>
    ));

export const openLocalEditModal = (message: Message) =>
    openModal(props => (
        <ErrorBoundary>
            <LocalEditModal message={message} modalProps={props} />
        </ErrorBoundary>
    ));
