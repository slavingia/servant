// Personal access tokens over the real server: made in the app (encrypted API), used over plain HTTP at /api/v1/
// to talk to your own agent. A stand-in agent answers every message.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { testFetch } from "./encrypted-test-client.mjs";
import { fakeMote } from "./fake-mote-control.mjs";

for (const key of Object.keys(process.env)) if (/^(SERVANT_|HERMES_)/.test(key) || key === "API_SERVER_KEY") delete process.env[key];
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "servant-tokens-http-"));
process.env.SERVANT_DATA_DIR = directory;
process.env.SERVANT_PORT = "0";
process.env.SERVANT_HOST = "127.0.0.1";
process.env.SERVANT_PUSH_CONFIG = path.join(directory, "push.json");
fs.writeFileSync(process.env.SERVANT_PUSH_CONFIG, "{}");
const mail = [];
globalThis.__servantEmailSend = async message => { mail.push(message); };

// The stand-in agent answers every message the same way: with the person's own words, less what Servant told it first.
const agent = fakeMote(directory, { script: `export default ({ text }) => "You said: " + (text.startsWith("(From Servant") ? text.slice(text.lastIndexOf(")\\n\\n") + 3) : text);\n` });
Object.assign(process.env, agent.env);

const people = { ana: { name: "Ana Ruiz", role: "owner" }, pat: { name: "Pat Tester", role: "member" }, sam: { name: "Sam Lee", role: "member" } };
const config = { name: "Example team", agentName: "Agent", publicUrl: "https://team.example.gov", discovery: "off", emailVerification: { enabled: false, domains: ["example.gov"] } };
const saveConfig = () => fs.writeFileSync(path.join(directory, "config.json"), JSON.stringify(config));
let server, base, mod;
before(async () => {
  saveConfig();
  mod = await import("./server.mjs"); server = await mod.startServer(); base = `http://127.0.0.1:${server.address().port}`;
  mod.mutateStateForTest(state => {
    for (const [key, p] of Object.entries(people)) {
      p.id = `usr_${key}`; p.device = crypto.randomBytes(32).toString("base64url");
      state.users[p.id] = { id: p.id, name: p.name, role: p.role, createdAt: Date.now(), agentTier: 2 };
      state.devices[crypto.createHash("sha256").update(p.device).digest("hex")] = { id: `dev_${key}`, userId: p.id, label: "Phone", createdAt: Date.now(), lastSeenAt: Date.now() };
    }
    const chat = (id, userId, extra) => { state.chats[id] = { id, userId, title: "Refund tracker", role: "member", hermesSessionId: `servant_${userId}_${id}`, createdAt: Date.now(), updatedAt: Date.now(), startedAt: Date.now(), ...extra }; };
    chat("cht_plain", people.pat.id, { title: "Notes" });
  });
});
after(async () => { await server?.shutdown(); delete globalThis.__servantEmailSend; fs.rmSync(directory, { recursive: true, force: true }); });

// The app: the encrypted API, signed with a device.
async function app(who, method, route, body) {
  const response = await testFetch(directory, `${base}/v1/${route}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${people[who].device}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, body: await response.json() };
}
// A shell: plain HTTP with a token, the way PowerShell or curl would send it.
async function shell(token, method, route, body) {
  const response = await fetch(`${base}/api/v1${route}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await response.text();
  let json = null; try { json = JSON.parse(text); } catch { /* the guide is text */ }
  return { status: response.status, json, text, headers: response.headers };
}

test("until an owner turns it on there is no door at all, and no token can be made", async () => {
  assert.deepEqual([(await shell(null, "GET", "")).status, (await shell("svt_" + "a".repeat(43), "GET", "/me")).status], [404, 404]);
  const listed = await app("pat", "GET", "tokens");
  assert.deepEqual([listed.status, listed.body.enabled, listed.body.tokens], [200, false, []]);
  assert.deepEqual([(await app("pat", "POST", "tokens", { name: "Work laptop" })).status, (await app("pat", "POST", "tokens", { name: "Work laptop" })).body.error.code], [404, "feature_off"]);
  config.accessTokens = { enabled: true, requestsPerMinute: 120 }; saveConfig();
  const guide = await shell(null, "GET", "");
  assert.equal(guide.status, 200);
  assert.match(guide.headers.get("content-type"), /^text\/markdown/);
  assert.match(guide.text, /\$Servant = "https:\/\/team\.example\.gov\/api\/v1"/);
  assert.doesNotMatch(guide.text, /Pat Tester|Ana Ruiz|usr_/, "the guide names nobody on the server");
});

test("a token is made in the app, shown once, and is good only at /api/v1/", async () => {
  assert.equal((await app("pat", "POST", "tokens", { name: "" })).status, 400);
  const made = await app("pat", "POST", "tokens", { name: "Work laptop", days: 30 });
  assert.equal(made.status, 201);
  people.pat.token = made.body.token;
  assert.match(people.pat.token, /^svt_[A-Za-z0-9_-]{43}$/);
  const listed = await app("pat", "GET", "tokens");
  assert.deepEqual(listed.body.tokens.map(t => [t.name, t.state]), [["Work laptop", "active"]]);
  assert.equal(JSON.stringify(listed.body).includes(people.pat.token), false, "never shown again");
  assert.equal(listed.body.address, "https://team.example.gov/api/v1");
  assert.deepEqual((await app("sam", "GET", "tokens")).body.tokens, [], "each person sees only their own");

  assert.deepEqual((await shell(people.pat.token, "GET", "/me")).json, { name: "Pat Tester", role: "member", server: "Example team" });
  // Each credential opens only its own door.
  for (const wrong of [null, "nope", people.pat.device, "svt_" + "a".repeat(43)]) assert.deepEqual([(await shell(wrong, "GET", "/me")).status, (await shell(wrong, "GET", "/me")).json.error.code], [401, "unauthorized"]);
  const plain = await fetch(`${base}/v1/me`, { headers: { Authorization: `Bearer ${people.pat.token}` } });
  assert.equal(plain.status, 426, "the app's API still refuses anything unencrypted");
  const sealed = await testFetch(directory, `${base}/v1/me`, { headers: { Authorization: `Bearer ${people.pat.token}` } });
  assert.equal(sealed.status, 401, "and a token is not a device, even over the encrypted API");
  // What a token can't reach simply isn't there.
  for (const route of ["/conversations", "/people", "/todos", "/tokens", "/wiki"]) assert.equal((await shell(people.pat.token, "GET", route)).status, 404);
});

test("the addresses for prototypes, review links and published folders are gone", async () => {
  people.sam.token = (await app("sam", "POST", "tokens", { name: "Script" })).body.token;
  people.ana.token = (await app("ana", "POST", "tokens", { name: "Work laptop" })).body.token;
  for (const [method, route] of [["GET", "/prototypes"], ["POST", "/prototypes/cht_plain/shares"], ["GET", "/work"], ["POST", "/work"], ["POST", "/work/cht_plain/shares"]]) {
    const answer = await shell(people.ana.token, method, route, method === "POST" ? { emails: ["jo.park@example.gov"] } : undefined);
    assert.equal(answer.status, 404, `${method} ${route}`);
    assert.ok(answer.json.error.message, "and it says so in words");
  }
  const guide = (await shell(null, "GET", "")).text + (await shell(null, "GET", "/openapi.json")).text;
  assert.doesNotMatch(guide, /\/prototypes|\/work|prototype/i);
});

test("a message to your own agent, and its answer read back", async () => {
  assert.equal((await shell(people.pat.token, "POST", "/agent", { text: " " })).status, 400);
  assert.equal((await shell(people.pat.token, "POST", "/agent", ["text"])).status, 400);
  const sent = await shell(people.pat.token, "POST", "/agent", { text: "Summarize the refund tracker" });
  assert.equal(sent.status, 202, JSON.stringify(sent.json));
  assert.deepEqual([sent.json.status, sent.json.read, typeof sent.json.turnId], ["queued", `/api/v1/agent/${sent.json.chatId}`, "string"]);
  let chat;
  for (let i = 0; i < 200; i++) { chat = (await shell(people.pat.token, "GET", `/agent/${sent.json.chatId}`)).json; if (!chat.working && chat.turns.at(-1)?.reply) break; await new Promise(r => setTimeout(r, 25)); }
  assert.deepEqual([chat.working, chat.title], [false, "Summarize the refund tracker"]);
  assert.deepEqual(chat.turns.map(t => [t.id, t.text, t.reply]), [[sent.json.turnId, "Summarize the refund tracker", "You said: Summarize the refund tracker"]], "sent as written, with nothing put around it");
  // It is an ordinary private chat of Pat's, there in the app too.
  assert.equal((await app("pat", "GET", `chats/${sent.json.chatId}`)).status, 200);
  assert.equal((await shell(people.sam.token, "GET", `/agent/${sent.json.chatId}`)).status, 404, "not someone else's to read");
  assert.equal((await shell(people.ana.token, "GET", `/agent/${sent.json.chatId}`)).status, 404, "not even the owner's, through a token");
  // The answer says how to follow up, and the chat is in the list a later session reads to find it.
  assert.match(sent.json.followUp, new RegExp(`"chatId": "${sent.json.chatId}"[^]*knows nothing of this one`));
  const listed = (await shell(people.pat.token, "GET", "/agent")).json.chats;  // newest first
  assert.deepEqual(listed.slice(0, 1).map(c => [c.chatId, c.title, c.working, c.read]), [[sent.json.chatId, "Summarize the refund tracker", false, `/api/v1/agent/${sent.json.chatId}`]]);
  assert.deepEqual((await shell(people.sam.token, "GET", "/agent")).json.chats.map(c => c.chatId).includes(sent.json.chatId), false, "only your own");
  // One more message in the same chat.
  const more = await shell(people.pat.token, "POST", "/agent", { text: "Shorter", chatId: sent.json.chatId });
  assert.equal(more.status, 202);
  for (let i = 0; i < 200; i++) { chat = (await shell(people.pat.token, "GET", `/agent/${sent.json.chatId}`)).json; if (!chat.working && chat.turns.length === 2 && chat.turns[1].reply) break; await new Promise(r => setTimeout(r, 25)); }
  assert.deepEqual(chat.turns.map(t => t.reply), ["You said: Summarize the refund tracker", "You said: Shorter"]);
  assert.equal((await shell(people.sam.token, "POST", "/agent", { text: "Hi", chatId: sent.json.chatId })).status, 404);
  // Someone with no agent access is told so, and nothing is started.
  mod.mutateStateForTest(state => { state.users[people.sam.id].agentTier = 0; });
  assert.deepEqual([(await shell(people.sam.token, "POST", "/agent", { text: "Hi" })).status, (await shell(people.sam.token, "POST", "/agent", { text: "Hi" })).json.error.code], [429, "usage_limit"]);
});

test("the setup goes to your own confirmed email when a token is made, and the token is in it only if you ask", async () => {
  const logged = [], keep = { error: console.error, log: console.log, warn: console.warn };
  for (const level of Object.keys(keep)) console[level] = (...args) => { logged.push(args.map(String).join(" ")); };
  try {
    // No confirmed address: the token is still made, and the answer says why nothing was sent and what to do.
    const none = await app("ana", "GET", "tokens");
    assert.deepEqual([none.body.email.to, none.body.email.ready], [null, false]);
    assert.match(none.body.email.why, /no confirmed work email[^]*Copy the lines yourself/);
    mail.length = 0;
    const unsent = await app("ana", "POST", "tokens", { name: "No address", email: { setup: true, token: true } });
    assert.equal(unsent.status, 201);
    assert.deepEqual([unsent.body.emailed.sent, mail.length], [false, 0]);
    assert.equal((await app("ana", "POST", "tokens/email", {})).status, 400);
    // An address typed into the request is not one: only the account's confirmed address is ever written to.
    mod.mutateStateForTest(state => { state.users[people.ana.id].email = "ana.ruiz@example.gov"; state.users[people.ana.id].emailVerifiedAt = Date.now(); state.users[people.sam.id].email = "sam.lee@example.gov"; });
    assert.deepEqual((await app("ana", "GET", "tokens")).body.email, { to: "ana.ruiz@example.gov", ready: true, why: null });
    assert.equal((await app("sam", "GET", "tokens")).body.email.ready, false, "an address that was never confirmed is not sent to");
    // Left as it is offered: the setup, without the token.
    const plain = await app("ana", "POST", "tokens", { name: "Work laptop 2", email: { setup: true, to: "someone.else@example.com" } });
    assert.deepEqual(plain.body.emailed, { sent: true, to: "ana.ruiz@example.gov", withToken: false });
    assert.equal(mail.length, 1);
    assert.deepEqual([mail[0].to, mail[0].subject], ["ana.ruiz@example.gov", "Example team: use Servant from a shell (Work laptop 2)"]);
    assert.match(mail[0].text, /Address: https:\/\/team\.example\.gov\/api\/v1[^]*\$env:SERVANT_TOKEN = "paste your token here"[^]*Invoke-RestMethod "\$Servant\/me"[^]*Your token is not in this email/);
    assert.equal(mail[0].text.includes(plain.body.token), false);
    assert.doesNotMatch(mail[0].text, /svt_/);
    // Asked for: the token is in that one email, to the same address.
    const withToken = await app("ana", "POST", "tokens", { name: "Work laptop 3", email: { setup: true, token: true } });
    assert.deepEqual(withToken.body.emailed, { sent: true, to: "ana.ruiz@example.gov", withToken: true });
    assert.equal(mail[1].to, "ana.ruiz@example.gov");
    assert.ok(mail[1].text.includes(`$env:SERVANT_TOKEN = "${withToken.body.token}"`));
    assert.match(mail[1].text, /delete this email once you have pasted it/);
    // Not asked for at all: no email.
    const quiet = await app("ana", "POST", "tokens", { name: "Quiet", email: { token: true } });
    assert.deepEqual([quiet.body.emailed, mail.length], [undefined, 2]);
    // Again, later: the address and the lines, and never a token, whatever the request carries.
    const again = await app("ana", "POST", "tokens/email", { token: withToken.body.token });
    assert.deepEqual([again.status, again.body.emailed], [200, { sent: true, to: "ana.ruiz@example.gov", withToken: false }]);
    assert.doesNotMatch(mail[2].text, /svt_/);
    assert.equal(mail[2].subject, "Example team: use Servant from a shell");
    // A few an hour: the next ones are refused, and a token made then is still made.
    for (let i = 3; i < 5; i++) assert.equal((await app("ana", "POST", "tokens/email", {})).status, 200);
    const over = await app("ana", "POST", "tokens/email", {});
    assert.deepEqual([over.status, over.body.error.code], [400, "not_sent"]);
    assert.match(over.body.error.message, /enough emails for an hour/);
    const late = await app("ana", "POST", "tokens", { name: "After the limit", email: { setup: true, token: true } });
    assert.deepEqual([late.status, late.body.emailed.sent, mail.length], [201, false, 5]);
    // A mailer that fails: said plainly, and neither the token nor the address reaches a log.
    const send = globalThis.__servantEmailSend;
    globalThis.__servantEmailSend = async message => { throw new Error(`provider said no to ${message.to}: ${message.text}`); };
    const failed = await app("sam", "POST", "tokens", { name: "Fails", email: { setup: true, token: true } });
    mod.mutateStateForTest(state => { state.users[people.sam.id].emailVerifiedAt = Date.now(); });
    const failedToo = await app("sam", "POST", "tokens", { name: "Fails too", email: { setup: true, token: true } });
    globalThis.__servantEmailSend = send;
    assert.deepEqual([failed.body.emailed.sent, failedToo.status, failedToo.body.emailed.sent], [false, 201, false]);
    assert.match(failedToo.body.emailed.error, /could not be sent/);
    // The tokens made here are kept as hashes only, and nothing the server wrote down has one: not a log line, not a file.
    const secrets = [unsent, plain, withToken, quiet, late, failed, failedToo].map(made => made.body.token);
    assert.ok(logged.some(line => line.includes("access token setup email failed")));
    for (const secret of secrets) assert.equal(logged.some(line => line.includes(secret) || line.includes("sam.lee@example.gov")), false, "nothing of it in a log");
    const files = fs.readdirSync(directory, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name));
    for (const file of files) { const bytes = fs.readFileSync(file); for (const secret of secrets) assert.equal(bytes.includes(secret), false, `${path.basename(file)} holds a token`); }
    for (const made of [unsent, plain, withToken, quiet, late]) await app("ana", "DELETE", `tokens/${made.body.record.id}`);
  } finally { Object.assign(console, keep); }
});

test("a token stops when it is revoked, when its person leaves, and when it has used up its minute", async () => {
  const id = (await app("pat", "GET", "tokens")).body.tokens[0].id;
  assert.equal((await app("sam", "DELETE", `tokens/${id}`)).status, 404, "only your own");
  const revoked = await app("pat", "DELETE", `tokens/${id}`);
  assert.deepEqual([revoked.status, revoked.body.tokens.map(t => t.state)], [200, ["revoked"]]);
  assert.equal((await shell(people.pat.token, "GET", "/me")).status, 401);
  assert.equal((await app("pat", "DELETE", `tokens/${id}`)).status, 404);
  // Forty requests a minute on this server: the owner's token runs out and is told to wait.
  let limited = null;
  for (let i = 0; i < 125 && !limited; i++) { const r = await shell(people.ana.token, "GET", "/me"); if (r.status === 429) limited = r; }
  assert.deepEqual([limited.json.error.code, limited.headers.get("retry-after")], ["rate_limited", "60"]);
  // Sam is removed from the server: Sam's token goes with them.
  assert.equal((await shell(people.sam.token, "GET", "/me")).status, 200);
  assert.equal((await app("ana", "DELETE", `people/${people.sam.id}`)).status, 200);
  assert.equal((await shell(people.sam.token, "GET", "/me")).status, 401);
});
