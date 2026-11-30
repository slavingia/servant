# Features

What Servant does once it is running, in the words of the people who built it. The [README](../README.md) covers installing and running it.

## Reliable agent conversations

**Agent usage report** (You → Agent usage): agent tokens used across the server and by person, for today, the last 7 or 30 days, or all time. Each finished agent reply is credited to the person who asked, in their agent chats and in channels (@agent). Servant stores only the counts Hermes reports (input, output, total) in `usage.db`, never prompt text. Each person also shows an estimated dollar cost at list prices ($3 per million tokens in, $15 per million out), not a bill. Everyone on the server can see the agent usage report. The goal is productivity, meaning pull requests merged per million tokens, not raw token use. Usage before this feature was not recorded.

**What a limit costs** (People → a person's ••• → their role or daily token limit, owners only): under each role, and beside each amount an owner can set, the sheet says about what a day of the limit costs if it is used in full. A role is priced by the agent it runs on. The server cannot see which model that agent's profile uses, so until you say otherwise every role is priced as Claude Sonnet 5.5 ($2 per million tokens in, $10 out). To price an agent differently, name its model, and what it costs, next to the agent's address in `config.json`:

```json
{
  "upstreams": {
    "owner": { "url": "http://127.0.0.1:8642", "key": "…", "model": "example-model", "usdPerMillion": { "input": 3, "output": 15 } }
  }
}
```

Three models need no `usdPerMillion`, because their published prices are built in: `claude-sonnet-5-5` ($2 in, $10 out), `claude-opus-5-5` ($4, $20) and `claude-fable-5-2` ($8, $40). These are list prices with no discount; give your own `usdPerMillion` if you pay something else. Any other model named without a price uses the usage report's figures above. The owner has no daily limit, so the owner's own agent is never priced in the sheet. The split between tokens in and out is this server's own over the last 30 days, or one in ten out until there is enough use to go by. These two fields only price an estimate: they change neither a limit nor the model an agent runs, and it is not a bill.

Agent chats start private, like ChatGPT: only you and the owner (admin) can read a new one. Open **•••** at the top of any chat and turn on **Share with** your server to let everyone read it and give feedback; turn it off to make it private again. Shared chats are read-only to everyone but their author: only the author can send, steer, stop, approve actions, change sharing or delete. Chats that quote a DM or private channel can never be shared. Shared chats appear on the Agent tab under **Shared by others** (**Everyone's conversations** for the owner). The owner can always read every chat.

Private agent requests and incremental replies are journaled on the Mac. The independent worker owns the turn, so locking the phone, leaving a conversation or restarting the API does not cancel it. Reopening the conversation catches up from saved history. Request IDs prevent retries of the same draft from starting duplicate work.

Agent chats, channels, and threads show a working indicator while the agent prepares its reply. The finished text and attachments appear together, instead of word by word. In an agent chat the indicator is one plain line ("Thinking", "Reading a file", "Writing") that opens to the steps so far, and the finished reply keeps a short summary such as "Worked for 12 seconds". A message you send while the agent is replying joins that reply; touch and hold Send, or type `/queue`, to send it afterwards instead. With nothing typed, Send becomes Stop. Approvals remain available while the agent works.

The repository-owned Hermes bridge adds real **Stop** and owner **Allow once / Deny** controls while preserving image output. Pending requests appear in the Agent tab and their conversation. Approvals are bound to the exact request, apply once, and use Hermes's action-approval mechanism; this is not a blanket approval layer for every possible tool. A worker restart reconnects to an identified upstream run. An ambiguous start is marked interrupted and is never automatically submitted again. See [agent turns](agent-turns.md) and [supported Hermes versions](supported-hermes-versions.md).

Agent replies render headings, lists, bold text, quotations and code. Native notifications show who sent the message and what they said (channels, DMs and agent chats); You → Notifications → Show sender and message turns that off. See [notifications](notifications.md) for what Apple and Google can see.

### Working with the agent: images and approvals

Send the agent a photo, it asks before it touches your Mac, and its reply comes back with an image.

| 1. Send a photo with a request | 2. The Agent tab shows what needs you |
| --- | --- |
| ![Agent conversation with a whiteboard photo attached and a request typed](readme/01-agent-photo-draft.jpg) | ![Agent tab with a Needs your approval card for the request](readme/02-agent-approval-inbox.jpg) |
| **3. Allow once or Deny** | **4. The reply, with an image** |
| ![Approval card asking to save files to the Desktop, showing the exact command, with Deny and Allow once](readme/03-agent-approval.jpg) | ![Agent reply summarizing the whiteboard, with a clean timeline image](readme/04-agent-image-reply.jpg) |

The card shows the exact command before anything runs. **Allow once** covers that one request; the next action asks again. Only the owner sees approvals.

These are the Servant web build (`3c56025`) at 1280 by 860 against a throwaway local server, with made-up people and sample images. The agent is a scripted stand-in that speaks the Hermes bridge protocol, so the screens are real but the agent's reply is staged.

## Last seen and read receipts

Members and direct messages show **Online** while a person is using the app, then their last seen time. Each device has its own presence session; a lost connection expires after about a minute.

Your messages show **Sent** until another member views them, then **Read** with reader details available in message actions. Receipts work in channels, direct messages, and threads, and persist across reconnects and server restarts. Only messages visible in the active app are marked read; background updates and off-screen messages do not create receipts. Agent messages do not have read receipts. Older app builds continue to clear unread counts without creating receipts.

## The New line

When you open a channel or a direct message with unread messages, a line marked **New** sits above the first one that arrived since you last read there. It stays put while you read, so you can see where you started, and a message that arrives while you are looking draws no line. Leaving the conversation and coming back (another screen, another tab, the app in the background) starts again: the line moves to what arrived while you were away, or goes when nothing did. Your own messages, deleted messages and "joined the channel" lines are never the first new one, the same as in the unread count, so the line and the badge agree. With more unread messages than one page, the line appears once you scroll back to it.

The place comes from the server: each conversation carries `readThrough`, the id of the last message you have read there, in `GET /v1/conversations` and `GET /v1/conversations/:id`. It is your own place and is sent only to you. An older server sends none and shows no line; older app builds ignore it. Threads and agent chats have no line.

## Search

Search (the field at the top of the sidebar, ⌘K or Ctrl+K, or the search icon on a phone) finds channels, people, agent chat titles and messages. Messages are matched by whole words and by their stem, in any order: `renewal approve` finds "The permit renewals were approved". The last word may be the start of one, and words in quotes must appear together. Part of a word, or text that is not words, is still found as typed when nothing else matches. Results are the 20 newest, from conversations you are in; the box says when there are more.

Filters narrow messages, alone or with words:

- `in:#general` only that channel (its name, with or without `#`)
- `from:@Jo-Park` only what that person wrote (their @name, a first name nobody shares, or `me`)
- `has:link` only messages with a link; `has:file` only messages with something attached
- `is:thread` only replies in threads and the messages they answer

With a filter typed, only messages are listed. A filter that names no channel or person finds nothing rather than everything, and no filter reaches past what you can read.

The server keeps a full-text index of message text in `messages.db` (SQLite's own FTS5, so there is still nothing to install). The database keeps it in step inside the same transaction as every post, edit and delete, so an edited or deleted message's old words are never found; a server that already has messages indexes them once when it is first updated. Agent chats are searched by title only. `/feedback` (below) and other commands are not indexed.

### The agent can search too

Owner's decision, 11/15: when someone asks `@agent` something it cannot answer from the message in front of it ("when is the budget review?"), the agent can look up what was said before. It asks the server with a hidden line, once per answer; the server runs the search and sends back up to 10 matching messages (who, where, the date, and up to 600 characters each), and the agent answers from them. The request is never shown.

The search runs as the person who asked and is narrowed by who will read the answer:

- **In a channel or a group message**, only that conversation and public channels are searched. The person asking may be in private channels the other readers are not; nothing from those can reach the answer.
- **In your own chat with the agent**, which only you read, everything you can read is searched.

Nothing outside what the asker can read is ever searched, the agent's own earlier replies are left out, and a server with channels or direct messages turned off does not search them. This adds no tool to the agent and changes nothing about where it runs: the server does the search and passes text, as it already does with earlier messages. What the agent is sent goes to the model provider like the rest of the prompt.

## A reply also sent to the channel

Under a thread's reply field, **Also send to #channel** (in a direct message, **Also send to this chat**) sends the next reply to the conversation as well, for an answer everyone should see. It is one message: still a reply in its thread, and shown in the conversation with a line saying who and what it answers and a **View thread** link. It counts as unread there like any other message. The box clears after each reply.

The server keeps this as a flag on the reply (`in_channel`); `POST /v1/conversations/:id/messages` takes `alsoInChannel: true` with a `threadRoot`, and the message comes back with `alsoInChannel` and `replyTo` (the first message's author and its first 120 characters, empty once that message is deleted). Editing and deleting it work as for any message.

## Quoting a message

Touch and hold a message (or open its **•••** menu) and choose **Quote**. Its words go into the reply field as a quote, ahead of anything already typed, with the cursor ready for the answer. Messages over 500 characters are cut, and a quote inside the quoted message is not quoted again. What is sent is an ordinary message that starts with a quote; nothing links it to the message quoted.

## Link previews

Owner's decision, 11/15: when a person posts a message with a link, the server reads that page once and shows its title, description and site name under the message. Readers never contact the site: the preview is words only, with no picture, and the app fetches nothing. Only the first link in a message is read, and not links inside code, plain `http` links, or X/Twitter links (which have their own card). The agent's messages get none. Editing the message drops the preview and reads the new first link; deleting the message removes it.

What leaves the server: one request to the linked site for that page, from the server's address, with no cookie, sign-in or anything about the person or conversation. The site therefore learns that this server looked at that page, and when. Set `"linkPreviews": false` in `config.json` to stop the server reading links at all.

The address comes from a message, so it is treated as hostile (`server/link-preview.mjs`): only `https` on a real host name and the default port; every address the name resolves to must be on the public internet (nothing loopback, private, link-local or reserved, in IPv4 or IPv6); the connection is made to the address that was checked, so a name cannot answer one thing for the check and another for the request; each redirect is checked the same way, three at most; and the read stops at five seconds or 512 KB. Only an HTML page is read, and only text is kept, with markup removed. Pages are read a few at a time and the same address is not read again for ten minutes.

## Playing a link in place

A link to an Apple Podcasts show or episode, an Apple Music album, playlist or song, a Spotify track, album, playlist, episode or show, a YouTube video or a Vimeo video gets a **Play here** button under the message, in channels, direct messages, threads and agent chats. Pressing it loads that service's own player in place. The first two such links in a message get a button; the link itself stays in the text, and the page's title and description still show as a [link preview](#link-previews).

Nothing is loaded before the press. Until then no reader's device contacts the service; after it, that one device loads the player from the service, which sees what any visit to its player sees (the device's address and browser, and on the web the address of the site Servant is served from, not the page or conversation). YouTube plays from `youtube-nocookie.com` and Vimeo with its do-not-track setting. Other people in the conversation are not affected by one person pressing Play.

The player's address is built from the checked parts of the link (a country code, a name, ids), never copied from the message, and only these five services' player addresses are ever framed (`app/src/lib/media-embed.ts`); on a phone the player cannot navigate anywhere else, and the Mac app's frame policy lists the same five (`desktop/policy.mjs`).

## Formatting and commands

A person's message is formatted as they type it: `*bold*` or `**bold**`, `_italics_`, `~~strikethrough~~`, `` `code` ``, fenced code, `>` quotes and lists. Typing `/` at the start of a message lists commands; `/help` says what each does. `/feedback what to fix or add` sends feedback about Servant from wherever you are typing and says it was sent; `/feedback` alone opens the Feedback page. Only the words after the command are sent, with the kind of screen, the app build and the platform: nothing from the conversation is attached.

## Saved messages

Touch and hold a channel message, direct message, or thread reply (or open its **•••** menu on the web or Mac) and choose **Save for later**. Open **Saved** in the sidebar, **You → Saved** on a phone, or search for “saved” in the search bar. Your private task list has **In progress**, **Completed**, and **Work log** views. Tick an item off, undo or reopen it, remove it from the list, or use **Open message** to return to the highlighted original and its thread. Before checking it off, **Add work note** can record the result, decisions, or links to what you finished.

Each completion keeps its exact time and optional work note in **Work log**, even after reopening or removing the task. Reopening is recorded separately; completing it again creates another entry. Work notes are recorded as written and cannot be edited or deleted from the log. Existing completed saves retain their original completion times when the server is upgraded.

**Work log** also automatically includes voice memos you uploaded, and completed **To-dos** you created, were assigned, or personally completed. A finished to-do's entry also says what the board knew at that moment: when it was moved to **In progress** (**Started**), and the day it was due with whether it was done on time or how many days late. Those are kept as they were, whatever happens to the to-do afterwards, and are part of the copied report. **Work log** in the board's options opens the log. A task finished by the Agent is labeled **Completed by Agent**; asking for information or a failed agent run does not complete it. The log records the actor at completion, so a person named “Agent” is still identified as a person. Reopening or deleting a to-do keeps its prior completion events, with unavailable source details hidden.

Open **To-dos** from the sidebar or **You**, or work on the follow-ups under a voice memo's notes. The **To-dos** screen is a board with three columns: **To do**, **In progress** and **Done**. In a wide window the columns sit side by side and you drag a card from one to another with the mouse; on a phone one column shows at a time, and the row you are editing offers **Start** or **Move to To do**. Ticking the box is always Done, and unticking puts the to-do back in To do. A to-do sent to the Agent moves to In progress on its own. Each to-do can have a due date, set in **Details**; without one of its own, a to-do tagged with a release is due on that release's date. The line under the words says when it is due, in red once the day has passed. Filter the board by project, release and epic, and sort it by priority or due date, from the button at the top right. On the board every to-do has a key such as `EA-42` and, in **Details**, a type (Task, Bug, Story, Epic), a priority, an estimate in points, a description, an epic and comments; see [To-dos as your tracker](jira.md) for these and for copying to-dos into Jira with one command. Each card is a box to tick and the words, nothing else on the line. Tap the words to edit them in place; while you are editing, that row offers **Send to Agent** and **Details** (who it is for, its project, release and channel, and Delete). Type on the **New to-do** line and press Return to add one; the line stays ready for the next. On a phone or tablet, hold a row and drag to reorder it within its column. The icon above the list holds everything about the list as a whole: whose to-dos and which project and release to show, tagging several at once and sending them all to the Agent. Sending a to-do to the Agent creates a private work chat. Channel-tagged to-dos post quiet activity updates to that channel; the work log itself remains personal. Existing local to-dos are imported once into `messages.db`; the old `todos/todos.db` is left untouched.

In **Work log**, choose **Today**, **Past 7 days**, **All time**, or a custom date range, then use **Copy to clipboard**. This copies one Markdown report with notes, completion and reopening times, voice memo entries, Agent attribution, and currently accessible sources. Paste it into a report, Claude, or any other tool; Servant does not send it to another service. Date filters use your local calendar and exports include time zones and exact UTC times. Voice memos and task completions have separate counts. Completion timestamps and recording duration are not measurements of your time worked.

Uploaded voice memos show when they were saved and their recorded length; they do not claim exact capture start/end times. Uploads still being sent do not appear, and failed note generation does not erase a finished recording's log entry.

Saved tasks and work history sync across your devices on the same server. The open work log refreshes automatically while the app is active. Source messages remain references, so edits appear in the list; deleted sources and conversations you can no longer access show as unavailable in the list and exports. Your own work notes remain in the log. Removing a saved item deletes neither its source message nor its completion history, and leaves records preservation unchanged.

## Attachments

In channels, direct messages, and threads, use **Photos & videos** or **Files** to attach up to four files. Videos can be up to 25 MB each, other files up to 5 MB each, and a message up to 30 MB total. Preview or remove selections before sending; a caption is optional. Images appear inline and video cards open a full-screen player. Other files download on web or open the share sheet on mobile. Failed sends retain the draft.

Attachments are stored with messages in the server database and require the same access as their conversation. Deleting a message removes its attachments. Private agent chats accept photos and videos, including messages without a caption. Channel mentions include recent image context. Tap an attachment to open the full-screen gallery and browse the conversation's images, videos, and files, including thread attachments. Video playback stops when leaving the item, closing the gallery, or backgrounding the app.

The server reads each picture's width and height from the file's own header when it is stored (PNG, JPEG, GIF, WebP and HEIC; a photo saved on its side is measured the way it is shown) and sends them with the message. The app draws the picture's place at that shape before the picture arrives, so the conversation does not jump when it loads. A picture stored before the server kept sizes starts in a 4:3 place as before; the app remembers its size once it has loaded.

Agent images and videos delivered as inline data URLs are saved for later viewing. The current Hermes API accepts image inputs but cannot inspect video inputs; videos remain in the conversation and Hermes receives an explicit attachment notice instead. Its current media resolver also only converts image paths to inline data. Older history entries that contain only a local `MEDIA:` path cannot be recovered through its history API; the server does not fetch arbitrary paths or external media URLs.

The attachment picker and sharing modules require a new native app build for existing installations.

## Roles

- **Owner**: the person whose computer runs the agent. Full agent.
- **Member**: anyone invited with the team's join link. Every member can share that link from People; only an owner can replace it. The checked-in member bridge allows text and inline-image reasoning, with an empty host-tool allowlist, no local context files and no persistent memory. The server refuses an unverified member upstream. See the [reproducible member policy](member-security.md), including its intentionally restricted capabilities.

Each person can sign in on multiple devices without an account-wide device cap.
QR linking and existing-user invites add separate credentials to the same account;
signing out or revoking a device leaves the others active.

The owner can preview the sending-device category beside messages: Mobile,
Computer, or Browser. The server records the authenticated session's category at
send time and excludes it from member responses. Older messages with no known
source stay unlabeled. This does not give the owner access to anyone else's
private conversations.

## Encryption through the tunnel

The app encrypts API requests and responses to a key held by the owner's server, inside HTTPS. Cloudflare relays ciphertext for pairing codes, device tokens, messages, attachments, feedback, and live agent replies. The server and its admin can still read and store content and run the agent. Cloudflare can still see connection metadata, timing, and traffic sizes; discovery, health, and basic server information remain public.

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

It only runs when codes can be delivered: `emailVerification` must be on with a `mailer.command` (see [docs/email-sign-in.md](email-sign-in.md)); otherwise the server says so at startup and sessions don't expire. People who joined before email codes and have no email on file keep working for `sessionGraceHours` (default 72) after the policy starts, long enough to add their email from **You**; after that they are held until they confirm one (the only thing a held session without an email may still do). The owner is never locked out of their own server: `servant session-reset "Name"` (or a user or device id) on the Mac lets anyone back in for another period.

Older app builds have no re-entry screen, so they get a 403 with "Update Servant" instead of a 401 they would treat as a sign-out. The server tells the difference by a header every current build sends. Turn it on only after the app that has the screen is out, or every phone on an old build shows that message until it updates.

## Secure case workspace

Share your server's `/contact` page to let anyone start a private conversation with your team, send files, and return for replies without an email account. Staff can also create a case first and share its private visitor link. Open **Cases** in the app to manage the work: each case has a stable reference, an owner, a visitor conversation, private team discussion and files, follow-up tasks with owners and due dates, and an activity history. The list shows the next open task and filters for your cases, unassigned work and follow-ups due.

The **Conversation** tab sends replies and files to the visitor. **Team**, **Follow-ups** and **Activity** stay private to signed-in teammates. Both sides use the encrypted transport; visitor credentials cannot read internal notes, tasks or files. The `secureInbox` feature flag remains **on by default**; setting it to `false` hides the workspace and refuses all its routes without deleting anything.

The public browser page trusts the owner's HTTPS page on first use and pins its key. Visitor return links are private credentials. An email address is optional; once a visitor confirms it with a code, the server emails them a link back each time the team replies, and nothing from the conversation. See [secure inbox](secure-inbox.md) for setup, security boundaries, limits, and verification.


## Social media

**Social** (in the sidebar and on You, once an owner has given the server an X account's keys) lists the posts on X that mention your account or match your searches. Agent drafts a reply to each from a marked page of the wiki, the **Social media guide**; anyone can fix a draft in place; someone who holds the **Social media** entitlement approves it, and it goes out at the next opening, a few minutes from the one before. When an approved reply differs from Agent's draft, what the change teaches is added to the guide, so the next draft starts closer. **Scheduled** shows what is approved as a list or a calendar; on a wide window the choice sits at the top right. Nothing is posted without a person's approval, and a stranger's post is only ever shown to the restricted agent, which has no tools. See [social media](social.md).

## Features an instance doesn't use

An instance can turn off channels, direct messages and the secure inbox and keep only the agent, people, projects and the rest. In the server's `config.json`:

```json
"features": { "channels": false, "directMessages": false, "secureInbox": false }
```

Each flag is on unless it is exactly `false`, so a `config.json` without `features` enables all three features. The server reads it per request (no restart) and tells signed-in apps in `GET /v1/me`, `POST /v1/pair` and the computer sign-in poll, so the app hides the matching tabs, sidebar entries and buttons; with channels off, the Agent tab is the first tab and where the app lands. Turning a flag off doesn't delete anything: the routes answer `404 feature_off` ("This server doesn't use channels"), the conversations drop out of lists, search, live events and notifications, calls can't start or ring, guest links stop working, and all of it comes back when the flag is on again. Older app builds that don't know the flag still show the tabs and get those clear errors instead of lists. Channels off gates `/v1/channels/*`, `ch_` conversations and channel creation; direct messages off gates `dm_` conversations (including the agent's private welcome conversation) and DM creation; meetings off gates `/v1/meetings*`, `/v1/recordings*` and `/m/`, `/g/` guest routes. Secure inbox off gates `/contact`, its script, and every `/v1/inbox` route. The agent's chats (`/v1/chats`), people, profiles, sign-in, invites, projects, feedback, notifications and the leaderboard are never gated.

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

Messages and agent chats can be official records (in a U.S. federal agency, federal records). An organization can switch on `"recordsPreservation": { "enabled": true }` in `config.json` so that Servant itself never destroys authored content: before a message is edited or deleted, a conversation is deleted, an agent chat is deleted, or a recording or file is removed, it is copied into an append-only, hash-chained archive in the same transaction, and if that copy cannot be saved the change does not happen. A records officer can `server.mjs records status | verify | export`. It is off by default, it is not a records schedule or a compliance claim, and it only preserves what is edited or deleted; read [docs/records-management.md](records-management.md) for exactly what it does and does not cover before relying on it.

## Deep work

Anyone can switch on **Deep work** for themselves: at the bottom of the sidebar, just above their name, or on the You tab on a phone. While it is on, their app hides channels, direct messages, the secure inbox and People (the directory, its invite and `/people`) on every device they use; Home stays, listing only their projects, and their agent chats stay. (On an instance with channels off there is no Home, and it opens on the Agent tab.) Everyone else sees **Deep work** as their status (People, the top of a direct message), and can still message them. Messages still arrive and count as unread, but nothing rings or buzzes: no push for a channel message, a mention, a direct message, a call or a meeting invite. Their own agent's pushes (a finished reply) still come through. Calls and meeting invites to them don't ring; the caller sees the status, and when the person switches Deep work off they get a short **Missed while in deep work** list, once. It stays on until they switch it off; there is no timer. The switch only hides: an instance's own `features` stay the operator's override and are never turned back on by it. On the server it is one field on the person (`deepWorkSince`), set with `PATCH /v1/people/me {"deepWork": true|false}`, read back in `GET /v1/me` as `deepWork`, and carried as `deepWork: true` on people and presence while it is on; older app builds ignore it and keep working.

## File drop

File drop sends a file from the owner's app straight into one folder on the server's own computer, for example the Desktop of the Mac the server runs on. It is off unless the server names that folder:

```sh
SERVANT_FILE_DROP_DIR=~/Desktop        # in the server's environment
```

or `"fileDrop": { "dir": "~/Desktop" }` in the server's `config.json`. The folder must already exist; the server never creates it. Keep the path in your own environment or `config.json`, never in the repository.

When it is set, the owner sees **File drop** in the sidebar, on **You** and in search. In the browser or the Mac app, drag files anywhere onto that screen, or use **Choose files**; on a phone, use **Choose files**. Files go up one at a time, in chunks of 3 MB over the encrypted transport, up to 4 GB each (documents attached to an agent chat go up the same way, up to 100 MB). A big file takes a while: keep the screen open until its row says **Saved**. If the connection drops, the app waits and carries on from where the server is. Each row shows **Sending**, then **Saved**.

- Only the owner can use it. Members are not shown the place and the server refuses them (`403`).
- Nothing in the folder is ever replaced: a second `plan.pdf` is saved as `plan 2.pdf`, and the row says **Saved as plan 2.pdf**.
- A file name can't leave the folder or start with a dot: `/`, `\` and `:` become `_`.
- Unfinished uploads wait in `file-drop/` inside the server's data directory and are removed after a day. The server refuses a file (`507`) when that directory or the folder has less free space than the file needs.
- Dropped files are not messages: they are not shown in any chat, not given to the agent and not part of records preservation.

On the server it is `GET /v1/file-drop` (whether it is on), `POST /v1/file-drop {"name","size"}` and `POST /v1/file-drop/<id> {"offset","data"}`; the last chunk's answer carries `saved`, the name the file got. `GET /v1/me` says `fileDrop: true` to an owner when the folder is set; older apps ignore it.

## Notetaker

Open **Notetaker** in the sidebar or **You → Notetaker** and choose **Take notes**, then **Start recording**. Stop recording and Servant uploads the audio, transcribes it, then writes notes and next steps. Each next step becomes a to-do you can edit, tag or send to the Agent. Notes and their recordings are private to the person who made them.

In the browser or Mac app, you can also include audio playing on your computer when your browser supports it. Tell anyone else when you are recording.
