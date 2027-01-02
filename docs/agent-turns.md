# Agent replies

Private Agent chats use the independent worker already used by channels. The
phone submits a turn to SQLite and observes a persisted event journal. The worker
starts mote for the reply ([agent.md](agent.md)), one process for each, and
writes what it says into the journal. Locking the phone, losing its network
connection, or restarting the API process does not end that reply. Accepted
input, streamed text, completed replies and their media remain available when
the phone returns.

The app shows a working indicator until a reply finishes, then presents the text
and attachments together. Private reply events are buffered for display while
status events remain live. Channel and thread drafts are checkpointed
for recovery without broadcasting each text update; pending history and previews
also hide draft content. Saved output from an interrupted turn is still available
after it ends and is marked incomplete.

## While the agent replies

**One calm line.** In the conversation, where the reply will be, a single line
says what the agent is doing: "Thinking", then a plain line for each step
("Reading a file", "Searching the web", "Running a command", "Writing"). A soft
light passes over the words to show it is alive; with Reduce Motion on, the words
stay still. For the first minute the line says nothing about time. After that it
adds how long it has been, short ("2 min"; screen readers hear "two minutes"). A bare "Thinking" that goes
on becomes "Thinking it through" and then "Still working on it"; a line that
names what the agent is doing is left as it is.

Tap the line for the steps so far, one plain line each. On the full agent a step
also shows what it worked on: the command, search, file or a short excerpt of its
reasoning, with secrets masked and anything long cut. On a limited agent every
step is "Working on it" and nothing about what it did is shown; step names and
their details do not leave the worker for those chats.

**When it finishes.** The reply appears whole under a short summary, "Worked for
12 sec" (spoken as "12 seconds"). The summary opens to the same steps. The turns list that every
device polls only counts a finished turn's steps; the steps themselves are
fetched when the summary is opened, and only by the person whose chat it is.

**Sending while it replies.** A message sent while the agent is replying joins
that reply. The worker hands the text to mote (its `message` line), which reads
it between two steps, and the message takes its place in the conversation above the reply still
being written. Until the agent has it, the message reads "Adding this to the
current reply…". If the agent finishes before reading it, the message runs next
as its own turn, so nothing is lost.

A message waits instead, and is sent once the reply is done, when it cannot
join: it has files, the reply is stopping or has not started, or the reply is on
a limited agent, which answers one message at a time. It reads "Sends after the current reply" and has a small
close to take it back. The running turn says which applies (`canSteer`), so the
app knows before it sends.

**Queueing on purpose.** To send something after the current reply rather than
into it, touch and hold Send (the phone gives a short tap, and "Hold to queue" sits beside the
button while a reply is running) or type `/queue` and the message. Up to five
messages can wait in one chat.

**Stop.** While the agent can be stopped and nothing is typed, the Send button is
Stop. `/stop` does the same. There is no separate Stop or Steer button in the
conversation.

## Running it

Production must run `server/worker.mjs` alongside the API with
`SERVANT_WORKER_MODE=external`. The existing supervisor/deployment setup uses this
mode. Keep the worker running when replacing only the API. Development mode can
run private turns inside the API for convenience; that mode does not survive an
abrupt API process death. A graceful shutdown waits for active work.

The agent needs no service of its own: the worker starts mote when a reply
starts, and the process ends with the reply. Setting mote up is in
[agent.md](agent.md). When mote is not installed, the server runs as before and a
message to the agent is refused with a line saying the agent isn't set up.

A limited member's reply and a researcher's run in homes Servant writes itself
before every start, with no tools or with connectors only
([member-security.md](member-security.md)). There is nothing to verify first: a
home with no tools is offered none.

## Reliability boundaries

- `agent-turns.db` contains queued requests, a persisted event journal, control
  requests and a notification outbox. It is local plaintext protected by
  filesystem permissions, like the existing message databases; transport
  encryption does not make the database encrypted at rest.
- Four private turns can run concurrently, with one active turn per chat. A long
  reply in one chat does not hold up the others.
- An optional client `requestId` deduplicates the same request in the same chat.
  Reusing the ID with different text or media returns a conflict. Attachment
  delivery keys also deduplicate cache writes across worker recovery.
- A reply is a process of the worker. One that is running when the worker stops
  ends with it. When the worker starts again, Servant marks that turn
  interrupted and keeps what it had written. It never sends the prompt again:
  the reply may have run commands whose effects are unknown. Review before
  sending a new message. Deploys let running replies finish first
  ([deployment.md](deployment.md)).
- When mote fails (the model's API is down, the command is missing), the turn
  fails with a short line and what had arrived is kept, down to the last word.
- The conversation the app shows is Servant's own copy (`chat-media.db`), written
  as each message is accepted and each reply finishes. Reading it never asks the
  agent. mote keeps its own session for the model's context; which session
  belongs to which chat is in `agent/sessions.db`. A chat whose session is
  missing (it began before mote, or the home was cleared) gets what was said so
  far, once, with its next message.
- A reply's tokens are recorded when it finishes, as the model reported them
  ([agent.md](agent.md#what-it-costs-and-how-to-check)).

## Stop

Stop is bound to the authenticated user's own chat and turn. It works from the
moment a reply starts. The worker tells mote to stop; mote ends at its next step
and kills a command that is still running. If nothing happens within ten seconds
the worker ends the process itself. The turn stays stopping until then. An
already-finished external effect cannot be undone. The partial reply remains
visible and is marked incomplete. A Stop on a message still waiting its turn
takes it out of the queue, and the agent never sees it.

There are no approval cards. mote does not stop to ask before a command; what a
person's agent may do is their entitlements, asked about before every command
([entitlements.md](entitlements.md#how-a-command-is-decided)). While Servant
waits for a manager's answer, the reply's line says so. General agent questions
are ordinary messages.

## API and verification

`POST /v1/chats/:id/messages` answers with SSE events: `turn`, `sent`, `status`,
`step`, `delta`, `message`, `error` and `done`. `sent` is emitted once the
message is saved, before the agent starts, so a reply that fails never takes the
message with it. Every event has a cursor.
`GET /v1/chats/:id/turns/:turnId/events?after=N` catches up from that cursor.
`GET /v1/chats/:id/turns` lists recent state, and `lastAt`, when the newest message was
sent (one written to people only changes no turn); chat lists and message reads include
`latestTurn`. Partial messages have `pending`/`interrupted` and `turnId` fields.

A turn carries `activity` (the latest line) and `steps` while it runs, `canSteer`
(a message sent now can join it; true once the reply has started on the full agent),
`startedAt`, and after it ends `finishedAt`, `stepCount` and the `messageId` of
the reply it wrote. `GET /v1/chats/:id/turns/:turnId` returns one turn with its
steps, to anyone who can open the chat (someone given only part of the history: turns since then).

In a shared chat a turn says who it answers: `mine`, or `by: { id, name }`, and
`stoppedBy` when someone else stopped it. `canStop` and `canSteer` are for the person
reading it. `POST .../messages` with `"agent": false` is written to the people there:
it answers with JSON `{ message }`, is stored as a turn with the status `said`, and no
reply starts. The next reply is told what was said since the agent's last one.
`"mentions": [userId]` alerts the people named who can open the chat. Five messages
can wait for each person. `PATCH /v1/chats/:id` with `{ "together": true }` lets
people write in a chat shared before they could; `canWrite` says whether you may.

Controls are `POST .../turns/:turnId/stop` (anyone who may write in the chat; a waiting message, only its writer) and `POST .../turns/:turnId/steer`.
Steer folds a waiting text message into the running reply. It answers 403 for a
chat on a limited agent and 409 when there is nothing to join: `steer_files`
(the message has files), `steer_unsupported` (this reply cannot take one),
`nothing_to_steer` (the reply already ended) or `steer_unavailable` (the message
is no longer waiting). In each case the message keeps its place and runs next.
A failed turn carries `problem`, the reason in words when Servant knows it.
`POST .../turns/:turnId/retry` answers the same message again, with its files,
without adding a second copy (202, or 409 `retry_unavailable` when that reply
can't be asked for again).
All endpoints use the existing authenticated encrypted transport.

`server/agent-turns.test.mjs` verifies atomic deduplication, interrupted
replies after a restart, concurrent chats, Stop, queued cancellation, steering
and idempotent media delivery. `server/private-turns-integration.test.mjs` runs
the real encrypted API and independent worker against a stand-in for mote
(`server/fake-mote.mjs`), kills and restarts the API and the worker, verifies
saved history, and checks ownership, Stop reaching the agent, and a message sent
mid-reply both joining the reply and waiting its turn. `server/mote.test.mjs`
covers the lines Servant reads and writes. `server/mote-contract.test.mjs` runs
the same code against the real mote with a stand-in for the model's API; CI runs
it daily, so a change in mote shows there. Existing media, shutdown, state and
deployment tests cover the retained behavior.

## How long is left

When a chat's replies have a habit, a running reply shows "about 17 min left"
beside its live line, with a thin bar under it, in the chat and on the Agent
tab's rows. The server works the habit out from times only (`server/turn-estimate.mjs`):
this person's last 20 completed replies in the chat (or on the same agent
across their chats, until the chat has 5 of its own) that ran past the first
minute. `usualMs` is the time three in four
finished within. No estimate is made for fewer than 5 replies, when the usual
time is under 2 min, or when the slow quarter took over 4 times the quick one.
The turn view carries `usualMs` while it is active. (`pausedMs` and `pausedAt`
are still sent, always zero and empty: they timed the wait on an approval card,
which no longer exists. Time an older reply spent waiting is still left out of
the history.)

The app (`replyTime` in `app/src/lib/agent-turns.ts`):

- First minute: nothing new.
- Then "about 17 min left" and a bar, rounded up to the minute, looked at every 5 sec.
- Past the usual time: "21 min, longer than usual", no bar. It never reads 0.
- Queued, or no history: what it showed before.

The bar has no number and is hidden from screen readers; the words are read.
