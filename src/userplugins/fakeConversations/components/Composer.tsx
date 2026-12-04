/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { FormSwitch } from "@components/FormSwitch";
import { Paragraph } from "@components/Paragraph";
import { RenderModalProps, User } from "@vencord/discord-types";
import {
    MessageStore,
    Modal,
    openModal,
    showToast,
    TextArea,
    TextInput,
    UserStore,
    useState,
} from "@webpack/common";

import { startIncomingCall } from "../calls";
import {
    emojiKey,
    formatDuration,
    formatEmoji,
    getCurrentChannelId,
    getDisplayName,
    getMyId,
    logger,
    parseDuration,
    parseEmoji,
} from "../discord";
import { addFakeMessage, sendAsOther, updateFakeMessage } from "../messages";
import { settings } from "../settings";
import { getFakeMessage } from "../state";
import { FakeAttachment, FakeEmbed, FakeMessage, FakeReaction } from "../types";
import { UserPicker } from "./UserPicker";

type Mode = "message" | "call" | "incoming";

interface ComposerOptions {
    channelId?: string;
    author?: User;
    replyTo?: string;
    mode?: Mode;
    /** Edit an existing fake message */
    editId?: string;
}

export function openComposer(options: ComposerOptions = {}) {
    const channelId = options.channelId ?? getCurrentChannelId();
    if (!channelId) {
        showToast({ text: "Open a conversation first", variant: "critical" });
        return;
    }

    openModal(props => (
        <ErrorBoundary>
            <Composer {...options} channelId={channelId} modalProps={props} />
        </ErrorBoundary>
    ));
}

const colorToHex = (color?: number) =>
    color == null ? "" : `#${color.toString(16).padStart(6, "0")}`;
const hexToColor = (hex: string) => {
    const value = parseInt(hex.replace("#", ""), 16);
    return Number.isNaN(value) ? undefined : value;
};

function Field({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="vc-fc-field">
            <Paragraph className="vc-fc-label">{label}</Paragraph>
            {children}
        </div>
    );
}

function EmbedEditor({
    embed,
    onChange,
    onRemove,
}: {
    embed: FakeEmbed;
    onChange(embed: FakeEmbed): void;
    onRemove(): void;
}) {
    const set = (key: keyof FakeEmbed) => (value: string) =>
        onChange({ ...embed, [key]: value || undefined });
    const fields = embed.fields ?? [];

    return (
        <div
            className="vc-fc-box"
            style={{ borderLeftColor: colorToHex(embed.color) || undefined }}
        >
            <div className="vc-fc-grid">
                <TextInput value={embed.title ?? ""} onChange={set("title")} placeholder="Title" />
                <TextInput value={embed.url ?? ""} onChange={set("url")} placeholder="Title link" />
                <TextInput
                    value={embed.authorName ?? ""}
                    onChange={set("authorName")}
                    placeholder="Author name"
                />
                <TextInput
                    value={embed.authorIcon ?? ""}
                    onChange={set("authorIcon")}
                    placeholder="Author icon URL"
                />
                <TextInput
                    value={embed.image ?? ""}
                    onChange={set("image")}
                    placeholder="Image URL"
                />
                <TextInput
                    value={embed.thumbnail ?? ""}
                    onChange={set("thumbnail")}
                    placeholder="Thumbnail URL"
                />
                <TextInput
                    value={embed.footerText ?? ""}
                    onChange={set("footerText")}
                    placeholder="Footer"
                />
                <TextInput
                    value={colorToHex(embed.color)}
                    onChange={v => onChange({ ...embed, color: hexToColor(v) })}
                    placeholder="Color, e.g. #5865f2"
                />
            </div>
            <TextArea
                value={embed.description ?? ""}
                onChange={set("description")}
                placeholder="Description (markdown works)"
                rows={3}
            />
            {fields.map((field, i) => (
                <div key={i} className="vc-fc-row">
                    <TextInput
                        value={field.name}
                        onChange={name =>
                            onChange({
                                ...embed,
                                fields: fields.map((f, j) => (j === i ? { ...f, name } : f)),
                            })
                        }
                        placeholder="Field name"
                    />
                    <TextInput
                        value={field.value}
                        onChange={value =>
                            onChange({
                                ...embed,
                                fields: fields.map((f, j) => (j === i ? { ...f, value } : f)),
                            })
                        }
                        placeholder="Field value"
                    />
                    <Button
                        size="small"
                        variant="secondary"
                        onClick={() =>
                            onChange({ ...embed, fields: fields.filter((_, j) => j !== i) })
                        }
                    >
                        ✕
                    </Button>
                </div>
            ))}
            <div className="vc-fc-row">
                <Button
                    size="small"
                    variant="secondary"
                    onClick={() =>
                        onChange({
                            ...embed,
                            fields: [...fields, { name: "", value: "", inline: true }],
                        })
                    }
                >
                    Add field
                </Button>
                <Button size="small" variant="dangerSecondary" onClick={onRemove}>
                    Remove embed
                </Button>
            </div>
        </div>
    );
}

interface ReactionDraft {
    emoji: string;
    count: string;
    me: boolean;
}

function toReactionDrafts(reactions?: FakeReaction[]): ReactionDraft[] {
    return (reactions ?? []).map(r => ({
        emoji: formatEmoji(r.emoji),
        count: String(r.count),
        me: r.me,
    }));
}

function fromReactionDrafts(drafts: ReactionDraft[]): FakeReaction[] {
    const reactions: FakeReaction[] = [];
    for (const draft of drafts) {
        const emoji = parseEmoji(draft.emoji);
        if (!emoji || reactions.some(r => emojiKey(r.emoji) === emojiKey(emoji))) continue;
        reactions.push({
            emoji,
            count: Math.max(draft.me ? 1 : 0, parseInt(draft.count, 10) || 1),
            me: draft.me,
        });
    }
    return reactions;
}

function ReplyPreview({
    channelId,
    messageId,
    onClear,
}: {
    channelId: string;
    messageId: string;
    onClear(): void;
}) {
    const message = MessageStore.getMessage(channelId, messageId);
    return (
        <div className="vc-fc-reply">
            <span>
                Replying to{" "}
                <b>{message?.author ? getDisplayName(message.author.id) : "a message"}</b>
                {message?.content ? `: ${message.content.slice(0, 80)}` : ""}
            </span>
            <Button size="small" variant="secondary" onClick={onClear}>
                ✕
            </Button>
        </div>
    );
}

function Composer({
    channelId,
    author,
    replyTo: initialReply,
    mode: initialMode = "message",
    editId,
    modalProps,
}: ComposerOptions & { channelId: string; modalProps: RenderModalProps }) {
    const editing: FakeMessage | undefined = editId ? getFakeMessage(editId) : undefined;

    const [mode, setMode] = useState<Mode>(editing?.call ? "call" : initialMode);
    const [user, setUser] = useState<User | null>(() => {
        if (editing) return UserStore.getUser(editing.authorId) ?? null;
        return author ?? null;
    });
    const [content, setContent] = useState(editing?.content ?? "");
    const [replyTo, setReplyTo] = useState(editing?.replyTo ?? initialReply);
    // For call logs this counts from when the call ended, so the end is never in the future
    const [minutesAgo, setMinutesAgo] = useState(() => {
        if (!editing) return "0";
        const end = editing.timestamp + (editing.call?.durationSeconds ?? 0) * 1000;
        return String(Math.max(0, Math.round((Date.now() - end) / 60000)));
    });
    const [typing, setTyping] = useState(settings.store.simulateTyping);
    const [embeds, setEmbeds] = useState<FakeEmbed[]>(editing?.embeds ?? []);
    const [reactions, setReactions] = useState<ReactionDraft[]>(
        toReactionDrafts(editing?.reactions),
    );
    const [images, setImages] = useState<string[]>(editing?.attachments?.map(a => a.url) ?? []);
    const [duration, setDuration] = useState(
        editing?.call ? formatDuration(editing.call.durationSeconds) : "5:00",
    );
    const [missed, setMissed] = useState(editing?.call?.missed ?? false);

    const isMe = user?.id === getMyId();
    const ago = Math.max(0, parseInt(minutesAgo, 10) || 0);
    const canSubmit =
        user != null &&
        !(mode === "incoming" && isMe) &&
        (mode !== "message" || content.trim() || embeds.length || images.some(Boolean));

    const submit = async () => {
        if (!user) return;

        try {
            if (mode === "incoming") {
                modalProps.onClose();
                await startIncomingCall({ userId: user.id });
                return;
            }

            const durationSeconds = missed ? 0 : parseDuration(duration);
            const timestamp =
                Date.now() - ago * 60_000 - (mode === "call" ? durationSeconds * 1000 : 0);
            const attachments: FakeAttachment[] = images.filter(Boolean).map(url => ({
                url,
                filename: url.split("/").pop()?.split("?")[0] || "image.png",
                width: 400,
                height: 300,
            }));
            const input = {
                channelId,
                authorId: user.id,
                content: mode === "call" ? "" : content,
                timestamp,
                replyTo: mode === "message" ? replyTo : undefined,
                embeds: mode === "message" ? embeds : undefined,
                reactions: mode === "message" ? fromReactionDrafts(reactions) : undefined,
                attachments: mode === "message" ? attachments : undefined,
                call: mode === "call" ? { durationSeconds, missed } : undefined,
            };

            if (editing) {
                const { channelId: _, ...changes } = input;
                updateFakeMessage(editing.id, {
                    ...changes,
                    editedTimestamp:
                        changes.content !== editing.content ? Date.now() : editing.editedTimestamp,
                });
            } else if (!isMe && ago === 0 && mode === "message" && typing) {
                void sendAsOther(input, { typing: true });
            } else {
                addFakeMessage(input);
            }
            modalProps.onClose();
        } catch (e) {
            logger.error("Failed to create fake", e);
            showToast({
                text: `Failed: ${e instanceof Error ? e.message : e}`,
                variant: "critical",
            });
        }
    };

    const title = editing
        ? "Edit Fake Message"
        : mode === "call"
          ? "Fake Call Log"
          : mode === "incoming"
            ? "Fake Incoming Call"
            : "Fake Message";

    return (
        <Modal
            {...modalProps}
            size="md"
            title={title}
            actions={[
                { text: "Cancel", variant: "secondary", onClick: modalProps.onClose },
                {
                    text: editing ? "Save" : mode === "incoming" ? "Call me" : "Add",
                    variant: "primary",
                    onClick: submit,
                    disabled: !canSubmit,
                },
            ]}
        >
            <div className="vc-fc-composer">
                {!editing && (
                    <div className="vc-fc-tabs">
                        {(["message", "call", "incoming"] as Mode[]).map(m => (
                            <button
                                key={m}
                                className={m === mode ? "vc-fc-tab vc-fc-tab-active" : "vc-fc-tab"}
                                onClick={() => setMode(m)}
                            >
                                {m === "message"
                                    ? "Message"
                                    : m === "call"
                                      ? "Call log"
                                      : "Incoming call"}
                            </button>
                        ))}
                    </div>
                )}

                <UserPicker
                    user={user}
                    onChange={setUser}
                    channelId={channelId}
                    label={
                        mode === "incoming"
                            ? "Caller"
                            : mode === "call"
                              ? "Who started the call"
                              : "Sender"
                    }
                />

                {mode === "incoming" && (
                    <Paragraph className={isMe ? "vc-fc-error" : "vc-fc-muted"}>
                        {isMe
                            ? "Pick someone else, you can't call yourself."
                            : "Shows Discord's real incoming call popup and ringtone. Accepting it starts a fake call, nobody is actually dialed."}
                    </Paragraph>
                )}

                {mode === "call" && (
                    <>
                        <Field label="Duration (mm:ss)">
                            <TextInput
                                value={duration}
                                onChange={v => setDuration(v.replace(/[^\d:]/g, ""))}
                                placeholder="5:00"
                                disabled={missed}
                            />
                        </Field>
                        <FormSwitch
                            title="Missed call"
                            description="Shows the red missed call entry"
                            value={missed}
                            onChange={setMissed}
                            hideBorder
                        />
                    </>
                )}

                {mode === "message" && (
                    <>
                        {replyTo && (
                            <ReplyPreview
                                channelId={channelId}
                                messageId={replyTo}
                                onClear={() => setReplyTo(undefined)}
                            />
                        )}
                        <Field label="Content">
                            <TextArea
                                value={content}
                                onChange={setContent}
                                placeholder="Markdown, mentions and emoji all work"
                                rows={4}
                                maxLength={4000}
                            />
                        </Field>

                        <Field label="Images">
                            {images.map((url, i) => (
                                <div key={i} className="vc-fc-row">
                                    <TextInput
                                        value={url}
                                        onChange={v =>
                                            setImages(images.map((u, j) => (j === i ? v : u)))
                                        }
                                        placeholder="https://…"
                                    />
                                    <Button
                                        size="small"
                                        variant="secondary"
                                        onClick={() => setImages(images.filter((_, j) => j !== i))}
                                    >
                                        ✕
                                    </Button>
                                </div>
                            ))}
                            <Button
                                size="small"
                                variant="secondary"
                                onClick={() => setImages([...images, ""])}
                            >
                                Add image
                            </Button>
                        </Field>

                        <Field label="Embeds">
                            {embeds.map((embed, i) => (
                                <EmbedEditor
                                    key={i}
                                    embed={embed}
                                    onChange={e =>
                                        setEmbeds(embeds.map((x, j) => (j === i ? e : x)))
                                    }
                                    onRemove={() => setEmbeds(embeds.filter((_, j) => j !== i))}
                                />
                            ))}
                            <Button
                                size="small"
                                variant="secondary"
                                onClick={() => setEmbeds([...embeds, { color: 0x5865f2 }])}
                            >
                                Add embed
                            </Button>
                        </Field>

                        <Field label="Reactions">
                            {reactions.map((r, i) => (
                                <div key={i} className="vc-fc-row">
                                    <TextInput
                                        value={r.emoji}
                                        onChange={emoji =>
                                            setReactions(
                                                reactions.map((x, j) =>
                                                    j === i ? { ...x, emoji } : x,
                                                ),
                                            )
                                        }
                                        placeholder="😭 or <:name:id>"
                                    />
                                    <TextInput
                                        value={r.count}
                                        onChange={count =>
                                            setReactions(
                                                reactions.map((x, j) =>
                                                    j === i
                                                        ? { ...x, count: count.replace(/\D/g, "") }
                                                        : x,
                                                ),
                                            )
                                        }
                                        placeholder="Count"
                                    />
                                    <Button
                                        size="small"
                                        variant={r.me ? "primary" : "secondary"}
                                        onClick={() =>
                                            setReactions(
                                                reactions.map((x, j) =>
                                                    j === i ? { ...x, me: !x.me } : x,
                                                ),
                                            )
                                        }
                                    >
                                        {r.me ? "Mine" : "Not mine"}
                                    </Button>
                                    <Button
                                        size="small"
                                        variant="secondary"
                                        onClick={() =>
                                            setReactions(reactions.filter((_, j) => j !== i))
                                        }
                                    >
                                        ✕
                                    </Button>
                                </div>
                            ))}
                            <Button
                                size="small"
                                variant="secondary"
                                onClick={() =>
                                    setReactions([
                                        ...reactions,
                                        { emoji: "", count: "1", me: false },
                                    ])
                                }
                            >
                                Add reaction
                            </Button>
                        </Field>

                        {!editing && !isMe && ago === 0 && (
                            <FormSwitch
                                title="Show typing first"
                                description="They appear to type for a moment before the message arrives"
                                value={typing}
                                onChange={setTyping}
                                hideBorder
                            />
                        )}
                    </>
                )}

                {mode !== "incoming" && (
                    <Field
                        label={
                            mode === "call"
                                ? "Ended minutes ago (0 = just now)"
                                : "Minutes ago (0 = now)"
                        }
                    >
                        <TextInput
                            value={minutesAgo}
                            onChange={v => setMinutesAgo(v.replace(/\D/g, "").slice(0, 6))}
                            placeholder="0"
                        />
                    </Field>
                )}
            </div>
        </Modal>
    );
}
