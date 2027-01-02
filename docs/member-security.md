# Member agent security

> **Current setting (owner, October 31, 2026): full access for everyone.** By default the agent in private chats, DMs and channels is the full agent: files, terminal, memory, skills and connected services, as the user the server runs as. Anyone who can message the agent, including anyone who joins with the team link, can make it read or change files and run commands on the server's computer, unless the built-in entitlements are checked ([entitlements.md](entitlements.md)). Set `"agentAccess": "limited"` in `server/data/config.json` to give members the limited agent described below; the server re-reads the setting on every request, so no restart is needed.

The agent is mote ([agent.md](agent.md)), and what an agent can do is what its home says. Servant keeps three homes:

| Who | Home | Tools | Memory |
| --- | --- | --- | --- |
| Owners, and members when `agentAccess` is `full` | The full agent's (`agent.home` in `config.json`) | Shell, files, connectors | Its own (`BODY.md`, skills) |
| Members when `agentAccess` is `limited` | `agent/member` in the data folder | None | None |
| Researchers (role 4) | `agent/researcher` in the data folder | Connectors only | None |

A member on the limited agent can ask questions, work with text and pictures in their own conversation, and receive answers. They cannot use the computer's terminal, files, connected services, other people's sessions or the full agent's memory.

## How the limit holds

- **The home has no tools.** The limited home's `config.json` says `"tools": []`. mote then offers the model no tools at all: the request to the model carries no tool list, and a tool call the model made up anyway is refused by mote itself. This is mote's own setting, not a filter Servant puts in front of an agent that has tools. The researcher's home says `"tools": ["mcp"]`: connectors named in that home's own `mcp.json`, no shell and no files.
- **Servant writes the home before every start.** The settings file is written again each time a reply starts, from the full home's model settings, with the tools fixed. Nothing edited into it lasts, and a new setting in the full home cannot give a limited agent a tool.
- **It is a different home.** The limited homes hold no `BODY.md`, no skills and no `.env`. The full agent's memory, skills and team credentials are not in them, and learning from a conversation is switched off there.
- **The process gets nothing of the person's.** Connections, the gate token and the shell guard go only into the full agent's process ([connections.md](connections.md)). A limited reply starts with none of them, and with none of Servant's own variables.
- **Files stay out.** A limited agent is sent pictures as pictures and nothing by path. A path it names in a reply is not read: only the full agent's replies may attach a file it saved.
- **Text Servant did not write goes to the no-tools home.** A recording's transcript, a social media draft, a chat to be named: these are read by the no-tools agent whoever asked, so words inside them cannot run anything.

The model settings are shared: all three homes use the model the full home names, with the credentials in the worker's environment.

## Who can read agent chats

Agent chats start private (owner, November 3, 2026: "more like ChatGPT, any convo you can choose to share with the org after the fact"). Before this, they were visible to the whole server by default (November 2). The author can share any one chat afterwards with the switch in the chat's ••• menu (`PATCH /v1/chats/<id>` with `{ "shared": true }`) and stop again at any time; `{ "shared": true }` on creation is ignored. Chats already shared before this change stay shared until their author turns sharing off. The owner role can always read every chat, private ones included. Everyone a chat is shared with can write in it, and each reply runs with the access of the person it answers (decision, January 2027; chats shared before then stay read-only until their author sends `{ "together": true }`, and so does a chat for someone given only part of its history). Renaming, sharing, archiving and deletion stay with the author (403 `read_only`, or 404 for chats they can't see). A limited member's words can reach the full agent when someone with the full agent is answered in the same chat; they are marked with who said them. Treat anything typed to the agent, including pasted files, as visible only to you and the owner until you share that chat.

## Memory and context

Each chat is its own mote session, in the home of the agent that answers it. A limited member's session holds that conversation and nothing else; there is no memory shared between members, and nothing a member says is written into the full agent's memory. Access to a conversation is Servant's own check on every request.

On the full agent, memory is the home's and is shared by everyone who uses it: what the agent learns in one person's chat it may use in another's. Keep that in mind before giving members full access.

These controls do not encrypt data at rest or stop the server's owner or the configured model provider from reading messages.

## Evidence and limits

`server/mote.test.mjs` checks that a limited reply starts in its own home with `tools: []`, that nothing in the full home's settings gives it a tool or a memory, and that a person's variables reach the full agent's process only. `server/server.test.mjs` ("limited mode", "researcher") and `server/worker.test.mjs` check which home each role's reply ran in. `server/mote-contract.test.mjs` runs the real mote and checks that the request to the model for a limited reply offers no tools.

This is a control in the application, on the server's computer; it is not an OS sandbox. The host user, the mote that is installed and the model provider remain trusted. A compromised computer or a modified mote is outside this boundary. For the full agent, the wall is the sandbox and the network gate ([agent-egress.md](agent-egress.md)).

## Removing a person

`DELETE /v1/people/<id>` (owner only; `servant remove-person "Name"` on the Mac) sets `removedAt` on the person and revokes every device they have. From that moment `authenticate` refuses their tokens (401), live event streams end, and they drop out of the people list, search, mentions, new channels and DMs, project access and pairing (an invite made for them before they left returns 403). Their record stays so old messages keep their name and the chats and projects they made are not orphaned. The owner can't be removed and nobody can remove themselves. Removing twice is harmless. Reversal is a new invite, which makes a new person.

