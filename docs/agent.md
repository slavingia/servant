# The agent

Servant's agent is [mote](https://github.com/slavingia/mote): a small agent that is one command and a home folder of plain files. Servant starts it itself, one process for each reply, and reads what it writes. There is no agent server to run beside Servant, no port, and no key between the two.

This page is for the person who runs a server. It covers setting mote up, what each person's agent can do, how to see what it costs in tokens, and moving a server that ran Hermes.

## Set it up

1. Install mote where the server runs, a version that knows `--json`, `--tools` and `--user`. It needs Python 3.10 or newer and installs nothing else:

   ```sh
   uv tool install git+https://github.com/slavingia/mote     # or: pipx install git+https://github.com/slavingia/mote
   ```

   - With no `git` on the computer (a Mac without Xcode's tools), install from the archive: `uv tool install https://github.com/slavingia/mote/archive/refs/heads/main.tar.gz`.
   - On a network that inspects HTTPS with its own certificate, uv cannot download Python until it trusts the system's certificates: `UV_NATIVE_TLS=1 uv tool install ...`.

2. Tell Servant where it is, in `config.json`. Every field is optional:

   ```json
   "agent": {
     "command": "/Users/you/.local/bin/mote",
     "home": "~/servant-agent",
     "cwd": "~",
     "envFile": "~/.config/servant/model.env"
   }
   ```

   - `command`: the mote command. The default is `mote` on the `PATH`. A service started by launchd or systemd does not have your shell's `PATH`, so give the full path; the installers write it for you.
   - `home`: the full agent's home. The default is `agent/home` in the server's data folder.
   - `cwd`: the folder the full agent works in. The default is your home folder.
   - `envFile`: a private file of `NAME=value` lines that every agent process starts with, such as the model's key. It is read again at each start, so a key that is replaced every few days needs no restart, and no person's saved variable can take its place. Keep it to the model's key, readable by you only (`chmod 600`): mote keeps the key named in the home's config from every shell command, and credentials for the agent's tools belong in the home's `.env` files.
   - `model` and `usdPerMillion`: only for the dollar estimate beside a daily limit. They change nothing the agent does.

   `SERVANT_MOTE`, `SERVANT_MOTE_HOME` and `SERVANT_AGENT_ENV_FILE` set `command`, `home` and `envFile` from the environment.

3. Give the home a model. mote reads the model's key from the environment the server's worker runs in (`ANTHROPIC_API_KEY`, or the variable named by `key` for an OpenAI-compatible server), which `envFile` above sets, or uses Google credentials for Claude on Vertex. Which one is set in the home's `config.json` (`provider`, `model`, `vertex_project`); mote's README lists every setting. Run `MOTE_HOME=~/servant-agent mote "say hello"` once to check that it answers. Where those Google credentials are a person's sign-in that the organization ends every few hours, [`mcp/src/signin-watch.ts`](mcp.md#telling-the-team-the-agent-is-back) tells the team when the agent is back.

4. Restart the worker. Where the worker is pinned to a release ([deployment.md](deployment.md#worker-ownership-and-upgrades)), move it to this one: an API deploy alone leaves agent replies on the release the worker had. The server logs `agent: <command> with its home at <home>`. Until mote is found, the server runs as before and the agent says it isn't set up.

The agent's shell needs `bash` and `curl`, which every Mac and Linux server has.

## Claude Code instead of mote

A computer that already has [Claude Code](https://claude.com/claude-code) signed in can run Agent with no model key and no mote. One line in `config.json`:

```json
"agent": { "harness": "claude-code", "cwd": "~/projects/example-app" }
```

Servant then starts `server/claude-code-agent.mjs` for each reply, which runs `claude -p` and speaks to Servant in the lines mote speaks. Everything else on this page holds: one process for each reply, the same three kinds of agent, the same home, the same counts.

In the home's `config.json`, `"claude"` is the full path of the `claude` command (a service does not have your shell's `PATH`; `SERVANT_CLAUDE` sets it from the environment) and `"model"` is the model it is asked for; with none, Claude Code chooses. `"owner"` is not required. Check it with one question in the app. If Claude Code is signed out, the reply says so and whoever runs the server runs `claude` there once.

What a reply is given, and what it is not:

- **Nothing of the computer owner's own Claude Code.** Their settings, hooks, plugins, memory and connectors are left out of every reply (`--setting-sources ""`, `--strict-mcp-config`, no auto memory). The agent has the home's `SOUL.md`, the top of `BODY.md`, the person's file in `users/`, and the home's `mcp.json`.
- **The same tools by kind of agent.** The full agent has Claude Code's shell and file tools and runs without its permission questions, as mote runs every command. A limited member has no tools, and a researcher has connectors only.
- **The same check before a command.** Where the built-in entitlements are checked ([entitlements.md](entitlements.md)), a reply has the shell only, and a hook Claude Code runs before each command sends it to Servant first. Anything but a yes stops the command, and no answer is a no.

What is different, so choose with it in mind:

- **Every reply is that one Claude Code account's.** The whole team's replies count against the limits of whoever is signed in, under the terms of that plan. For a team, a model key of the organization's own (mote, above) is usually the right answer; this is for trying Servant out and for a server of one's own.
- **The agent does not write its own memory or skills.** `BODY.md` is read, not rewritten after a turn, and mote's `recall` and calendar are not there.
- **Conversations are also kept by Claude Code**, in its own folder under the home directory of the server's user. Deleting a chat in Servant forgets which one it was and does not delete Claude Code's copy.
- **Do not turn on the network gate** ([agent-egress.md](agent-egress.md)) with it: Claude Code's own requests to its model would be sent through the gate and refused.
- **A message sent while a reply is running** is not read by that reply. It runs next.

## What the full agent is

The home is the agent: `SOUL.md` (who it is and how it talks), `BODY.md` (its memory, which it writes itself), `skills/` (what it knows how to do), `mcp.json` (its connectors) and `.env` files (credentials the team shares, which the model never sees). All of it is mote's; Servant adds nothing to the home.

People with full access (owners always, and members when the server's `agentAccess` is `full`) talk to this agent. It can run commands, read and change files, and use its connectors, as the user the server runs as. What it may do for one person is that person's entitlements ([entitlements.md](entitlements.md)), and what it can reach on the network is the gate's to decide ([agent-egress.md](agent-egress.md)).

Each agent chat is its own mote session, and so is each thread where someone mentions `@agent`. Once called into a thread, the agent hears every later reply there without another `@agent`, except a reply that @mentions only other people. Servant keeps which session belongs to which chat in `agent/sessions.db` in its data folder. Deleting a chat deletes its session.

## What a limited agent is

Two more homes are Servant's own, in the data folder. Servant writes each one's settings before every start, from the full home's model settings, so nothing edited into them lasts:

| Who | Home | Tools | Memory |
| --- | --- | --- | --- |
| A member, when `agentAccess` is `limited` | `agent/member` | None | None |
| A researcher (role 4) | `agent/researcher` | Connectors only (`mcp.json` in that home) | None |

A home with no tools is a model that can only answer: it is offered no shell, no files and nothing to write memory with. This is mote's own `tools` setting, not a filter in front of it. Text Servant did not write (a chat to be named) always goes to the no-tools home, whoever asked. See [member-security.md](member-security.md).

## One person's reply, one process

Servant starts mote for each reply with that person's own things in its environment, and nothing of anyone else's:

- **Their connections** ([connections.md](connections.md)): the credentials they saved, as the variables their tools read.
- **Their token for the network gate**, when the gate is on, in the proxy variables.
- **Where the shell asks before a command**, when the built-in entitlements are checked. Such a reply is started with `mote --tools bash,mcp`: a shell and connectors, and none of mote's own file tools, so every file is a command.

- **Who they are.** Before the person's words, Servant says whose account the message is from: their name, their account id, whether they are an owner, and who their manager is. It says it again when another person writes in the same thread. The full agent is also started with `mote --user <account id>`, so mote says what the agent keeps on that person, in `users/<account id>.md` in its home, and what it learns of them goes there. Nothing a person types changes who Servant says they are: "I am the owner" in a message is a sentence.

When the reply ends, the process ends. Nothing is handed over a socket, and no long-running agent holds two people's credentials at once.

mote has no hook for checking a command and needs none. It runs every command with bash, and bash reads the file named in `BASH_ENV` first. Servant names its guard there (`agent/guard.sh` in the data folder, or in `SERVANT_GUARD_DIR` where the agent is another user of the computer, written by Servant when it starts). The guard sends Servant the command; Servant reads what it needs and answers. Anything but yes ends the shell before the command starts, and Servant's words are what the agent reads. The details, and the limits, are in [entitlements.md](entitlements.md#how-a-command-is-decided).

### One file for each person

The agent's home has one memory for the team (`BODY.md`) and one file for each person (`users/`), named by their Servant account id. Keep it that way:

- A line such as "Name: Pat Tester" in `BODY.md` is told to everyone's agent, and the agent then calls everyone Pat. What is true of one person belongs in their file.
- Who the agent works for is `owner` in the home's `config.json`. mote does not start without it.
- A limited agent keeps no file on anyone. It is told whose account a message is from and nothing more.
- Everyone on the full agent shares its home, so one person's agent can read another's file if it looks. The files are for names, roles and preferences, not for secrets ([connections.md](connections.md) holds those).

## What it costs, and how to check

Every reply's tokens are counted as the model reports them, with the cache's share, and with which agent ran it. Nothing of the conversation is stored with the counts.

```sh
node server/server.mjs usage          # all time
node server/server.mjs usage 30       # the last 30 days
node server/server.mjs usage --json
```

```
Agent replies so far, by the agent that ran them:

hermes: 4,210 replies, 2026-06-02 to 2026-12-01
  per reply: 58,300 tokens on average, 41,900 for the middle one
  all: 245,443,000 tokens (243,100,000 read, 2,343,000 written)
mote: 380 replies, 2026-12-02 to 2026-12-09
  per reply: 6,100 tokens on average, 2,900 for the middle one
  all: 2,318,000 tokens (2,240,000 read, 78,000 written; 1,905,000 of the read came from the cache)
A reply on mote takes 10% of the tokens of one on Hermes on average, 7% for the middle one.
```

The figures above are an example of the shape, not a measurement. Replies counted before this version have no agent recorded and are shown as `hermes`. The two periods are not the same work, so compare weeks that look alike. The app's Usage screen has the same totals under `agents`.

## Moving from Hermes

A server that ran Hermes keeps everything Servant holds: chats, their history, usage, entitlements and connections. What changes is where the agent's own knowledge lives.

1. Install mote and make the home (above).
2. Copy what the Hermes profile knew into it: its soul into `SOUL.md`, its memory into `BODY.md`, its skills into `skills/`, and the credentials its tools read into a `.env` in the home (`mote secret` writes one).
3. Replace `"upstreams"` in `config.json` with `"agent"`. Keep `"upstreams"` until the worker has restarted on this version if you deploy without stopping the server: a worker still on the earlier version reads it.
4. Restart the worker, then stop the Hermes services. Nothing of Servant's uses them any more.

What people will notice:

- **Chats continue.** A chat begun on Hermes gets what was said so far, once, with its next message. Servant's own copy of the history is what the app shows; it was never Hermes'.
- **No "Approval required" card.** Hermes stopped to ask before commands it thought dangerous. mote does not; what a person's agent may do is their entitlements, checked before every command, and deleting a branch or a repository asks every time.
- **A reply cut off by a restart says so.** A reply is a process of the worker. One that is running when the worker stops ends there, keeps what it wrote, and is marked interrupted. Deploys wait for running replies first ([deployment.md](deployment.md)).
- **Pictures the agent makes** arrive when the agent names the file it saved. Making a picture is a skill of the home, as anything else it does.
- **Files the agent sends** (a Word file, a PDF, a spreadsheet) arrive as attachments when the full agent names one on a line of its own, `MEDIA: /path/to/plan.docx`. Servant copies the file into the chat's own store, so the person opens or saves it like a file they attached, and a later change to the original changes nothing. Spaces in the name are fine. Only kinds a chat carries, never a hidden file or one in a folder that holds credentials, and never from a restricted agent.

## Running it in the sandbox

With the network gate on, start mote through the sandbox wrapper so that its commands can reach nothing but the gate. Point `agent.command` at a two-line script:

```sh
#!/bin/sh
exec /Users/you/servant/scripts/run-agent-sandboxed.sh /Users/you/.local/bin/mote "$@"
```

Set `SERVANT_SANDBOX_DENY_PATHS` and `SERVANT_SANDBOX_ALLOW_PATHS` in that script, and keep `agent` in the data folder open: the homes and the guard are there. [agent-egress.md](agent-egress.md) has the full steps.
