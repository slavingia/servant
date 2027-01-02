# Working in this repository

Servant is agents for public servants, with self-hosted secure team messaging: an Expo phone app, a dependency-free Node server, an Electron Mac app, an optional relay and an MCP server. This file is for people and coding agents alike. App-specific guidance lives in [app/AGENTS.md](app/AGENTS.md).

## Repository map

| Path | What it is |
| --- | --- |
| `server/` | Node server with no npm dependencies (`servant-server`): pairing, device tokens, roles, the encrypted transport, messaging, voice memos, agent turns (each reply is a mote process the server starts, [docs/agent.md](docs/agent.md)), the log (entries changed by telling the agent, [docs/log.md](docs/log.md)), personal connections, push, records preservation. Tests are `*.test.mjs` beside the code. Its data lives in `server/data/` or `$SERVANT_DATA_DIR` (gitignored). |
| `app/` | Expo (SDK 58) React Native app for iOS, Android and the web (`servant`). Routes in `src/app/`, components in `src/components/`, logic and tests in `src/lib/`, native code in `modules/` and config plugins in `plugins/`. |
| `desktop/` | Electron Mac app (`servant-desktop`) that packages the app's web build. |
| `relay/` | Optional Cloudflare Worker relay (`servant-relay`) that gives a server a stable address; tested with Miniflare. |
| `mcp/` | MCP server and client library (`servant-mcp`) so other tools can sign in like the Mac app. `src/signin-watch.ts` tells the team when the agent is back after its Google sign-in expired. |
| `skills/` | Skills for coding agents working with a Servant team. `review-handoff` hands work to reviewers in Servant and acts on their replies, using `mcp/src/handoff.ts`. `jira-sync` updates Jira from the log's files (`servant-log/`, written by `mcp/src/log.ts`). |
| `deploy/` | Mac installer (`deploy/mac`), Linux installer and systemd units (`deploy/linux`), one EC2 instance with a sign-in in front and a user for the team's agent (`deploy/aws`, [docs/aws.md](docs/aws.md)), and the Worker and Vercel settings that put a server at an address whose DNS is not at Cloudflare (`deploy/custom-domain`). |
| `scripts/` | Release helpers (TestFlight, Firebase App Distribution, Play, App Store Connect notes, OTA publish), the agent's sandbox wrapper, and `scrub-check.sh` with its denylist. |
| `docs/` | Operator guides, design notes, release notes and captures. Architecture, security, design and technical diagrams live in `docs/architecture/`. |
| `.github/` | CI workflows (`contracts.yml`: server, app, relay and Servant against the real mote; `scrub.yml`: the scrub check), issue and pull request templates. |

Asked to set a server up for someone? Read [docs/how-to-setup.md](docs/how-to-setup.md) first: it is the whole path on one page, so the other guides are needed only for what it does not cover.

## Commands

Use Node 22.13 or newer and run from the repository root. The server and relay tests import the app's transport client, so install the app's dependencies first.

```sh
npm ci --prefix app                                  # once, before server or relay tests

cd server && node --test                             # server tests (also: npm test --prefix server)
cd app && npx tsc --noEmit                           # app typecheck
cd app && npm test                                   # app unit tests (node --test on src/lib/*.test.ts)
cd app && npm run lint                               # app lint (expo lint)
cd relay && npm ci && npm test                       # relay integration test (Miniflare)
cd desktop && npm test                               # Mac app unit tests; no install needed
cd mcp && npm ci && npm test                         # MCP tests
node --check path/to/file.mjs                        # syntax check any changed JS file
bash -n path/to/script.sh                            # syntax check any changed shell script
bash scripts/scrub-check.sh                          # no org names, people, internal links or personal paths
```

## Rules

- Small, focused changes. One idea per commit and per pull request; small follow-up commits rather than rewriting pushed history.
- Tests with every change. A behavior change without a test that would have caught its absence is not done.
- Keep the server dependency-free.
- Never commit credentials, data or personal information: tokens, invite codes, keys and certificates, Firebase or Google config files, `.env` files, `push.json`, a real `config.json`, anything from `server/data/`, databases, logs, recordings, real names, emails or home-directory paths. See the full list in [CONTRIBUTING.md](CONTRIBUTING.md#never-commit).
- No hardcoded identifiers. Bundle ids derive from `SERVANT_BUNDLE_ID` (default `com.example.servant`: share extension `<id>.share`, app group `group.<id>`, Mac app `<id>.desktop`). Apple team ids, provisioning profiles, App Store Connect, Play and Firebase settings come from environment variables (`SERVANT_APPLE_TEAM_ID`, `SERVANT_IOS_APP_PROFILE`, `SERVANT_IOS_SHARE_PROFILE`, `SERVANT_ASC_CONFIG`, `PLAY_JSON_KEY`, `SERVANT_FIREBASE_PROJECT`). Hostnames, contact addresses, allowed email domains and project names come from the server's `config.json` (`publicUrl`, `contactEmail`, `emailVerification.domains`, `prototypesProject`) or `push.json` (`apnsTopic`).
- Examples and tests use placeholders: `example-org`, the projects `example-app` and `prototypes`, the domain `example.gov`, and made-up people such as Pat Tester, Jo Park and Ana Ruiz.
- Architecture, security, design and technical diagrams live under `docs/architecture/`. Keep each Mermaid source (`.mmd`) with rendered `.png` and `.svg` files, link to them from other docs, and do not keep diagram-only copies elsewhere.
- The app ships English strings only: there is no translation layer or Spanish locale. Do not add strings in other languages unless a localization layer is added on purpose.
- Plain words in the app: "server", not "hub"; the agent is "Agent", mentioned with `@agent`. Errors say what failed, at which step, and what to do next.

## Privacy invariants

Do not weaken these without an explicit decision recorded in the docs. If a change touches one, say so in the pull request.

- **Message encryption is pinned app-to-server.** The app encrypts API requests to the server's public key from a trusted invite, pins it, never learns or replaces it from a relay or discovery file, and never falls back to plaintext. The server rejects unencrypted `/v1/` requests except public server information. See [docs/encryption.md](docs/encryption.md). One recorded exception, off unless an owner turns it on: `/api/v1/` takes a personal access token over ordinary HTTPS, for shells where nothing can be installed. It is a short list of things, not the app's API, and nothing under `/v1/` accepts a token ([docs/access-tokens.md](docs/access-tokens.md)). A token leaves the server in an email in one recorded case: its own person turned that on as they made it, and it goes to their own confirmed address ([docs/access-tokens.md](docs/access-tokens.md#the-setup-by-email)).
- **The server's private key never leaves the owner's machine.** `transport-key` lives in the data directory, is never published with discovery and is never part of a desktop workspace file or a build.
- **The agent never gets someone further than their own access goes.** With the network gate on ([docs/agent-egress.md](docs/agent-egress.md)), a person's agent reaches a host only through an entitlement that person asked for, confirmed and was granted ([docs/entitlements.md](docs/entitlements.md)). With the built-in entitlements checked, a person's reply on the full agent has none of the agent's own file tools, every shell command the agent runs is sent to Servant and asked about before it starts, and a command stops when Servant can't be asked. That holds for either agent: mote's shell reads Servant's guard, and Claude Code runs it as a hook before each command ([docs/agent.md](docs/agent.md#claude-code-instead-of-mote)). Nobody is given an entitlement they did not ask for, themselves or through their own agent's use of it; a manager grants only what they hold themselves, nobody chooses their own manager, and the entitlement history is never changed or deleted.
- **Connection values never leave `connections.db` except into that person's own agent commands.** A person's own tool credentials ([docs/connections.md](docs/connections.md)) are encrypted at rest and put only into the environment of the process Servant starts for that person's own reply, which ends with the reply. Where the team's agent is one user of the computer that is not the server's ([docs/aws.md](docs/aws.md#one-agent-for-the-team)), no reply is given any: another person's reply could read them. No API returns them, and they are never written to logs, messages, agent history kept by Servant, `usage.db`, notifications, search, the connection history or records snapshots. A token typed into chat is refused, and one the agent writes back is hidden before it is stored or sent.
- **The agent changes the log only as the person whose chat it is.** A `<servant-log>` block in a reply is applied through that person's own access, in their own agent chat only, and each change is recorded as theirs, made through the agent ([docs/log.md](docs/log.md)). The agent is told only the entries that person can see.
- **The agent is reachable only from the server.** There is no agent API to reach: the agent is a process the server starts for one reply and ends with it ([docs/agent.md](docs/agent.md)). A limited member's reply runs in a home with no tools, and a researcher's in one with connectors only; Servant writes both before every start ([docs/member-security.md](docs/member-security.md)).
- **A live preview is never public, and never on Servant's origin.** A "Prototype the app" chat's development server ([docs/live-prototyping.md](docs/live-prototyping.md)) listens on `127.0.0.1` and is reached only at `/l/<token>/`, with a short-lived token the signed-in API gives to someone who can read the chat and see its project. Pages are sandboxed like prototypes, no cookie or header of the person's is passed to the development server, and it gets none of Servant's own environment.
- **No prompt text in `usage.db`.** Usage stores only the token counts the agent reports and topic labels, never request or reply text.
- **Notifications carry only what [docs/notifications.md](docs/notifications.md) says:** a title and body (sender, conversation or chat title or case reference, up to 240 characters of text, or none when the person turns off **Show sender and message**) plus opaque routing ids. Provider payloads are allowlisted; nothing else leaves the server. A reply email to a visitor of the secure inbox carries the team's name and that visitor's own return link, and nothing from the conversation; it goes only to an address the visitor confirmed with a code ([docs/secure-inbox.md](docs/secure-inbox.md#reply-emails)).
- **Feature flags only hide.** Turning a `features` flag off (channels, direct messages, secure inbox, social media) or switching on Deep work never deletes data.

## Records preservation invariants

See [docs/records-management.md](docs/records-management.md) and `server/records-preserve.mjs`. When `"recordsPreservation": { "enabled": true }` is set:

- Servant must not destroy authored content. Every path that edits or deletes a message, deletes a conversation or agent chat, drops a message from the agent's history, removes a recording, project or file, or blanks an agent turn's approval record (nothing writes one any more; a turn from an earlier version may still hold one) must first copy the content into the append-only, hash-chained archive (`records_archive` in `messages.db`).
- The copy is made in the same transaction as the change. If the copy cannot be saved, the change does not happen and the person is told.
- The archive is never updated or deleted (triggers refuse it); nothing adds a retention or disposition path.
- Any new way to edit, delete or drop content must go through the same preservation step and come with a test that proves both the archived copy and the refusal when archiving fails.
- When the setting is off, behavior is unchanged. The feature is not a records schedule or a compliance claim; do not describe it as one.

## Before you claim something is done

Run the commands for every part you touched and paste the summary lines (for example `ℹ tests 460`, `ℹ pass 460`, `ℹ fail 0`, `TSC` with no output, lint with 0 errors, `scrub-check: OK`). If a check fails for a reason unrelated to your change, say which test and why you think so; do not call the work done on an unverified claim. For UI changes, look at the result in the running app (`cd app && npx expo start --web`) as well as the tests.

Every pull request must embed labeled **Before** and **After** screenshots in its description. Capture the real base and changed versions, identify their commits, and match viewports and synthetic fixtures where possible. Include desktop and phone views for responsive changes. For a new feature, show the actual previous state and explain that the new screen did not exist. For backend-only or documentation changes, capture relevant observable behavior, rendered documentation, or validation output and say exactly what it demonstrates. Review every image for readability and private information. Use durable image links, update captures after visible changes, and report a real capture blocker rather than fabricating or silently omitting evidence.

## Public repo hygiene

This repository is public. The earlier private workflow of committing straight to `main` does not apply here.

This is the only repository: there is no private mirror, and the history before the public baseline is not published. Everyone, maintainers included, lands changes through pull requests after `scripts/scrub-check.sh` passes.

- Changes land through pull requests from forks or branches, reviewed before merge.
- Run `bash scripts/scrub-check.sh` before every push; CI runs it on every push and pull request. Add new sensitive terms to `scripts/scrub-denylist.txt` written so the file does not contain them in plain text (for example a character class in the middle of the word).
- No organization names, real people, internal links, internal hostnames, ticket numbers, or screenshots that show real names or conversations. Use the placeholders above, and `~` instead of a full home-directory path (only `/Users/you` is allowed where an absolute path is unavoidable, such as launchd files).
- **If a secret lands** (a key, token, password, invite code, personal data): treat it as compromised. Rotate or revoke it first (APNs or FCM key, OTA signing key, relay token, transport key with fresh invites, device tokens with `servant revoke`). Then remove it from the tree in a new commit, report it privately to the maintainers through the repository's security advisories, and let them decide whether history must be rewritten. Removing it from the latest commit alone does not make it secret again.
