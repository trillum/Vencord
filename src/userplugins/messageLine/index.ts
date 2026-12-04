/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { sendMessage } from "@utils/discord";
import { Devs } from "@utils/index";
import definePlugin from "@utils/types";

// Splits per line, but keeps multi-line code blocks together as one message
function splitLines(content: string) {
    const chunks: string[] = [];
    let inCodeBlock = false;

    for (const line of content.split("\n")) {
        if (inCodeBlock) chunks[chunks.length - 1] += "\n" + line;
        else chunks.push(line);

        // An odd number of fences opens or closes a code block
        if ((line.match(/```/g)?.length ?? 0) % 2) inCodeBlock = !inCodeBlock;
    }

    return chunks.filter(chunk => chunk.trim());
}

export default definePlugin({
    name: "MessageLine",
    description: "Sends each line of a multiline (Shift+Enter) message as its own message. Code blocks stay whole and edits are left untouched",
    authors: [Devs.trillum],

    // No onBeforeMessageEdit, so edits keep their newlines
    onBeforeMessageSend(channelId, msg, options) {
        const lines = splitLines(msg.content);
        if (lines.length < 2) return;

        // Discord sends the last line itself, after ours, so it keeps any attachments and stickers.
        // Messages go through Discord's queue in order, so the lines arrive in order
        // The reply moves to the first line. Discord's object is passed through as is, the cast only bridges
        // two Vencord types that disagree on the allowedMentions key casing
        const replyOptions = { messageReference: options.messageReference, allowedMentions: options.allowedMentions } as any;
        delete options.messageReference;
        delete options.allowedMentions;

        msg.content = lines.pop()!;
        lines.forEach((line, i) =>
            sendMessage(channelId, { ...msg, content: line }, true, i === 0 ? replyOptions : {})
        );
    }
});
