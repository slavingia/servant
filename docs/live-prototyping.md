# Live prototyping

Prototyping a project's app the way a developer does on their own computer: the app runs from its Expo development server, the agent edits the code in a checkout of its own, and the screen updates by itself a moment after each change. When it looks right, **Merge** lands the work the way the project lands everything else.

It is a kind of agent chat, **Prototype the app**, offered in a project that says how to run its app ([Setting a project up](#setting-a-project-up)).

| Step | What happens |
| --- | --- |
| Start | The server makes a git worktree of the project's checkout on a branch of its own, installs its dependencies there, and starts the app's development server |
| Iterate | The chat shows the running app beside the conversation at phone size. Ask the agent for a change and watch it land. Press **Comment** and click anything to ask about it, or **Edit** to change words and styles right on the screen: each becomes a message in this chat |
| Merge | Runs the project's checks, then pushes to main or opens a pull request, as the project's workflow says. **Discard** throws the work away. Either one stops the development server and removes the worktree |

This page starts with what was tried to get a development server to work through Servant, because the rest of the design follows from it.

## Serving a development server through Servant: what was tried

A server has one public address and no wildcard DNS, so a development server cannot have a hostname of its own. It has to be reached by path, `/l/<something>/`, on the same address as Servant, with the page still sandboxed away from Servant's origin. Everything below was tried on 2026-12-02 against a real Expo SDK 58 app (expo-router, `web.output: "static"`, React Compiler on, about 1,600 modules on its first screen), in a throwaway worktree with its own `npm ci`, through a small path proxy, in Chromium driven by Playwright.

**1. Give the development server a base path (`experiments.baseUrl`). Does not work.**
The setting is for exports. In development Expo passes it along (`transform.baseUrl=` on the bundle address) and then ignores it:

- the server still answers only at the root: `/l/<id>/` is a route it does not have (404);
- the page's own `<script>` and `<link>` tags are root addresses (`/node_modules/expo-router/entry.bundle?…`);
- the code that runs in the page builds root addresses from `window.location`: split bundles (`/app/_layout.bundle`), the hot reload socket (`/hot`), the reload socket (`/message`), `/symbolicate`, `/_expo/…`, images and fonts (`/assets/?unstable_path=…`);
- the router does not use the base path at all in development: with one set, moving to another screen puts the plain path (`/welcome`) in the address bar.

**2. Rewrite addresses in the page (`src="/…"` to `src="/l/<id>/…"`). Not enough.**
The first bundle loads, then everything the bundle asks for by itself misses the prefix. It also showed a way to stop the development server outright: the hot reload client tells Metro the address its bundle came from, and Metro tries to resolve the prefixed address as a file (`Unable to resolve module ./l/<id>/node_modules/expo-router/entry`) and exits.

**3. A cookie, with a catch-all for root paths. Rejected without building it.**
A sandboxed page has no origin of its own, so the browser treats its requests as coming from another site. A cookie would have to be `SameSite=None`, and then any page on the internet that embeds the address gets the cookie sent too: the server cannot tell our sandboxed frame from someone else's page (both say `Origin: null`), so a `<script src>` on a hostile page could load the app's source. Root paths would also collide with Servant's own.

**4. Swap a placeholder base path for a per-person one in every response. Dropped.**
It works for the bundles but depends on the router honoring the base path, which it does not in development (1).

**5. What works: the page lives at root paths, and a small script sends everything it asks for back under the prefix.**

- The frame opens `/l/<token>/<path>`. The proxy takes the prefix off and passes the rest to the development server.
- In the page the proxy sends back, root addresses in tags get the prefix, and a script is put first in `<head>` (`LIVE_SHIM` in `server/live-proxy.mjs`). Before the app starts it:
  - changes the address in place to the plain path with the token as a query, `/welcome?__l=<token>`, so the router sees the route it expects. The token stays in the address, so a reload (which Fast Refresh does when it cannot patch a change) asks for `/welcome?__l=<token>`, and the server sends any request carrying a current token to that person's preview. Changing the address back just before the reload was tried and does not work: the browser has already decided what to ask for;
  - keeps the token on every address the router sets later (`history.pushState`, `replaceState`);
  - puts the prefix on everything else the page asks for: `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, the `src` and `href` of scripts, images, media and stylesheets, and `url(…)` in styles and style rules. Anything set some other way is put right by an observer as soon as it is in the page;
  - takes the prefix back off what the hot reload client tells Metro, so Metro is given the address it knows (2).
- The page is a sandbox with no origin, so its requests are cross-origin ones. The proxy answers them (`Access-Control-Allow-Origin: *`, and the preflight). That is safe here because nothing rides along with the request: there is no cookie, and the token in the path is the whole permission.
- Expo's own CORS check reads the `Origin` header as an address and fails on `null` (500, "Invalid URL"). The proxy sends the development server its own address as the origin instead, for requests and for the sockets.

Result, on the real app: the first screen renders with its images and fonts, both sockets connect, nothing asks for a path outside the prefix, moving between screens works, a reload comes back to the same screen, and saving a file changes the page without a reload:

| Edit | Time until the page showed it | Reloaded? |
| --- | --- | --- |
| Words in a screen component (`.tsx`) | 0.44 s | No |
| Words in a strings file (`i18n/locales/en.ts`) | 0.47 s | No |

A browser extension that adds its own script to every frame (a wallet, a password manager) can fail inside the preview, which has no origin, and a development server shows every uncaught error over the app. Errors thrown from an extension's own address are stopped before the app hears of them, so one person's extension does not cover the app with a red screen. The app's own errors show as always.

What it costs to know:

- The token is in the route's query, so a screen that reads every query parameter sees one called `__l`.
- A link inside the app that leaves the router (`window.location = "/x"`) loses the token and shows Servant's "not found". The frame's **Go to** brings it back.
- The first load of a large app takes Metro a while to bundle (about 20 seconds here); later loads are quick.
- That one development server used 2.8 GB of memory once the first screen was bundled, and its `node_modules` 1.3 GB of disk. Hence the limits below.

## Preview of local main

**See the app** on a project's page opens the same panel without a chat: the app's development server running in the project's own checkout on the server (`project.path`), whatever is there now, usually main. Nothing is copied: no worktree, no branch, and dependencies are installed only when the checkout has no `node_modules`. When a commit lands on main there (or anyone edits a file in it), the preview reloads by itself. There is no Merge or Discard. A comment or edits on it open a new agent chat in the project with the message written out, ready to send.

- `GET /v1/projects/<id>/live` says where it is at; `POST /v1/projects/<id>/live/open` starts it and gives a token, the same `/l/<token>/` kind as a chat's. Anyone who can see the project may open it, and a token stops working within half a minute of them losing the project.
- It is keyed `main:<project id>` among the live previews, so it counts toward `livePrototypes.max` and stops after `idleMinutes` like the others.
- The answer carries `branch`, the checkout's current branch, so it is plain when the checkout is not on main.

## Who can reach a live preview

A live preview is the app's source code, running. Unlike an exported preview (`/a/`) it is never public.

- The address carries a token: `/l/<token>/`. The app asks for one over the signed-in, encrypted API (`POST /v1/chats/<id>/live/open`), and the server gives one only to someone who can read the chat and see its project.
- A token is 32 random characters, kept by the server only as a hash, in memory. It stops working 30 minutes after it was last used, 12 hours after it was made, when the development server stops, when the chat is merged or discarded, and within half a minute of the person losing the chat, the project or the device they asked from. The app asks for a new one each time the chat is opened.
- Responses say `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex` and `Cache-Control: no-store`, and `robots.txt` disallows `/l/`.
- A wrong or old token gets the same 404 as any unknown path.

## Isolation

The page is served with a `sandbox` policy: it has no origin, so it cannot read Servant's storage or session or call its API as anyone. Serving it without the sandbox would have made the shim smaller (cookies would work, and so would the app's own storage) and would have put a development build of someone's code on Servant's own origin, where it could read the signed-in person's session. The sandbox is the safer choice and the one taken; a small script that keeps storage in memory is added (`server/preview-bridge.mjs`) so the app still starts.

The development server itself listens on `127.0.0.1` only.

**An app with cookies.** A page with no origin sends no cookies, so an app that signs people in with them can't work in the sandbox by itself. For a project with `"cookies": true`, Servant keeps the app's cookies in its own memory, apart for each person and each preview, and adds them to what it asks the development server. The browser is never given them, Servant's own cookies and headers still never reach the app, and they are gone when Servant restarts. Whoever has the preview's address in the time it works has the sign-in too, as with everything else the preview shows, so use made-up accounts only.

## Limits

- At most `livePrototypes.max` development servers run at once (2 unless set). Starting one more stops the one that has gone longest without use if nobody has it open and its agent is not working; otherwise the new one waits and the chat says so.
- A development server stops after `livePrototypes.idleMinutes` (30) with no request from a preview and no agent turn in its chat. The worktree stays. Opening the chat starts it again.
- Every development server is stopped when the server shuts down.
- Each gets a free port picked by the operating system, one at a time, and bound to `127.0.0.1`.

## Setting a project up

In `projects.json`, a project with a `path` gets a `live` block:

```json
{
  "id": "example-app",
  "path": "~/example-app",
  "workflow": "pr",
  "live": {
    "app": "",
    "install": ["npm", "ci"],
    "command": ["npx", "expo", "start", "--web", "--port", "{port}"],
    "env": { "EXPO_PUBLIC_SAMPLE_DATA": "1" },
    "checks": [
      { "name": "Types", "command": ["npx", "tsc", "--noEmit"] },
      { "name": "Tests", "command": ["npm", "test"] }
    ]
  }
}
```

- `app` is the folder inside the repository that holds the Expo app (`""` for the root, `"app"` for Servant's own).
- `install` and `command` run in that folder. `{port}` is replaced with the port the server picked. Both have the defaults shown.
- `env` is added to the development server's environment. Use it to make the app run on sample data: a live preview must never sign in to real accounts. The server also sets `EXPO_NO_TELEMETRY=1`, `EXPO_NO_DOTENV=1` (a `.env` on the server is not read) and `BROWSER=none`, passes none of its own `SERVANT_` variables, and removes `CI`: with `CI` set, Expo does not watch files and nothing would update.
- `"frame": "desktop"` is for an app made for a wide screen, such as a website: its preview opens filling the panel (up to 1,440 wide) instead of held to a phone's outline. Without it the app opens at phone size. Either way **Full width** / **Phone size** in the preview's ••• menu switches, so a responsive app can be looked at both ways; the choice lasts until the panel is closed.
- `"cookies": true` is for an app that answers with whole pages and signs people in with cookies, such as a Rails one. See [Isolation](#isolation). Without it the app's cookies are dropped.
- `checks` run, in order, before a merge to main. Each has a `command` and an optional `name` and `cwd` (a folder inside the repository; the app's folder unless set).

The server's own settings, in `config.json`, all optional:

```json
"livePrototypes": { "max": 2, "idleMinutes": 30, "root": "~/wt" }
```

`root` is where worktrees go: `<root>/live-<short>`, on the branch `live/<short>`, where `<short>` is ten characters made from the chat's id.

A server run behind the supervisor (`server/supervisor.mjs`) needs nothing more: it passes a preview's sockets to the release that is running. Behind the optional relay a live preview does not work, since the relay carries the encrypted API only.

## Starting one

`POST /v1/chats` with `{ "projectId", "mode": "live" }`. It is for someone on the full agent (the software engineer tier) who can **write** in the project: it makes a checkout and runs the project's code on the server's computer. Anyone else is told why not, and nothing is made.

The chat is saved at once with where its worktree and branch will be, and the work starts behind it: fetch the default branch, `git worktree add` from `origin/<default branch>`, the install, then the development server. Only the repository's `.git` is written to; the project's own checkout, and whatever is uncommitted in it, is not touched. A first message sent before the worktree exists waits for it (up to three minutes).

A repository with no origin works too: the worktree starts from its own `main` (or `master`), and Merge commits onto that branch locally. If a checkout has that branch open, Merge moves it forward, and only when its uncommitted changes are not in the same files; a workflow of pull requests needs an origin.

## What the agent is told

Every turn of a live prototype starts with this, in place of the project's usual "where to work" and workflow lines (the rules, notes and files follow as always):

- it works in the chat's worktree and nowhere else, and follows its AGENTS.md;
- the app is already running from there and the person sees it beside the chat; it must not start or stop a development server or open a browser, and says what changed and which screen to look at;
- it does not commit, push, switch branches or open a pull request: the person presses Merge, and Servant runs the checks and lands the work;
- the preview runs on sample data.

The reply's commands start in the worktree (the app's folder in it), not in the agent's usual folder. If the worktree is missing the turn fails and says so; it never falls back to another folder. With the built-in entitlements checked, the agent's commands are asked about as in any other chat.

## In the app

**Prototype the app** is in the message box that starts a chat, on a new chat's page and on a project's, for a project with a `live` block, for someone who can write in it. It opens a chat with a panel beside the conversation (`components/LivePreview.tsx`):

- While the app starts the panel says so, and that you can keep writing. When no more can run at once it says so and keeps trying. An app that would not start shows what it printed, with **Start again** and **Ask the agent to fix it**, which sends that as a message in this chat.
- Then it shows the app as a true phone, 390 by 844. It is drawn smaller to fit, never under 80%, and made shorter only after that. What a comment points at is always in the app's own window, whatever size it is drawn.
- One toolbar is above it: **Comment**, **Edit**, •••, and **Merge** or **Open pull request**. With neither Comment nor Edit on, you are using the app; Esc stops either. A line over the app says what clicking does, then fades. ••• has **Reload**, **Go to a screen** (by its path), **Full width** or **Phone size**, and **Discard changes**. A comment, or edits made on the screen, are sent as a message in this chat: the agent is told which screen and what was pointed at, never the preview's address.
- On a phone, and in any window too narrow for both, the chat and the app are two tabs, **Chat** and **Preview**. The app stays loaded while the chat is showing.
- A development server that stopped for lack of use says after how long, with this server's own number, and shows **Start again**. An open panel does not restart it by itself, so a chat left open overnight does not hold one of the places. One that stopped because Servant itself was restarted does come back by itself in a panel that is open.
- Someone who can only read the chat can use the app; Comment and Edit are for the people who can write in it. Someone who can't see the project is told so in the app's place.

The frame and its three modes are in `components/AppFrame.tsx`. On iOS and Android the panel is a web view pointed at the same address.

`node scripts/live-prototyping-e2e.mjs` walks all of it in a browser against a stand-in app and a stand-in agent, and saves screenshots.

## Merge

**Merge** is at the end of the toolbar over the app, and **Discard changes** in its ••• menu. Both ask first. Neither runs while the agent is still working in the chat.

What Merge does follows the project's `workflow`:

| Workflow | Button | What happens | Who |
| --- | --- | --- | --- |
| `main` | **Merge** | Everything changed in the chat becomes one commit on top of the default branch as `origin` has it now. The project's `checks` run in order. If they all pass, the commit is pushed to the default branch | **merge** access to the project, or an owner |
| `pr` | **Open pull request** | The same one commit, pushed as the chat's branch (`live/<short>`), and `gh pr create` opens a pull request for it. Nothing is merged, and the checks are the pull request's to run | **write** access to the project |

Anyone who can read the chat and has that access can press it, so someone who can write but not merge can prototype and a colleague who can merge can land it. For anyone else, and while nothing has changed yet, the button is off, and pressing or pointing at it says why.

- The commit's title is the chat's title; its author is the person who pressed Merge (their verified email if they have one). Whatever the agent committed along the way is folded into it. A pull request's description says only who prototyped it: nothing from the conversation is sent to GitHub.
- Merge answers at once and runs behind the chat. The panel says which step it is on; the result is written in the chat: the commit and the checks that passed, or the pull request's address.
- When it does not finish, nothing is pushed, the app is still running, and the chat says why with the end of what the check printed. The agent is told the same at its next turn, so "fix what the check found" is enough. Then press Merge again.
- When the default branch has changed in the same places, Merge says so and leaves the work as it was. Ask the agent to bring the default branch in and settle the differences; the next Merge lands one commit on top of it.
- After a merge the development server is stopped, the worktree removed and the local branch deleted. The chat stays, as an ordinary project chat.
- Where the agent is a user of its own ([aws.md](aws.md#one-agent-for-the-team)), the clone, the install, the development server and the merge run as that user, in its folder. `livePrototypes.marks` is where Servant keeps its own notes of what is ready.
- `gh` is the server's own (`livePrototypes.gh` names another), signed in as whoever the server is signed in as: pull requests are opened by that account.

**Discard** throws the chat's changes away: the development server stops, and the worktree and the branch are removed. It is for the person whose chat it is, and the project's owners. On a server that keeps records (`recordsPreservation`), Discard does not destroy the work: it is committed to the chat's branch, which stays, and the chat says so.

## Deleting the chat

Deleting a live prototype's chat stops its development server and removes the worktree. Whatever was changed there and not committed is committed to the chat's branch first, and the branch stays, so deleting a chat never throws code away. **Discard** is how to do that on purpose.

## API

Signed in, under the encrypted `/v1/` API, for anyone who can read the chat and see its project:

| Request | What |
| --- | --- |
| `POST /v1/chats` `{ "projectId", "mode": "live" }` | Start one (write access to the project). The chat comes back with `mode: "live"` and `live: { status, branch }`. |
| `GET /v1/chats/<id>/live` | `{ live: { state, branch, workflow, projectName, viewers, canMerge, canDiscard, mergeNeeds?, changed?, error?, stoppedFor?, idleMinutes? } }`. `changed` is whether there is anything to merge, left out when it can't be told. `idleMinutes` comes with `stoppedFor: "idle"`. `state` is `preparing`, `installing`, `starting`, `running`, `waiting` (no room), `stopped`, `failed`, `merging`, or `merged` / `discarded` once the chat is finished with. |
| `POST /v1/chats/<id>/live/open` | The chat is on screen: start the development server if it is not running. Once it runs, the answer also has `path` (`/l/<token>/`), `url` and `expiresAt` for this person's frame. The app asks again every few seconds until it does. |
| `POST /v1/chats/<id>/live/merge` | Land the work. `202` with `state: "merging"` and `step`; ask `GET …/live` until it is `merged` (with `result: { kind: "main" or "pr", sha, url?, branch, by, at }`) or back to where it was with `failed: { step, error, output? }`. `403` without the access, `409` while the agent works or once it has ended. |
| `POST /v1/chats/<id>/live/discard` | Throw the work away. `200` with `state: "discarded"`. |

Plain HTTPS, by token:

| Request | What |
| --- | --- |
| `GET`, `HEAD`, `POST`, `OPTIONS` `/l/<token>/<path>` | The development server's `<path>`. WebSocket upgrades too. |
| `GET /<path>?__l=<token>` | The page at `<path>`, for the frame's own address and its reloads. |

`projects.json` → `GET /v1/projects` gives each project `live: true` when it has a `live` block and a `path`, which is when the app offers **Prototype the app**.
