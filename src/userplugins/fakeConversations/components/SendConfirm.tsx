/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { MessageObject, SendMessageOptions } from "@api/MessageEvents";
import ErrorBoundary from "@components/ErrorBoundary";
import { Paragraph } from "@components/Paragraph";
import { RenderModalProps } from "@vencord/discord-types";
import { Modal, openModal, useState } from "@webpack/common";

import { getConversationName, ModalCheckbox } from "../discord";
import { isRealConversationInFakeMode } from "../interceptors";
import { settings } from "../settings";
import { isFakeMessageId, setDetached } from "../state";

type Choice = "detach" | "real" | "cancel";

function SendConfirmModal({
    channelId,
    modalProps,
    onChoice,
}: {
    channelId: string;
    modalProps: RenderModalProps;
    onChoice(choice: Choice): void;
}) {
    const [remember, setRemember] = useState(false);

    const choose = (choice: Choice) => {
        if (remember && choice !== "cancel") settings.store.realSendInFakeMode = choice;
        onChoice(choice);
        modalProps.onClose();
    };

    return (
        <Modal
            {...modalProps}
            size="sm"
            role="alertdialog"
            title="Send this for real?"
            actions={[
                { text: "Cancel", variant: "secondary", onClick: () => choose("cancel") },
                {
                    text: "Send for real",
                    variant: "critical-primary",
                    onClick: () => choose("real"),
                },
                { text: "Detach and send", variant: "primary", onClick: () => choose("detach") },
            ]}
            actionBarInput={
                <ModalCheckbox
                    label="Don't ask me again"
                    checked={remember}
                    onChange={setRemember}
                />
            }
        >
            <div className="vc-fc-composer">
                <Paragraph>
                    You're in Fake Mode, but your conversation with{" "}
                    <b>{getConversationName(channelId)}</b> isn't detached, so this message would
                    reach them for real.
                </Paragraph>
                <Paragraph className="vc-fc-muted">
                    Detaching turns it into a local copy. What you send there stays on this device.
                </Paragraph>
            </div>
        </Modal>
    );
}

function askRealSend(channelId: string) {
    return new Promise<Choice>(resolve => {
        let answered = false;
        const answer = (choice: Choice) => {
            if (answered) return;
            answered = true;
            resolve(choice);
        };

        openModal(
            props => (
                <ErrorBoundary>
                    <SendConfirmModal channelId={channelId} modalProps={props} onChoice={answer} />
                </ErrorBoundary>
            ),
            { onCloseCallback: () => answer("cancel") },
        );
    });
}

/** Runs before Discord sends a message. In Fake Mode, sending to a real conversation needs a decision first */
export async function confirmRealSend(
    channelId: string,
    _message: MessageObject,
    options: SendMessageOptions,
) {
    if (!isRealConversationInFakeMode(channelId)) return;

    // Replies to fake messages always stay local
    const replyTo = options?.messageReference?.message_id;
    if (replyTo && isFakeMessageId(replyTo)) return;

    let choice = settings.store.realSendInFakeMode as Choice | "ask";
    if (choice === "ask") choice = await askRealSend(channelId);

    if (choice === "detach") setDetached(channelId, true);
    else if (choice !== "real") return { cancel: true };
}
