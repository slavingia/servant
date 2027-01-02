# App preview

A project's app, running in the browser inside Servant, so the team can change it right on the screen instead of marking up screenshots.

Open a project and choose **See the app**. (A project that also runs its app live shows that instead; the exported one is at `/app-preview?id=<id>`.) The app opens at phone size (or tablet size on a wide screen) with sample data. Three modes sit above it:

| Mode | What clicking does |
| --- | --- |
| **Use** | The app works as normal. Right-click anything (or press and hold on a phone) to comment on it |
| **Comment** | Any click opens a comment box at that spot |
| **Edit** | Click words to change them in place. A small bar above them makes them bigger or smaller, adds or removes space, and changes their color |

- **A comment** becomes an ask for the agent: a new agent chat in the project, with the comment, the page, the words under the pointer (a button's label, a heading), where it was and a link to the same page in the preview. The message waits in the box so you can read or change it, then send it.
- **Edits** collect in a tray under the preview ("2 changes"). **Send to the agent** writes each one out the same way ("Words (button): "Make a payment" → "Pay now"", "text size 16px → 18px") with an optional note. **Discard** puts the screen back.

The agent is asked to find the screen in the code, make the change (words in the translation files, sizes and colors from the app's design system) and reply with before and after screenshots of the same screen.

**Go to** opens any page of the app by its path, such as `/refund-status` or a sample-account link like `/notices?persona=sample`.

An app preview is an export: it shows what was on main when it was built. To change the app and watch it change, start a **Prototype the app** chat instead ([live-prototyping.md](live-prototyping.md)): the same frame, running the app's development server from a checkout of the chat's own.

## Sharing it with someone outside the server

**Share with a reviewer**, above the preview, sends the app to a business owner or subject matter expert who has no account, the same way a prototype is shared ([prototype-reviews.md](prototype-reviews.md)): they get a link by email, confirm a code sent to that address, and use the app in their browser with its sample data. Right-clicking anything (press and hold on a phone) leaves a comment there.

- The project's **outside reviewers** (About, [prototype-reviews.md](prototype-reviews.md#outside-reviewers)) are offered with one press; any other allowed work address can be typed.
- Anyone who can see the project can share its preview. Each person sees and ends their own shares, and their reviewers' comments come back to them.
- An app preview has no chat of its own, so each comment **comes back to this screen**, for the person who shared it: "1 comment from a reviewer" above the preview, with who said it, which screen and the words under the pointer, and an alert. They decide what to do with it. **Ask the agent** opens a new agent chat in the project with the comment quoted in the message box, to be read and changed before it is sent, the way your own comment on the preview does. **Set aside** is for one dealt with some other way. Either way it leaves the list and stays on record in the share sheet. Nothing is filed as a to-do, and nothing goes to the agent by itself.
- A reviewer can comment but not edit: they get the commenting script a shared prototype gets, not the bridge with its Edit mode.
- The link stops working when the share is ended, when the person who shared it can no longer see the project, or when the project has no preview on the server.

What to know before sharing:

- The preview's own address (`/a/<project id>/`) was already public to anyone who has it. The review page keeps that address out of sight until the code is confirmed, but a reviewer who has confirmed can copy it. Share only builds with sample data, as above.
- An app moves between screens without loading a new page, so a comment is filed under the screen's path at that moment ("notices/2024"; the first screen is "First screen"). Comments are listed beside the app; unlike a prototype, no numbered pins are drawn on it, because an app scrolls inside itself and a spot on the page would drift.
- Walked through in a browser with a one-page stand-in for an app, not a full Expo export.

## Putting an app on the server

The server serves `<data>/app-previews/<project id>/` at `/a/<project id>/`. Export the app for the web with that base path:

```sh
scripts/app-preview-export.sh <project id> <path to the app checkout> [export command]
```

The default export command is `npx expo export --platform web --output-dir dist`. The app must take its base path from `EXPO_BASE_URL` (Expo's `experiments.baseUrl`); an app with its own export script can be given that script instead. The new export replaces the old one in one step. Re-run it whenever main changes; the project page shows which commit the preview was built from.

## What it can and can't reach

- Preview pages are served sandboxed with no access to this server's origin, the same as prototypes ([prototype-reviews.md](prototype-reviews.md)). The app can't call Servant's API or read anyone's session.
- A sandboxed page has no storage, so a small script gives it in-memory storage and cookies for the visit. Nothing persists.
- A second script, the bridge, reports clicks, comments and edits to the Servant screen around it by `postMessage`. It never calls a server. Asks go through the person's own signed-in agent chat.
- `/a/<project id>/` is public to anyone who has the address, like a prototype link, and is never listed (`robots.txt` disallows `/a/`). Only export builds that use sample data. Never put a build that signs in to real accounts on the server.
