# Code requests

Automation you run as yourself sometimes hits a step that needs a one-time code: "enter the code we texted you". A code request lets that automation ask your phone instead of stopping.

1. The automation is signed in to Servant as you, like the [MCP server](mcp.md) or anything built on its client. It asks for a code, saying what it is for ("Login.gov sign-in") and, optionally, a hint ("Texted to the number ending 0000").
2. Your phone gets a push: **Code needed** / *QA runner is waiting for your Login.gov sign-in code*.
3. You tap it and enter the code in Servant. A complete code sends itself: as many characters as the automation said to expect, or six digits when it said nothing. You can still tap **Send code**, or **Cancel request** if you did not start it. A code the server turns down stays on screen to correct; it is never sent again by itself.
4. The automation picks the code up and continues.

If Servant is already open on a phone, in a browser or on the Mac, you don't need the alert: the **Enter code** screen comes up by itself with the box ready to type in, and the Mac app comes to the front. It also comes up for a request still waiting when you switch back to Servant. Each request comes up once; if you close the screen, the alert still opens it. The open app learns of the request from its live connection, which carries only the request's id; it then fetches the request like the alert does.

From a script:

```sh
CODE=$(SERVANT_CODE_LENGTH=6 node mcp/src/index.ts code "Login.gov sign-in" "Texted to the number ending 0000")
```

From an MCP tool: call `request_code` with `label` (and optionally `hint`, `length` and `timeout_seconds`).

## Filling the code from Messages

The code field is marked as a one-time code, so the keyboard offers a code that just arrived in Messages and one tap fills it in; the screen then sends it by itself. iOS keeps a code back when the text names the website it is for (a last line like `@login.gov #123456`, which Login.gov sends): it offers that code only in that website or its app, never in Servant or any other app.

### With a Shortcuts automation

For those texts, a Shortcuts automation on your iPhone can pass the text to Servant as it arrives:

1. In **Shortcuts**, open **Automation**, tap **+**, and choose **Message**.
2. Under **Message Contains**, type the line that ends the texts, such as `@login.gov`. Choose **Run Immediately**, then **Next**, then **New Blank Automation**.
3. Add **URL Encode** with **Shortcut Input** (the message) as its input.
4. Add **Open URLs**. Type `servant://code?text=`, then insert the **URL Encoded Text** variable after it.
5. Tap **Done**.

If more than one Servant app is on the phone, they all answer to `servant://`, so use the app's own id instead (for example `com.example.servant://code?text=`) to open the one signed in to the server your automation uses.

When the text arrives, Servant opens, finds the code in it, and sends it to the request that is waiting:

- **One request waiting:** the code is sent with no tap, if it is as long as the automation said to expect.
- **Several waiting:** Servant asks which sign-in the code is for.
- **None yet:** Servant waits up to a minute for one, since the text can arrive before the automation asks. If nothing asks, the code is not sent.

The automation runs for every matching text, so Servant also opens for sign-ins you do yourself; with nothing waiting, it sends nothing. Turn the automation off in Shortcuts when you don't need it.

The link never makes a request or reads one; it can only answer a request you already have, and never one made on the same device. Only the code goes to the server, the same way as a code you type. On the phone, the rest of the text is dropped as the link opens, before any screen sees it. When Servant can't tell which number in a text is the code, it sends nothing. `servant://code?code=123456` works too. Any app on the phone can open a Servant link, so the same rules hold for a link you did not expect: it can only answer a request that is waiting, and a request only waits while an automation signed in as you is at its code step.

## What protects the code

- **It never travels in a push.** The alert names the device and what the code is for (a sign-in still named "Hermes on Mac" from before the agent moved onto the server is shown under the server's agent name); the code goes from your phone to the server over the app's encrypted connection, and from the server to the automation the same way.
- **Only you.** A request belongs to the person whose device made it. Nobody else sees it, can answer it, or is alerted.
- **Only the device that asked, and only once.** Other devices of yours can answer but not pick up. The asking device cannot answer its own request. After pickup the code is gone.
- **Memory only.** Codes are never written to disk or logs, and a server restart forgets every request. Answers are never sent back to the phone. The alert itself (device name, what the code is for and when the request expires, never the code) waits in the push queue on disk like any other notification, because a separate worker process sends alerts; an alert for a request that has expired is not sent.
- **Short-lived.** Requests last ten minutes by default and fifteen at most; finished ones are forgotten a minute after they expire. A person can have five waiting at a time.
- Removing a person drops their requests.

Hints are shown on the phone, so keep them to partial values (last digits, a masked address).

## API

All routes need a device token, like the rest of `/v1/`.

| Route | Who | What |
| --- | --- | --- |
| `POST /v1/code-requests` `{ label, hint?, length?, ttlSeconds? }` | the automation | Make a request; your other devices are alerted. `length` (4 to 12) lets the phone send the code once that many characters are in |
| `POST /v1/code-requests/<id>/claim` | the asking device | `{ status: "pending" }`, then `{ status: "answered", code }` once, then the final status |
| `GET /v1/code-requests` | you | Your requests still waiting |
| `GET /v1/code-requests/<id>` | you | One request, without the code |
| `POST /v1/code-requests/<id>/answer` `{ code }` | your other devices | Give the code: 4 to 12 letters or numbers; spaces and dashes are dropped |
| `POST /v1/code-requests/<id>/cancel` | you | Cancel it; an unclaimed answer is dropped |

## How this is tested

`server/code-requests-identity.test.mjs` tries the path the wrong way round against the real API: signed out, with a made-up token, from a device that was signed out, as someone else holding the id, outside the encrypted transport, with another person named in the request, out of order (picking up before the answer, answering twice, answering or cancelling after the end), and by sending a captured answer and pick-up a second time. `code-requests.test.mjs` covers expiry by the clock and the limits; `code-requests-http.test.mjs` and `code-requests-worker.test.mjs` cover the alert.
