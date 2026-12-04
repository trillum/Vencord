/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ChatBarButton, ChatBarButtonFactory } from "@api/ChatButtons";
import { Paragraph } from "@components/Paragraph";
import { classNameFactory } from "@utils/css";
import { classes } from "@utils/misc";
import { IconComponent } from "@utils/types";
import { Alerts, openModal, Tooltip, useEffect, useState } from "@webpack/common";

import { Everything7TVModal } from "./Everything7TVModal";
import { settings } from "./settings";
export const cl = classNameFactory("vc-trans-");


export const SevenTVIcon: IconComponent = ({ height = 20, width = 20, className }) => {
    return (
        <svg
            width={width}
            height={height}
            viewBox="0 0 28 20"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            className={classes(cl("icon"), className)}
        >
            <g id="logo">
                <path
                    d="M20.7465 5.48825L21.9799 3.33745L22.646 2.20024L21.4125 0.0494437V0H14.8259L17.2928 4.3016L17.9836 5.48825H20.7465Z"
                    fill="currentColor"
                />
                <path
                    d="M7.15395 19.9258L14.5546 7.02104L15.4673 5.43884L13.0004 1.13724L12.3097 0.0247596H1.8995L0.666057 2.17556L0 3.31276L1.23344 5.46356V5.51301H9.12745L2.96025 16.267L2.09685 17.7998L3.33029 19.9506V20H7.15395"
                    fill="currentColor"
                />
                <path
                    d="M17.4655 19.9257H21.2398L26.1736 11.3225L27.037 9.83924L25.8036 7.68844V7.63899H22.0046L19.5377 11.9406L19.365 12.262L16.8981 7.96038L16.7255 7.63899L14.2586 11.9406L13.5679 13.1272L17.2682 19.5796L17.4655 19.9257Z"
                    fill="currentColor"
                />
            </g>
        </svg>
    );
};

export let setShowEverything7TVTooltip: undefined | ((show: boolean) => void);

export const Everything7TVChatBarIcon: ChatBarButtonFactory = ({ isMainChat }) => {
    const { enabled } = settings.use(["enabled"]);

    const [shouldShowEverything7TVEnabledTooltip, setter] = useState(false);
    useEffect(() => {
        setShowEverything7TVTooltip = setter;
        return () => setShowEverything7TVTooltip = undefined;
    }, []);

    if (!isMainChat) return null;

    const toggle = () => {
        const newState = !enabled;
        settings.store.enabled = newState;
        if (newState && settings.store.enabled !== false)
            Alerts.show({
                title: "Vencord Everything7TV Enabled",
                body: <>
                    <Paragraph>
                        You just enabled Everything7TV! Any message that matches a emote <b>will automatically be turned into the emote image/gif</b> before being sent.
                    </Paragraph>
                </>,
                confirmText: "Disable Everything7TV",
                cancelText: "Got it",
                // secondaryConfirmText: "Don't show again",
                // onConfirmSecondary: () => settings.store.enabled = false,
                onConfirm: () => settings.store.enabled = false,
                confirmColor: "vc-notification-log-danger-btn",
            });
    };

    const button = (
        <ChatBarButton
            tooltip="Everything7TV"
            onClick={e => {
                if (e.shiftKey) return toggle();

                openModal(props => (
                    <Everything7TVModal
                        rootProps={props}
                        items={[]}
                        enabled={settings.store.enabled}
                        onToggle={() => settings.store.enabled = !settings.store.enabled}
                    />
                ));
            }}
            onContextMenu={toggle}
            buttonProps={{
                "aria-haspopup": "dialog"
            }}
        >
            <SevenTVIcon className={cl({ "enabled": enabled, "chat-button": true })} />
        </ChatBarButton>
    );

    if (shouldShowEverything7TVEnabledTooltip && settings.store.enabled)
        return (
            <Tooltip text="Everything7TV Enabled" forceOpen>
                {() => button}
            </Tooltip>
        );

    return button;
};
