/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { Channel, Message, User } from "@vencord/discord-types";
import { Menu, showToast, UserStore } from "@webpack/common";

import { startIncomingCall } from "./calls";
import { openComposer } from "./components/Composer";
import { openControlCenter } from "./components/ControlCenter";
import { openLocalEditModal, openReactionModal } from "./components/QuickModals";
import { openStatusModal } from "./components/StatusModal";
import { getDmRecipientId, getMyId } from "./discord";
import { removeFakeRelationship, setFakeRelationship } from "./friends";
import { clearChannel, deleteMessageLocally, restoreRealMessage } from "./messages";
import { settings } from "./settings";
import { data, getFakeMessage, getOverride, isFakeMode, setDetached } from "./state";
import { FakeRelationshipType } from "./types";

function menusVisible() {
    switch (settings.store.contextMenus) {
        case "never":
            return false;
        case "outside":
            return !isFakeMode();
        case "inside":
            return isFakeMode();
        default:
            return true;
    }
}

async function safely(fn: () => unknown) {
    try {
        await fn();
    } catch (e) {
        showToast({ text: e instanceof Error ? e.message : String(e), variant: "critical" });
    }
}

function channelItems(channelId: string) {
    const detached = data.detached[channelId] != null;
    return [
        <Menu.MenuItem
            key="detach"
            id="vc-fc-detach"
            label={detached ? "Reattach Conversation" : "Detach Conversation"}
            action={() => setDetached(channelId, !detached)}
        />,
        <Menu.MenuItem
            key="compose"
            id="vc-fc-compose"
            label="Fake Message…"
            action={() => openComposer({ channelId })}
        />,
        <Menu.MenuItem
            key="clear"
            id="vc-fc-clear"
            label="Clear Fakes Here"
            color="danger"
            action={() => clearChannel(channelId)}
        />,
    ];
}

function group(children: React.ReactNode[]) {
    return (
        <Menu.MenuItem id="vc-fake-conversations" label="Fake Conversations">
            {children}
            <Menu.MenuSeparator />
            <Menu.MenuItem
                id="vc-fc-control-center"
                label="Control Center"
                action={openControlCenter}
            />
        </Menu.MenuItem>
    );
}

const MessageMenu: NavContextMenuPatchCallback = (
    children,
    { message, channel }: { message: Message; channel: Channel },
) => {
    if (!message || !channel || !menusVisible()) return;

    const fake = getFakeMessage(message.id);
    const override = getOverride(channel.id, message.id);
    const recipientId = getDmRecipientId(channel.id);
    const recipient = recipientId ? UserStore.getUser(recipientId) : null;
    const replyAuthor =
        recipient && message.author?.id === getMyId() ? recipient : UserStore.getCurrentUser();

    children.push(
        group(
            [
                <Menu.MenuItem
                    key="reply"
                    id="vc-fc-reply"
                    label={
                        replyAuthor && replyAuthor.id !== getMyId()
                            ? `Fake Reply as ${replyAuthor.globalName ?? replyAuthor.username}…`
                            : "Fake Reply…"
                    }
                    action={() =>
                        openComposer({
                            channelId: channel.id,
                            replyTo: message.id,
                            author: replyAuthor ?? undefined,
                        })
                    }
                />,
                <Menu.MenuItem
                    key="react"
                    id="vc-fc-react"
                    label="Fake Reaction…"
                    action={() => openReactionModal(message)}
                />,
                fake ? (
                    <Menu.MenuItem
                        key="edit"
                        id="vc-fc-edit"
                        label="Edit Fake Message…"
                        action={() => openComposer({ channelId: channel.id, editId: fake.id })}
                    />
                ) : (
                    <Menu.MenuItem
                        key="edit"
                        id="vc-fc-edit"
                        label="Edit Locally…"
                        action={() => openLocalEditModal(message)}
                    />
                ),
                override && (
                    <Menu.MenuItem
                        key="restore"
                        id="vc-fc-restore"
                        label="Restore Original"
                        action={() => restoreRealMessage(channel.id, message.id)}
                    />
                ),
                <Menu.MenuItem
                    key="delete"
                    id="vc-fc-delete"
                    label={fake ? "Delete Fake Message" : "Hide Locally"}
                    color="danger"
                    action={() => deleteMessageLocally(channel.id, message.id)}
                />,
            ].filter(Boolean),
        ),
    );
};

const UserMenu: NavContextMenuPatchCallback = (
    children,
    { user, channel }: { user?: User; channel?: Channel },
) => {
    if (!user || !menusVisible()) return;

    const isMe = user.id === getMyId();
    const relationship = data.relationships[user.id];
    const name = user.globalName ?? user.username;
    const items: React.ReactNode[] = [
        <Menu.MenuItem
            key="as"
            id="vc-fc-as-user"
            label={`Fake Message as ${isMe ? "Me" : name}…`}
            action={() => openComposer({ author: user })}
        />,
        <Menu.MenuItem
            key="status"
            id="vc-fc-status"
            label={data.presences[user.id] ? "Edit Fake Status…" : "Set Fake Status…"}
            action={() => openStatusModal(user)}
        />,
    ];

    if (!isMe) {
        items.push(
            relationship ? (
                <Menu.MenuItem
                    key="unfriend"
                    id="vc-fc-unfriend"
                    label="Remove Fake Friend"
                    action={() => removeFakeRelationship(user.id)}
                />
            ) : (
                <Menu.MenuItem
                    key="friend"
                    id="vc-fc-friend"
                    label="Add as Fake Friend"
                    action={() =>
                        safely(() => setFakeRelationship(user.id, FakeRelationshipType.FRIEND))
                    }
                />
            ),
            relationship?.type !== FakeRelationshipType.PENDING_INCOMING && (
                <Menu.MenuItem
                    key="request"
                    id="vc-fc-request"
                    label="Fake Friend Request From Them"
                    action={() =>
                        safely(() =>
                            setFakeRelationship(user.id, FakeRelationshipType.PENDING_INCOMING),
                        )
                    }
                />
            ),
            <Menu.MenuItem
                key="call"
                id="vc-fc-incoming"
                label={`${name} Calls Me`}
                action={() => safely(() => startIncomingCall({ userId: user.id }))}
            />,
        );
    }

    if (channel?.id) items.push(<Menu.MenuSeparator key="sep" />, ...channelItems(channel.id));
    children.push(group(items.filter(Boolean)));
};

const ChannelMenu: NavContextMenuPatchCallback = (children, { channel }: { channel?: Channel }) => {
    if (!channel || !menusVisible()) return;
    children.push(group(channelItems(channel.id)));
};

export const contextMenus = {
    message: MessageMenu,
    "user-context": UserMenu,
    "gdm-context": ChannelMenu,
    "channel-context": ChannelMenu,
    "textarea-context": ChannelMenu,
};
