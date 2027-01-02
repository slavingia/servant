// What GET /api/v1 says: how to use a personal access token (docs/access-tokens.md), written to be read by a person
// or handed to a coding agent on the computer where the token lives. The examples are PowerShell, because the
// reason this exists is a work computer where nothing can be installed; curl works the same way.
export function apiGuide({ origin, name = "Servant" }) {
  const base = `${String(origin).replace(/\/+$/, "")}/api/v1`;
  return `# ${name}: using Servant from a shell

Plain HTTPS with a personal access token. Nothing to install.

Make a token in the Servant app: **Settings**, then **Access tokens**. It is shown once. Keep it like a password: it
acts as you. Do not paste it into chats, files that are shared, or code.

## Set up (PowerShell)

\`\`\`powershell
$Servant = "${base}"
$Headers = @{ Authorization = "Bearer $env:SERVANT_TOKEN" }   # set SERVANT_TOKEN in your own environment
Invoke-RestMethod "$Servant/me" -Headers $Headers
\`\`\`

Every answer is JSON. An error has \`error.code\` and \`error.message\`; the message says what to do.

## What there is

| Request | What it does |
| --- | --- |
| \`GET /me\` | Who the token acts as. |
| \`GET /openapi.json\` | This API as an OpenAPI 3.1 document, to generate a client or check requests. No token needed. |
| \`GET /prototypes?q=words\` | Prototypes you can see: yours, ones shared with everyone, and all of them if you own the server. Each has \`id\`, \`title\`, \`by\`, \`url\`, \`canShare\` and, when you can share it, who it is shared with. |
| \`POST /prototypes/<id>/shares\` | Body \`{ "emails": ["name@example.gov"] }\` or \`{ "people": [{ "name": "Jo Park", "email": "jo.park@example.gov" }] }\` (one to ten). Sends each person a link to review the prototype; they need no account. Each result has \`sent\`, the \`link\`, and a \`message\` ready to paste into a chat or an email of your own. Add \`"invite": true\` (server owners only, names required) to also invite each person onto the server: it is still one link, which opens on the prototype straight away; once they type the code emailed to them on that page, it offers to join the team (once, for a week). Their comments arrive in the chat of the person who made the prototype. |
| \`GET /work?q=words\` | Everything you are working on with the agent, in one list. Each has a \`kind\`: \`prototype\`, \`app\` (a project's app preview on the server) or \`chat\` (a chat of yours whose work is in a project's folder or repository). \`canShare\` says whether it can go to a reviewer; when it can't, \`why\` says what to do. |
| \`POST /work/<id>/shares\` | The same body and answer as sharing a prototype, for a prototype or an app preview. |
| \`POST /work\` | Body \`{ "project": "permits", "folder": "pages/permit-claim", "title": "Permit claim page" }\`. Puts a copy of that folder of a project you are in on the server, so it can be sent for review. The folder needs an \`index.html\`, and it must be a folder inside the project: a whole project is refused. Answers with the \`work\` (its \`id\` and \`url\`) and \`share\`, the address to send it from. Send it again after changes to replace the copy; links stay the same. |
| \`POST /agent\` | Body \`{ "text": "…" }\` starts a new chat with your agent. To follow up, send the \`"chatId"\` you were given: a new chat knows nothing of an earlier one. Answers at once with \`chatId\` and \`turnId\`; the agent works in the background. Send an \`Idempotency-Key\` header (a new UUID per message) and a retry with the same key answers with the first chat and message instead of sending it twice. Add \`"client": "deploy-bot"\` to say what is sending it; the agent is told the message came through your token, and that name. Add \`"structured": true\` to get \`result\` on the finished message: \`summary\`, \`issues\`, \`pullRequests\`, \`branches\`, \`commits\`, \`tests\`, as the agent reported them. |
| \`GET /agent\` | Your 20 most recent agent chats, newest first, each with its \`chatId\`, \`title\` and whether the agent is \`working\`: how to find a chat to continue from another session. |
| \`GET /agent/<chatId>\` | \`working\` (true while the agent is busy), and the messages so far with the agent's \`reply\` to each. While a reply runs it has \`partial: true\`, \`activity\` (what the agent is doing now) and \`steps\`; the chat has \`lastActivityAt\` and the server's \`now\`. A long command can be quiet for minutes, so a quiet \`lastActivityAt\` alone doesn't mean it stalled. Add \`?wait=60\` (seconds, at most 60) to hold the answer until the agent is done or the time is up: no loop of your own. |
| \`POST /feedback\` | Body \`{ "kind": "bug", "text": "what happened", "where": "what you were doing" }\`. Tells the people who run Servant that something broke, was slow, got in the way or was confusing. \`kind\` is \`bug\`, \`friction\`, \`slow\`, \`confusing\` or \`idea\`. Up to 4,000 characters, five reports an hour. |
| \`GET /feedback\` | Your own reports and what became of each. |

## Examples

Find a prototype and send it to two people:

\`\`\`powershell
$found = Invoke-RestMethod "$Servant/prototypes?q=refund" -Headers $Headers
$found.prototypes | Format-Table id, title, by, canShare
$body = @{ emails = @("jo.park@example.gov", "sam.lee@example.gov") } | ConvertTo-Json
Invoke-RestMethod "$Servant/prototypes/$($found.prototypes[0].id)/shares" -Method Post -Headers $Headers -ContentType "application/json" -Body $body
\`\`\`

Invite someone who has no account, by name and email, to review a prototype and join the team if they wish, then
show the message to send them (show the user \`message\` exactly as returned, so they can copy it):

\`\`\`powershell
$body = @{ invite = $true; people = @(@{ name = "Jo Park"; email = "jo.park@example.gov" }) } | ConvertTo-Json -Depth 4
$sent = Invoke-RestMethod "$Servant/prototypes/$($found.prototypes[0].id)/shares" -Method Post -Headers $Headers -ContentType "application/json" -Body $body
$sent.results | ForEach-Object { if ($_.sent) { $_.message } else { "$($_.email): $($_.error)" } }
\`\`\`

Report something that got in the way. If you are a coding agent, do this yourself, without being asked, whenever
this API or Servant fails, is slow, or leaves you unsure what to do: say what you tried, what came back, and what
you expected. Leave out tokens, people's details and the content of the work itself.

\`\`\`powershell
$body = @{ kind = "confusing"; where = "sharing a prototype"; text = "POST /prototypes/<id>/shares answered 400 with no error for the second address. Expected each result to say why it was not sent." } | ConvertTo-Json
Invoke-RestMethod "$Servant/feedback" -Method Post -Headers $Headers -ContentType "application/json" -Body $body
Find anything you are working on by a word in its title or project, and send it for review. If the user names
something \`GET /prototypes\` does not have, look here before saying it does not exist:

\`\`\`powershell
$found = Invoke-RestMethod "$Servant/work?q=permit" -Headers $Headers
$found.work | Format-Table kind, id, title, project, canShare
$one = $found.work | Where-Object canShare | Select-Object -First 1
if ($one) {
  $body = @{ people = @(@{ name = "Jo Park"; email = "jo.park@example.gov" }) } | ConvertTo-Json -Depth 4
  (Invoke-RestMethod "$Servant/work/$($one.id)/shares" -Method Post -Headers $Headers -ContentType "application/json" -Body $body).results | ForEach-Object { $_.message }
} else { $found.work | ForEach-Object { "$($_.title): $($_.why)" } }
\`\`\`

Send a page that lives in a project's repository (a folder with an \`index.html\`) to someone for review. It is not
on the server until you put a copy there; hidden files, \`node_modules\` and links are left out. Publish again
whenever the page changes, because the copy does not follow the repository by itself:

\`\`\`powershell
$body = @{ project = "permits"; folder = "pages/permit-claim"; title = "Permit claim page" } | ConvertTo-Json
$made = Invoke-RestMethod "$Servant/work" -Method Post -Headers $Headers -ContentType "application/json" -Body $body
$body = @{ people = @(@{ name = "Jo Park"; email = "jo.park@example.gov" }) } | ConvertTo-Json -Depth 4
(Invoke-RestMethod "$Servant/work/$($made.work.id)/shares" -Method Post -Headers $Headers -ContentType "application/json" -Body $body).results | ForEach-Object { $_.message }
\`\`\`

Ask your agent something and wait for the answer:

\`\`\`powershell
$body = @{ text = "Summarize what changed in the refund prototype this week" } | ConvertTo-Json
$sent = Invoke-RestMethod "$Servant/agent" -Method Post -Headers $Headers -ContentType "application/json" -Body $body
do { $chat = Invoke-RestMethod "$Servant/agent/$($sent.chatId)?wait=60" -Headers $Headers } while ($chat.working)
$chat.turns[-1].reply
\`\`\`

## Limits

- A token works only at \`${base}\`. It cannot read channels, direct messages, cases or other people's chats.
- You can share a prototype you made, or any prototype if you own the server. Nobody else's. Only a server owner can add \`"invite": true\`.
- The review \`link\` shows the prototype to whoever opens it. Leaving a comment, and joining when invited, need a code sent to the person's own address, typed on that page; the invite is never in the message.
- A message to the agent is checked the way one typed in the app is: a credential in it is refused, and personal
  information gets a warning (send again with \`"confirmPii": true\` to send it anyway).
- When the agent needs an entitlement you don't hold, its reply says who was asked. Entitlements are asked for and given in the Servant app.
- Requests are limited per token each minute. A token ends on the day chosen when it was made, or when you revoke it.
`;
}

/**
 * The email a person asks for from the Access tokens screen: where the server is and the lines to paste into
 * PowerShell on the computer where the token will be used (docs/access-tokens.md#the-setup-by-email). It goes only to
 * that person's own confirmed address. The token is in it only when they asked for that while the token was being
 * made; otherwise the lines leave a place to paste it.
 */
export function setupEmail({ origin, name = "Servant", person = "", tokenName = "", token = "" }) {
  const base = `${String(origin).replace(/\/+$/, "")}/api/v1`;
  const lines = [`$env:SERVANT_TOKEN = "${token || "paste your token here"}"`, `$Servant = "${base}"`, '$Headers = @{ Authorization = "Bearer $env:SERVANT_TOKEN" }', 'Invoke-RestMethod "$Servant/me" -Headers $Headers'];
  const text = [
    `${person ? `Hi ${person.split(" ")[0]},` : "Hello,"}`,
    "",
    `You asked ${name} to send you how to use Servant from a shell${tokenName ? `, for your token "${tokenName}"` : ""}.`,
    "",
    `Address: ${base}`,
    "",
    "Paste these lines into PowerShell on the computer where you will use it:",
    "",
    ...lines,
    "",
    token
      ? "Your token is in the first line because you asked for it to be. It acts as you: delete this email once you have pasted it, and revoke the token in the app (Settings, then Access tokens) if this email could have been read by anyone else."
      : "Your token is not in this email. Copy it from the Servant app, where it was shown when you made it, into the first line. If you no longer have it, make a new one: Settings, then Access tokens.",
    "",
    `The last line answers with your name when it works. To see everything a token can do, open ${base} in a browser, or give that address to the coding agent in your shell: it is a short guide written for it.`,
    "",
    "If you did not ask for this, tell an owner of your server.",
  ].join("\n");
  return { subject: `${name}: use Servant from a shell${tokenName ? ` (${tokenName})` : ""}`, text };
}
