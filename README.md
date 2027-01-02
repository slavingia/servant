# Servant

**Agents for public servants.** Your team and an agent work in the same chats, on a server you run.

![A team chat beside the running app. Pat asks for the fee on the first page, Jo asks for how to pay, and the preview shows both](docs/readme/preview.png)

- **Work together.** Share a chat and everyone in it can ask the agent and watch it answer. New chats are private until you share them.
- **See the change before it ships.** Describe what you want, use the running app beside the chat, then open a pull request.
- **Keep it on your own computer.** Your team's server is a Mac, a Linux computer or an instance in your AWS account. Messages are encrypted from the app to that server.

Servant is early software, free and in the [public domain](LICENSE). It is independent and not affiliated with any government agency. Its encryption has not had an outside audit, so use it only for non-sensitive work until your organization has done its own security review ([SECURITY.md](SECURITY.md)).

[Try it](#try-it-on-one-computer) · [Set it up for a team](#set-it-up-for-a-team) · [Get the apps](#get-the-apps) · [How it works](#how-it-works) · [Guides](#guides)

## What you can do

### Ask together

![Pat, Jo and Ana in one chat with the agent, which is answering Ana](docs/readme/shared.png)

The agent answers each message. To talk to a colleague instead, mention only them, or switch the chat to **People only**. If the agent is busy, your message waits its turn, and you can take it back.

One agent serves the whole team. It shares one memory, keeps a separate page of each person's preferences, and works within the access of whoever it is answering. Because the memory is shared, something you tell it in a private chat can come up when it answers someone else.

### Keep work in projects

![A project page: a box to start a chat, and the project's chats below](docs/readme/project.png)

A project gives every chat in it the same notes, rules, reference files and code. You decide who can read it, change it and merge. [Projects](docs/projects.md)

### Prototype the real app

Choose **Prototype the app** and the agent works in its own copy of the code, with the app running beside the chat. Press **Comment** to point at something, or **Edit** to change the words yourself. Nothing reaches your main branch until you open a pull request, or merge, whichever the project uses. [Live prototyping](docs/live-prototyping.md)

### Use it on a phone

| Projects and chats | A shared chat | The live preview |
| --- | --- | --- |
| ![The first screen on a phone, with projects and chats](docs/readme/phone-home.png) | ![A shared chat on a phone](docs/readme/phone-chat.png) | ![The app being prototyped, on a phone](docs/readme/phone-preview.png) |

The pictures show a made-up team and app.

## Try it on one computer

You need a Mac or Linux computer, [Node](https://nodejs.org) 22.13 or newer, and an agent. Servant runs [mote](https://github.com/slavingia/mote) with your own model key, or the [Claude Code](https://claude.com/claude-code) you are already signed in to.

**1. Get the code and choose the agent.** This example uses Claude Code. For mote, leave out the `agent` line and follow [the agent guide](docs/agent.md#set-it-up).

```sh
git clone https://github.com/slavingia/servant.git && cd servant
mkdir -p server/data && cat > server/data/config.json <<'JSON'
{
  "name": "My team",
  "agent": { "harness": "claude-code" },
  "features": { "channels": false, "directMessages": false, "secureInbox": false }
}
JSON
```

The `features` line turns off older parts of Servant that are being removed: channels, direct messages and the secure inbox.

**2. Start the server.** It has no packages to install.

```sh
node server/server.mjs
```

**3. Start the app**, in a second terminal.

```sh
cd app && npm ci && npx expo start --web
```

**4. Sign in**, from the `servant` folder in a third terminal. Copy the `servant://` link this prints, and paste it into the app.

```sh
node server/server.mjs invite --owner
```

The agent can run commands on this computer as you. Read [what each person's agent can do](docs/agent.md) before you invite anyone.

## Set it up for a team

| Where | Guide |
| --- | --- |
| A Mac, at your own web address | [Start to finish on one page](docs/how-to-setup.md). You can give this page to a coding agent |
| Your AWS account | [One EC2 instance](docs/aws.md), made and removed with one command. Only people you name can sign in |
| A Linux server | [Linux](docs/linux.md) |

Then add a project with **+** beside **Projects**, and invite people from **People**. To turn on **Prototype the app**, [say how your app starts](docs/live-prototyping.md#setting-a-project-up).

## Get the apps

| | |
| --- | --- |
| **Browser** | The same app. The AWS setup and the one-page Mac guide put it at your team's address; on your own computer, `npx expo start --web` |
| **iPhone and iPad** | [TestFlight beta](https://testflight.apple.com/join/6NWcgydj) |
| **Mac** | [Latest release](https://github.com/slavingia/servant/releases/latest): `arm64` for Apple silicon, `x64` for Intel. It is not signed, so macOS needs [a few extra steps to open it](https://support.apple.com/en-us/102445) |
| **Android** | [Build it yourself](app/AGENTS.md) |

- The Mac release is from 12/12/2026 and looks different from the pictures here.
- Notifications need an app built with your own Apple and Google keys. They don't reach the TestFlight app from your server ([notifications](docs/notifications.md)).

## How it works

```text
 Phone, Mac or browser
   |   encrypted to the server's own key, inside HTTPS
 Relay or load balancer        gives the server an address; can't read messages
   |
 Your server                   people, chats, projects, previews
   |   one process for each reply
 The agent                     works on your code, and asks the model you chose
```

- **The app trusts one key.** It comes with the invite. The app never accepts a different key from the network and never sends messages unencrypted. [Encryption](docs/encryption.md)
- **The agent has no address.** The server starts it for one reply, and it ends with the reply.
- **You can limit what the agent reaches.** People ask for access to a site or tool, and their manager decides. This is off until you turn it on. [Entitlements](docs/entitlements.md), [network gate](docs/agent-egress.md)
- **Some things do leave your server.** The model provider gets what the agent reads. Apple, Google or the browser's push service gets notification text. Builds with your Firebase settings send crash reports. [The full list](docs/ato-data-flows.md)

## Guides

**Run a server:** [deployment](docs/deployment.md) · [a fixed address](docs/relay-transport.md) · [email sign-in](docs/email-sign-in.md) · [notifications](docs/notifications.md) · [app updates](docs/ota.md)

**The agent:** [set it up](docs/agent.md) · [projects](docs/projects.md) · [live prototyping](docs/live-prototyping.md) · [each person's own tools](docs/connections.md) · [limited members](docs/member-security.md)

**Security and records:** [encryption](docs/encryption.md) · [entitlements](docs/entitlements.md) · [access tokens](docs/access-tokens.md) · [records preservation](docs/records-management.md) · [architecture](docs/architecture/README.md)

**Build on it:** [connect Claude, Codex or your own app](docs/mcp.md) · [design system](docs/design-system.md) · [every feature](docs/features.md)

## Work on Servant

```text
server/    the server, with no npm dependencies
app/       the phone and browser app (Expo)
desktop/   the Mac app (Electron)
relay/     an optional Cloudflare relay
mcp/       connects other tools to a server
deploy/    installers for Mac, Linux and AWS
docs/      guides
```

[AGENTS.md](AGENTS.md) has the commands and rules, for people and coding agents. [CONTRIBUTING.md](CONTRIBUTING.md) says how to send a change. Report security problems privately, as [SECURITY.md](SECURITY.md) explains.

Servant is dedicated to the public domain under [CC0 1.0](LICENSE).
