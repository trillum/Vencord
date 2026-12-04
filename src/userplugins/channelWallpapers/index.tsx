/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { ImageIcon } from "@components/Icons";
import { Logger } from "@utils/Logger";
import { classes } from "@utils/misc";
import definePlugin, { makeRange, OptionType } from "@utils/types";
import { chooseFile } from "@utils/web";
import type { Channel, RenderModalProps } from "@vencord/discord-types";
import { extractAndLoadChunksLazy, findComponentByCodeLazy } from "@webpack";
import { ContextMenuApi, GuildStore, Menu, openModal, React, showToast, useLayoutEffect, useRef, useState } from "@webpack/common";
import type { MouseEvent, ReactElement, SVGProps } from "react";

import managedStyle from "./style.css?managed";
import { Devs } from "@utils/index";

interface ImageCropModalProps extends RenderModalProps {
    file: File;
    imageUri: string;
    uploadType: string;
    cropAspectRatio?: number;
    onCrop(result: { imageUri: string; }): Promise<void>;
}

interface Layer {
    key: number;
    url: string;
    fade?: "in" | "out";
}

const logger = new Logger("ChannelWallpapers");

const ChannelToolbarIcon = findComponentByCodeLazy("tooltipPosition:", '"aria-haspopup":', '"data-jump-section":');
const ImageCropModal = findComponentByCodeLazy<ImageCropModalProps>("cropAspectRatio:", ".IMAGE_CROPPING_MODAL");

// The crop modal is only reachable through the avatar picker, so load the picker's chunks first, then the crop modal's
const loadAvatarPickerChunks = extractAndLoadChunksLazy([".GROUP_DM_ICON_EDITOR", "allowRecentAvatarsSelection:"]);
const loadCropModalChunks = extractAndLoadChunksLazy(
    ['"RecentAvatarsStore"'],
    /Promise\.all\(\[((?:\i\.e\("?[^)]+?"?\),?)+?)\]\)\.then\(\i\.bind\(\i,"?([^)]+?)"?\)\);return \i=>\(0,\i\.jsx\)\(\i,\{imageUri:/
);

const settings = definePluginSettings({
    opacity: {
        type: OptionType.SLIDER,
        description: "Wallpaper opacity in percent. Lower values keep messages easier to read",
        markers: makeRange(10, 100, 10),
        default: 50,
        stickToMarkers: false
    },
    edgeFade: {
        type: OptionType.SLIDER,
        description: "How far the edges fade out, in percent of the chat size",
        markers: makeRange(0, 40, 5),
        default: 15,
        stickToMarkers: false
    },
    blur: {
        type: OptionType.SLIDER,
        description: "Wallpaper blur in pixels",
        markers: makeRange(0, 20, 2),
        default: 0,
        stickToMarkers: false
    },
    fadeDuration: {
        type: OptionType.SLIDER,
        description: "How long the wallpaper takes to fade in and out when switching chats, in milliseconds",
        markers: makeRange(0, 1000, 100),
        default: 350,
        stickToMarkers: false
    }
});

let store: DataStore.UseStore;
const getStore = () => store ??= DataStore.createStore("VencordChannelWallpapers", "wallpapers");

// Channel or guild id -> object URL of its wallpaper
const wallpapers = new Map<string, string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
}

function updateWallpaper(id: string, blob: Blob | null) {
    const old = wallpapers.get(id);
    // Keep the old image alive until it has faded out
    if (old) setTimeout(() => URL.revokeObjectURL(old), 5000);

    if (blob) wallpapers.set(id, URL.createObjectURL(blob));
    else wallpapers.delete(id);

    listeners.forEach(listener => listener());
}

async function saveWallpaper(id: string, blob: Blob | null) {
    if (blob) await DataStore.set(id, blob, getStore());
    else await DataStore.del(id, getStore());
    updateWallpaper(id, blob);
}

function getWallpaperUrl(channel: Channel) {
    const ids = [channel.id, channel.isThread() ? channel.parent_id : null, channel.guild_id];
    for (const id of ids) {
        const url = id && wallpapers.get(id);
        if (url) return url;
    }
}

const useWallpaperUrl = (channel: Channel) => React.useSyncExternalStore(subscribe, () => getWallpaperUrl(channel));

function dataUrlToBlob(dataUrl: string) {
    const [header, data] = dataUrl.split(",", 2);
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    return new Blob([bytes], { type: header.slice(5).split(";")[0] });
}

// Discord remounts the chat on every channel switch, so the outgoing wallpaper is remembered here to fade it out in the new chat
let lastUrl: string | undefined;
let mountedStages = 0;
let lastUnmount = 0;
let stageElement: HTMLDivElement | null = null;
let nextLayerKey = 0;

function getInitialLayers(url: string | undefined): Layer[] {
    const isSwitching = mountedStages > 0 || performance.now() - lastUnmount < 500;
    const previous = isSwitching ? lastUrl : undefined;

    if (previous === url) return url ? [{ key: nextLayerKey++, url }] : [];

    const layers: Layer[] = [];
    if (previous) layers.push({ key: nextLayerKey++, url: previous, fade: "out" });
    if (url) layers.push({ key: nextLayerKey++, url, fade: "in" });
    return layers;
}

function WallpaperStage({ channel }: { channel: Channel; }) {
    const url = useWallpaperUrl(channel);
    const [layers, setLayers] = useState(() => getInitialLayers(url));
    const shownUrl = useRef(url);
    const { opacity, edgeFade, blur, fadeDuration } = settings.use(["opacity", "edgeFade", "blur", "fadeDuration"]);

    useLayoutEffect(() => {
        mountedStages++;
        return () => {
            mountedStages--;
            lastUnmount = performance.now();
        };
    }, []);

    useLayoutEffect(() => {
        lastUrl = url;
        if (shownUrl.current === url) return;

        shownUrl.current = url;
        setLayers(layers => [
            ...layers.map(layer => ({ ...layer, fade: "out" as const })),
            ...(url ? [{ key: nextLayerKey++, url, fade: "in" as const }] : [])
        ]);
    }, [url]);

    return (
        <div
            ref={el => { stageElement = el; }}
            className="vc-cw-stage"
            style={{
                "--vc-cw-opacity": opacity / 100,
                "--vc-cw-fade": `${edgeFade}%`,
                "--vc-cw-filter": blur ? `blur(${blur}px)` : "none",
                "--vc-cw-duration": `${fadeDuration}ms`
            } as React.CSSProperties}
        >
            {layers.map(layer => (
                <div
                    key={layer.key}
                    className={classes("vc-cw-layer", layer.fade && `vc-cw-fade-${layer.fade}`)}
                    style={{ backgroundImage: `url("${layer.url}")` }}
                    onAnimationEnd={() => {
                        if (layer.fade === "out") setLayers(layers => layers.filter(l => l.key !== layer.key));
                    }}
                />
            ))}
        </div>
    );
}

function getChatAspectRatio() {
    const rect = stageElement?.getBoundingClientRect();
    return rect?.width && rect.height ? rect.width / rect.height : 16 / 9;
}

async function pickWallpaper(id: string) {
    const file = await chooseFile("image/png,image/jpeg,image/gif,image/webp");
    if (!file) return;

    const cropAspectRatio = getChatAspectRatio();

    try {
        if (!await loadAvatarPickerChunks() || !await loadCropModalChunks())
            throw new Error("Failed to load the image crop modal chunks");
    } catch (e) {
        logger.error(e);
        showToast({ text: "Couldn't open Discord's image editor", variant: "critical" });
        return;
    }

    const imageUri = URL.createObjectURL(file);
    openModal(props => (
        <ErrorBoundary>
            <ImageCropModal
                {...props}
                file={file}
                imageUri={imageUri}
                uploadType="GUILD_BANNER"
                cropAspectRatio={cropAspectRatio}
                onCrop={async ({ imageUri }) => {
                    try {
                        await saveWallpaper(id, dataUrlToBlob(imageUri));
                    } catch (e) {
                        logger.error("Failed to save wallpaper", e);
                        showToast({ text: "Couldn't save the wallpaper", variant: "critical" });
                    }
                }}
            />
        </ErrorBoundary>
    ), { onCloseCallback: () => URL.revokeObjectURL(imageUri) });
}

function WallpaperMenu({ channel }: { channel: Channel; }) {
    const guild = channel.guild_id ? GuildStore.getGuild(channel.guild_id) : null;
    const scope = guild ? "Channel" : "Chat";
    const hasOwn = wallpapers.has(channel.id);
    const hasGuild = guild != null && wallpapers.has(guild.id);

    return (
        <Menu.Menu navId="vc-channel-wallpapers" onClose={ContextMenuApi.closeContextMenu} aria-label="Channel Wallpaper">
            <Menu.MenuItem
                id="vc-cw-set"
                label={`${hasOwn ? "Change" : "Set"} ${scope} Wallpaper`}
                action={() => pickWallpaper(channel.id)}
            />
            {guild && (
                <Menu.MenuItem
                    id="vc-cw-set-guild"
                    label={`${hasGuild ? "Change" : "Set"} Server Wallpaper`}
                    action={() => pickWallpaper(guild.id)}
                />
            )}
            {(hasOwn || hasGuild) && <Menu.MenuSeparator />}
            {hasOwn && (
                <Menu.MenuItem
                    id="vc-cw-remove"
                    label={`Remove ${scope} Wallpaper`}
                    color="danger"
                    action={() => saveWallpaper(channel.id, null)}
                />
            )}
            {hasGuild && (
                <Menu.MenuItem
                    id="vc-cw-remove-guild"
                    label="Remove Server Wallpaper"
                    color="danger"
                    action={() => saveWallpaper(guild.id, null)}
                />
            )}
        </Menu.Menu>
    );
}

function WallpaperIcon({ width, height, className }: SVGProps<SVGSVGElement>) {
    return <ImageIcon width={width} height={height} className={className} />;
}

const WallpaperButton = ErrorBoundary.wrap(({ channel }: { channel: Channel; }) => (
    <ChannelToolbarIcon
        tooltip="Channel Wallpaper"
        icon={WallpaperIcon}
        onClick={(e: MouseEvent) => ContextMenuApi.openContextMenu(e, () => <WallpaperMenu channel={channel} />)}
    />
), { noop: true });

export default definePlugin({
    name: "ChannelWallpapers",
    description: "Set a background image for a channel, chat or whole server, with softly faded edges",
    authors: [Devs.trillum],
    settings,
    managedStyle,

    patches: [
        {
            find: "Missing channel in Channel.renderHeaderToolbar",
            replacement: {
                match: "toolbar:this.renderHeaderToolbar()",
                replace: "toolbar:$self.addWallpaperButton(this.renderHeaderToolbar(),this.props.channel)"
            }
        },
        {
            // Render the wallpaper as the first child of the main chat area, skipping sidebar chats like threads
            find: 'location:"ChannelChat"',
            replacement: {
                match: /isSidebar:(\i),className:\i\.\i,.{0,300}?children:\[/,
                replace: "$&!$1&&$self.renderWallpaper({channel:this.props.channel}),"
            }
        }
    ],

    async start() {
        try {
            const entries = await DataStore.entries<string, Blob>(getStore());
            for (const [id, blob] of entries) updateWallpaper(id, blob);
        } catch (e) {
            logger.error("Failed to load wallpapers", e);
        }
    },

    stop() {
        for (const id of [...wallpapers.keys()]) updateWallpaper(id, null);
    },

    addWallpaperButton(toolbar: ReactElement[], channel: Channel | undefined) {
        if (!channel || channel.isSystemDM() || channel.isGuildVocal()) return toolbar;

        const button = <WallpaperButton key="vc-channel-wallpaper" channel={channel} />;
        // Place it right after the profile button in DMs, or the member list button everywhere else
        const index = toolbar.findIndex(item => item?.key === "profile" || item?.key === "members");
        if (index === -1) toolbar.push(button);
        else toolbar.splice(index + 1, 0, button);

        return toolbar;
    },

    renderWallpaper: ErrorBoundary.wrap(WallpaperStage, { noop: true })
});
