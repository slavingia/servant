// Live prototyping over the real server (docs/live-prototyping.md): a "Prototype the app" chat gets a worktree and a
// development server (the stand-in from live-fixture.mjs, never Expo), the agent works in that worktree, and the
// preview is reached at /l/<token>/ only with a token the signed-in API gave out.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { testFetch } from "./encrypted-test-client.mjs";
import { FAKE_MOTE, fakeMote } from "./fake-mote-control.mjs";
import { fakeLive } from "./live-fixture.mjs";
import { liveShort } from "./live-prototypes.mjs";

for (const key of Object.keys(process.env)) if (/^(SERVANT_|HERMES_)/.test(key) || key === "API_SERVER_KEY") delete process.env[key];
const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "servant-live-http-")));
process.env.SERVANT_DATA_DIR = directory;
process.env.SERVANT_PUSH_CONFIG = path.join(directory, "push.json");
fs.writeFileSync(process.env.SERVANT_PUSH_CONFIG, "{}");
// The stand-in agent does what a real one would: it changes a file where it was started, and says where that was.
const agent = fakeMote(directory, { script: `import fs from "node:fs";
export default ({ text }) => { if (/pay now/i.test(text)) fs.writeFileSync("app.txt", "Pay now\\n"); return "Changed it in " + process.cwd(); };` });
Object.assign(process.env, agent.env);
const sh = (cwd, ...args) => execFileSync(args[0], args.slice(1), { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const origin = path.join(directory, "origin.git"), checkout = path.join(directory, "example-app"), root = path.join(directory, "wt");
sh(directory, "git", "init", "--quiet", "--bare", "--initial-branch=main", origin);
sh(directory, "git", "clone", "--quiet", origin, checkout);
fs.writeFileSync(path.join(checkout, "app.txt"), "What do you need?\n");
for (const [k, v] of [["user.name", "Pat Tester"], ["user.email", "pat@example.gov"], ["commit.gpgsign", "false"]]) sh(checkout, "git", "config", k, v);
sh(checkout, "git", "add", "-A"); sh(checkout, "git", "commit", "--quiet", "-m", "Start"); sh(checkout, "git", "push", "--quiet", "origin", "HEAD:main"); sh(checkout, "git", "remote", "set-head", "origin", "main");

const config = { host: "127.0.0.1", port: 0, name: "Example team", agentName: "Agent", publicUrl: "https://team.example.gov", discoveryUrl: "", adminKey: "",
  livePrototypes: { root, max: 2 }, agent: { command: FAKE_MOTE, home: path.join(directory, "agent", "home"), cwd: directory } };
const people = { ana: { name: "Ana Ruiz", role: "owner" }, pat: { name: "Pat Tester", role: "member" }, sam: { name: "Sam Lee", role: "member" }, lee: { name: "Lee Wong", role: "member" } };
const project = extra => ({ name: "Example app", repo: "example-org/example-app", path: checkout, workflow: "main", rules: [], owners: [], access: { merge: [], write: ["usr_pat"], read: ["usr_sam"] }, files: [], stages: [], releases: [], ...extra });
fs.writeFileSync(path.join(directory, "projects.json"), JSON.stringify({ projects: [project({ id: "example-app", live: fakeLive() }), project({ id: "no-live", name: "No live" })] }));

let server, base, mod;
before(async () => {
  mod = await import("./server.mjs"); server = await mod.startServer(config); base = `http://127.0.0.1:${server.address().port}`;
  mod.mutateStateForTest(state => {
    for (const [key, p] of Object.entries(people)) {
      p.id = `usr_${key}`; p.token = crypto.randomBytes(32).toString("base64url");
      state.users[p.id] = { id: p.id, name: p.name, role: p.role, createdAt: Date.now(), agentTier: 3 };
      state.devices[crypto.createHash("sha256").update(p.token).digest("hex")] = { id: `dev_${key}`, userId: p.id, label: "Phone", createdAt: Date.now(), lastSeenAt: Date.now() };
    }
  });
});
after(async () => { await server?.shutdown(); fs.rmSync(directory, { recursive: true, force: true }); });

async function api(who, method, route, body) {
  const response = await testFetch(directory, `${base}/v1/${route}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${people[who].token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, body: await response.json() };
}
async function opened(who, chatId) {
  for (let i = 0; i < 400; i++) {
    const { status, body } = await api(who, "POST", `chats/${chatId}/live/open`);
    assert.equal(status, 200, JSON.stringify(body));
    if (body.live.state === "running" && body.live.path) return body.live;
    assert.notEqual(body.live.state, "failed", body.live.error);
    await sleep(50);
  }
  assert.fail("the development server never started");
}
let chatId, mine;

test("only someone who can write in a project that says how to run its app can start one", async () => {
  const list = await api("pat", "GET", "projects");
  assert.deepEqual(list.body.projects.map(p => [p.id, p.live]), [["example-app", true], ["no-live", false]]);
  assert.equal((await api("sam", "POST", "chats", { projectId: "example-app", mode: "live" })).status, 403, "read access is not enough");
  assert.equal((await api("lee", "POST", "chats", { projectId: "example-app", mode: "live" })).status, 404, "not in the project at all");
  assert.equal((await api("pat", "POST", "chats", { projectId: "no-live", mode: "live" })).body.error.code, "live_unavailable");
  assert.equal((await api("pat", "POST", "chats", { mode: "live" })).status, 400);
  assert.equal(fs.existsSync(root), false, "nothing was made for any of those");

  const made = await api("pat", "POST", "chats", { projectId: "example-app", mode: "live", title: "Pay button" });
  assert.equal(made.status, 201);
  chatId = made.body.chat.id;
  assert.equal(made.body.chat.mode, "live");
  assert.deepEqual(made.body.chat.live, { status: "open", branch: `live/${liveShort(chatId)}` });
  assert.equal(JSON.stringify(made.body).includes(root), false, "where the worktree is on the server is not the app's business");
});

test("the preview is reached only with a token from the signed-in API, and is served sandboxed", async () => {
  const before = await api("pat", "GET", `chats/${chatId}/live`);
  assert.ok(["preparing", "installing", "starting", "running"].includes(before.body.live.state));
  assert.equal(before.body.live.workflow, "main");
  mine = await opened("pat", chatId);
  assert.match(mine.path, /^\/l\/[a-f0-9]{32}\/$/);
  assert.equal(mine.url, `https://team.example.gov${mine.path}`);
  const page = await fetch(`${base}${mine.path}`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("content-security-policy"), "sandbox allow-scripts allow-forms allow-popups allow-modals");
  const html = await page.text();
  assert.match(html, /What do you need\?/);
  assert.match(html, /data-servant-live data-prefix="\/l\/[a-f0-9]{32}"/);
  const token = mine.path.slice(3, -1);
  // The page's own address after its script has run, and what a reload asks for.
  assert.match(await (await fetch(`${base}/refund-status?__l=${token}`)).text(), /What do you need\?/);
  assert.equal((await fetch(`${base}/l/${token}/chunk.js`)).status, 200);
  assert.equal((await fetch(`${base}/l/${token}`, { redirect: "manual" })).headers.get("location"), `/l/${token}/`);
  // No token, a wrong one, or someone's session instead of one: nothing.
  for (const address of [`/l/${"0".repeat(32)}/`, "/l/", `/l/${token.slice(0, 31)}/`]) assert.equal((await fetch(`${base}${address}`, { headers: { Authorization: `Bearer ${people.pat.token}` } })).status, 404, address);
  assert.notEqual((await fetch(`${base}/refund-status?__l=${"0".repeat(32)}`)).status, 200);
  assert.match(await (await fetch(`${base}/robots.txt`)).text(), /Disallow: \/l\//);
  // The preflight a sandboxed page sends is the proxy's to answer.
  const pre = await fetch(`${base}/l/${token}/symbolicate`, { method: "OPTIONS", headers: { Origin: "null", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" } });
  assert.equal(pre.headers.get("access-control-allow-headers"), "content-type");

  const got = [];
  const ws = new WebSocket(`${base.replace("http", "ws")}/l/${token}/hot`);
  ws.onmessage = m => got.push(JSON.parse(m.data));
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  for (let i = 0; i < 100 && !got.length; i++) await sleep(20);
  assert.equal(got[0].path, "/hot");
  assert.equal((await api("pat", "GET", `chats/${chatId}/live`)).body.live.viewers, 1);
  ws.close();
  const refused = new WebSocket(`${base.replace("http", "ws")}/l/${"0".repeat(32)}/hot`);
  await new Promise(resolve => { refused.onerror = resolve; refused.onopen = () => assert.fail("a socket with a wrong token was let in"); });
});

test("the agent works in the chat's worktree, and what it saves is what the preview shows", async () => {
  const worktree = path.join(root, `live-${liveShort(chatId)}`);
  // The reply comes as a stream of events; reading it to its end is waiting for the turn.
  const sent = await testFetch(directory, `${base}/v1/chats/${chatId}/messages`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${people.pat.token}` }, body: JSON.stringify({ text: "Make the heading say Pay now", requestId: "request_live_1" }) });
  assert.ok(sent.status < 300);
  await sent.text();
  let reply;
  for (let i = 0; i < 300 && !reply; i++) { reply = (await api("pat", "GET", `chats/${chatId}/messages`)).body.messages.find(m => m.role === "assistant"); if (!reply) await sleep(50); }
  assert.equal(reply.text, `Changed it in ${worktree}`);
  assert.equal(fs.readFileSync(path.join(worktree, "app.txt"), "utf8"), "Pay now\n");
  assert.equal(fs.readFileSync(path.join(checkout, "app.txt"), "utf8"), "What do you need?\n", "the project's own checkout is as it was");
  assert.match(await (await fetch(`${base}${mine.path}`)).text(), /Pay now/);
  const [prompt] = agent.sent();
  assert.match(prompt.text, new RegExp(`You work in a git worktree made for this chat, ${worktree} \\(branch live/${liveShort(chatId)}\\)`));
  assert.match(prompt.text, /Don't start another development server/);
  assert.match(prompt.text, /press Merge in this chat, and Servant runs the project's checks and pushes to main/);
  assert.doesNotMatch(prompt.text, /Commit directly to main and push/, "the usual workflow line is not sent: landing is the Merge button");
});

test("someone the chat is shared with gets a token of their own; someone outside the project gets nothing", async () => {
  assert.equal((await api("sam", "POST", `chats/${chatId}/live/open`)).status, 404, "a private chat");
  assert.equal((await api("pat", "PATCH", `chats/${chatId}`, { projectShared: true })).status, 200);
  const theirs = await opened("sam", chatId);
  assert.notEqual(theirs.path, mine.path);
  assert.equal((await fetch(`${base}${theirs.path}`)).status, 200);
  assert.equal((await api("lee", "POST", `chats/${chatId}/live/open`)).status, 404);
  assert.equal((await api("lee", "GET", `chats/${chatId}/live`)).status, 404);
  assert.equal((await api("ana", "GET", `chats/${chatId}/live`)).status, 200, "a server owner can read every chat");
  // It stays with its project while it is open.
  assert.equal((await api("pat", "PATCH", `chats/${chatId}`, { projectId: "no-live" })).body.error.code, "live_open");
  // A chat that is not a live prototype has no such thing.
  const plain = (await api("pat", "POST", "chats", { projectId: "example-app" })).body.chat;
  assert.equal(plain.mode, undefined);
  assert.equal((await api("pat", "GET", `chats/${plain.id}/live`)).status, 404);
});

test("deleting the chat stops the server and removes the worktree, and keeps the work on its branch", async () => {
  const worktree = path.join(root, `live-${liveShort(chatId)}`), branch = `live/${liveShort(chatId)}`;
  assert.equal((await api("pat", "DELETE", `chats/${chatId}`)).status, 200);
  for (let i = 0; i < 200 && fs.existsSync(worktree); i++) await sleep(25);
  assert.equal(fs.existsSync(worktree), false);
  assert.equal((await fetch(`${base}${mine.path}`)).status, 404);
  assert.equal(sh(checkout, "git", "show", `${branch}:app.txt`), "Pay now", "what the agent changed was committed before the folder went");
  assert.equal(sh(checkout, "git", "status", "--porcelain"), "");
});
