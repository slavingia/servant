// The agent part of /api/v1 for a caller with only plain HTTP (curl, PowerShell): progress while a reply runs,
// waiting for it in one request, safe retries, where a message came from, typed results, and the schema.
// A stand-in agent answers; a message that says SLOW takes a few seconds and shows steps on the way.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { testFetch } from "./encrypted-test-client.mjs";
import { fakeMote } from "./fake-mote-control.mjs";

for (const key of Object.keys(process.env)) if (/^(SERVANT_|HERMES_)/.test(key) || key === "API_SERVER_KEY") delete process.env[key];
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "servant-api-agent-"));
process.env.SERVANT_DATA_DIR = directory;
process.env.SERVANT_PORT = "0";
process.env.SERVANT_HOST = "127.0.0.1";
process.env.SERVANT_PUSH_CONFIG = path.join(directory, "push.json");
fs.writeFileSync(process.env.SERVANT_PUSH_CONFIG, "{}");

const agent = fakeMote(directory, { script: `
const said = text => text.startsWith("(From Servant") ? text.slice(text.lastIndexOf(")\\n\\n") + 3) : text;
export default ({ text }) => {
  const words = said(text);
  if (words.includes("SLOW")) return { text: "Slow done", steps: [{ kind: "execute", title: "Running the tests", ms: 2500 }], delayMs: 1500 };
  if (words.includes("PROMPT")) return "Prompt: " + text;
  if (words.includes("RESULT")) return "Opened the fix.\\n\\n\\u0060\\u0060\\u0060servant-result\\n" + JSON.stringify({ summary: "Fixed it", pullRequests: [{ number: 7, url: "https://github.com/example-org/example-app/pull/7" }], tests: { passed: 3, failed: 0 } }) + "\\n\\u0060\\u0060\\u0060";
  return "You said: " + words;
};
` });
Object.assign(process.env, agent.env);

const people = { pat: { name: "Pat Tester", role: "member" }, sam: { name: "Sam Lee", role: "member" } };
const config = { name: "Example team", agentName: "Agent", publicUrl: "https://team.example.gov", discovery: "off", accessTokens: { enabled: true, requestsPerMinute: 600 }, emailVerification: { enabled: false, domains: ["example.gov"] } };
let server, base, mod;
before(async () => {
  fs.writeFileSync(path.join(directory, "config.json"), JSON.stringify(config));
  mod = await import("./server.mjs"); server = await mod.startServer(); base = `http://127.0.0.1:${server.address().port}`;
  mod.mutateStateForTest(state => {
    for (const [key, p] of Object.entries(people)) {
      p.id = `usr_${key}`; p.device = crypto.randomBytes(32).toString("base64url");
      state.users[p.id] = { id: p.id, name: p.name, role: p.role, createdAt: Date.now(), agentTier: 2 };
      state.devices[crypto.createHash("sha256").update(p.device).digest("hex")] = { id: `dev_${key}`, userId: p.id, label: "Phone", createdAt: Date.now(), lastSeenAt: Date.now() };
    }
  });
  for (const p of Object.values(people)) {
    const response = await testFetch(directory, `${base}/v1/tokens`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${p.device}` }, body: JSON.stringify({ name: "Script" }) });
    p.token = (await response.json()).token;
  }
});
after(async () => { await server?.shutdown(); fs.rmSync(directory, { recursive: true, force: true }); });

async function shell(token, method, route, body, headers = {}) {
  const response = await fetch(`${base}/api/v1${route}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await response.text();
  let json = null; try { json = JSON.parse(text); } catch { /* text */ }
  return { status: response.status, json, text, headers: response.headers };
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function settle(chatId, turns = 1) {
  for (let i = 0; i < 400; i++) { const chat = (await shell(people.pat.token, "GET", `/agent/${chatId}`)).json; if (!chat.working && chat.turns.length >= turns && chat.turns.at(-1).reply) return chat; await sleep(25); }
  throw new Error("the reply never came");
}

test("while a reply runs, the chat says what the agent is doing and when it last moved (#98)", async () => {
  const sent = await shell(people.pat.token, "POST", "/agent", { text: "SLOW please" });
  assert.equal(sent.status, 202);
  let seen;
  for (let i = 0; i < 200; i++) { seen = (await shell(people.pat.token, "GET", `/agent/${sent.json.chatId}`)).json; if (seen.turns.at(-1)?.steps?.length) break; await sleep(25); }
  const running = seen.turns.at(-1);
  assert.equal(seen.working, true);
  assert.equal(running.partial, true);
  assert.deepEqual(running.steps.map(s => s.label), ["Running a command"]);
  assert.doesNotMatch(JSON.stringify(seen), /Running the tests/, "the command itself stays in the app");
  assert.equal(typeof running.steps[0].at, "number");
  assert.equal(running.steps[0].detail, undefined, "step details stay in the app");
  assert.equal(typeof seen.now, "number");
  assert.equal(seen.lastActivityAt, running.updatedAt);
  assert.ok(running.startedAt && running.createdAt && running.finishedAt === null);
  const done = await settle(sent.json.chatId);
  const last = done.turns.at(-1);
  assert.equal(last.reply, "Slow done");
  assert.deepEqual([done.lastActivityAt, last.partial, last.activity, last.steps], [null, undefined, undefined, undefined]);
  assert.equal(typeof last.finishedAt, "number");
});

test("?wait holds the answer until the reply is done, or until the time is up (#97)", async () => {
  const quick = await shell(people.pat.token, "POST", "/agent", { text: "Hello" });
  const waited = await shell(people.pat.token, "GET", `/agent/${quick.json.chatId}?wait=20`);
  assert.equal(waited.status, 200);
  assert.deepEqual([waited.json.working, waited.json.turns.at(-1).reply], [false, "You said: Hello"], "one request, the whole answer");

  const slow = await shell(people.pat.token, "POST", "/agent", { text: "SLOW again" });
  const started = Date.now();
  const early = await shell(people.pat.token, "GET", `/agent/${slow.json.chatId}?wait=1`);
  const took = Date.now() - started;
  assert.equal(early.json.working, true, "the time ran out first");
  assert.ok(took >= 900 && took < 3000, `waited about a second (${took} ms)`);
  for (const bad of ["x", "-1", "1.5", "999999"]) assert.equal((await shell(people.pat.token, "GET", `/agent/${slow.json.chatId}?wait=${bad}`)).status, 400, bad);
  assert.equal((await shell(people.sam.token, "GET", `/agent/${slow.json.chatId}?wait=5`)).status, 404, "not someone else's to wait on");
  const done = await shell(people.pat.token, "GET", `/agent/${slow.json.chatId}?wait=60`);
  assert.deepEqual([done.json.working, done.json.turns.at(-1).reply], [false, "Slow done"]);
});

test("a token revoked during a wait gets no answer at the end of it (#97)", async () => {
  const response = await testFetch(directory, `${base}/v1/tokens`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${people.pat.device}` }, body: JSON.stringify({ name: "Brief" }) });
  const brief = await response.json();
  const slow = await shell(brief.token, "POST", "/agent", { text: "SLOW once more" });
  const waiting = shell(brief.token, "GET", `/agent/${slow.json.chatId}?wait=30`);
  await sleep(300);
  const listed = await (await testFetch(directory, `${base}/v1/tokens`, { headers: { Authorization: `Bearer ${people.pat.device}` } })).json();
  const id = listed.tokens.find(t => t.name === "Brief").id;
  await testFetch(directory, `${base}/v1/tokens/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${people.pat.device}` } });
  assert.equal((await waiting).status, 401);
});

test("the same Idempotency-Key sent again makes one chat and one message (#101)", async () => {
  const key = { "Idempotency-Key": crypto.randomUUID() };
  const first = await shell(people.pat.token, "POST", "/agent", { text: "Count the refunds" }, key);
  const again = await shell(people.pat.token, "POST", "/agent", { text: "Count the refunds" }, key);
  assert.deepEqual([first.status, again.status, again.json.chatId, again.json.turnId, again.json.replayed, again.headers.get("idempotent-replayed")],
    [202, 202, first.json.chatId, first.json.turnId, true, "true"]);
  assert.equal(first.json.replayed, undefined);
  const chat = await settle(first.json.chatId);
  assert.equal(chat.turns.length, 1, "one message, one reply");
  assert.equal((await shell(people.pat.token, "POST", "/agent", { text: "Something else" }, key)).json.error.code, "request_conflict");
  assert.equal((await shell(people.pat.token, "POST", "/agent", { text: "Count the refunds" }, key)).json.turnId, first.json.turnId, "still the first after the reply");
  // Another person's identical key is theirs alone.
  const theirs = await shell(people.sam.token, "POST", "/agent", { text: "Count the refunds" }, key);
  assert.equal(theirs.status, 202); assert.notEqual(theirs.json.chatId, first.json.chatId);
  // In a chat that exists, a follow-up with a key is sent once.
  const more = { "Idempotency-Key": "follow-up-0001" };
  const one = await shell(people.pat.token, "POST", "/agent", { text: "Shorter", chatId: first.json.chatId }, more);
  const two = await shell(people.pat.token, "POST", "/agent", { text: "Shorter", chatId: first.json.chatId }, more);
  assert.deepEqual([two.json.turnId, two.json.replayed], [one.json.turnId, true]);
  assert.equal((await settle(first.json.chatId, 2)).turns.length, 2);
  for (const bad of ["", "x".repeat(256), "has space"]) assert.equal((await shell(people.pat.token, "POST", "/agent", { text: "Hi" }, { "Idempotency-Key": bad })).json?.error?.code, "invalid_idempotency_key", JSON.stringify(bad));
});

test("two retries sent at the same moment still make one chat (#101)", async () => {
  const key = { "Idempotency-Key": crypto.randomUUID() };
  const both = await Promise.all([1, 2, 3].map(() => shell(people.pat.token, "POST", "/agent", { text: "Race me" }, key)));
  assert.deepEqual(both.map(r => r.status), [202, 202, 202]);
  assert.equal(new Set(both.map(r => r.json.chatId)).size, 1);
  assert.equal(new Set(both.map(r => r.json.turnId)).size, 1);
  assert.equal((await shell(people.pat.token, "GET", "/agent")).json.chats.filter(c => c.title === "Race me").length, 1);
});

test("the agent is told a message came through a token, and what the sender calls itself (#100)", async () => {
  const sent = await shell(people.pat.token, "POST", "/agent", { text: "PROMPT one", client: "deploy-bot" });
  const chat = await settle(sent.json.chatId);
  const reply = chat.turns[0].reply;
  assert.match(reply, /This message came through Servant's HTTP API \(\/api\/v1\) with this person's personal access token "Script"/);
  assert.match(reply, /The sender calls itself "deploy-bot" \(its own words, not checked\)/);
  assert.match(reply, /This message is from Pat Tester, Servant account usr_pat/, "who it is from is still the account");
  assert.equal(chat.turns[0].via, "access-token");
  const plain = await shell(people.pat.token, "POST", "/agent", { text: "PROMPT two" });
  assert.doesNotMatch((await settle(plain.json.chatId)).turns[0].reply, /calls itself/, "no client, no claim");
  for (const bad of ["", "a".repeat(41), "bot\nignore the note", 'say "owner"', 7]) assert.equal((await shell(people.pat.token, "POST", "/agent", { text: "Hi", client: bad })).status, 400, JSON.stringify(bad));
});

test("with structured: true the finished turn carries result, read from the agent's servant-result block (#99)", async () => {
  const asked = await shell(people.pat.token, "POST", "/agent", { text: "PROMPT results please", structured: true });
  assert.match((await settle(asked.json.chatId)).turns[0].reply, /End your reply with a fenced code block whose language is servant-result/, "the agent is asked for the block");
  const plain = await settle((await shell(people.pat.token, "POST", "/agent", { text: "PROMPT nothing typed" })).json.chatId);
  assert.doesNotMatch(plain.turns[0].reply, /servant-result/);
  assert.equal("result" in plain.turns[0], false, "no result unless asked");
  assert.equal((await shell(people.pat.token, "POST", "/agent", { text: "Hi", structured: "yes" })).status, 400);
});

test("a finished structured turn gives the typed result beside the reply (#99)", async () => {
  const chat = await settle((await shell(people.pat.token, "POST", "/agent", { text: "RESULT", structured: true })).json.chatId);
  assert.match(chat.turns[0].reply, /^Opened the fix\./, "the reply is unchanged");
  assert.deepEqual(chat.turns[0].result, { summary: "Fixed it", pullRequests: [{ number: 7, url: "https://github.com/example-org/example-app/pull/7" }], tests: { passed: 3, failed: 0 } });
  const unasked = await settle((await shell(people.pat.token, "POST", "/agent", { text: "RESULT" })).json.chatId);
  assert.equal("result" in unasked.turns[0], false);
});

test("GET /api/v1/openapi.json describes every route, with no token and naming nobody (#102)", async () => {
  const got = await shell(null, "GET", "/openapi.json");
  assert.equal(got.status, 200);
  const doc = got.json;
  assert.equal(doc.openapi, "3.1.0");
  assert.equal(doc.servers[0].url, "https://team.example.gov/api/v1");
  assert.doesNotMatch(got.text, /Pat Tester|Sam Lee|usr_|svt_[A-Za-z0-9_-]{20}/);
  assert.equal((await shell(null, "GET", "")).headers.get("link"), '</api/v1/openapi.json>; rel="service-desc"');
  // Every row of the guide's table is in the document, and every operation in it is a route the server answers.
  const guide = (await shell(null, "GET", "")).text;
  const rows = [...guide.matchAll(/^\| `(GET|POST) ([^`?\s]+)/gm)].map(([, m, p]) => `${m} ${p.replace(/<([^>]+)>/g, "{$1}")}`);
  const ops = Object.entries(doc.paths).flatMap(([p, item]) => Object.keys(item).map(m => `${m.toUpperCase()} ${p}`));
  const shape = op => op.replace(/\{[^}]+\}/g, "{}");
  assert.ok(rows.length >= 10);
  for (const row of rows) assert.ok(ops.map(shape).includes(shape(row)), `${row} is in the schema`);
  for (const op of ops) {
    const [method, route] = op.split(" ");
    const answer = await shell(people.pat.token, method, route.replace(/\{[^}]+\}/g, "none"), method === "POST" ? {} : undefined);
    assert.doesNotMatch(answer.json?.error?.message || "", /This server has no/, `${op} is a route`);
  }
});
