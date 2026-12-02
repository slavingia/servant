// Entitlements over the real API, with the agent's network gate on: a person asks and confirms, their manager is
// told and grants, and only then does that person's agent get through the proxy. Managers come from who invited
// whom, from "invite your manager", or from an owner's choice.
import { GUARD_SHELL } from "./agent-guard.mjs";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { testFetch } from "./encrypted-test-client.mjs";
import { fakeMote, FAKE_MOTE } from "./fake-mote-control.mjs";

for (const key of Object.keys(process.env)) if (/^(SERVANT_|HERMES_)/.test(key) || key === "API_SERVER_KEY") delete process.env[key];
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "servant-entitlements-http-"));
process.env.SERVANT_DATA_DIR = directory;
process.env.SERVANT_PUSH_CONFIG = path.join(directory, "push.json");
fs.writeFileSync(process.env.SERVANT_PUSH_CONFIG, "{}");
const config = { host: "127.0.0.1", port: 0, name: "Example team", agentName: "Agent", publicUrl: "", discoveryUrl: "", adminKey: "",
  agent: { command: FAKE_MOTE, home: path.join(directory, "agent", "home"), cwd: directory },
  agentEgress: { mode: "ask", port: 0, always: ["models.example.gov"] }, agentCapabilities: { mode: "ask", waitSeconds: 0 } };
// The stand-in mote: it records what each reply's process was started with and holds the reply until the test lets go.
const agent = fakeMote(directory, { control: true });
Object.assign(process.env, agent.env);

const pushes = [];
globalThis.__servantPushSend = async (target, notification) => { pushes.push({ to: target.token, title: notification.title, body: notification.body }); return { ok: true }; };
const echo = net.createServer(socket => socket.on("data", chunk => socket.write(String(chunk).replace("ping", "pong"))));
globalThis.__servantEgressTest = { resolve: async () => [{ address: "203.0.113.9" }], connect: () => net.connect(echo.address().port, "127.0.0.1") };

const people = { owner: { name: "Ana Ruiz", role: "owner" }, jo: { name: "Jo Park", role: "member" }, pat: { name: "Pat Tester", role: "member" }, sam: { name: "Sam Lee", role: "member" } };
let server, base, mod;
before(async () => {
  await new Promise(done => echo.listen(0, "127.0.0.1", done));
  mod = await import("./server.mjs"); server = await mod.startServer(config); base = `http://127.0.0.1:${server.address().port}`;
  mod.mutateStateForTest(state => {
    let at = Date.now() - 10_000;
    for (const [key, p] of Object.entries(people)) {
      p.id = `usr_${key}`; p.token = crypto.randomBytes(32).toString("base64url");
      state.users[p.id] = { id: p.id, name: p.name, role: p.role, createdAt: at++, agentTier: 3 };
      state.devices[crypto.createHash("sha256").update(p.token).digest("hex")] = { id: `dev_${key}`, userId: p.id, label: "Phone", createdAt: Date.now(), lastSeenAt: Date.now(),
        push: { platform: "ios", token: `push-${key}`, environment: "production" } };
    }
  });
  while (!mod.egressForTest().port) await new Promise(r => setTimeout(r, 10));
});
after(async () => { await server?.shutdown(); echo.close(); delete globalThis.__servantPushSend; delete globalThis.__servantEgressTest; fs.rmSync(directory, { recursive: true, force: true }); });

async function call(token, method, route, body) {
  const response = await testFetch(directory, `${base}/v1/${route}`, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, body: await response.json() };
}
const api = (who, method, route, body) => call(people[who].token, method, route, body);
async function pushed(count) {
  for (let i = 0; i < 300 && pushes.length < count; i++) await new Promise(r => setTimeout(r, 20));
  return pushes.splice(0);
}
function connectThrough(target, token, send = "ping") {
  return new Promise((resolve, reject) => {
    const socket = net.connect(mod.egressForTest().port, "127.0.0.1");
    let data = "", sent = false;
    socket.on("error", reject);
    socket.on("connect", () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${token ? `Proxy-Authorization: Basic ${Buffer.from(`${token}:`).toString("base64")}\r\n` : ""}\r\n`));
    socket.on("data", chunk => { data += chunk; if (!sent && data.startsWith("HTTP/1.1 200")) { sent = true; socket.write(send); } if (data.includes("pong")) socket.end(); });
    socket.on("close", () => resolve({ status: Number(data.slice(9, 12)), text: data }));
  });
}
const TERMS = async () => { const t = await import("./terms.mjs"); return { version: t.TERMS_VERSION, items: t.TERMS_ITEMS }; };

test("everyone's manager starts as the owner; an owner or the current manager can hand someone on, never into a loop", async () => {
  const start = (await api("pat", "GET", "entitlements")).body;
  assert.deepEqual(start.manager, { id: people.owner.id, name: "Ana Ruiz" });
  assert.deepEqual(start.reports, []);
  assert.equal((await api("owner", "GET", "entitlements")).body.manager, null, "an owner has none");
  assert.equal((await api("sam", "PUT", `people/${people.pat.id}/manager`, { managerId: people.sam.id })).status, 403, "not Pat's manager, not an owner");
  assert.equal((await api("pat", "PUT", `people/${people.pat.id}/manager`, { managerId: people.sam.id })).status, 403, "nobody picks their own approver");
  const set = await api("owner", "PUT", `people/${people.pat.id}/manager`, { managerId: people.jo.id });
  assert.deepEqual(set.body.person.manager, { id: people.jo.id, name: "Jo Park" });
  assert.deepEqual(await pushed(1), [{ to: "push-jo", title: "Entitlements", body: "You now decide Pat Tester's entitlement requests" }]);
  assert.deepEqual((await api("jo", "GET", "entitlements")).body.reports, [{ id: people.pat.id, name: "Pat Tester" }]);
  assert.equal((await api("owner", "PUT", `people/${people.jo.id}/manager`, { managerId: people.pat.id })).body.error.code, "manager_loop");
  assert.equal((await api("owner", "PUT", `people/${people.pat.id}/manager`, { managerId: people.pat.id })).status, 400);
  assert.equal((await api("owner", "PUT", `people/${people.owner.id}/manager`, { managerId: people.jo.id })).status, 400);
  assert.equal((await api("owner", "PUT", `people/${people.pat.id}/manager`, { managerId: "usr_nobody" })).status, 400);
  // Jo, as Pat's manager, can hand Pat on to Sam, and then no longer decides for Pat.
  assert.equal((await api("jo", "PUT", `people/${people.pat.id}/manager`, { managerId: people.sam.id })).status, 200);
  assert.equal((await api("jo", "PUT", `people/${people.pat.id}/manager`, { managerId: people.jo.id })).status, 403);
  assert.equal((await api("owner", "PUT", `people/${people.pat.id}/manager`, { managerId: people.jo.id })).status, 200);
  const org = (await api("owner", "GET", "entitlements")).body.org;
  assert.deepEqual(org.map(p => [p.name, p.manager?.name ?? null]), [["Ana Ruiz", null], ["Jo Park", "Ana Ruiz"], ["Pat Tester", "Jo Park"], ["Sam Lee", "Ana Ruiz"]]);
  assert.equal("org" in (await api("jo", "GET", "entitlements")).body, false);
  // The People list carries the same chart for everyone, so the app can draw it.
  const list = (await api("sam", "GET", "people")).body.people;
  assert.deepEqual(list.map(p => [p.name, p.managerId ?? null]), [["Ana Ruiz", null], ["Jo Park", people.owner.id], ["Pat Tester", people.jo.id], ["Sam Lee", people.owner.id]]);
  await pushed(2);
});

test("ask, confirm, be granted: the agent reaches a host only for the person who holds the entitlement", async () => {
  assert.equal((await api("pat", "POST", "entitlements", { name: "Tax data API", hosts: ["api.example.gov"] })).status, 403, "only an owner makes one");
  const made = await api("owner", "POST", "entitlements", { name: "Tax data API", description: "Read-only tax data", hosts: ["api.example.gov", "*.data.example.gov"], confirmation: "I hold the Tax data role myself." });
  assert.equal(made.status, 201);
  const id = made.body.entitlement.id;
  assert.equal((await api("owner", "POST", "entitlements", { name: "Bad", hosts: ["https://example.gov/x"] })).status, 400);

  // Before anything is granted, Pat's agent is refused and Pat is told what to ask for, once.
  const patToken = mod.egressForTest().mint(people.pat.id, "chat_1");
  const refused = await connectThrough("api.example.gov:443", patToken);
  assert.equal(refused.status, 403);
  assert.match(refused.text, /it needs the entitlement "Tax data API"/);
  await connectThrough("api.example.gov:443", patToken);
  assert.deepEqual(await pushed(1), [{ to: "push-pat", title: "Agent · access needed", body: "The agent couldn't reach api.example.gov. Ask for Tax data API in Entitlements" }]);
  // A host no entitlement covers goes to the owners instead.
  assert.equal((await connectThrough("elsewhere.example.org:443", patToken)).status, 403);
  assert.deepEqual(await pushed(1), [{ to: "push-owner", title: "Agent · blocked", body: "Pat Tester's agent tried elsewhere.example.org, which no entitlement covers" }]);

  // Pat sees the entitlement and what they would confirm, and nobody else's standing.
  const seen = (await api("pat", "GET", "entitlements")).body;
  assert.equal(seen.canCreate, false);
  assert.deepEqual(seen.egress, { mode: "ask" });
  assert.equal(seen.entitlements.find(e => e.id === id).confirmation, "I hold the Tax data role myself.");
  assert.equal(seen.entitlements.find(e => e.id === id).mine, null);
  assert.deepEqual(seen.entitlements.find(e => e.id === id).people, []);

  assert.equal((await api("pat", "POST", `entitlements/${id}/request`, { note: "no confirmation" })).body.error.code, "confirmation_required");
  const asked = await api("pat", "POST", `entitlements/${id}/request`, { confirmed: true, note: "Example-app team" });
  assert.equal(asked.status, 201);
  assert.equal(asked.body.entitlement.mine.status, "requested");
  assert.equal((await api("pat", "POST", `entitlements/${id}/request`, { confirmed: true })).status, 200, "asking twice is harmless");
  assert.deepEqual(await pushed(1), [{ to: "push-jo", title: "Entitlement request", body: "Pat Tester asked for Tax data API" }], "Pat's manager is told, once");
  assert.equal((await connectThrough("api.example.gov:443", patToken)).status, 403, "asking opens nothing");

  // Sam isn't Pat's manager. Jo is, sees the request, but can't hand on what Jo doesn't hold.
  assert.equal((await api("sam", "POST", `entitlements/${id}/people/${people.pat.id}`, { decision: "grant" })).status, 403);
  assert.equal((await api("pat", "POST", `entitlements/${id}/people/${people.pat.id}`, { decision: "grant" })).status, 403);
  const joView = (await api("jo", "GET", "entitlements")).body;
  assert.equal(joView.waiting, 1);
  assert.deepEqual(joView.entitlements.find(e => e.id === id).people.map(p => [p.name, p.status, p.note]), [["Pat Tester", "requested", "Example-app team"]]);
  assert.deepEqual((await api("sam", "GET", "entitlements")).body.entitlements.find(e => e.id === id).people, [], "Sam sees nobody else's request");
  assert.equal((await api("jo", "POST", `entitlements/${id}/people/${people.pat.id}`, { decision: "grant" })).body.error.code, "not_held");
  // Jo asks; Jo's manager is the owner, who grants; now Jo can grant Pat.
  await api("jo", "POST", `entitlements/${id}/request`, { confirmed: true });
  assert.deepEqual(await pushed(1), [{ to: "push-owner", title: "Entitlement request", body: "Jo Park asked for Tax data API" }]);
  assert.equal((await api("owner", "POST", `entitlements/${id}/people/${people.jo.id}`, { decision: "grant" })).status, 200);
  assert.deepEqual(await pushed(1), [{ to: "push-jo", title: "Entitlements", body: "You now have Tax data API" }]);
  assert.equal((await api("jo", "POST", `entitlements/${id}/people/${people.pat.id}`, { decision: "grant" })).status, 200);
  assert.deepEqual(await pushed(1), [{ to: "push-pat", title: "Entitlements", body: "You now have Tax data API" }]);

  const open = await connectThrough("api.example.gov:443", patToken);
  assert.equal(open.status, 200);
  assert.match(open.text, /pong/);
  assert.equal((await connectThrough("files.data.example.gov:443", patToken)).status, 200, "the pattern covers names under it");
  assert.equal((await connectThrough("api.example.gov:443", mod.egressForTest().mint(people.sam.id))).status, 403, "Sam holds nothing");
  assert.equal((await connectThrough("models.example.gov:443", "")).status, 200, "the always list needs no person");
  await pushed(1);

  // Taken back: closed again at once, and Pat is told. The history shows every step with names.
  assert.equal((await api("owner", "POST", `entitlements/${id}/people/${people.pat.id}`, { decision: "revoke", reason: "Moved teams" })).status, 200);
  assert.deepEqual(await pushed(1), [{ to: "push-pat", title: "Entitlements", body: "Tax data API was taken back" }]);
  assert.equal((await connectThrough("api.example.gov:443", patToken)).status, 403);
  assert.equal((await api("jo", "GET", `entitlements/${id}/history`)).status, 403);
  const history = (await api("owner", "GET", `entitlements/${id}/history`)).body.history;
  assert.deepEqual(history.map(h => [h.action, h.byName, h.name ?? null]).reverse(), [["created", "Ana Ruiz", null], ["requested", "Pat Tester", "Pat Tester"], ["requested", "Jo Park", "Jo Park"],
    ["granted", "Ana Ruiz", "Jo Park"], ["granted", "Jo Park", "Pat Tester"], ["revoked", "Ana Ruiz", "Pat Tester"]]);
  const ownerView = (await api("owner", "GET", "entitlements")).body;
  assert.deepEqual(ownerView.egress.always, ["models.example.gov"]);
  assert.ok(ownerView.egress.refused.some(r => r.name === "Pat Tester" && r.host === "elsewhere.example.org"));
});

test("invite your manager: whoever accepts becomes the sender's manager, and reports to an owner", async () => {
  assert.equal((await api("owner", "POST", "people/me/manager-invite", { name: "Lee Chen" })).status, 400, "an owner has no manager");
  assert.equal((await api("sam", "POST", "people/me/manager-invite", { name: "" })).body.error.code, "name_required");
  assert.equal((await api("sam", "POST", "people/me/manager-invite", { name: "jo park" })).body.error.code, "name_taken");
  const invite = await api("sam", "POST", "people/me/manager-invite", { name: "Lee Chen" });
  assert.equal(invite.status, 201);
  assert.ok(invite.body.code && invite.body.link);
  const joined = await call(null, "POST", "pair", { code: invite.body.code, device: "Phone", terms: await TERMS() });
  assert.equal(joined.status, 201);
  assert.equal(joined.body.user.name, "Lee Chen");
  assert.deepEqual((await api("sam", "GET", "entitlements")).body.manager, { id: joined.body.user.id, name: "Lee Chen" });
  const lee = (await call(joined.body.token, "GET", "entitlements")).body;
  assert.deepEqual(lee.manager, { id: people.owner.id, name: "Ana Ruiz" }, "the new manager reports to an owner, not to the person who invited them");
  assert.deepEqual(lee.reports, [{ id: people.sam.id, name: "Sam Lee" }]);
  assert.equal((await call(null, "POST", "pair", { code: invite.body.code, device: "Phone", terms: await TERMS() })).status, 403, "the invite works once");

  // The new manager holds nothing, so they can't open anything for Sam until an owner has granted it to them.
  const id = (await api("owner", "POST", "entitlements", { name: "Jira", hosts: ["jira.example.gov"] })).body.entitlement.id;
  await api("sam", "POST", `entitlements/${id}/request`, { confirmed: true });
  assert.equal((await call(joined.body.token, "POST", `entitlements/${id}/people/${people.sam.id}`, { decision: "grant" })).body.error.code, "not_held");
  assert.equal((await call(joined.body.token, "POST", `entitlements/${id}/people/${people.sam.id}`, { decision: "deny", reason: "Ask me first" })).status, 200);
});

test("a reply's process is told whose it is, and while it runs unnamed traffic counts as that person's", async () => {
  const chat = (await api("sam", "POST", "chats", {})).body.chat;
  const post = (text, requestId) => testFetch(directory, `${base}/v1/chats/${chat.id}/messages`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${people.sam.token}` }, body: JSON.stringify({ text, requestId }) });
  // The agent's own file tools ask nobody, so Sam's reply starts only once Sam may change files. Until then Servant
  // answers in the agent's place, Sam's manager is asked, and no agent is started.
  await pushed(0); pushes.length = 0;
  const held = await (await post("Fetch the report", "request_egress_0")).text();
  assert.match(held, /Waiting for Lee Chen to allow Filesystem write/, "the reply shows who it is waiting on");
  assert.match(held, /it needs Filesystem write for you\. Lee Chen has been asked to allow it/);
  assert.doesNotMatch(held, /Tell Sam|another way/, "said to Sam, not to an agent");
  assert.equal((await api("sam", "GET", "entitlements")).body.entitlements.find(e => e.capability === "fs-write").mine.status, "requested");
  assert.deepEqual(agent.sent(), [], "no agent was started");
  assert.equal((await api("owner", "POST", `entitlements/native-fs-write/people/${people.sam.id}`, { decision: "grant" })).status, 200);
  await pushed(1); pushes.length = 0;
  // The reply streams until the agent finishes, so the request is left open while the turn is examined.
  const sending = post("Fetch the report", "request_egress_1");
  const running = await agent.next();
  const turns = agent.sent();
  assert.equal(turns.length, 1, "the agent received the turn");
  assert.ok(turns[0].text.endsWith("Fetch the report"));
  assert.match(turns[0].env.SERVANT_TURN_TOKEN, /^[A-Za-z0-9._-]{20,600}$/);
  assert.equal(turns[0].env.SERVANT_TURN_TOKEN, mod.egressForTest().mint(people.sam.id, chat.id), "the token is Sam's, for this chat");
  assert.equal(turns[0].env.SERVANT_DOOR, String(mod.egressForTest().port), "and where the shell asks before a command");
  assert.equal(fs.readFileSync(turns[0].env.BASH_ENV, "utf8"), GUARD_SHELL, "with the guard that asks");
  // Its commands reach the network only through the gate, as Sam.
  for (const name of ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "https_proxy", "http_proxy", "all_proxy"]) assert.equal(turns[0].env[name], `http://${turns[0].env.SERVANT_TURN_TOKEN}:@127.0.0.1:${mod.egressForTest().port}`, name);
  assert.equal(turns[0].env.NO_PROXY, "");
  turns[0].token = turns[0].env.SERVANT_TURN_TOKEN;
  await pushed(0); pushes.length = 0;
  // While this turn runs, a tool call that needs something Sam doesn't hold shows on the reply as waiting on Sam's manager.
  const samToken = turns[0].token;
  const waited = await (await fetch(`http://127.0.0.1:${mod.egressForTest().port}/use`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: samToken, needs: ["github-write"], detail: "Run: git push" }) })).json();
  assert.equal(waited.verdict, "wait");
  const shown = (await api("sam", "GET", `chats/${chat.id}`)).body.latestTurn ?? (await api("sam", "GET", `chats/${chat.id}/turns`)).body;
  assert.match(JSON.stringify(shown), /Waiting for .+ to allow GitHub write/, "the reply says who it is waiting on and for what");
  await pushed(0); pushes.length = 0;
  // A command that presents the token is Sam's.
  assert.equal((await connectThrough("named.example.org:443", turns[0].token)).status, 403);
  assert.deepEqual(await pushed(1), [{ to: "push-owner", title: "Agent · blocked", body: "Sam Lee's agent tried named.example.org, which no entitlement covers" }]);
  // One that presents nothing is judged for whoever's agent is working: Sam, while this turn runs.
  const unnamed = await connectThrough("unnamed.example.org:443", "");
  assert.equal(unnamed.status, 403);
  assert.doesNotMatch(unnamed.text, /no agent turn is running/);
  assert.deepEqual(await pushed(1), [{ to: "push-owner", title: "Agent · blocked", body: "Sam Lee's agent tried unnamed.example.org, which no entitlement covers" }]);
  // A reply outside an agent chat (to @agent in a channel) counts the same way while it lasts.
  agent.finish(running, "Done");
  const sent = await sending;
  assert.ok(sent.status < 300, `the turn was accepted: ${sent.status}`);
  await sent.body?.cancel();
  for (let i = 0; i < 300; i++) { const r = await connectThrough("idle.example.org:443", ""); if (/no agent turn is running/.test(r.text)) break; await new Promise(r => setTimeout(r, 20)); }
  assert.match((await connectThrough("idle.example.org:443", "")).text, /no agent turn is running/, "once the turn ends nobody is working");
  const done = mod.egressForTest().working(people.sam.id);
  assert.doesNotMatch((await connectThrough("channel.example.org:443", "")).text, /no agent turn is running/);
  done();
  assert.match((await connectThrough("idle.example.org:443", "")).text, /no agent turn is running/);
  await pushed(1); pushes.length = 0;
  // Sam's standing goes back to what it was, so the tests after this one start from nothing.
  assert.equal((await api("owner", "POST", `entitlements/native-fs-write/people/${people.sam.id}`, { decision: "revoke" })).status, 200);
  await pushed(1); pushes.length = 0;
});

// What Servant's worker asks the local listener before a reply on the full agent starts: POST /use, with the turn's token and what is needed.
async function use(who, needs, detail) {
  const response = await fetch(`http://127.0.0.1:${mod.egressForTest().port}/use`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: who === null ? "made.up.token" : mod.egressForTest().mint(people[who].id, "chat_use"), needs, detail }) });
  return { status: response.status, ...(await response.json()) };
}

// What the agent's shell does before a command (agent-guard.mjs): the command itself, as a form. Servant reads what it needs.
async function shellAsks(who, command, cwd = "") {
  const response = await fetch(`http://127.0.0.1:${mod.egressForTest().port}/use`, { method: "POST",
    body: new URLSearchParams({ token: who === null ? "made.up.token" : mod.egressForTest().mint(people[who].id, "chat_use"), cwd, command }) });
  return { status: response.status, words: await response.text() };
}

test("built-in entitlements: the first use asks the manager, who allows once or always, and it is recorded", async () => {
  await pushed(0); pushes.length = 0;
  const builtIn = (await api("owner", "GET", "entitlements")).body;
  assert.deepEqual(builtIn.capabilities, { mode: "ask" });
  assert.deepEqual(builtIn.entitlements.filter(e => e.native).map(e => [e.name, e.capability]), [["Deleting branches and repositories", "delete"], ["Filesystem read", "fs-read"], ["Filesystem write", "fs-write"], ["GitHub read", "github-read"], ["GitHub write", "github-write"]]);
  await api("owner", "PUT", `people/${people.pat.id}/manager`, { managerId: people.owner.id });
  await pushed(1); pushes.length = 0;

  // Nobody's turn, or the owner's own: nothing to ask.
  assert.deepEqual(await use(null, ["fs-write"], "Write x"), { status: 403, verdict: "deny", message: "Servant doesn't know whose turn this is, so it can't be allowed." });
  assert.equal((await use("owner", ["github-write", "fs-write"], "Run: git push")).verdict, "allow", "an owner's own agent is not held back");
  assert.equal((await use("pat", [], "Use todo")).verdict, "allow");
  assert.equal((await use("pat", ["sudo"], "x")).verdict, "allow", "only the built-in ones are checked");
  // The shell's own question is answered in plain words: 200 and nothing for yes, anything else with what the agent is to read.
  assert.deepEqual(await shellAsks(null, "ls"), { status: 403, words: "Servant doesn't know whose turn this is, so it can't be allowed." });
  assert.deepEqual(await shellAsks("owner", "git commit -am fix && git push"), { status: 200, words: "" });

  // Pat's agent is about to commit and push. Pat's manager is told once about each thing it needs; the agent is told to wait.
  const held = await use("pat", ["github-write", "fs-write"], "Run: git commit -am fix && git push");
  assert.equal(held.verdict, "wait");
  assert.equal(held.capability, "github-write", "the weightiest is named first");
  assert.match(held.message, /^Servant is holding this: Ana Ruiz has been asked to allow GitHub write and Filesystem write for Pat Tester/);
  // The same from the shell: Servant reads the command itself, so the agent has no say in what it is taken to need.
  const shellTold = await shellAsks("pat", "git   push");
  assert.equal(shellTold.status, 403);
  assert.match(shellTold.words, /^Servant is holding this: Ana Ruiz has been asked to allow GitHub write for Pat Tester/);
  assert.deepEqual((await pushed(2)).sort((a, b) => a.body.localeCompare(b.body)), [
    { to: "push-owner", title: "Entitlement request", body: "Pat Tester's agent needs Filesystem write" },
    { to: "push-owner", title: "Entitlement request", body: "Pat Tester's agent needs GitHub write" },
  ], "told once about each, without what the agent was doing");
  const waiting = (await api("owner", "GET", "entitlements")).body.entitlements.find(e => e.capability === "github-write").people.filter(p => p.name === "Pat Tester");
  assert.deepEqual(waiting.map(p => [p.name, p.status, p.via, p.detail]), [["Pat Tester", "requested", "use", "Run: git push"]], "the manager sees the latest thing it tried");
  assert.equal((await api("pat", "GET", "entitlements")).body.entitlements.find(e => e.capability === "github-write").mine.status, "requested");

  // Allow once for GitHub write. The commit-and-push also needs files, which is still waiting, so the single
  // allowance is not spent on it.
  assert.equal((await api("owner", "POST", `entitlements/native-github-write/people/${people.pat.id}`, { decision: "once" })).status, 200);
  assert.deepEqual(await pushed(1), [{ to: "push-pat", title: "Entitlements", body: "GitHub write was allowed once" }]);
  const still = await use("pat", ["github-write", "fs-write"], "Run: git commit -am fix && git push");
  assert.deepEqual([still.verdict, still.capability], ["wait", "fs-write"]);
  assert.equal((await connectThrough("github.com:443", mod.egressForTest().mint(people.pat.id, "chat_use"))).status, 403, "nothing was used, so nothing opened");
  assert.deepEqual(await pushed(1), [{ to: "push-pat", title: "Agent · access needed", body: "The agent couldn't reach github.com. Ask for GitHub read or GitHub write in Entitlements" }]);
  // A push by itself needs only GitHub write: it goes ahead, can reach GitHub, and uses the allowance up.
  assert.equal((await use("pat", ["github-write"], "Run: git push")).verdict, "allow");
  assert.equal((await connectThrough("github.com:443", mod.egressForTest().mint(people.pat.id, "chat_use"))).status, 200, "the push can reach GitHub");
  assert.equal((await use("pat", ["github-write"], "Run: git push")).verdict, "wait", "once was used up");
  assert.deepEqual(await pushed(1), [{ to: "push-owner", title: "Entitlement request", body: "Pat Tester's agent needs GitHub write" }]);

  // Allow always, answered while the agent is still waiting: the held call goes through without asking again.
  config.agentCapabilities.waitSeconds = 10;
  const pending = use("pat", ["github-write"], "Run: git push");
  await new Promise(r => setTimeout(r, 150));
  assert.equal((await api("owner", "POST", `entitlements/native-github-write/people/${people.pat.id}`, { decision: "grant" })).status, 200);
  assert.equal((await pending).verdict, "allow");
  config.agentCapabilities.waitSeconds = 0;
  for (let i = 0; i < 2; i++) assert.equal((await use("pat", ["github-write"], "Run: git push")).verdict, "allow");
  assert.equal((await use("pat", ["github-read"], "Run: gh pr list")).verdict, "allow", "write covers read");
  await pushed(1); pushes.length = 0;

  // Declined: refused from then on without asking again, with words for the agent to pass on.
  assert.equal((await api("owner", "POST", `entitlements/native-fs-write/people/${people.pat.id}`, { decision: "deny" })).status, 200);
  const refused = await use("pat", ["fs-write"], "Write notes.md");
  assert.equal(refused.verdict, "deny");
  assert.match(refused.message, /Pat Tester asked for Filesystem write and was declined/);
  await pushed(1); pushes.length = 0;
  assert.equal((await use("pat", ["fs-write"], "Write notes.md")).verdict, "deny");
  assert.deepEqual(await pushed(0), [], "a no is not asked about again");

  // Every step is on the record, with what the agent was about to do.
  const history = (await api("owner", "GET", "entitlements/native-github-write/history")).body.history.filter(h => h.userId === people.pat.id).reverse();
  assert.deepEqual(history.map(h => [h.action, h.byName]), [["requested", "Pat Tester"], ["once", "Ana Ruiz"], ["used", "Pat Tester"], ["requested", "Pat Tester"], ["granted", "Ana Ruiz"]]);
  assert.deepEqual(history[0].detail, { via: "use", detail: "Run: git commit -am fix && git push" });
  assert.equal((await api("owner", "DELETE", "entitlements/native-github-write")).status, 400, "a built-in entitlement can't be retired");
  assert.equal((await api("owner", "POST", `entitlements/native-github-write/people/${people.pat.id}`, { decision: "revoke" })).status, 200);
  await pushed(1); pushes.length = 0;

  // The action log has every checked call with how it ended: the owner's own, the waits, the single allowance, the no.
  assert.equal((await api("pat", "GET", "entitlements/actions")).status, 403, "owners only");
  const log = (await api("owner", "GET", "entitlements/actions?limit=200")).body.actions.reverse().filter(a => a.name !== "Sam Lee");
  assert.deepEqual(log.slice(0, 7).map(a => [a.name, a.verdict, a.needs.join("+"), a.detail]), [
    ["Ana Ruiz", "allowed-owner", "github-write+fs-write", "Run: git push"],
    // Asked by the shell: Servant read what the command needs, and how to say it in one line, off the command itself.
    ["Ana Ruiz", "allowed-owner", "github-write+fs-write", "Run: git commit -am fix && git push"],
    ["Pat Tester", "waiting", "github-write+fs-write", "Run: git commit -am fix && git push"],
    ["Pat Tester", "waiting", "github-write", "Run: git push"],
    ["Pat Tester", "waiting", "github-write+fs-write", "Run: git commit -am fix && git push"],
    ["Pat Tester", "allowed-once", "github-write", "Run: git push"],
    ["Pat Tester", "waiting", "github-write", "Run: git push"],
  ]);
  assert.ok(log.every(a => a.chatId === "chat_use"), "each line names the chat it happened in");
  assert.deepEqual([...new Set(log.map(a => a.verdict))].sort(), ["allowed", "allowed-once", "allowed-owner", "denied", "waiting"]);
  assert.equal(log.filter(a => a.verdict === "denied").length, 2);
  const patOnly = (await api("owner", "GET", `entitlements/actions?user=${people.pat.id}&limit=3`)).body.actions;
  assert.equal(patOnly.length, 3);
  assert.ok(patOnly.every(a => a.name === "Pat Tester"));

  // Pat was declined Filesystem write, and the agent's own file tools can't ask: Pat's reply is Servant's own words,
  // and no agent is started. With the checks off, nothing is asked.
  const chat = (await api("pat", "POST", "chats", {})).body.chat;
  const before = agent.sent().length;
  const sent = await testFetch(directory, `${base}/v1/chats/${chat.id}/messages`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${people.pat.token}` }, body: JSON.stringify({ text: "Push it", requestId: "request_unchecked" }) });
  assert.match(await sent.text(), /Filesystem write isn't allowed for you, so it didn't start/);
  const told = (await api("pat", "GET", `chats/${chat.id}/messages`)).body.messages;
  assert.deepEqual(told.map(m => m.role), ["user", "assistant"]);
  assert.match(told[1].text, /Filesystem write isn't allowed for you, so it didn't start\. You can ask for it under Entitlements/);
  assert.equal(agent.sent().length, before, "the turn never reached the agent");
  config.agentCapabilities.mode = "off";
  assert.equal((await use("pat", ["github-write", "fs-write"], "Run: git push")).verdict, "allow");
  config.agentCapabilities.mode = "ask";
});

test("deleting a branch or a repository asks every time, even for someone who holds GitHub write", async () => {
  await pushed(0); pushes.length = 0;
  config.agentCapabilities.waitSeconds = 0;
  await api("owner", "PUT", `people/${people.pat.id}/manager`, { managerId: people.owner.id });
  await pushed(1); pushes.length = 0;
  // Pat holds GitHub write for good.
  await use("pat", ["github-write"], "Run: git push");
  await api("owner", "POST", `entitlements/native-github-write/people/${people.pat.id}`, { decision: "grant" });
  await pushed(2); pushes.length = 0;
  assert.equal((await use("pat", ["github-write"], "Run: git push")).verdict, "allow");
  const listed = (await api("owner", "GET", "entitlements")).body.entitlements.find(e => e.id === "native-delete");
  assert.deepEqual([listed.native, listed.onceOnly, listed.hosts], [true, true, []]);

  // A delete waits for the owner, and the request says what the agent was about to delete.
  const held = await use("pat", ["delete", "github-write"], "Run: git push --delete origin old-branch");
  assert.deepEqual([held.verdict, held.capability], ["wait", "delete"]);
  assert.deepEqual(await pushed(1), [{ to: "push-owner", title: "Entitlement request", body: "Pat Tester's agent needs Deleting branches and repositories" }]);
  // It can't be allowed always, nor asked for ahead of time.
  const always = await api("owner", "POST", `entitlements/native-delete/people/${people.pat.id}`, { decision: "grant" });
  assert.deepEqual([always.status, always.body.error.code], [400, "once_only"]);
  assert.equal((await api("owner", "POST", `entitlements/native-delete/people/${people.pat.id}`, { decision: "once" })).status, 200);
  await pushed(1); pushes.length = 0;
  assert.equal((await use("pat", ["delete", "github-write"], "Run: git push --delete origin old-branch")).verdict, "allow", "that delete goes ahead");
  assert.equal((await use("pat", ["delete", "github-write"], "Run: gh repo delete example-org/example-app --yes")).verdict, "wait", "the next one asks again");
  await pushed(1); pushes.length = 0;
  // A no stops this one only.
  assert.equal((await api("owner", "POST", `entitlements/native-delete/people/${people.pat.id}`, { decision: "deny" })).status, 200);
  await pushed(1); pushes.length = 0;
  const refused = await use("pat", ["delete", "github-write"], "Run: gh repo delete example-org/example-app --yes");
  assert.equal(refused.verdict, "deny");
  assert.match(refused.message, /^Servant blocked this: Ana Ruiz declined this delete for Pat Tester/);
  assert.equal((await use("pat", ["delete", "github-write"], "Run: git push origin :another")).verdict, "wait", "the next delete is a new question");
  await pushed(1); pushes.length = 0;
  const history = (await api("owner", "GET", "entitlements/native-delete/history")).body.history.filter(h => h.userId === people.pat.id).reverse().map(h => h.action);
  assert.deepEqual(history, ["requested", "once", "used", "requested", "denied", "refused", "requested"]);
  await api("owner", "POST", `entitlements/native-github-write/people/${people.pat.id}`, { decision: "revoke" });
  await pushed(1); pushes.length = 0;
});

test("someone who joins from an owner's team link reports to that owner", async () => {
  const link = await api("owner", "POST", "invites", { fresh: true });
  const joined = await call(null, "POST", "pair", { code: link.body.code, name: "Riley Kim", device: "Phone", terms: await TERMS() });
  assert.equal(joined.status, 201);
  assert.deepEqual((await call(joined.body.token, "GET", "entitlements")).body.manager, { id: people.owner.id, name: "Ana Ruiz" });
});

test("removing a person revokes what they held and stops their agent's traffic; retiring closes the entitlement", async () => {
  const id = (await api("owner", "POST", "entitlements", { name: "GitHub", hosts: ["github.com"] })).body.entitlement.id;
  await api("pat", "POST", `entitlements/${id}/request`, { confirmed: true });
  assert.equal((await api("owner", "POST", `entitlements/${id}/people/${people.pat.id}`, { decision: "grant" })).status, 200);
  const patToken = mod.egressForTest().mint(people.pat.id);
  assert.equal((await connectThrough("github.com:443", patToken)).status, 200);
  // Pat's manager leaves: Pat's requests go to the owner again.
  assert.equal((await api("owner", "DELETE", `people/${people.jo.id}`)).status, 200);
  assert.deepEqual((await api("pat", "GET", "entitlements")).body.manager, { id: people.owner.id, name: "Ana Ruiz" });
  assert.equal((await api("owner", "DELETE", `people/${people.pat.id}`)).status, 200);
  assert.equal((await connectThrough("github.com:443", patToken)).status, 403);
  const after = (await api("owner", "GET", "entitlements")).body.entitlements.find(e => e.id === id);
  assert.deepEqual(after.people.map(p => [p.name, p.status]), [["Pat Tester", "revoked"]]);
  assert.equal((await api("sam", "PATCH", `entitlements/${id}`, { name: "Git" })).status, 403);
  assert.equal((await api("owner", "PATCH", `entitlements/${id}`, { hosts: ["github.com", "api.github.com"] })).body.entitlement.hosts.length, 2);
  assert.equal((await api("owner", "DELETE", `entitlements/${id}`)).status, 200);
  assert.equal((await api("owner", "GET", "entitlements")).body.entitlements.some(e => e.id === id), false);
  assert.equal((await api("sam", "POST", `entitlements/${id}/request`, { confirmed: true })).status, 404);
});

test("someone's own GitHub token is the access; the entitlement is still the permission", async () => {
  // Sam connects a GitHub token of their own (docs/connections.md). The token goes into the process that runs
  // Sam's reply, and GitHub write is still Sam's manager's to allow.
  const token = "ghp_" + "s".repeat(32) + "a1b2";
  globalThis.__servantConnectionCheck = async () => ({ ok: true, account: "@sam-lee" });
  try {
    assert.equal((await api("sam", "PUT", "connections/github", { values: { token } })).status, 200);
    const env = mod.connectionsForTest().env(config, people.sam.id, "cht_own_token");
    assert.equal(env.GH_TOKEN, token, "Sam's own commands run with Sam's token");
    assert.equal(env.SERVANT_OWN_GH_TOKEN, token, "kept under a second name, so the guard can put it back over the home's own");
    assert.equal(env.SERVANT_DOOR, String(mod.egressForTest().port), "and the shell is told where to ask before a command");
    assert.equal(env.SERVANT_TURN_TOKEN, mod.egressForTest().mint(people.sam.id, "cht_own_token"));
    const ask = route => fetch(`http://127.0.0.1:${mod.egressForTest().port}${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: env.SERVANT_TURN_TOKEN, needs: ["github-write"], detail: "Run: git push" }) });
    const answer = async route => (await ask(route)).json();
    // The values go into the process that runs Sam's reply and nowhere else: the listener hands none out.
    const asked = await ask("/connections");
    assert.notEqual(asked.status, 200);
    assert.ok(!(await asked.text()).includes(token));
    const push = await answer("/use");
    assert.notEqual(push.verdict, "allow", "holding a token does not grant GitHub write");
    assert.match(push.message, /GitHub write/);
  } finally { delete globalThis.__servantConnectionCheck; }
});

test("in a project's chat the agent's check is about that project: allowed there, still asked for elsewhere", async () => {
  const before = { ...config.agentCapabilities };
  // The project's folder, a neighbour it must not reach, and a link inside the project that points at the neighbour.
  const workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "servant-project-folders-")));
  const appFolder = path.join(workspace, "example-app"), neighbour = path.join(workspace, "other-project");
  for (const folder of [path.join(appFolder, "src"), neighbour]) fs.mkdirSync(folder, { recursive: true });
  fs.symlinkSync(neighbour, path.join(appFolder, "shortcut"));
  config.agentCapabilities = { mode: "ask", waitSeconds: 0 };
  fs.writeFileSync(path.join(directory, "projects.json"), JSON.stringify({ people: {}, projects: [
    { id: "example-app", name: "Example app", path: appFolder, repo: "example-org/example-app", owners: [people.owner.id], access: { merge: [], write: [], read: [] } },
    { id: "prototypes", name: "Prototypes", owners: [people.owner.id], access: { merge: [], write: [], read: [] } }] }));
  // Someone new, holding nothing, with a chat in each project, one in a project that no longer exists and one in none.
  const lee = "usr_lee";
  mod.mutateStateForTest(state => {
    state.users[lee] = { id: lee, name: "Lee Chen", role: "member", createdAt: Date.now(), agentTier: 3 };
    for (const [id, projectId] of [["chat_app", "example-app"], ["chat_site", "prototypes"], ["chat_gone", "retired-project"], ["chat_none", undefined]]) {
      state.chats[id] = { id, userId: lee, title: id, role: "member", createdAt: Date.now(), updatedAt: Date.now(), ...(projectId ? { projectId } : {}) };
    }
  });
  const check = async (chatId, needs, named = {}) => {
    const response = await fetch(`http://127.0.0.1:${mod.egressForTest().port}/use`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: mod.egressForTest().mint(lee, chatId), needs, detail: "Run: git push", ...named }) });
    return response.json();
  };
  try {
    // Asked in the Example app chat: the request names that project.
    const held = await check("chat_app", ["github-write"]);
    assert.equal(held.verdict, "wait");
    assert.match(held.message, /has been asked to allow GitHub write · Example app for Lee Chen/);
    const listed = (await api("owner", "GET", "entitlements")).body.entitlements.find(e => e.id === "native-github-write@example-app");
    assert.deepEqual([listed.name, listed.native, listed.capability, listed.projectId], ["GitHub write · Example app", true, "github-write", "example-app"]);

    // The owner allows it always, for that project.
    const decided = await api("owner", "POST", `entitlements/${encodeURIComponent("native-github-write@example-app")}/people/${lee}`, { decision: "grant" });
    assert.equal(decided.status, 200, JSON.stringify(decided.body));
    assert.equal((await check("chat_app", ["github-write"])).verdict, "allow");
    assert.equal((await check("chat_app", ["github-read"])).verdict, "allow", "write covers read in the same project");

    // The same person's agent in another project's chat, or outside any project, is still asked about.
    const elsewhere = await check("chat_site", ["github-write"]);
    assert.equal(elsewhere.verdict, "wait");
    assert.match(elsewhere.message, /GitHub write · Prototypes/);
    for (const chat of ["chat_none", "chat_gone"]) {
      const outside = await check(chat, ["github-write"]);
      assert.equal(outside.verdict, "wait", chat);
      assert.match(outside.message, /to allow GitHub write for Lee Chen/, `${chat}: the entitlement for every project`);
    }
    // A different entitlement in the allowed project is asked about too.
    assert.equal((await check("chat_app", ["fs-write"])).verdict, "wait");

    // The grant for Example app covers that project's folder and repository, and nothing the call names outside them.
    for (const paths of [["src/a.ts"], [path.join(appFolder, "src", "new.ts")], ["src", "./README.md"], []]) {
      assert.equal((await check("chat_app", ["github-write"], { paths })).verdict, "allow", `inside: ${paths}`);
    }
    for (const paths of [["../other-project/secret.txt"], [neighbour], ["/etc/hosts"], ["~/Desktop"], ["src/a.ts", "../../elsewhere"], ["shortcut/secret.txt"], ["src/../../other-project"]]) {
      const out = await check("chat_app", ["github-write"], { paths });
      assert.equal(out.verdict, "wait", `outside: ${paths}`);
      assert.match(out.message, /to allow GitHub write for Lee Chen/, "asked about as the entitlement for every project");
    }
    assert.equal((await check("chat_app", ["github-write"], { repos: ["example-org/example-app"] })).verdict, "allow");
    assert.equal((await check("chat_app", ["github-write"], { repos: ["Example-Org/Example-App"] })).verdict, "allow", "a repository's name is not case-sensitive");
    for (const repos of [["example-org/other"], ["example-org/example-app", "someone/else"]]) {
      assert.equal((await check("chat_app", ["github-write"], { repos })).verdict, "wait", `another repository: ${repos}`);
    }
    // What the bridge sends is read strictly: anything that isn't a short list of strings names nothing.
    assert.equal((await check("chat_app", ["github-write"], { paths: "../x", repos: { a: 1 } })).verdict, "allow");
    // A project with no folder or repository set has no such rule: the chat's project alone decides.
    assert.match((await check("chat_site", ["github-write"], { paths: ["/etc/hosts"], repos: ["x/y"] })).message, /GitHub write · Prototypes/);

    // Every one of those checks is in the action record with the chat it came from.
    const actions = (await api("owner", "GET", "entitlements/actions")).body.actions.filter(a => a.userId === lee);
    assert.ok(actions.some(a => a.chatId === "chat_app" && a.verdict === "allowed") && actions.some(a => a.chatId === "chat_site" && a.verdict === "waiting"));
  } finally { config.agentCapabilities = before; fs.rmSync(workspace, { recursive: true, force: true }); }
});

test("with owners checked, an owner's agent waits like anyone's, and another owner decides when there is one", async () => {
  const before = { ...config.agentCapabilities };
  config.agentCapabilities = { mode: "ask", waitSeconds: 0, owners: "ask" };
  const ana = people.owner.id;
  const decide = (id, decision) => api("owner", "POST", `entitlements/${encodeURIComponent(id)}/people/${ana}`, { decision });
  try {
    assert.deepEqual((await api("owner", "GET", "entitlements")).body.capabilities, { mode: "ask", owners: "ask" });
    // Ana is the only owner. Her agent is held, the action log says waiting (not allowed-owner), and she is the one told.
    await pushed(0); pushes.length = 0;
    const held = await use("owner", ["fs-write"], "Run: rm -rf build");
    assert.equal(held.verdict, "wait");
    assert.match(held.message, /^Servant is holding this: An owner has been asked to allow Filesystem write for Ana Ruiz/);
    assert.deepEqual((await pushed(1)).map(p => [p.to, p.body]), [["push-owner", "Ana Ruiz's agent needs Filesystem write"]]);
    const latest = (await api("owner", "GET", "entitlements/actions")).body.actions.find(a => a.userId === ana);
    assert.deepEqual([latest.verdict, latest.detail], ["waiting", "Run: rm -rf build"]);
    // The only owner decides her own request, so a one-owner server is not locked out.
    assert.equal((await decide("native-fs-write", "once")).status, 200);
    assert.equal((await use("owner", ["fs-write"], "Run: rm -rf build")).verdict, "allow");
    assert.equal((await use("owner", ["fs-write"], "Run: rm -rf build again")).verdict, "wait", "allowed once, then asked again");

    // A second owner joins: now Ana's own request is no longer hers to decide.
    mod.mutateStateForTest(state => { state.users.usr_ben = { id: "usr_ben", name: "Ben Ortiz", role: "owner", createdAt: Date.now() }; });
    const refused = await decide("native-fs-write", "grant");
    assert.deepEqual([refused.status, refused.body.error.code], [403, "forbidden"]);
    assert.equal((await use("owner", ["fs-write"], "Run: rm -rf build again")).verdict, "wait");
    // Ana still decides for other people.
    assert.equal((await use("sam", ["github-read"], "Run: gh pr list")).verdict === "allow" || (await api("owner", "POST", `entitlements/native-github-read/people/${people.sam.id}`, { decision: "grant" })).status === 200, true);

    // Without the setting, an owner's agent is not held, as before.
    config.agentCapabilities = { mode: "ask", waitSeconds: 0 };
    assert.equal((await use("owner", ["fs-write", "github-write"], "Run: git push")).verdict, "allow");
  } finally {
    mod.mutateStateForTest(state => { delete state.users.usr_ben; });
    config.agentCapabilities = before;
  }
});
