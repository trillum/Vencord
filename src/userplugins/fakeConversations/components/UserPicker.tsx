/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Elioflex
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { Paragraph } from "@components/Paragraph";
import { User } from "@vencord/discord-types";
import { ChannelStore, TextInput, useMemo, UserStore, useState } from "@webpack/common";

import { getMyId, resolveUser } from "../discord";

export function UserRow({
    user,
    onClick,
    children,
}: {
    user: User;
    onClick?(): void;
    children?: React.ReactNode;
}) {
    return (
        <div
            className={onClick ? "vc-fc-user vc-fc-user-clickable" : "vc-fc-user"}
            onClick={onClick}
        >
            <img className="vc-fc-avatar" src={user.getAvatarURL(void 0, 64, false)} alt="" />
            <div className="vc-fc-user-names">
                <span className="vc-fc-user-name">{user.globalName ?? user.username}</span>
                <span className="vc-fc-muted">{user.username}</span>
            </div>
            {children}
        </div>
    );
}

interface Props {
    user: User | null;
    onChange(user: User | null): void;
    channelId?: string;
    label?: string;
}

/** Pick anyone: you, the people in this channel, or any user by name or ID */
export function UserPicker({ user, onChange, channelId, label = "Sender" }: Props) {
    const [query, setQuery] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    const suggestions = useMemo(() => {
        const ids = new Set<string>([getMyId()]);
        const channel = channelId ? ChannelStore.getChannel(channelId) : null;
        for (const id of channel?.recipients ?? []) ids.add(id);
        return [...ids].map(id => UserStore.getUser(id)).filter(Boolean) as User[];
    }, [channelId]);

    const results = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return [];
        return Object.values(UserStore.getUsers())
            .filter(
                u =>
                    u.id === q ||
                    u.username.toLowerCase().includes(q) ||
                    u.globalName?.toLowerCase().includes(q),
            )
            .slice(0, 8);
    }, [query]);

    const lookup = async () => {
        setLoading(true);
        setError(null);
        const found = await resolveUser(query.trim());
        setLoading(false);
        if (found) onChange(found);
        else setError("Nobody found with that ID");
    };

    if (user) {
        return (
            <div className="vc-fc-field">
                <Paragraph className="vc-fc-label">{label}</Paragraph>
                <UserRow user={user}>
                    <Button size="small" variant="secondary" onClick={() => onChange(null)}>
                        Change
                    </Button>
                </UserRow>
            </div>
        );
    }

    return (
        <div className="vc-fc-field">
            <Paragraph className="vc-fc-label">{label}</Paragraph>
            <div className="vc-fc-chips">
                {suggestions.map(u => (
                    <button key={u.id} className="vc-fc-chip" onClick={() => onChange(u)}>
                        <img src={u.getAvatarURL(void 0, 32, false)} alt="" />
                        {u.id === getMyId() ? "Me" : (u.globalName ?? u.username)}
                    </button>
                ))}
            </div>
            <TextInput
                value={query}
                onChange={setQuery}
                placeholder="Search by name or paste a user ID"
            />
            {error && <Paragraph className="vc-fc-error">{error}</Paragraph>}
            {results.map(u => (
                <UserRow key={u.id} user={u} onClick={() => onChange(u)} />
            ))}
            {!results.length && /^\d{15,21}$/.test(query.trim()) && (
                <Button size="small" variant="secondary" disabled={loading} onClick={lookup}>
                    {loading ? "Looking up…" : "Use this user ID"}
                </Button>
            )}
        </div>
    );
}
