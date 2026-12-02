---
name: jira-sync
description: Update Jira from a Servant log kept as files in a repository (servant-log/). Use on a computer that can reach Jira, when asked to "sync the log to Jira", "update Jira from Servant", or on a schedule after the servant-log folder changes. Creates and updates stories, bugs, tasks and epics, fix versions for releases, comments and worklogs, and records which Jira issue each entry became so nothing is created twice.
---

# Update Jira from the Servant log

A team works in Servant. Its **log** says what was planned, who it is for, what was done and by whom, and people
change it only by telling Agent ([docs/log.md](../../docs/log.md)). Someone on the team runs
`servant-mcp log-sync <repo>` and pushes the result, so the repository you are in has a `servant-log/` folder:

| Path | What it holds |
| --- | --- |
| `servant-log/entries/NNNN.md` | One entry: front matter (below), its description, comments and history. |
| `servant-log/work/YYYY-MM-DD.md` | What happened that day (UTC). The front matter's `work:` list has one item per line of history. |
| `servant-log/releases/<project>.md` | A project's releases (`id`, `name`, `date`) and the entries in each. |
| `servant-log/jira.json` | **Yours.** Which Jira issue, version, comment and worklog each thing became. Servant never writes it. |

Your job is to make Jira say what these files say, without anyone retyping it. Servant is where the log is changed;
Jira is the copy. Never edit `entries/`, `work/` or `releases/`: the next sync from Servant overwrites them.

## Before you start

1. `git pull`. Read `servant-log/jira.json`. If it does not exist, start from
   `{ "projects": {}, "issues": {}, "versions": {}, "comments": {}, "worklogs": {} }`.
2. `projects` maps a Servant project id to a Jira project key, for example `{ "example-app": "APP" }`. If an entry's
   `project` is not in the map, ask the person who started you which Jira project it belongs to, save the answer, and
   carry on. Entries with no `project` go to the key under `""` if one is set; otherwise skip them and say so.
3. Reach Jira the way this computer already does: a Jira MCP server if one is connected, otherwise the REST API with
   the site, email and API token from the environment (`JIRA_SITE`, `JIRA_EMAIL`, `JIRA_API_TOKEN`). Never print a
   token, write one to a file, or commit one. If there is no way in, stop and say what is missing.
4. Read the Jira project's issue types, statuses, transitions and required fields once, so you map to names that
   exist there.

## Field mapping

Front matter of an entry, and what it becomes:

| In the file | In Jira |
| --- | --- |
| `servant: 42` | Label `servant-42` on the issue. This is how an issue is found again. |
| `jira: "APP-7"` or `issues["42"]` in `jira.json` | The issue to update. With neither, search `labels = servant-42` first; create only if nothing is found. |
| `title` | Summary. |
| `type`: `task`, `bug`, `story`, `epic` | Issue type Task, Bug, Story, Epic (the nearest type the project has). |
| `status`: `to-do`, `in-progress`, `done` | Move the issue with the transition that reaches To Do, In Progress or Done. |
| `status: blocked` and `blocked: "reason"` | The project's Blocked status if it has one. Otherwise leave the status, set the flag (or the label `blocked`) and add the reason as a comment once. When the entry is no longer blocked, undo that. |
| `status: proposed` | Nothing. A proposal is not work until someone accepts it in Servant. |
| `priority`: `high`, `medium`, `low` | Priority High, Medium, Low. |
| `points` | Story points (the field your Jira uses for them). |
| `assignee`, `reporter` | The Jira user with that display name. If there is no single match, leave the field alone and list the name in your report. |
| `epic: 12` | Parent: the issue that entry 12 became. Create epics before the entries under them. |
| `release` and `release_name` | Fix version (see below). |
| `due` | Due date. |
| The words under the heading, before `## Comments` | Description. |
| `## Comments` lines, each ending with an id like `` `tc_…` `` | One Jira comment each: "Jo Park, in Servant, 2027-01-15: …". |
| `done_by` and `credit: agent` or `person` | When the entry is done, one comment: "Done by Agent for Pat Tester" or "Done by Pat Tester". Credit is the point of the log: keep the name. |

Releases, from `releases/<project>.md`: each release is a fix version in that Jira project, named `name`, with
`date` as its release date. Record it as `versions["<project>/<release id>"] = "<Jira version id>"`. If the name or
date changed, update the version; do not make a second one.

Work, from the `work:` list in `work/YYYY-MM-DD.md`:

| `what` | In Jira |
| --- | --- |
| `work`, with `minutes` | A worklog on that entry's issue: started at `at`, time spent `minutes`, comment "`person`: `note`". Log it as the Jira user named in `person` when you are allowed to; otherwise as yourself with the name in the comment. |
| `done` | The "Done by …" comment above. No worklog: Servant never guesses time. |
| `comment` | The comment, if the entry file's own list has not already given it to you (same id). |
| anything else | Nothing of its own; the entry's status already says it. |

## Do it in this order

1. Versions, for every release in `releases/`.
2. Epics (entries with `type: epic`), then every other entry that is not `proposed`. For each: find or create the
   issue, set its fields, move its status. **Write the key into `issues` in `jira.json` as soon as the issue
   exists**, before moving on, so a run that stops half-way does not create it again.
3. Comments, then worklogs. Each has an id (`tc_…` or `ev_…`). Skip any id already in `comments` or `worklogs`;
   after adding one, record `comments["tc_…"] = "<Jira comment id>"` or `worklogs["ev_…"] = "<Jira worklog id>"`.
4. Write `jira.json` with keys sorted and two-space indentation, so its diff is small. Commit it
   (`git add servant-log/jira.json && git commit -m "Jira sync"`) and push.

The next time someone runs `servant-mcp log-sync`, Servant reads `issues` from that file and saves each key on its
entry, so the entry's file then says `jira: "APP-7"` itself.

## Rules

- Running twice changes nothing the second time. If you are about to create something, check `jira.json` and the
  `servant-<number>` label first.
- Never delete a Jira issue, comment, worklog or version. An entry file that is gone means it was removed in
  Servant: report it and leave Jira alone.
- Change only issues that carry a `servant-<number>` label. Other people's Jira issues are not yours.
- Do not copy changes from Jira back into the files. If Jira and the files disagree, the files win for the fields
  in the table, and you say what you overwrote.
- A field the Jira project does not have, or a transition it does not allow, is not a reason to stop: skip it and
  put it in the report.
- If asked for a dry run, do every read and print what you would create and change, and write nothing.

## Report

End with a short plain summary: how many issues were created and updated, versions made, comments and worklogs
added (with total time), what was skipped and why, and anything a person has to decide (an unmapped project, a name
with no Jira user, a status with no transition).
