# Projects

A project is a body of work the team shares: a name and a line of description, notes and reference files that every agent chat in it sees, usually a GitHub repo and the path on the owner's Mac where the agent works on it, the rules both people and the agent follow, and who can read, write or merge.

Projects replaced folders (November 2026). Agent chats belong to a project instead of a folder, and sharing a chat with the project replaces sharing it with a folder. In the app, projects sit in the sidebar above your chats (on phones, above your chats on the first screen), and the New chat page's picker offers them. A project's page is a message box that starts a chat in it, and its chats below: yours, and the ones other people shared with the project, with everyone or with you. **See the app** opens the app running live from the server's own checkout of main ([live-prototyping.md](live-prototyping.md#preview-of-local-main)); it is there for a project with a `live` block or an exported app preview. Beside the chats in a wide window, and behind **Instructions, files and people** everywhere else, is what every chat in the project shares: the instructions the agent follows (`notes` in the file below), the files it can read, and who is in it. Anyone who can write changes the instructions and the files. An owner adds and removes people, says what each can do, opens the project to everyone on the server, renames it and deletes it. A new project is open only to the person who made it. The rest (description, workflow, repo, rules, outside reviewers) has no screen: edit `projects.json`.

## Where projects live

Servant ships no projects. Each server reads them from `projects.json` in its data directory (`server/data/projects.json`), or from the file named by `"projectsFile"` in `config.json` (a relative path is inside the data directory; `~` works). Projects made or edited in the app are saved to the same file, and the server re-reads the file whenever it changes on disk, so you can edit it by hand without a restart. A broken file is logged and the last good copy stays in use.

Reference files added in the app are stored under `project-files/<project id>/` beside the file.

## The file

```json
{
  "people": { "pat-example": "Pat Tester" },
  "projects": [
    {
      "id": "servant",
      "name": "Servant",
      "description": "The team chat app",
      "notes": "",
      "repo": "slavingia/servant",
      "path": "~/servant",
      "pages": "",
      "workflow": "main",
      "rules": ["Iterate on main with small follow-up commits. Never rewrite pushed history."],
      "owners": ["pat-example"],
      "access": { "merge": ["pat-example"], "write": ["jo-park"], "read": [] }
    }
  ]
}
```

- `people` maps GitHub logins to Servant people, by display name or user id. A login that isn't mapped still counts for the rules and shows in the app as "GitHub: login"; it just isn't anyone's Servant account.
- `id` is a lowercase slug (letters, digits, dashes); the app makes one from the name. It is what chats point at, so don't rename ids casually.
- `repo` is `owner/name` on GitHub. `path` is where the agent works, on the Mac that runs the server. `pages` is an optional published site; prototyping no longer needs it (see below).
- `workflow` is `"main"` (straight to main: commit and push to main, no branches or pull requests) or `"pr"` (pull requests: branch, open a PR, merge after checks and review).
- `rules` are free-text lines everyone in the project sees and the agent follows in every chat in the project.
- `outsideReviewers` (optional) names business owners and subject matter experts who are not on the server: `[{ "email": "jo.park@example.gov", "label": "Product owner" }]`, up to ten. Naming someone sends nothing; sharing a prototype offers the ones on the Prototypes project with one press ([prototype-reviews.md](prototype-reviews.md#outside-reviewers)).
- `live` (optional) says how to run the project's app from its checkout, which is what makes **Prototype the app** available in the project: `{ "app", "install", "command", "env", "checks" }`. See [live-prototyping.md](live-prototyping.md#setting-a-project-up).
- `owners` can edit everything about the project and can merge. Servant admins (the owner role) can also see and edit every project, listed or not.
- `access` lists who can `read`, `write` or `merge`. Each level includes the ones before it. Entries are GitHub logins, Servant user ids or Servant display names; `"*"` is everyone on the server, now and later. Nobody else sees the project.

What the levels mean inside Servant: anyone listed sees the project, can start chats in it and can read chats others shared with it; `write` also edits the notes and files; the rest (name, description, repo, path, workflow, rules, people) is for owners. For the repo, the levels tell the agent what it may do on that person's behalf, below.

The full example for our three projects is [projects.example.json](projects.example.json). Copy it to `server/data/projects.json` and fix the `people` names to match the names people use on your server.

The file may also carry an optional `legacy` map at the top level, beside `people` and `projects`:

```json
"legacy": { "<oldChatProjectId>": "<projectId>" }
```

It is read once, when old chats that still carry a hard-coded project id are moved into projects (see Moving from folders): a chat whose old id is a key moves into the project named by its value. Leave it out if your server never had such chats.

## What the agent is told

Every turn of a chat in a project starts with the project's instructions (they are never saved in the transcript). In order:

1. Which project this is, its description, and where to work: `Work in ~/servant (GitHub: slavingia/servant) unless asked otherwise, and follow its AGENTS.md if it has one.`
2. The workflow, in the same words every time:
   - main: `How we work: push to main, no PRs. Commit directly to main and push. Don't create feature branches or open pull requests.`
   - pr: `How we work: open a PR, merge after checks. Work on a branch and open a pull request; merge it only after the checks pass and it has been reviewed.`
3. The rules, as a list: `Rules for this project, for you and for the people in it:` followed by one `- ` line per rule.
4. What the person asking may do, by their access level:
   - merge: `Ana can merge: push and merge for them following the workflow above.`
   - write: `Ana can write but not merge: push following the workflow above, but never merge on their behalf; leave merging to someone who can.`
   - read: `Ana can read only: don't push or merge on their behalf; propose changes or open a PR for someone with write.`
   - not listed (an admin who isn't in the project): `Ana has no access to this project's repository: don't push, merge or change it on their behalf; propose changes instead.`
5. The project's instructions, then the reference files: paths for the full agent; small text files inline, and only the names of the rest, for the restricted member agent (which never gets local paths).

A project without a repo or path (notes and files only) skips the workflow and access lines. If the person who started a chat is no longer in its project, the chat carries no project context.

Prototyping chats (called vibe coding before 11/6) always belong to the prototypes project, and need its `path`. Which project that is comes from `"prototypesProject"` in `config.json` (a project id, default `"prototypes"`): the checkout's `components/` and `assets/` are the design kit. Each chat builds its prototype as plain files in `<data dir>/prototypes/<random folder>/`, and the server itself serves them at `<publicUrl>/p/<folder>/` (so through the same Cloudflare tunnel as everything else: no git, no GitHub, no Pages). The kit is served beside them at `/p/components/` and `/p/assets/`, so the starter page's relative links work. Anyone with a link can view a prototype; folder names are 18 random hex characters and nothing lists them. Pages are served with a `sandbox` Content-Security-Policy, so a prototype can't reach the server's API or storage. Also: search engines are told not to index `/p/` (robots.txt and `X-Robots-Tag`), forms and `<base>` can only point at the page itself, each visitor is limited to 600 requests a minute (far more than a person opening pages uses), files over 25 MB aren't served, and deleting a chat deletes its prototype files. The person who built a prototype can send it to a business owner for comments from the chat's ••• menu ([prototype-reviews.md](prototype-reviews.md)). The agent gets a prototyping brief (build only in the chat's own folder, plain HTML/CSS/JS, end with the `PREVIEW:` link, never use git for it) plus the project's rules, but no access line. Chats made before this keep their old GitHub Pages link (`pages`). The New chat picker hides **Prototyping** when the project isn't set up.

## Moving from folders

The first time a server with folders starts on this version, each folder becomes a project: the person who made it is its owner (and can merge), its members can write, and its notes and files come along. Chats move with them (`folderId` becomes `projectId`, `folderShared` becomes `projectShared`), and older chats that carried one of the hard-coded project ids keep it when the file has a project with that id, or move to the project the file's `legacy` map names for it. Folders are appended to a `projects.json` written by hand beforehand, so set the file up first if you want.

For one release the old `/v1/folders` routes answer as projects under the old names (`folder`, `folders`, `members`, `role`, `owner`), and chats report `folderId` / `folderShared` beside `projectId` / `projectShared`, so phones on the previous build keep working.

## Releases and issues, before they were removed

A project could plan releases (dated drops, whose items moved through the project's stages) and showed a board of the issues in its repo's `issues/` folder. Both were removed. `stages`, `reviewers` and `releases` in a `projects.json` that has them stay there as written; Servant no longer reads them. The issues are files in the repo, where they always were.

## Documents, before they were removed

Servant had a Documents section (earlier Wiki): written pages for the workspace and for each project. It was removed. The first time a server without it starts, each project's shared pages are copied into the project's files as Markdown, so the project's agent still has them. Private pages, and pages that were not in a project, are not copied. Every page stays in `messages.db` ([records-management.md](records-management.md)).

## API

- Agent tiers: 0 no agent (where new people start; `defaultAgentTier` in config.json), 1 tester (files GitHub issues only), 2 business owner (prototypes only), 3 software engineer (everything; owners), 4 researcher (web and skills, no GitHub), 5 product manager (GitHub issues, specs and research; never changes code). Owners set one with `PATCH /v1/people/<id>` `{ agentTier }`. Daily token limits scale with the tier (`TIER_TOKEN_LIMITS` in usage.mjs). An owner's `GET /v1/people` also carries `tierTokenLimits` and `tierCosts`: for each tier, the model the agent runs when `agent.model` names it, its prices (`usdPerMillion`, a built-in list price for a model usage-cost.mjs knows, or Claude Sonnet 5.5's when nothing is set) and a blended dollars per million tokens, which the person sheet turns into "about $… a day" (usage-cost.mjs). People who joined before tiers keep what they had: vibe coders are tier 2, everyone else tier 1.
- `GET /v1/projects` lists the projects you can see, plus `vibeCoder` and `vibe` (whether prototyping is set up).
- `POST /v1/projects` `{ name, description?, notes?, repo?, path?, workflow?, rules? }` makes one you own.
- `GET /v1/projects/<id>` returns the project and `sharedChats` (teammates' chats shared with it).
- `PATCH /v1/projects/<id>`: `notes` with write access; the rest as an owner. `everyone` (`read`, `write`, `merge` or `null`) opens the project to everyone on the server at that level, or only to the people listed.
- `DELETE /v1/projects/<id>` (owner): chats stay, they just leave the project.
- `POST /v1/projects/<id>/people` `{ userId | github | key, level, owner? }` (owner) sets one person's level; `DELETE /v1/projects/<id>/people/<key or me>` removes them, or you leave (the only owner can't).
- `POST /v1/projects/<id>/files` `{ name, data }` and `DELETE /v1/projects/<id>/files/<fileId>` with write access. `GET /v1/projects/<id>/files/<fileId>?offset=` reads one back for anyone who can see the project, up to 3 MB at a time as `{ data, offset, size }`.
- `POST /v1/chats` `{ projectId }` starts a chat in a project; `PATCH /v1/chats/<id>` `{ projectId }` moves one (null takes it out), `{ projectShared: true }` opens it, read only, to everyone in the project.
