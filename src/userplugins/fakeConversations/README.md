# FakeConversations

A rewrite of FakeMessage. Fake messages, replies, reactions, embeds, friends, statuses and calls, all drawn by Discord's own components and stored only on your machine.

## Fake Mode

Press **F6** to switch Fake Mode on or off. It switches quietly: no toast, just the Discord ping at a low volume. Discord looks the same as normal, except that the version info at the bottom of Settings has an extra **Fake Mode** line.

In Fake Mode:

- **Conversations can be detached.** A detached DM becomes a local copy. Anything you send, edit, delete, react to, type in or pin there stays local and never reaches the other person. Real messages they send after you detach are hidden by default. Once Fake Mode is off, messages you send there go to the real person again, unless *Detach Outside Fake Mode* is on.
- **Sending to a real conversation asks first.** If a DM or group DM isn't detached, sending a message asks whether to detach it and keep the message local, send it for real, or cancel. Tick *Don't ask me again* to remember the choice; change it later under Conversations. Until you decide, nobody sees you typing there.
- **Your reactions stay fake.** Reacting with Discord's normal reaction buttons in a DM keeps the reaction on this device, even when the conversation isn't detached. Turn off *Local Reactions* under Conversations to react for real. Right-click a message → *Fake Reaction…* to add reactions from other people.
- **Calls are faked.** Calling someone in a detached DM, or any DM while *Fake All Calls* is on (the default), plays a normal call. Depending on your settings they pick up, decline or don't answer. While "connected" you appear to be in voice, and they can speak. A call in a detached DM is faked even outside Fake Mode, so the real person is never rung.
- **Fake incoming calls** use Discord's real incoming-call popup and ringtone. Accepting goes into the fake call, and a call log is added to the chat. The caller only starts talking once you have joined.
- **Their voice can be an audio file.** Pick an MP3 under Calls and it plays a few seconds after you're both in the call. Their avatar lights up only while the file is actually loud, and your deafen, their user volume and your output volume all apply. *Play audio now* and *Stop audio* are in the Control Center and the admin panel.
- **Fake friends** show up in the friends list, DMs and profiles like real friends, with an online status you choose. Friend requests you send can be faked too.
- **Fake statuses** change anyone's online status (Online, Idle, Do Not Disturb or Invisible) and custom status text and emoji. Invisible makes them look offline and hides their activities.
- **The admin panel web server** can run (see below).

Fake messages and friends you made earlier stay visible outside Fake Mode only if *Show Outside Fake Mode* is on.

## Making fakes

- **Right-click** a message, user, DM, group DM or the text box and open the **Fake Conversations** submenu to: reply as someone, add a fake reaction, edit a fake or real message locally, restore it, delete or hide a message, set someone's fake status, add or remove a fake friend, get a friend request, make someone call you, or detach / reattach a conversation.
- **Ghost button** in the chat bar (hidden in Fake Mode by default) opens the composer. Right-click it for the Control Center.
- **Shift+F6** opens the Control Center: conversations, the current call, fake friends and fake statuses.
- **Ctrl+F6** opens the composer for the current channel.
- **Slash commands:** `/fakemessage user content minutes-ago` and `/fakecall user duration missed minutes-ago`.

The composer can write a message as anyone, as a reply, with embeds (title, description, color, fields, image, thumbnail, footer), image attachments, reactions and a backdated time. It can also add a call log or start an incoming call. With *Show typing first* on, the fake message waits behind a "typing…" indicator sized to its length.

## Admin panel

Turn it on in the **Admin Panel** tab of the plugin's settings (Vencord → Plugins → FakeConversations). It works in the desktop app only. The server runs only while Fake Mode is on. It listens on port 7350 by default, and the settings page shows the URLs and an access code. Open the URL on your phone, enter the code, and you can:

- read conversations and send messages as them or as yourself, with typing, replies, images and embeds
- react to messages: tap a reaction to toggle yours, tap ＋ or open a message for quick reactions, as them or as you, and pick how many people reacted
- edit, delete, detach and clear conversations
- ring yourself, answer, decline or end calls
- upload the call audio file, set its delay and volume, and play or stop it during a call
- add, request and remove fake friends
- set anyone's online status and custom status
- turn Fake Mode off

Every API request needs the access code. Repeated wrong codes lock the panel for a minute. **New code** in settings signs out every device. Set the host to `127.0.0.1` to keep the panel on your own machine.

## Settings

Settings are grouped into General, Fake Mode, Conversations, Friends, Calls, Admin Panel and Data. The Data tab can export or import everything through the clipboard and delete it all.

## Migrating from FakeMessage

Fake messages from the old FakeMessage plugin are copied over automatically the first time FakeConversations starts. The old plugin is kept in `src/userplugins/.fakeMessage.old` (the build skips it) and can be deleted.

## Limits

- Everything is local. Other people never see fake messages, reactions, friends or calls.
- In a detached DM, attachments you upload are blocked rather than sent. Stickers are turned into images.
- Fake calls have no video, and your own microphone isn't used. The other person's voice is your audio file, if you set one, and otherwise their speaking indicator is simulated.
- The audio file plays through your system's default output device, not the one picked in Discord's voice settings.
