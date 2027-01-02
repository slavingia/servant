# Features

What Servant does once it is running, in the words of the people who built it. The [README](../README.md) covers installing and running it.

## Reliable agent conversations

**Agent usage report** (Settings → Agent usage): agent tokens used across the server and by person, for today, the last 7 or 30 days, or all time. Each finished agent reply is credited to the person who asked, in their agent chats. Servant stores only the counts the model reports (input, output, total, the cache's share, and which agent ran the reply) in `usage.db`, never prompt text. `node server/server.mjs usage` prints the same totals by agent ([agent.md](agent.md#what-it-costs-and-how-to-check)). Each person also shows an estimated dollar cost at list prices ($3 per million tokens in, $15 per million out), not a bill. Everyone on the server can see the agent usage report. The goal is productivity, meaning pull requests merged per million tokens, not raw token use. Usage before this feature was not recorded.

**What a limit costs** (People → a person's ••• → their role or daily token limit, owners only): under each role, and beside each amount an owner can set, the sheet says about what a day of the limit costs if it is used in full. Every role's agent runs the model the agent's home names. The server does not read that home, so until you say otherwise every role is priced as Claude Sonnet 5.5 ($2 per million tokens in, $10 out). To price it differently, name the model, and what it costs, under `agent` in `config.json`:

```json
{
  "agent": { "model": "example-model", "usdPerMillion": { "input": 3, "output": 15 } }
}
```

Three models need no `usdPerMillion`, because their published prices are built in: `claude-sonnet-5-5` ($2 in, $10 out), `claude-opus-5-5` ($4, $20) and `claude-fable-5-2` ($8, $40). These are list prices with no discount; give your own `usdPerMillion` if you pay something else. Any other model named without a price uses the usage report's figures above. The owner has no daily limit, so the owner's own use is never priced in the sheet. The split between tokens in and out is this server's own over the last 30 days, or one in ten out until there is enough use to go by. These two fields only price an estimate: they change neither a limit nor the model the agent runs, and it is not a bill.

Agent chats start private: only you and the owner (admin) can read a new one. Share one with people you name, with everyone in its project, or with everyone on the server, and stop again at any time.

**Everyone you share a chat with can write in it** and watch the agent work. There is one agent for everyone there. Each reply uses the access of the person it answers, never the access of whoever started the chat, and no reply in a shared chat uses anyone's own [connections](connections.md). Anyone in the chat can stop a reply, and the chat says who did; a message that is still waiting is only its writer's to take back. A message can also be written to the people only: the agent doesn't answer it, and is told of it when it next answers someone. The chat's name, who can open it, archiving and deleting stay with the person who started it. Someone added can leave.

Three cases stay read-only: a chat shared before people could write in each other's (December 2026), until its starter lets them; someone who was given only part of the history, because the agent remembers all of it; and the owner looking at a chat that wasn't shared with everyone. In a [live prototype](live-prototyping.md) chat, asking the agent takes write access to the project. Chats that quote a DM or private channel can never be shared.

Private agent requests and incremental replies are journaled on the Mac. The independent worker owns the turn, so locking the phone, leaving a conversation or restarting the API does not cancel it. Reopening the conversation catches up from saved history. Request IDs prevent retries of the same draft from starting duplicate work.

A chat shows a working indicator while the agent prepares its reply. The finished text and attachments appear together, instead of word by word. The indicator is one plain line ("Thinking", "Reading a file", "Writing") that opens to the steps so far, and the finished reply keeps a short summary such as "Worked for 12 seconds". A message you send while the agent is replying joins that reply; touch and hold Send, or type `/queue`, to send it afterwards instead. With nothing typed, Send becomes Stop.

**Stop** ends the agent itself: the worker runs mote for each reply ([the agent](agent.md)) and tells it to stop. The agent does not pause to ask before a command; what it may do for a person is their [entitlements](entitlements.md), asked about before every command when the server checks them. A reply that was running when the worker restarted is marked interrupted, keeps what it had written, and is never sent again by itself. See [agent turns](agent-turns.md).

Agent replies render headings, lists, bold text, quotations and code. Native notifications show who sent the message and what they said; Settings → Notifications → Show sender and message turns that off. See [notifications](notifications.md) for what Apple and Google can see.

### Working with the agent: images

Send the agent a photo, and its reply can come back with an image.

| 1. Send a photo with a request | 2. The reply, with an image |
| --- | --- |
| ![Agent conversation with a whiteboard photo attached and a request typed](readme/01-agent-photo-draft.jpg) | ![Agent reply summarizing the whiteboard, with a clean timeline image](readme/04-agent-image-reply.jpg) |

These are the Servant web build (`3c56025`) at 1280 by 860 against a throwaway local server, with made-up people and sample images. The agent is a scripted stand-in, so the screens are real but the agent's reply is staged.

## Who is online

People shows **Online** while someone is using the app, then roughly when they were last there ("Last seen today"), never an exact time. Each device has its own presence session; a lost connection expires after about a minute.

## Search

Search (the field at the top of the sidebar, ⌘K or Ctrl+K, or the search icon on a phone) finds your chats and the ones shared with you by name or by who started them, your projects, people, and every page. It looks through what the app already has, so it answers as you type and what you type is not sent to the server. What is inside a chat is not searched. Before you type anything it lists your newest chats.

### The agent can search too

Owner's decision, 11/15: when someone asks `@agent` something it cannot answer from the message in front of it ("when is the budget review?"), the agent can look up what was said before. It asks the server with a hidden line, once per answer; the server runs the search and sends back up to 10 matching messages (who, where, the date, and up to 600 characters each), and the agent answers from them. The request is never shown.

The search runs as the person who asked and is narrowed by who will read the answer:

- **In a channel or a group message**, only that conversation and public channels are searched. The person asking may be in private channels the other readers are not; nothing from those can reach the answer.
- **In your own chat with the agent**, which only you read, everything you can read is searched.

Nothing outside what the asker can read is ever searched, the agent's own earlier replies are left out, and a server with channels or direct messages turned off does not search them. This adds no tool to the agent and changes nothing about where it runs: the server does the search and passes text, as it already does with earlier messages. What the agent is sent goes to the model provider like the rest of the prompt.

## Playing a link in place

A link to an Apple Podcasts show or episode, an Apple Music album, playlist or song, a Spotify track, album, playlist, episode or show, a YouTube video or a Vimeo video gets a **Play here** button under the message. Pressing it loads that service's own player in place. The first two such links in a message get a button; the link itself stays in the text.

Nothing is loaded before the press. Until then no reader's device contacts the service; after it, that one device loads the player from the service, which sees what any visit to its player sees (the device's address and browser, and on the web the address of the site Servant is served from, not the page or conversation). YouTube plays from `youtube-nocookie.com` and Vimeo with its do-not-track setting. Other people in the conversation are not affected by one person pressing Play.

The player's address is built from the checked parts of the link (a country code, a name, ids), never copied from the message, and only these five services' player addresses are ever framed (`app/src/lib/media-embed.ts`); on a phone the player cannot navigate anywhere else, and the Mac app's frame policy lists the same five (`desktop/policy.mjs`).

## Commands

Typing `/` at the start of a message lists commands; `/help` says what each does.

## Attachments

Use **+** beside the message box, then **Photos & videos** or **Documents**, to attach up to four files. Photos can be up to 5 MB each, videos up to 25 MB, documents and design files up to 100 MB, and the photos and videos of one message up to 30 MB together. Preview or remove selections before sending; a caption is optional. Images appear inline and video cards open a full-screen player. Other files download on web or open the share sheet on mobile. Failed sends retain the draft.

Attachments are stored with messages in the server database and require the same access as their conversation. Deleting a chat removes its attachments. Tap an attachment to open the full-screen gallery and browse the conversation's images, videos, and files. Video playback stops when leaving the item, closing the gallery, or backgrounding the app.

The server reads each picture's width and height from the file's own header when it is stored (PNG, JPEG, GIF, WebP and HEIC; a photo saved on its side is measured the way it is shown) and sends them with the message. The app draws the picture's place at that shape before the picture arrives, so the conversation does not jump when it loads. A picture stored before the server kept sizes starts in a 4:3 place as before; the app remembers its size once it has loaded.

Pictures and videos in the agent's replies are saved with the conversation for later viewing. The full agent sends one by naming the file it saved (a picture up to 5 MB, a video up to 25 MB; never a file from a folder that holds credentials); a limited agent's replies attach nothing by path. The agent is sent pictures as pictures. It cannot look at a video: the video stays in the conversation and the agent is told one was attached. The server does not fetch external media URLs.

The attachment picker and sharing modules require a new native app build for existing installations.

## Roles

- **Owner**: the person whose computer runs the agent. Full agent.
- **Member**: anyone invited with the team's join link. Every member can share that link from People; only an owner can replace it. With `agentAccess` set to `limited`, a member's agent can work with text and pictures and nothing else: no tools, no files and no memory. See [member security](member-security.md).

Each person can sign in on multiple devices without an account-wide device cap.
QR linking and existing-user invites add separate credentials to the same account;
signing out or revoking a device leaves the others active.

## Encryption through the tunnel

The app encrypts API requests and responses to a key held by the owner's server, inside HTTPS. Cloudflare relays ciphertext for pairing codes, device tokens, messages, attachments, and live agent replies. The server and its admin can still read and store content and run the agent. Cloudflare can still see connection metadata, timing, and traffic sizes; discovery, health, and basic server information remain public.

New invites contain the server's public key. Share these invites directly from the admin through a trusted channel. The app pins that key and retains it when the tunnel address changes. It never learns or replaces the key from Cloudflare or the discovery file, and never falls back to plaintext. The server rejects unencrypted `/v1/` requests except public server information.

To roll out this change:

1. Build and distribute a new native app containing `expo-crypto`, and update the server. Older builds cannot use the encrypted API.
2. Existing users open a fresh invite for their **existing user ID**: `node server/server.mjs invite --user <user-id>`. The upgrade screen accepts it and preserves their server-side conversations. A general team invite creates a new account instead. Revoke the old device token after the replacement device is paired.
3. Keep `server/data/transport-key` (or the configured data directory's equivalent) private and backed up. Losing or replacing it requires fresh trusted invites. Do not publish it with the discovery file.

The protocol uses per-request ephemeral P-256 ECDH, HKDF-SHA-256, and separate AES-256-GCM request/response keys. Ordered encrypted response frames include an authenticated end marker; timestamp checks and a durable replay database prevent replayed writes. The protocol has not undergone an independent security audit and does not provide forward secrecy against later compromise of the server's long-term key. It does not encrypt server storage, and native push alerts carry the sender and message text to Apple or Google unless the person turns **Show sender and message** off (see [notifications](notifications.md)). A web build must be served from a trusted origin because its JavaScript can read plaintext. See [the protocol and verification notes](encryption.md).

## When someone leaves the team

The owner removes them from **People**: tap **Remove** next to their name (or touch and hold the row), then confirm. They are signed out of every phone and Mac straight away, disappear from People, search, @mentions and new messages, and can't use an old invite to come back. Their past messages stay, and #general notes that they left. Other people's shared chats, the owner's view of every chat, and the folders they made are untouched. To let them back, send a new invite.

On the Mac: `servant people` lists everyone, and `servant remove-person "Name"` does the same thing (use the id from the list if two people share a name). `servant revoke <deviceId>` still signs out one device without removing the person.

## Sessions that end

Off by default. With `"sessionMaxHours": 12` in the server's `config.json`, a signed-in phone or computer stops working twelve hours after it last proved who it is (the work-email code at sign-in, or the last re-entry), and the app shows one screen, **Confirm it's you**: a six-digit code goes to the work email already on the account (shown masked, `j***@example.gov`; the app never chooses the address), the person enters it, and the same device carries on where it was. Nothing is signed out: the account, drafts and everything saved on the device stay. Codes work for ten minutes, once, only for the device and person that asked; five wrong tries end a code, five codes per address per ten minutes, and too many failures from one network address wait ten minutes, like pairing. A held device gets no message text in push alerts.

It only runs when codes can be delivered: `emailVerification` must be on with a `mailer.command` (see [docs/email-sign-in.md](email-sign-in.md)); otherwise the server says so at startup and sessions don't expire. People who joined before email codes and have no email on file keep working for `sessionGraceHours` (default 72) after the policy starts, long enough to add their email from **Settings**; after that they are held until they confirm one (the only thing a held session without an email may still do). The owner is never locked out of their own server: `servant session-reset "Name"` (or a user or device id) on the Mac lets anyone back in for another period.

Older app builds have no re-entry screen, so they get a 403 with "Update Servant" instead of a 401 they would treat as a sign-out. The server tells the difference by a header every current build sends. Turn it on only after the app that has the screen is out, or every phone on an old build shows that message until it updates.

## Features an instance doesn't use

An instance can turn off channels and direct messages and keep only the agent, people, projects and the rest. In the server's `config.json`:

```json
"features": { "channels": false, "directMessages": false }
```

Each flag is on unless it is exactly `false`, so a `config.json` without `features` enables both. The server reads it per request (no restart) and tells signed-in apps in `GET /v1/me`, `POST /v1/pair` and the computer sign-in poll, so the app hides the matching sidebar entries, phone rows and buttons. Turning a flag off doesn't delete anything: the routes answer `404 feature_off` ("This server doesn't use channels"), the conversations drop out of lists, search, live events and notifications, calls can't start or ring, guest links stop working, and all of it comes back when the flag is on again. Older app builds that don't know the flag still show the tabs and get those clear errors instead of lists. Channels off gates `/v1/channels/*`, `ch_` conversations and channel creation; direct messages off gates `dm_` conversations (including the agent's private welcome conversation) and DM creation; meetings off gates `/v1/meetings*`, `/v1/recordings*` and `/m/`, `/g/` guest routes. The agent's chats (`/v1/chats`), people, profiles, sign-in, invites, projects, feedback, notifications and the leaderboard are never gated.

## A banner for everyone

An operator can show one line of text above every signed-in screen, such as a notice that the server is still a pilot. Set it in `config.json`; it is read on each request, so there is no build or deploy:

```json
"banner": { "enabled": true, "message": "This server is a pilot. Do not share sensitive information here." }
```

Remove the key, or set `enabled` to `false`, to turn it off. Plain text only, up to 280 characters. A person can tap it to hide it on that device; a new message shows again. Apps pick it up when they sign in and each time they open, and announce it to screen readers.

## A warning before personal information

Servant has not been reviewed for personal or sensitive information. An operator can have the server check each chat message before it is saved and warn the sender when it looks like it holds something personal. It checks messages in channels, direct messages, threads and agent chats, and the text sent to the agent from the share sheet. It does not check uploaded files, meeting transcripts or voice.

The check is [Rampart Edge](https://github.com/nationaldesignstudio/rampart-edge) from National Design Studio (CC0): a 1.45 MB model plus checksummed rules for SSNs, cards, bank and routing numbers, phone numbers, personal email, home addresses, dates of birth and case numbers. It runs on the same Mac as the server; nothing is sent anywhere. The model files check against their published SHA-256 before use.

Turn it on in `config.json` (read per request, no restart):

```json
"piiWarning": { "enabled": true }
```

It only warns. The sender sees "Send with sensitive information?" with Cancel and Send anyway, and sending anyway works. A full name alone does not warn, and neither do `.gov` addresses. If the model cannot load the rules still run, and if nothing loads, sending works as before. No check catches everything.

A second, optional check looks for sensitive **business** information: secrets and passwords, bid and budget figures, security findings, restricted or unreleased text, personnel matters and customer account details. It is a small model trained on synthetic data, runs on the same machine, and is off unless you add `"businessInfo": true` next to `"enabled": true`. It warns in general terms and never quotes the message. It was measured only on synthetic text, so read [docs/business-info-filter.md](business-info-filter.md) for what it does and does not catch before relying on it.

Install the model once on the server's Mac. It lives outside the releases, so a deploy never copies it:

```sh
mkdir -p ~/.local/share/servant/models/rampart-edge/onnx && cd ~/.local/share/servant/models/rampart-edge
B=https://huggingface.co/nationaldesignstudio/rampart-edge/resolve/main
curl -sLo onnx/model_q4.onnx $B/onnx/model_q4.onnx && curl -sLo vocab.txt $B/vocab.txt
npm i @nationaldesignstudio/rampart-edge@2.0.5 onnxruntime-node@1.31.1
```

Set `SERVANT_PII_DIR` to keep it somewhere else.

## Records preservation

Messages and agent chats can be official records (in a U.S. federal agency, federal records). An organization can switch on `"recordsPreservation": { "enabled": true }` in `config.json` so that Servant itself never destroys authored content: before a message is edited or deleted, a conversation is deleted, an agent chat is deleted, or a file is removed, it is copied into an append-only, hash-chained archive in the same transaction, and if that copy cannot be saved the change does not happen. A records officer can `server.mjs records status | verify | export`. It is off by default, it is not a records schedule or a compliance claim, and it only preserves what is edited or deleted; read [docs/records-management.md](records-management.md) for exactly what it does and does not cover before relying on it.
