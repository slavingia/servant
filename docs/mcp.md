# Servant MCP server

Build your own Servant client, or let any MCP-capable tool (Claude, Codex, Cursor, a vibe-coded app) ask your team's agent and write in the chats you share, as you.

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
| `list_agent_chats` | Your agent chats |
| `new_agent_chat` | Start one; `shared: true` lets everyone follow it |
| `ask_agent` | Send a message in an agent chat and wait for the reply |
| `send_message` | Write to the people in a shared chat. The agent doesn't answer it. `alert` takes the user ids of people to alert |
| `read_agent_chat` | The messages in an agent chat, and who wrote each |

## Telling the team the agent is back

Where the agent uses a person's Google sign-in for Claude on Vertex ([agent.md](agent.md#set-it-up)) and the organization makes people sign in again every few hours, the agent stops answering when that sign-in runs out and starts again once the person has signed in. `mcp/src/signin-watch.ts` tells the team when it is back, so nobody has to ask.

Run it every minute or two on the server's computer, from launchd, systemd or cron. Each run asks Google for a token with the same credentials file the agent uses (`GOOGLE_APPLICATION_CREDENTIALS`, else gcloud's application default credentials). When Google refuses the sign-in it notes the time; when Google accepts it again it posts once, as the linked device:

> The agent is back. It was away for about 12.4 hours (Monday 9:13 PM to 9:37 AM) because the Google sign-in it runs on expired. If you asked it something in that time and got an error, ask again.

A lost connection, an error from Google or a file it cannot read changes nothing, and a post that fails is tried again on the next run. It never signs in for anyone and never prints or stores a token. A sign-in that is renewed within minutes still posts, because a reply started in that time would have failed.

Settings are in `~/.config/servant-mcp/signin-watch.json`; only `chat` is required:

```json
{ "chat": "<id of a shared chat>", "alert": ["<user id>"], "reason": "my sign-in expired", "timeZone": "America/New_York", "testChat": "<a chat of your own>" }
```

Make one chat for it and share it with everyone: the message waits there for whoever opens it. A chat alerts only the people a message names, so list in `alert` the ids of those who should hear at once (`list_people` shows them). Settings from before channels were removed say `conversation`; change it to `chat`. `node mcp/src/signin-watch.ts status` shows what a check sees now and posts nothing; `test` posts a sample to `testChat`.

## What it can't do

It has exactly your access, no more: no admin routes, no other people's private chats, and no reaching the agent outside Servant. Everything it posts shows as you, labelled with the device name you gave it.

## Writing your own client without MCP

`mcp/src/client.ts` is a small library you can use directly:

- `link()` signs in.
- `call(account, method, path, body)` makes any encrypted API call.
- `streamAgent()` runs an agent turn.

The API is the one the app uses; see `app/src/lib/server.ts` for every route.
