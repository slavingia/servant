# Entitlements

An entitlement is a named piece of access a person can hold: "GitHub", "Tax data API", "Jira". It is how a server says who may have the agent work with what.

Each entitlement has:

- a **name** and a line of **description**;
- the **hosts** it opens for a person's agent (`api.example.gov`, or `*.example.gov` for every name under it);
- the **confirmation** a person agrees to when they ask. The default is: "I already have this access myself, under my own name, and I will only ask the agent to do what I am allowed to do."

Two rules sit behind it.

**The agent never gets someone further than their own access goes.** Unless a person has connected a login of their own ([connections.md](connections.md)), the agent works with the server's credentials, which usually reach more than any one person's do. So before the agent reaches a system for someone, that person says they hold that access themselves, and their manager agrees. It is the same step a new teammate takes to get into a repository, done once per entitlement when they join.

**Access is handed down, never made up.** A manager can only grant an entitlement they hold themselves. Owners can grant anything. So every grant traces back, person by person, to an owner.

## Built-in entitlements

Six entitlements are on every server and can't be retired or renamed. Five are for what the agent does:

| Entitlement | What it lets the agent do for the person |
| --- | --- |
| **Filesystem read** | Read files on the server's computer. |
| **Filesystem write** | Create, change and delete files, and run commands that could. Covers reading. |
| **GitHub read** | Read repositories, issues and pull requests. |
| **GitHub write** | Push, open and merge pull requests, change issues. Covers reading. |
| **Deleting branches and repositories** | Delete a branch, a tag or a repository, on GitHub or on the server's computer. Asked about every time (below). |

The fifth, **Social media**, is for a person rather than their agent: holding it lets someone approve what goes out from the team's social media account ([social.md](social.md)). It is asked for and granted by hand like any entitlement you make yourself, opens no hosts, and is listed only on a server that has social media set up.

The five above are **asked for by use**. Nobody fills in a form: the first time someone's agent is about to do one of these things, the agent stops, the person's manager is told ("Pat Tester's agent needs GitHub write"), and in Entitlements the manager sees what the agent was about to do ("Run: git push origin main") with three answers:

- **Allow once**: that one action goes ahead. The next one asks again.
- **Allow always**: the person holds the entitlement from now on, until someone takes it back, or until it runs out on a server that gives standing grants a lifetime (below).
- **Decline**: the agent is told no and passes that on. It is not asked about again until the person asks for it themselves in Entitlements.

**Per project.** Projects are how the work is divided, and each maps to a folder and usually a GitHub repository ([projects.md](projects.md)). When the agent is working in a project's chat, the question is about that project: the request reads "Filesystem write · Example app", and allowing it always lets that person's agent change files for Example app and for no other project. Each of these is an entitlement of its own (`native-fs-write@example-app`), so it is asked for, decided, taken back, logged and, where set, expires like any other, and a manager can hand on only the projects they hold themselves.

- The same entitlement **without a project** means every project. Someone who holds "Filesystem write" is not asked again per project. Grants made before this are of that kind and keep working.
- **Write covers read** within the same project; a write for every project covers reading in each.
- A chat that is **not in a project**, or whose project no longer exists, asks for the every-project entitlement.
- **A project's grant covers its folder and its repository.** Servant reads where each command points off its words: the folder it runs in, and the paths and GitHub repositories it names (absolute and home paths, anything climbing with `..`, the folder after `cd` or `-C`, a repository given to `gh` or in a GitHub address). A path outside the project's folder, including through a link inside the project that points out of it, or a repository other than the project's, is not covered by the project's grant: that command is asked about as the every-project entitlement. A project with no folder or no repository set in `projects.json` has no such rule for that kind.
- **What that is and is not.** It is what can be read off a command's words: a command can still reach a place its words don't show (a variable, a script it runs), and the network gate opens GitHub by host, not by repository. So this keeps ordinary work inside its project and makes leaving it a visible, separate decision; it is not a wall. The wall for files is the sandbox ([agent-egress.md](agent-egress.md#what-the-sandbox-isolates)); for a repository it is the person's own GitHub token ([connections.md](connections.md)).

While it waits, the reply's progress line says so ("Waiting for Ana Ruiz to allow GitHub write"). The agent waits a while for the answer (`waitSeconds`, 120 by default) and carries on by itself if it comes in time. If it doesn't, the agent tells the person it is waiting on their manager, and the request stays open; once it is answered, the person asks the agent to try again. Every step is in the entitlement's history: the request with what the agent was about to do, who allowed it and how, and when a single allowance was used.

The same rules apply as to any entitlement: a manager can only allow what they hold themselves, owners can allow anything, and by default an owner's own agent is not held back (its checked calls are still logged). Set `"agentCapabilities": { "mode": "ask", "owners": "ask" }` to check owners too: an owner's agent then asks like anyone's, and an owner's request is decided by another owner, or by the owner themselves only when they are the server's one owner. The GitHub pair also opens GitHub's hosts through the network gate, and a single allowance keeps them open for ten minutes after it is used so the one action can finish. An owner can change those hosts.

Turn the check on in the server's `config.json` and restart:

```json
"agentCapabilities": { "mode": "ask", "waitSeconds": 120 }
```

It is off by default. It needs nothing beside mote, `bash` and `curl` on the server's computer ([agent.md](agent.md)).

### How a command is decided

The agent runs every command with bash, and bash reads Servant's guard first (`server/agent-guard.mjs`; the file is `agent/guard.sh` in the data folder, named in `BASH_ENV` for each reply of the full agent). The guard sends Servant the command itself, the folder it runs in and the turn's token (`POST /use` on the local listener, as a form). Servant reads what the command needs (`server/agent-capabilities.mjs`) and decides (`agentUse` in `server/server.mjs`). The agent has no say in what its command is taken to need.

Servant answers 200 for yes, and the command runs. Any other answer ends the shell before the command starts, with exit status 126, and Servant's words are the output the agent reads and passes on. It fails closed: when there is no `curl`, nobody answers, or the answer can't be understood, the command does not run.

mote's own tools for reading and editing a file run inside mote, where no shell stands. So **a checked person's reply on the full agent runs without them**: Servant starts it with `mote --tools bash,mcp`, a shell and connectors only. The agent then reads a file with `cat` and changes one with a command, and each of those is asked about like any other. A mote too old to know `--tools` does not start, so the file tools are never there by mistake. An owner's own agent keeps them unless owners are checked.

Each question names the **principal** (whose turn it is, from the turn's own token), the **resource** (the chat's project and the paths and repositories the command names) and the **action** (the built-in entitlements it needs: Filesystem read or write, GitHub read or write). The first matching row decides:

| Step | When | Answer |
| --- | --- | --- |
| 1 | The token belongs to nobody, or to someone removed from the server | Deny |
| 2 | Checks are off (`agentCapabilities.mode` not `"ask"`) | Allow, not logged |
| 3 | The person is an owner and owners aren't checked (`owners` not `"ask"`) | Allow, logged as `allowed-owner` |
| 4 | Resource: the chat is in a project and every path and repository the command names is inside that project's folder and repository | Asked about as that project's entitlement (`native-fs-write@example-app`) |
| 5 | Resource: no project, or the command names anything outside it | Asked about as the every-project entitlement |
| 6 | Any needed entitlement was declined for the person | Deny, logged as `denied`. A declined delete is spent by this try, so the next delete is asked about again |
| 7 | The person holds every needed one (granted, not taken back, not expired) for that scope, or for every project; write covers read. Nobody holds **Deleting branches and repositories** | Allow, logged as `allowed` |
| 8 | An "allow once" is waiting for each one still missing | Allow and use it up, logged as `allowed-once` |
| 9 | Anything else | Ask the manager (or the other owners), wait up to `waitSeconds`, then go back to step 6; still unanswered: Wait, logged as `waiting`; the command does not run |

Nothing is allowed because of a role alone except step 3, which a server can switch off. With checks on, a person who holds nothing is asked about everything (denied by default). Each line is written to the action log before the answer goes back, and a line that can't be written turns the answer into Deny.

### The agent action log

With the check on, every command that was checked is written down before it is answered: whose agent, in which chat, what it was about to do (one line, up to 300 characters), which built-in entitlements that needed, and how it ended: allowed, allowed once, allowed because the person is an owner, declined, or still waiting. An owner's own agent is not asked about, but its actions are logged the same way. If the line can't be written, the action is refused.

The log is in `entitlements.db` (`actions`). It refuses updates and deletes, and nothing in Servant removes lines from it. Owners read it in the app (**Agent activity** at the bottom of Entitlements shows the latest) or with `GET /v1/entitlements/actions?limit=&before=&user=`, newest first.

It holds command lines and file paths, which can be sensitive in themselves; it never holds file contents, command output, prompts or replies. What the agent does without a command (its connectors, and an unchecked owner's file tools) is not logged, and neither is anything while the check is off.

### How a command is read

- A shell command is read one-sidedly. It counts as reading only when every part of it is on a short list of commands known to only read (`ls`, `cat`, `grep`, `git status`, `git log`, `gh pr view` and the like, with no output redirected to a file). Anything else needs Filesystem write, and anything that talks to GitHub and isn't a known read needs GitHub write. A wrong guess therefore asks for more than was needed, never less.
- `git fetch`, `pull` and `clone` need GitHub read and Filesystem write. `git push` needs GitHub write.
- The agent's own file tools and its connectors are not commands. A checked person's agent has no file tools (above); connectors are what the home's `mcp.json` names and are not asked about.

### Limits of the built-in ones

- This is a check on what the agent is about to do, made in the agent's own shell. It is not a wall around the files: a program the agent was allowed to run can do more than its command line shows. Filesystem write is the entitlement that says "this person's agent may run arbitrary commands", and should be allowed with that in mind.
- Without a project, "read" and "write" are for all of GitHub the server's credentials reach and all files the server's user can reach. A project's grant narrows that to its folder and repository as far as the agent's calls show it (above).
- **Deleting a branch, a tag or a repository asks every time.** `git push --delete` (or `-d`, `origin :branch`, `--mirror`, `--prune`), `git branch -d`/`-D`, `git tag -d`, `gh repo delete`, and a `DELETE` to GitHub's API for a repository, branch or tag need **Deleting branches and repositories** beside the write they are part of, even for someone who holds that write always. It has **Allow once** and **Decline** and no **Allow always**: nobody holds it, and it can't be asked for ahead of time. A **Decline** stops that one delete; the next is asked about again. A manager can allow it once when they hold GitHub write or Filesystem write themselves (for that project or every one); otherwise it falls to an owner. Deleting other things (files, an issue comment, a label) is still part of write. An owner's own agent is not held, as for the others, unless owners are checked.
- **A checked agent works through its shell.** It has no tool of its own for reading or editing a file, so each file is a command and is asked about. That costs the agent a few more tokens for an edit than its own tool would; it is what lets someone who holds only Filesystem read use the agent to read, and keeps a project's grant to that project's folder.
- **The agent's home is a file like any other.** mote puts the values in its home's `.env` files over the environment of every command, and the guard is named in that environment. Someone allowed to change files could therefore change the home itself, and with it what stands before their next command. The check is for honest work that should be seen and decided; the sandbox and the network gate are the wall ([agent-egress.md](agent-egress.md)), as before.
- Only the full agent is checked. The limited member and researcher agents have no file tools or shell to check ([member-security.md](member-security.md)).

## Managers

Everyone except an owner has a manager: the person who decides their entitlement requests.

- It starts as **whoever invited them** (the owner who made the team link they joined with), and otherwise the server's first owner.
- **An owner, or the person's current manager, can change it** (`PUT /v1/people/<id>/manager`). The new manager is told. Nobody picks their own manager this way, and a change that would make someone their own manager, even several steps up, is refused.
- **Invite your manager.** Anyone can send a one-use invite to their manager when that person isn't on the server yet (`POST /v1/people/me/manager-invite` with their name). When they join, they become the sender's manager. The new manager reports to an owner until someone says otherwise, so the chart fills in from the bottom up without anyone drawing it. Because a manager can only grant what they hold, inviting someone as your manager does not open anything by itself: they have to be granted the entitlement by their own manager first.
- When a manager leaves the server, the people they managed go back to whoever invited them, or an owner.

In the app, **People** has an **Org chart** view beside Name and Last seen: each manager followed by the people who report to them, stepped in a level at a time, with "Reports to Ana Ruiz · 2 reports" under each name. Everyone sees the chart. Someone who isn't an owner also sees who they report to and **Invite your manager**. An owner's ••• sheet for a person has a **Manager** section to choose from everyone who isn't under that person; a manager gets the same sheet for their own reports, with only that section.

`GET /v1/people` carries each person's `managerId`; `GET /v1/entitlements` gives your own `manager` and `reports`, and `org` for owners. `node scripts/org-chart-e2e.mjs` drives all of this in a browser against a temporary server and saves the captures in `docs/shots/org-chart`.

## How it goes

1. **An owner makes the entitlement.**
2. **A person asks for it.** (For a built-in entitlement their agent asks by trying, as above.) They must tick the confirmation; a request without it is refused (`confirmation_required`). They can add a note ("I'm on the example-app team"). The exact words they agreed to are kept with the request.
3. **Their manager is told** with a push alert: "Pat Tester asked for Tax data API".
4. **Their manager, or an owner, grants or declines.** The person is told either way. A manager who does not hold the entitlement can decline but not grant (`not_held`). Nobody but an owner decides their own request; an owner can, because an owner is where trust on the server starts (it is still recorded).
5. **Their manager or an owner can take it back** at any time. The hosts close at once.

Nobody can be given an entitlement they did not ask for, themselves or through their own agent's use of it.

**Standing grants can run out.** Set `"entitlementGrantDays": 90` in `config.json` (a whole number of days, 1 to 3650) and every grant, of a built-in entitlement or the server's own, lasts that many days from the day it was granted. After that it is marked `expired`: it opens no hosts, the agent's next use of a built-in one waits for the manager again, and a manager whose own grant ran out can no longer pass it on. Nothing is deleted: the standing stays on record, the history gains an `expired` line written by the server, and the person asks again for a new decision and a new lifetime. While a grant lasts, `GET /v1/entitlements` gives its `expiresAt`. In the app the grant reads "You have this until Feb 18, 2027", and a manager sees "Pat Tester has this until Feb 18, 2027" beside **Take back** (the year only when it isn't this one). Unset or `0`, grants last until someone takes them back, as before. The setting applies to grants already made, counted from the day each was granted.

When a person is removed from the server, everything they held or were waiting on is revoked. Changing an entitlement's hosts applies at once to everyone who holds it. Retiring an entitlement closes it for everyone.

## In the app

**Entitlements** is on You (and in search), and People's Org chart view links to it.

- Everyone sees the list: each entitlement's name, description, the hosts it opens, and where they stand ("Waiting for Jo Park", "You have this", "Declined", "Taken back").
- **Ask for this** opens the confirmation as a checkbox that has to be ticked, and an optional note. After a refusal or a revocation the button reads **Ask again**.
- **Waiting on you** lists the requests that are yours to decide, oldest first, with the note and the words the person confirmed, and **Grant** and **Decline**. A manager who doesn't hold the entitlement is told why they can't grant it.
- Under each entitlement, the people you decide for who hold it, each with **Take back** (confirmed first).
- Owners get **New entitlement**, **Edit** and **Retire**, a line saying whether the network gate is on, and the hosts agents were recently refused. Hosts can be pasted as addresses; only the host name is kept.

`node scripts/entitlements-e2e.mjs` drives the whole exchange in a browser against a temporary server and saves the captures in `docs/shots/entitlements`.

## What it controls

With the agent's network gate on ([agent-egress.md](agent-egress.md)), a person's agent can reach a host only when that person holds an entitlement that covers it. Without the gate, entitlements are a record of who asked for and was given what, and open nothing by themselves.

When the agent is refused a host:

- if an entitlement covers that host, the **person** is told which one to ask for;
- if none does, the **owners** are told that someone's agent tried a host nothing covers, so they can decide whether an entitlement should.

The same refusal is told at most once a day per person and host.

## What is kept

`entitlements.db` in the data directory holds the entitlements, each person's standing (`requested`, `granted`, `denied`, `revoked`), and a history of every step: made, changed, asked (with the note and the confirmation), granted, declined, taken back, retired. Nothing in it is deleted, and the history refuses updates and deletes. Owners can read an entitlement's history. Who manages whom is kept with the people in the server's state.

## Who sees what

- Everyone signed in sees the list of entitlements, their hosts and confirmation wording, their own standing, their manager and their reports.
- A manager also sees what their reports hold or asked for, with notes and decisions. Owners see everyone's.
- Owners see the hosts agents were recently refused.

## API

All under the encrypted `/v1/` API.

| Request | Who | What |
| --- | --- | --- |
| `GET /v1/entitlements` | anyone | The list, your standing, your `manager` and `reports`, `waiting` (requests for you to decide), and the gate's mode. Owners also get `org`. |
| `POST /v1/entitlements` | owner | `{ "name", "description", "hosts": [], "confirmation" }` |
| `PATCH /v1/entitlements/<id>` | owner | Any of the same fields. |
| `DELETE /v1/entitlements/<id>` | owner | Retire it. |
| `POST /v1/entitlements/<id>/request` | anyone | `{ "confirmed": true, "note" }` |
| `POST /v1/entitlements/<id>/people/<user id>` | their manager or an owner | `{ "decision": "grant" \| "once" \| "deny" \| "revoke", "reason" }` (`once` for built-in ones; **Deleting branches and repositories** takes only `once` or `deny`) |
| `GET /v1/entitlements/<id>/history` | owner | Every step, newest first. |
| `GET /v1/entitlements/actions` | owner | The agent action log, newest first (`limit`, `before`, `user`). |
| `PUT /v1/people/<user id>/manager` | their manager or an owner | `{ "managerId" }` |
| `POST /v1/people/me/manager-invite` | anyone but an owner | `{ "name" }`; returns a one-use invite link. |

## Limits

- The confirmation is the person's word, checked by their manager. Servant does not look the person up in the other system.
- An entitlement opens hosts, not paths or repositories. Holding "GitHub" opens `github.com` for that person's agent; what the agent can do there is whatever the server's own credentials allow. Keep those credentials as narrow as the entitlement is meant to be.
- Taking an entitlement back from a manager does not take it back from the people they granted it to. Take those back one by one.
