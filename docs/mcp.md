# Servant MCP server

Build your own Servant client, or let any MCP-capable tool (Claude, Codex, Cursor, a vibe-coded app) read and post in your team's Servant, and run agent chats, as you.

It signs in like the Mac app: you approve it on your phone. After that it talks to the owner's server over the same end-to-end encrypted channel as the app (see [encryption.md](encryption.md)). It uses the same API, with your permissions, and the owner can sign it out like any other device.

## Set up

Needs Node 22.18 or newer and a clone of this repo (the MCP reuses the app's encryption code).

```sh
cd servant/app && npm ci --ignore-scripts      # the encryption libraries
cd ../mcp && npm ci
node src/index.ts link "<your workspace link>" "Ana's laptop"
```

The workspace link is any Servant invite link, or `{"server":"https://…","serverKey":"02…","discovery":"https://…"}` from the owner. The command prints a `servant://link-device?…` link and a code:

1. On your phone: Settings → Link a computer, then scan or open the link.
2. Check that the code matches, then tap Approve.

The device token is saved to `~/.config/servant-mcp/account.json` (mode 600). To sign it out, use People → your devices on your phone, or ask the owner.

## Connect a tool

Claude Code:

```sh
claude mcp add servant -- node /path/to/servant/mcp/src/index.ts
```

Any MCP client (stdio):

```json
{ "mcpServers": { "servant": { "command": "node", "args": ["/path/to/servant/mcp/src/index.ts"] } } }
```

## Tools

| Tool | What it does |
|---|---|
| `whoami` | The signed-in person and server |
| `list_people` | Everyone on the server |
| `list_conversations` | Your channels and DMs, with unread counts |
| `read_messages` | Recent messages in a channel or DM (`before` pages back) |
| `read_thread` | A message and its replies |
| `send_message` | Post, or reply in a thread. `@agent` calls the agent |
| `open_dm` | Start a DM with people by id |
| `create_channel` | Make a channel (public channels include everyone) |
| `search` | Channels, people and messages you can see |
| `list_agent_chats` | Your agent chats |
| `new_agent_chat` | Start one; `shared: true` lets everyone follow it |
| `ask_agent` | Send a message in an agent chat and wait for the reply |
| `read_agent_chat` | The messages in an agent chat |
| `request_code` | Ask your phone for a one-time sign-in code and wait for it ([code-requests.md](code-requests.md)) |
| `drop_file` | Owner only: send a file from this computer into the server's file drop folder ([features.md](features.md#file-drop)) |

There is also one resource, `servant://conversations`.

## Sending files to the server's computer

With file drop on (`fileDrop.dir` in the server's `config.json`), the owner can send a file from any computer the MCP is linked on, for example a Windows laptop, straight into that folder on the server's Mac. It is the same route the app's **File drop** screen uses: encrypted, 3 MB chunks read from disk one at a time, up to 4 GB, never replacing a file already there.

From a tool, `drop_file` with the file's path. From a shell, which suits big files because no tool timeout applies:

```sh
tar -a -c -f repo.zip --exclude node_modules --exclude .git repo   # Windows 10 and later; zip -r on a Mac
node /path/to/servant/mcp/src/index.ts drop repo.zip               # prints only the name it got, e.g. "repo 2.zip"
```

Progress goes to stderr. A chunk that fails to arrive is sent again, up to five times. Folders are refused: zip them first. Members are refused by the server.

## Handing work to reviewers from an agent

`mcp/src/handoff.ts` is a small command for agents and scripts that work with a team in Servant: it reads and posts in conversations (with pictures attached), updates a project's release checklist, and shows what people replied since an ask.

```sh
node mcp/src/handoff.ts help
node mcp/src/handoff.ts releases example-app
node mcp/src/handoff.ts post <conversation> "Dark mode is ready for your design step." --attach light.png dark.png
node mcp/src/handoff.ts ask-log <conversation> "Dark mode" "Pat Tester" "branch dark-mode"
node mcp/src/handoff.ts replies
```

Messages it posts are labelled **Posted by agent**. Open asks are kept beside the device token in `~/.config/servant-mcp/handoffs.json`. [skills/review-handoff/SKILL.md](../skills/review-handoff/SKILL.md) is the skill that tells an agent when to ask, where to post, what the message must contain and how to act on replies; point your agent at it, or copy the folder into your agent's skills directory.

## Telling the team the agent is back

Where the agent uses a person's Google sign-in for Claude on Vertex ([agent.md](agent.md#set-it-up)) and the organization makes people sign in again every few hours, the agent stops answering when that sign-in runs out and starts again once the person has signed in. `mcp/src/signin-watch.ts` tells the team when it is back, so nobody has to ask.

Run it every minute or two on the server's computer, from launchd, systemd or cron. Each run asks Google for a token with the same credentials file the agent uses (`GOOGLE_APPLICATION_CREDENTIALS`, else gcloud's application default credentials). When Google refuses the sign-in it notes the time; when Google accepts it again it posts once, as the linked device:

> @channel The agent is back. It was away for about 12.4 hours (Monday 9:13 PM to 9:37 AM) because the Google sign-in it runs on expired. If you asked it something in that time and got an error, ask again.

A lost connection, an error from Google or a file it cannot read changes nothing, and a post that fails is tried again on the next run. It never signs in for anyone and never prints or stores a token. A sign-in that is renewed within minutes still posts, because a reply started in that time would have failed.

Settings are in `~/.config/servant-mcp/signin-watch.json`; only `conversation` is required:

```json
{ "conversation": "<conversation id>", "mention": "@channel", "reason": "my sign-in expired", "timeZone": "America/New_York", "testConversation": "<your own direct message>" }
```

A message in a channel alerts everyone only with `@channel` or `@here` ([notifications.md](notifications.md)), which is what `mention` is for. `node mcp/src/signin-watch.ts status` shows what a check sees now and posts nothing; `test` posts a sample to `testConversation`.

## The log as files, and Jira

`node src/index.ts log-sync <repository folder> [project id]` writes your team's [log](log.md) into that repository
as `servant-log/`, ready to commit. `node src/index.ts jira-export` and `jira-keys` are the one-time CSV route into
Jira ([jira.md](jira.md)). Each runs once and ends; none of them starts the MCP server.

## What it can't do

It has exactly your access, no more: no admin routes, no other people's private chats, and no reaching the agent outside Servant. Everything it posts shows as you, labelled with the device name you gave it.

## Writing your own client without MCP

`mcp/src/client.ts` is a small library you can use directly:

- `link()` signs in.
- `call(account, method, path, body)` makes any encrypted API call.
- `streamAgent()` runs an agent turn.

The API is the one the app uses; see `app/src/lib/server.ts` for every route.
