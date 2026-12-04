/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2023 Vendicated and contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { FormSwitch } from "@components/FormSwitch";
import { RenderModalProps } from "@vencord/discord-types";
import { Modal, useRef, useState } from "@webpack/common";

import { GridItem } from "./entites";

const ITEM_HEIGHT = 90;
const ITEMS_PER_ROW = 3;

export function Everything7TVModal({ rootProps, items, enabled, onToggle }: {
    rootProps: RenderModalProps;
    items: GridItem[];
    enabled: boolean;
    onToggle: () => void;
}) {
    const [selected, setSelected] = useState<GridItem | null>(null);
    const [scrollTop, setScrollTop] = useState(0);
    const containerRef = useRef<HTMLDivElement>(null);

    const totalRows = Math.ceil(items.length / ITEMS_PER_ROW);
    const visibleRows = 6;

    const startRow = Math.floor(scrollTop / ITEM_HEIGHT);
    const endRow = startRow + visibleRows;

    const visibleItems = items.slice(
        startRow * ITEMS_PER_ROW,
        endRow * ITEMS_PER_ROW
    );

    const offsetY = startRow * ITEM_HEIGHT;

    return (
        <Modal {...rootProps} size="lg" title="7TV Emotes">
            <div style={{ overflow: "hidden" }}>
                <div
                    style={{
                        display: "flex",
                        height: "500px"
                    }}
                >
                    {/* grid */}
                    <div
                        ref={containerRef}
                        onScroll={e => setScrollTop(e.currentTarget.scrollTop)}
                        style={{
                            flex: "1",
                            padding: "16px",
                            overflowY: "auto",
                            position: "relative"
                        }}
                    >
                        <div
                            style={{
                                height: totalRows * ITEM_HEIGHT,
                                position: "relative"
                            }}
                        >
                            <div
                                style={{
                                    transform: `translateY(${offsetY}px)`,
                                    display: "grid",
                                    gridTemplateColumns: "repeat(3, 1fr)",
                                    gap: "8px",
                                    position: "absolute",
                                    width: "100%",
                                    paddingRight: "8px"
                                }}
                            >
                                {visibleItems.map((item, i) => (
                                    <div
                                        key={i}
                                        onClick={() => setSelected(item)}
                                        title={item.tooltip}
                                        style={{
                                            cursor: "pointer",
                                            background: "var(--background-secondary)",
                                            borderRadius: "6px",
                                            padding: "6px",
                                            border: selected === item ? "2px solid var(--brand-experiment)" : "2px solid transparent"
                                        }}
                                    >
                                        <img
                                            src={item.imageUrl}
                                            alt={item.name}
                                            style={{
                                                width: "100%",
                                                height: "60px",
                                                objectFit: "contain"
                                            }}
                                        />
                                        <div style={{
                                            fontSize: "12px",
                                            color: "var(--text-normal)",
                                            marginTop: "4px"
                                        }}>
                                            {item.name}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>

                    {/* vertical separator */}
                    <div
                        style={{
                            width: "1px",
                            minWidth: "1px",
                            background: "var(--background-modifier-accent, #4e5058)",
                            flexShrink: 0
                        }}
                    />

                    {/* info panel */}
                    <div
                        style={{
                            width: "280px",
                            minWidth: "280px",
                            padding: "16px",
                            display: "flex",
                            flexDirection: "column",
                            gap: "12px",
                            overflowY: "auto"
                        }}
                    >
                        <FormSwitch
                            title="Enabled"
                            value={enabled}
                            onChange={onToggle}
                            hideBorder
                        />

                        {!selected ? (
                            <div style={{
                                fontSize: "14px",
                                color: "var(--text-muted)",
                                textAlign: "center",
                                marginTop: "20px"
                            }}>
                                Select an emote to view details
                            </div>
                        ) : (
                            <>
                                <img
                                    src={selected.imageUrl}
                                    alt={selected.name}
                                    style={{
                                        width: "100%",
                                        height: "120px",
                                        objectFit: "contain",
                                        background: "var(--background-secondary)",
                                        borderRadius: "8px",
                                        padding: "12px"
                                    }}
                                />

                                <div>
                                    <div style={{
                                        fontWeight: 600,
                                        fontSize: "16px",
                                        color: "var(--header-primary)"
                                    }}>
                                        {selected.name}
                                    </div>
                                    <div style={{
                                        fontSize: "13px",
                                        color: "var(--text-muted)",
                                        marginTop: "4px"
                                    }}>
                                        by {selected.creator}
                                    </div>
                                </div>

                                <div style={{
                                    fontSize: "14px",
                                    color: "var(--text-normal)"
                                }}>
                                    <span style={{ color: "var(--text-muted)" }}>Channels: </span>
                                    {selected.channelsAmount}
                                </div>

                                {selected.tooltip && (
                                    <div style={{
                                        fontSize: "13px",
                                        color: "var(--text-normal)",
                                        background: "var(--background-secondary)",
                                        padding: "8px",
                                        borderRadius: "4px"
                                    }}>
                                        {selected.tooltip}
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                </div>
            </div>
        </Modal>
    );
}
