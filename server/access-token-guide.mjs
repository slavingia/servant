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
| \`POST /agent\` | Body \`{ "text": "…" }\` starts a new chat with your agent. To follow up, send the \`"chatId"\` you were given: a new chat knows nothing of an earlier one. Answers at once with \`chatId\` and \`turnId\`; the agent works in the background. Send an \`Idempotency-Key\` header (a new UUID per message) and a retry with the same key answers with the first chat and message instead of sending it twice. Add \`"client": "deploy-bot"\` to say what is sending it; the agent is told the message came through your token, and that name. Add \`"structured": true\` to get \`result\` on the finished message: \`summary\`, \`issues\`, \`pullRequests\`, \`branches\`, \`commits\`, \`tests\`, as the agent reported them. |
| \`GET /agent\` | Your 20 most recent agent chats, newest first, each with its \`chatId\`, \`title\` and whether the agent is \`working\`: how to find a chat to continue from another session. |
| \`GET /agent/<chatId>\` | \`working\` (true while the agent is busy), and the messages so far with the agent's \`reply\` to each. While a reply runs it has \`partial: true\`, \`activity\` (what the agent is doing now) and \`steps\`; the chat has \`lastActivityAt\` and the server's \`now\`. A long command can be quiet for minutes, so a quiet \`lastActivityAt\` alone doesn't mean it stalled. Add \`?wait=60\` (seconds, at most 60) to hold the answer until the agent is done or the time is up: no loop of your own. |

## Examples

Ask your agent something and wait for the answer:

\`\`\`powershell
$body = @{ text = "Summarize what changed in the refund tracker this week" } | ConvertTo-Json
$sent = Invoke-RestMethod "$Servant/agent" -Method Post -Headers $Headers -ContentType "application/json" -Body $body
do { $chat = Invoke-RestMethod "$Servant/agent/$($sent.chatId)?wait=60" -Headers $Headers } while ($chat.working)
$chat.turns[-1].reply
\`\`\`

## Limits

- A token works only at \`${base}\`. It cannot read other people's chats, and it cannot change settings.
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
