# The log

Servant keeps a **log** of a team's work: what was done, by whom and when, day by day, with what was started, what
is blocked and what is planned beside it. It is a timeline, not a list of to-dos. It replaces the **To-dos** board;
the entries, their numbers and their history are the same ones, and nothing was removed when the name changed.

The log is meant to be kept without anyone doing the keeping. People work and talk; the log is written from that.

- You **read** the log in the app. Nothing on the screen adds, edits, moves, ticks off or deletes an entry.
- You **change** it by telling Agent, in your own agent chat: "log that I finished the budget review", "EA-12 is
  blocked on legal", "plan the spring release from yesterday's call".
- Agent **proposes** entries from meetings and channels. A proposal is not work until someone accepts it.
- The log is **copied out** as short updates for a channel, and as files in a repository that an agent with access
  to Jira turns into stories, epics, releases and worklogs ([jira.md](jira.md)).

## Reading it

Open **Log** from the sidebar or **You**. It is a timeline of what happened, newest day first, under **Today**,
**Yesterday** and then each day's date ("Mon, Nov 30"). A day is your own: the days are cut in your device's time
zone. Scrolling back loads older days.

Each row is one thing that happened, as a sentence:

- "Ana Ruiz finished EA-3 Publish the notice", or "Agent finished EA-3 Publish the notice for Ana Ruiz" when Agent
  did the work. Finished work has a tick and stronger words: it is the main thing on the page.
- "Ana Ruiz started …", "Agent started … for Ana Ruiz" (handed to Agent), "… moved … back to To do", "… reopened …".
- "EA-3 Publish the notice blocked: Waiting on legal review", in red, and "… is no longer blocked".
- "Ben Okafor spent 45 min on EA-2 Draft the notice: first draft".
- "Ana Ruiz logged …", "Agent proposed … for Ben Okafor", "Ana Ruiz accepted …".
- "Ben Okafor commented on EA-2 Draft the notice: Legal has it until Friday".

Under the sentence is the time, **through Agent** when the person said it in an agent chat, and the project. Saying
"I finished the venue confirmation, it took half an hour" is one row ("… finished … , 30 min"), not three. A change
to an entry's fields (its words, priority, due date) is in that entry's history and not on the timeline.

What Agent has proposed and nobody has accepted yet sits in a small box above the timeline, **Proposed by Agent**.

The button at the top right filters the timeline to **Mine** (entries you logged or that are for you, and anything
you did yourself) or **Everyone's**, and by project and release.

Tap a row to read its entry: its status, description, comments and **history**. The history says what happened and
whose change it was, with the time under each line: "Logged by Pat Tester, through Agent", "Pat Tester spent 1 hr
30 min: first draft", "Done by Agent for Pat Tester". Finished work also appears in each person's **Work log** under
**Saved**, which is their own report of saved tasks, voice memos and finished entries.

The follow-ups under a voice memo's notes are the same entries, shown as a plain list.

## Changing it

The message box at the bottom of the Log works like any agent chat: type what should change and send it, and a new
private agent chat opens with your message ("About the log: …") and Agent's reply. **Change with Agent**, in an
entry's details, opens a new chat with the first words written ("About EA-42 … in the log: "). You can also say it
in any agent chat of your own.

Agent can add an entry; change its words, kind, priority, points, description, who it is for, project, release,
epic or due date; start it, finish it, reopen it; mark it blocked with a reason, or no longer blocked; comment on
it; log time you spent; accept or dismiss a proposal; and remove an entry you made by mistake. Under its reply,
Servant lists what changed, or what could not be changed and why:

> **Log**
> - Added EA-43: Draft the notice
> - EA-12: Publish the notice is blocked
> - Could not start EA-99: No log entry EA-99

Credit is recorded with each finished entry. When you did the work and told Agent, it is **done by you**. When
Agent did the work in the chat, it is **done by Agent**, for you.

### How it works, and what the agent can reach

Agent ends its reply with a block of changes, one JSON object per line:

```
<servant-log>
{"op":"add","text":"Draft the notice","type":"story","for":"Ana Ruiz","project":"Example app","due":"2026-12-05"}
{"op":"done","key":"EA-42","by":"me","minutes":90}
</servant-log>
```

The server takes the block out of the reply before it is shown or saved (`server/log-agent.mjs`) and applies each
change **as the person whose chat it is**, through the same store and the same checks as that person's own request.
So:

- The agent changes only what that person could: their own entries, entries for them, and entries of projects they
  can write to. An entry they cannot see does not exist for it. A project, release, epic, channel or recording is
  accepted only if that person can see it.
- The agent is told the entries only as that person sees them, and only once the chat is about the log.
- It works only in a person's own agent chat. Group chats and a chat an owner has joined change nothing.
- A reply is applied once, even if the turn is retried. One refused change does not stop the others.
- Every change is recorded as that person's, marked as made through Agent. With records preservation on, changes
  and deletions are archived first, exactly as before ([records-management.md](records-management.md)).

The app's own API still accepts the earlier calls (`/v1/todos`, also answering as `/v1/log`), so an older app and
tools built on it keep working. The app itself no longer makes them.

The timeline is `GET /v1/log/timeline`. It answers `{ days: [{ day: "2026-12-01", events: [...] }], next }` with only
the entries the reader can see, newest day first, each event with who did it, whether it was through Agent, and the
entry it is about. `tz` names the reader's time zone (`America/New_York`; UTC without it), `days` is how many days
with something in them to send (7, at most 31), `project`, `release` and `mine=1` narrow it, and `before=<next>`
asks for the days before the last page ended.

## Proposals: planning from meetings and channels

- **Meetings.** The next steps Notetaker finds in a voice memo are added as proposals for the person who recorded
  it, with the memo as their source.
- **Channels.** In the Log's options, **Plan from a channel** starts a private agent chat with the channel's latest
  messages (only for someone in that channel) and asks Agent to propose entries for work that was asked for,
  promised or reported there. Each proposal names the channel as its source.

Proposals sit in the **Proposed by Agent** box above the timeline and say where they came from. Tell Agent which to accept and which to
dismiss. A channel linked to an entry hears about it when it is accepted, not when it is proposed. Proposals are
not sent to Jira.

## Blocked

An open entry can be **blocked**, with a reason. The timeline says "… blocked: …" on the day it happened, the entry's
details say it in its status, and since when is kept. Finishing the entry clears it. In the files it is `status: blocked` with `blocked: "reason"`.

## Copy an update

The copy icon at the top right of the Log (**Copy update**) writes plain text from the entries shown (so the filters apply) and copies it. Servant
sends it nowhere; paste it where you report.

| Update | What it says |
| --- | --- |
| **Daily check-in** | Yours: done since the last working day, what you are on today, your blockers. |
| **Weekly update** | The last seven days: what was done under the name of whoever gets the credit, with what Agent did marked; what is in progress, blocked, and due in the next week. |
| **Blockers** | Everything blocked, with why, who has it and since when; and everything overdue. |
| **Release plan** | Each release: its date, how many of its entries are done, and what is left, blocked first. |
| **Teams update** | One line of counts, then short lists, with no marks Teams would show as stray characters. |

## The log as files in a repository

Run on a computer that reaches your Servant server, signed in as you ([mcp.md](mcp.md)):

```sh
cd mcp && npm ci
node src/index.ts link "<invite or workspace link>"      # once; approve it on your phone
node src/index.ts log-sync ~/code/example-app             # everything you can see
node src/index.ts log-sync ~/code/example-app example-app # one project
```

It writes `servant-log/` in that repository. Commit and push it to your organization's GitHub as you would any
change; the command prints the `git` line and runs nothing itself.

| Path | What it holds |
| --- | --- |
| `servant-log/entries/NNNN.md` | One entry, named by its number, which never changes. |
| `servant-log/work/YYYY-MM-DD.md` | What happened that day (UTC): logged, started, blocked, time spent, done, comments. |
| `servant-log/releases/<project>.md` | A project's releases, their dates and the entries in each. |
| `servant-log/README.md` | A note saying what the folder is. |
| `servant-log/jira.json` | Written by the agent that updates Jira, never by Servant. |

An entry:

```markdown
---
servant: 42
key: "EA-42"
title: "Draft the notice"
type: story
status: done
priority: high
points: 3
assignee: "Ana Ruiz"
reporter: "Pat Tester"
project: "example-app"
project_name: "Example app"
release: "r1"
release_name: "Spring release"
epic: 12
due: 2027-03-01
created: 2027-01-15T08:01:00Z
started: 2027-01-15T08:02:00Z
done: 2027-01-16T08:05:00Z
done_by: "Agent"
credit: agent
minutes: 90
jira: "APP-7"
---

# EA-42: Draft the notice

Say what changes and when.

## Comments

- 2027-01-15T08:03:00Z Jo Park (`tc_…`): Legal has it until Friday

## History

- 2027-01-15T08:01:00Z logged by Pat Tester through Agent (`ev_…`)
- 2027-01-15T08:04:00Z work 1h 30m by Pat Tester: First draft through Agent (`ev_…`)
- 2027-01-16T08:05:00Z done by Agent for Pat Tester through Agent (`ev_…`)
```

`status` is `proposed`, `to-do`, `in-progress`, `blocked` or `done`. `credit` is `agent` or `person`. A day's file
carries the same lines as a list under `work:` in its front matter (`id`, `at`, `entry`, `key`, `what`, `person`,
`credit`, `through`, `minutes`, `note`), then as sentences.

The files are made to be compared:

- The same log always gives the same bytes: there is no time of writing in them, keys are in a fixed order, and
  lines are in order of time. Running `log-sync` twice with no change in the log changes no file.
- A file is rewritten only when its words changed. One change in the log changes one entry's file and that day's.
- The command writes only `README.md` and the Markdown files in `entries/`, `work/` and `releases/`. It does not
  remove files unless you add `--prune`, which removes entry, work and release files that are no longer in the log.
- The files hold what **you** can see. Have one person who sees the whole project (an owner or the project's lead)
  do the sync for a repository, so the files do not change with who ran it.

Up to 500 entries are written.

## From the files to Jira

On the organization's network, an agent that can reach Jira runs the [jira-sync skill](../skills/jira-sync/SKILL.md)
against the repository. It creates and updates issues, fix versions, comments and worklogs, and records what each
became in `servant-log/jira.json`. The field mapping is in [jira.md](jira.md).

The next `log-sync` reads the issue keys from `jira.json` and saves each on its entry in Servant, so the entry's
file then carries `jira:` itself.

## What this does not do

- Servant does not sign in to GitHub or Jira, run `git`, or call Jira's API. It writes files; people and the
  organization's own agent carry them.
- Changes made in Jira are not read back, apart from issue keys. The log is changed in Servant.
- Time is logged only when someone says how long they spent. Servant never works out time from when an entry was
  started and finished, and no worklog is made without it.
- Agent does not change the log from a channel or a group chat, and does not plan from a channel on its own:
  someone asks.
- The Jira skill has been written against Jira's documented fields, not run against a live Jira. Issue types,
  statuses and required fields differ between Jira projects; the skill reports what it had to skip.
