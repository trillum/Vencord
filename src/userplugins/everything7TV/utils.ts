/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { APIError, Connection } from "./entites";
import { settings } from "./settings";

const cache = new Map<string, Connection>();
let timer: NodeJS.Timeout = setTimeout(function () { return; }); // typescript is not happy if i set it to null

export async function onChannelChange() {
    if (timer) {
        clearTimeout(timer);
    }

    timer = setTimeout(async function () {
        console.log("new set channel :" + settings.store.channel.trim());
        if (settings.store.channel.trim() === "") return;

        const cached = cache.get(settings.store.channel.trim());
        if (cached) {
            return cached;
        }

        const userData = await getTwitchUserEmotes();
        if (!userData) return;

        cache.set(settings.store.channel.trim(), userData);
        console.log("cached new channel data value");
    }, 1500);
}

export async function getEmote(emoteName: string) {
    if (!emoteName) return null;
    if (settings.store.channel.trim() === "") return null;
    const data = cache.get(settings.store.channel.trim());
    if (!data) return null;

    let emote = "";

    data?.emote_set?.emotes?.forEach(element => {
        if (element.name === emoteName) {
            emote = "https:" + element.data.host.url + "/" + "4x.webp";
        }
    });

    return emote !== "" ? emote : null;
}

async function getTwitchUserEmotes(): Promise<Connection> {
    const channelId = await getTwitchUserID(settings.store.channel) ?? "71092938";
    if (!channelId)
        throw new Error("no channel id");

    const req = await fetch("https://7tv.io/v3/users/twitch/" + channelId);
    const data = await req.json();

    if (req.status === 200) {
        return data as Connection;
    } else {
        throw new Error((data as APIError).error);
    }
}

async function getTwitchUserID(username): Promise<string> {
    const res = await fetch("https://gql.twitch.tv/gql", {
        method: "POST",
        headers: {
            "Client-ID": "kimne78kx3ncx6brgo4mv6wki5h1ko", // i dont know if this can be included but its a "Client ID" for a reason
            "Content-Type": "application/json"
        },
        body: JSON.stringify([{
            operationName: "GetUserID",
            variables: { login: username },
            extensions: {
                persistedQuery: {
                    version: 1,
                    sha256Hash: "00b9c9d5f2a9c4b6f6e0df4f9a5c2d6f1b0f7e6e3a4c8b9d2e1f0a1b2c3d4e5f"
                }
            }
        }])
    });

    const data = await res.json();
    return data[0]?.data?.user?.id;
}
