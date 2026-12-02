# The log in Jira

Servant's [log](log.md) holds what a team usually opens Jira for, so the work can be planned and tracked by working
and talking in Servant, and Jira is kept current without anyone retyping it.

Servant does not sign in to Jira or send it anything. There are two ways to carry the log there:

1. **Files in a repository, and an agent that updates Jira.** `log-sync` writes the log as files; you push them to
   your organization's GitHub; an agent on that network with access to Jira runs the
   [jira-sync skill](../skills/jira-sync/SKILL.md). This carries stories, epics, releases, comments, credit and
   worklogs, and runs again and again without making anything twice. See [log.md](log.md#the-log-as-files-in-a-repository).
2. **One CSV import.** A command writes a file you import in Jira by hand. Described below.

## What an entry holds

| In Jira | In Servant | In the files (`servant-log/entries/NNNN.md`) |
| --- | --- | --- |
| Issue key | Every entry has a key such as `EA-42`: its project's initials (`TODO` without a project) and a number that never changes. | `servant` (the number), `key`, and `jira` once the issue exists. The issue carries the label `servant-<number>`. |
| Issue type | Task, Bug, Story or Epic. | `type` |
| Status | **To do**, **In progress**, **Done**; an open entry can also be **Blocked**, with a reason. | `status`: `to-do`, `in-progress`, `blocked`, `done`; `blocked: "reason"` |
| Priority | High, Medium, Low, or none. | `priority` |
| Story points | An estimate in points. A column's heading adds up its points. | `points` |
| Summary, description | The entry's words and its longer description. | `title`, and the text under the heading |
| Comments | Anyone who can see an entry can comment. A comment is not edited or deleted afterwards. | `## Comments`, each with its id |
| Epic (parent) | An entry of type Epic; other entries belong to it. | `epic` (the epic's number) |
| Fix version | A project's **release**, which has a date. An entry without a due date of its own is due with its release. | `release`, `release_name`; `servant-log/releases/<project>.md` |
| Assignee, reporter, due date | Who it is for, who logged it, when it is due. | `assignee`, `reporter`, `due` |
| Worklog | Time someone said they spent, with their name and a note. | `what: work` with `minutes` in `servant-log/work/YYYY-MM-DD.md` |
| (a comment) | Who finished it: the person, or Agent for them. | `done_by`, `credit: agent` or `person` |

A **proposed** entry (planned by Agent, not yet accepted) is `status: proposed` in the files and is not sent to
Jira either way.

Entries are changed by telling Agent, not in a form: "make EA-42 a story, high priority, 3 points, in the Spring
release". Finished entries also appear in each person's **Work log**.

## One CSV import

Run this on a computer that can reach both your Servant server and Jira, such as a work laptop. It uses the same
client as [MCP](mcp.md), signed in once as you:

```sh
cd mcp && npm ci
node src/index.ts link "<invite or workspace link>"     # once; approve it on your phone
node src/index.ts jira-export                            # writes servant-jira-YYYY-MM-DD.csv
node src/index.ts jira-export launch.csv example-app     # a file name and one project, if you want
```

The file holds every entry you can see that is not a proposal (up to 500), one row each. Import it in Jira with its CSV importer
(**External System Import**, CSV), and give the date format `yyyy-MM-dd HH:mm`. The columns are named as Jira names
them, so most map on their own:

`Issue Key, Issue Id, Parent Id, Summary, Issue Type, Status, Priority, Description, Assignee, Reporter, Due Date,
Created, Resolved, Story Points, Fix Version, Labels`, then one `Comment` column for each comment.

- **Issue Id** and **Parent Id** are the entry's number and its epic's number; map them so entries land under their epics.
- **Labels** is `servant-<number>`, so the issue an entry became can be found again.
- **Issue Key** is empty for an entry that is not in Jira yet, which creates an issue. Once an entry has a Jira key,
  the row carries it and the import updates that issue instead.
- **Assignee** and **Reporter** are names as Servant knows them. Map them to Jira users in the importer, or leave
  the columns unmapped.
- Times are in UTC.

### Record which issue each entry became

After the first import, export those issues from Jira as CSV (all fields, so the file has `Issue key` and `Labels`)
and run:

```sh
node src/index.ts jira-keys jira-export.csv
```

It reads the `servant-<number>` labels and saves each issue's key on its entry. From then on `jira-export` updates those issues rather than creating them again.

## What this does not do

- It does not read changes made in Jira back into Servant, apart from the issue keys. The log is changed in Servant.
- Servant does not call Jira's API. Where an agent on your network may, use the files and the jira-sync skill
  instead of the import.
- It has been tested against the file format, not against a live Jira: the import screen's mapping, your Jira's
  issue types, statuses and required fields may need choices made the first time.
- Attachments, watchers, issue links and custom workflows are not in the log. Time is in the files' worklogs, not
  in the CSV.
