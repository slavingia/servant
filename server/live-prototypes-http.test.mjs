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
export default ({ text }) => { const said = /heading say (Pay [a-z]+)/i.exec(text); if (said) fs.writeFileSync("app.txt", said[1] + "\\n"); return "Changed it in " + process.cwd(); };` });
Object.assign(process.env, agent.env);
const sh = (cwd, ...args) => execFileSync(args[0], args.slice(1), { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const origin = path.join(directory, "origin.git"), checkout = path.join(directory, "example-app"), root = path.join(directory, "wt");
sh(directory, "git", "init", "--quiet", "--bare", "--initial-branch=main", origin);
sh(directory, "git", "clone", "--quiet", origin, checkout);
fs.writeFileSync(path.join(checkout, "app.txt"), "What do you need?\n");
fs.writeFileSync(path.join(checkout, ".gitignore"), "installed.txt\n");
for (const [k, v] of [["user.name", "Pat Tester"], ["user.email", "pat@example.gov"], ["commit.gpgsign", "false"]]) sh(checkout, "git", "config", k, v);
sh(checkout, "git", "add", "-A"); sh(checkout, "git", "commit", "--quiet", "-m", "Start"); sh(checkout, "git", "push", "--quiet", "origin", "HEAD:main"); sh(checkout, "git", "remote", "set-head", "origin", "main");

const config = { host: "127.0.0.1", port: 0, name: "Example team", agentName: "Agent", publicUrl: "https://team.example.gov", discoveryUrl: "", adminKey: "",
  livePrototypes: { root, max: 2 }, agent: { command: FAKE_MOTE, home: path.join(directory, "agent", "home"), cwd: directory } };
const people = { ana: { name: "Ana Ruiz", role: "owner" }, pat: { name: "Pat Tester", role: "member" }, sam: { name: "Sam Lee", role: "member" }, lee: { name: "Lee Wong", role: "member" } };
const project = extra => ({ name: "Example app", repo: "example-org/example-app", path: checkout, workflow: "main", rules: [], owners: [], access: { merge: [], write: ["usr_pat"], read: ["usr_sam"] }, files: [], stages: [], releases: [], ...extra });
// A stand-in gh for the pull request project: it answers with the pull request's address.
const gh = path.join(directory, "gh");
fs.writeFileSync(gh, `#!${process.execPath}\nconsole.log("https://github.com/example-org/example-app/pull/12");\n`, { mode: 0o755 });
config.livePrototypes.gh = gh;
const failing = { name: "Types", command: ["node", "-e", "console.error('app.txt(1): heading is not a number'); process.exit(2)"] };
fs.writeFileSync(path.join(directory, "projects.json"), JSON.stringify({ projects: [project({ id: "example-app", live: fakeLive({ checks: [{ name: "Words", command: ["node", "-e", "process.exit(0)"] }] }) }), project({ id: "no-live", name: "No live" }),
  project({ id: "checked-app", name: "Checked app", live: fakeLive({ checks: [failing] }) }), project({ id: "pr-app", name: "PR app", workflow: "pr", live: fakeLive({ checks: [failing], frame: "desktop" }) })] }));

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
  assert.deepEqual(list.body.projects.map(p => [p.id, p.live]), [["example-app", true], ["no-live", false], ["checked-app", true], ["pr-app", true]]);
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
  assert.equal(mine.changed, false, "nothing to land yet");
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
  let has; for (let i = 0; i < 100 && !has; i++) { has = (await api("pat", "GET", `chats/${chatId}/live`)).body.live.changed; if (!has) await sleep(50); }
  assert.equal(has, true, "and the button that lands it can be pressed");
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

// Merge and Discard (docs/live-prototyping.md#merge).
const originLog = (ref = "main") => sh(directory, "git", "-C", origin, "log", "--format=%s|%an", ref).split("\n");
async function ask(who, id, text) {
  const replies = async () => (await api(who, "GET", `chats/${id}/messages`)).body.messages.filter(m => m.role === "assistant").length;
  const had = await replies();
  const sent = await testFetch(directory, `${base}/v1/chats/${id}/messages`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${people[who].token}` }, body: JSON.stringify({ text, requestId: `request_${crypto.randomUUID()}` }) });
  assert.ok(sent.status < 300);
  await sent.text();
  // The reply is in the chat, and its turn has ended.
  for (let i = 0; i < 300; i++) { if (await replies() > had && !((await api(who, "GET", `chats/${id}/turns`)).body.turns || []).some(t => t.canStop)) return; await sleep(50); }
  assert.fail("the agent never finished");
}
async function started(who, projectId, { open = true } = {}) {
  const made = await api(who, "POST", "chats", { projectId, mode: "live" });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  if (open) await opened(who, made.body.chat.id);
  return made.body.chat.id;
}
async function settled(who, id) {
  for (let i = 0; i < 400; i++) { const { live } = (await api(who, "GET", `chats/${id}/live`)).body; if (live.state !== "merging") return live; await sleep(50); }
  assert.fail("the merge never ended");
}
const lastLine = async (who, id) => (await api(who, "GET", `chats/${id}/messages`)).body.messages.filter(m => m.role === "assistant").pop().text;

test("merging to main needs merge access; it runs the checks, pushes one commit, closes the preview and says so in the chat", async () => {
  const id = await started("pat", "example-app"), worktree = path.join(root, `live-${liveShort(id)}`);
  const token = (await opened("pat", id)).path;
  await ask("pat", id, "Make the heading say Pay now");
  const before = (await api("pat", "GET", `chats/${id}/live`)).body.live;
  assert.deepEqual({ canMerge: before.canMerge, mergeNeeds: before.mergeNeeds, canDiscard: before.canDiscard, workflow: before.workflow }, { canMerge: false, mergeNeeds: "merge", canDiscard: true, workflow: "main" });
  const refused = await api("pat", "POST", `chats/${id}/live/merge`);
  assert.equal(refused.status, 403);
  assert.match(refused.body.error.message, /^Merging to main needs merge access to Example app/);
  assert.deepEqual(originLog(), ["Start|Pat Tester"]);
  // Ana owns the server, so she can read the chat and merge in any project.
  assert.equal((await api("ana", "GET", `chats/${id}/live`)).body.live.canMerge, true);
  const going = await api("ana", "POST", `chats/${id}/live/merge`);
  assert.equal(going.status, 202, JSON.stringify(going.body));
  const done = await settled("ana", id);
  assert.equal(done.state, "merged");
  assert.deepEqual({ kind: done.result.kind, branch: done.result.branch, by: done.result.by, canMerge: done.canMerge, canDiscard: done.canDiscard }, { kind: "main", branch: "main", by: "usr_ana", canMerge: false, canDiscard: false });
  const log = originLog();
  assert.equal(log.length, 2);
  assert.match(log[0], /\|Ana Ruiz$/);
  assert.equal(sh(directory, "git", "-C", origin, "rev-parse", "main"), done.result.sha);
  assert.equal(sh(directory, "git", "-C", origin, "show", "main:app.txt"), "Pay now");
  assert.match(sh(directory, "git", "-C", origin, "log", "-1", "--format=%b", "main"), /Prototyped in a Servant chat by Ana Ruiz\./);
  assert.equal(await lastLine("pat", id), `Ana Ruiz merged this to main as \`${done.result.sha.slice(0, 7)}\`. The checks passed: Words.\n\nThe preview is closed and its copy of the code removed.`);
  assert.equal(fs.existsSync(worktree), false);
  assert.equal((await fetch(`${base}${token}`)).status, 404);
  const chat = (await api("pat", "GET", `chats/${id}`)).body.chat;
  assert.deepEqual({ mode: chat.mode, status: chat.live.status, kind: chat.live.result.kind }, { mode: "live", status: "merged", kind: "main" });
  assert.equal((await api("ana", "POST", `chats/${id}/live/merge`)).body.error.code, "live_ended");
  assert.equal((await api("pat", "POST", `chats/${id}/live/discard`)).body.error.code, "live_ended");
  assert.equal((await api("pat", "POST", `chats/${id}/live/open`)).body.live.path, undefined, "nothing starts again");
});

test("a failing check is written in the chat and told to the agent; Discard then throws the work and the branch away", async () => {
  const id = await started("ana", "checked-app"), worktree = path.join(root, `live-${liveShort(id)}`), branch = `live/${liveShort(id)}`;
  await ask("ana", id, "Make the heading say Pay later");
  assert.equal((await api("ana", "POST", `chats/${id}/live/merge`)).status, 202);
  const after = await settled("ana", id);
  assert.equal(after.state, "running", "the app is still up");
  assert.deepEqual({ step: after.failed.step, error: after.failed.error }, { step: "Checking: Types", error: "Types did not pass, so nothing was merged" });
  assert.equal(await lastLine("ana", id), "Merge did not finish. Types did not pass, so nothing was merged.\n\n```\napp.txt(1): heading is not a number\n```\n\nThe preview is as it was.");
  assert.equal(originLog().length, 2, "nothing more on main");
  await ask("ana", id, "Fix what the check found");
  assert.match(agent.sent().pop().text, /The person pressed Merge and it did not finish \(Checking: Types\): Types did not pass, so nothing was merged\nWhat it printed:\napp\.txt\(1\): heading is not a number/);
  // Discard: not for someone who only reads the chat.
  assert.equal((await api("ana", "PATCH", `chats/${id}`, { projectShared: true })).status, 200);
  assert.equal((await api("pat", "POST", `chats/${id}/live/discard`)).status, 403);
  const gone = await api("ana", "POST", `chats/${id}/live/discard`);
  assert.equal(gone.status, 200, JSON.stringify(gone.body));
  assert.deepEqual({ state: gone.body.live.state, kind: gone.body.live.result.kind }, { state: "discarded", kind: "discarded" });
  assert.equal(fs.existsSync(worktree), false);
  assert.ok(!sh(checkout, "git", "branch", "--format=%(refname:short)").split("\n").includes(branch));
  assert.equal(await lastLine("ana", id), "Ana Ruiz discarded this prototype. The preview is closed and its copy of the code removed. Its changes were not kept.");
  assert.equal(originLog().length, 2);
});

test("a pull request project: write access is enough, a pull request is opened, and main is not pushed to", async () => {
  const id = await started("pat", "pr-app"), branch = `live/${liveShort(id)}`;
  await ask("pat", id, "Make the heading say Pay soon");
  assert.equal((await api("pat", "GET", `chats/${id}/live`)).body.live.canMerge, true);
  assert.equal((await api("pat", "GET", `chats/${id}/live`)).body.live.frame, "desktop", "a project that says its app is a website has it shown wide");
  assert.equal((await api("pat", "GET", "projects/pr-app/live")).body.live.frame, "desktop", "and so does its preview of local main");
  assert.equal((await api("pat", "POST", `chats/${id}/live/merge`)).status, 202);
  const done = await settled("pat", id);
  assert.deepEqual({ state: done.state, kind: done.result.kind, url: done.result.url }, { state: "merged", kind: "pr", url: "https://github.com/example-org/example-app/pull/12" });
  assert.equal(originLog().length, 2, "main is as it was, and the failing check was not Servant's to run");
  assert.equal(sh(directory, "git", "-C", origin, "show", `${branch}:app.txt`), "Pay soon");
  assert.match(await lastLine("pat", id), /^Pat Tester opened a pull request: https:\/\/github\.com\/example-org\/example-app\/pull\/12\n\nIt has one commit, `[a-f0-9]{7}`, on the branch `live\/[a-f0-9]{10}`\. Nothing was merged: that is for the pull request\./);
});

test("a project's preview of local main runs in its own checkout, for anyone who can see the project", async () => {
  const was = fs.readFileSync(path.join(checkout, "app.txt"), "utf8");
  fs.writeFileSync(path.join(checkout, "app.txt"), "Straight from main\n");
  try {
    assert.equal((await api("lee", "POST", "projects/example-app/live/open")).status, 404, "not in the project at all");
    assert.equal((await api("sam", "POST", "projects/no-live/live/open")).body.error.code, "live_unavailable");
    const worktrees = fs.existsSync(root) ? fs.readdirSync(root).sort() : [];
    let at;
    for (let i = 0; i < 400 && !at; i++) {
      const { status, body } = await api("sam", "POST", "projects/example-app/live/open");
      assert.equal(status, 200, JSON.stringify(body));
      assert.notEqual(body.live.state, "failed", body.live.error);
      if (body.live.state === "running" && body.live.path) at = body.live; else await sleep(50);
    }
    assert.ok(at, "the development server never started");
    assert.equal(at.branch, "main");
    assert.equal(at.canMerge, false);
    assert.equal(at.frame, undefined, "a phone app unless the project says otherwise");
    assert.match(await (await fetch(`${base}${at.path}`)).text(), /Straight from main/, "what is in the checkout now, not a copy");
    assert.deepEqual(fs.existsSync(root) ? fs.readdirSync(root).sort() : [], worktrees, "no worktree was made");
    assert.equal((await api("sam", "GET", "projects/example-app/live")).body.live.state, "running");
  } finally { fs.writeFileSync(path.join(checkout, "app.txt"), was); }
});

test("someone taken off the project gets no more work from the agent there, and an owner can still discard what they left", async () => {
  const added = await api("ana", "POST", "projects/example-app/people", { userId: "usr_lee", level: "write" });
  assert.ok(added.status < 300, JSON.stringify(added.body));
  const id = await started("lee", "example-app"), worktree = path.join(root, `live-${liveShort(id)}`);
  await ask("lee", id, "Make the heading say Pay soon");
  const replies = agent.sent().length;
  // The project can't go while its prototypes are open: nobody could land or discard them.
  const kept = await api("ana", "DELETE", "projects/example-app");
  assert.equal(kept.status, 409); assert.equal(kept.body.error.code, "live_open");
  assert.equal((await api("ana", "DELETE", "projects/example-app/people/usr_lee")).status, 200);
  const refused = await api("lee", "POST", `chats/${id}/messages`, { text: "Make the heading say Pay never", requestId: "request_removed" });
  assert.equal(refused.status, 403); assert.equal(refused.body.error.code, "project_access");
  assert.equal(agent.sent().length, replies, "the agent was not started");
  assert.equal(fs.readFileSync(path.join(worktree, "app.txt"), "utf8"), "Pay soon\n");
  assert.equal((await api("lee", "POST", `chats/${id}/live/open`)).status, 404);
  const gone = await api("ana", "POST", `chats/${id}/live/discard`);
  assert.equal(gone.status, 200, JSON.stringify(gone.body)); assert.equal(fs.existsSync(worktree), false);
});

test("a first message needs no running preview; when the app's copy can't be made it is kept, and says why at once", async () => {
  // No preview was opened: the agent's copy is made for the message itself.
  const id = await started("ana", "example-app", { open: false });
  await ask("ana", id, "Make the heading say Pay early");
  assert.equal(fs.readFileSync(path.join(root, `live-${liveShort(id)}`, "app.txt"), "utf8"), "Pay early\n");
  assert.equal((await api("ana", "POST", `chats/${id}/live/discard`)).status, 200);
  const broken = await started("ana", "example-app", { open: false }), moved = `${checkout}.away`, replies = agent.sent().length;
  fs.renameSync(checkout, moved);
  try {
    const began = Date.now();
    // No reply will come, so it is the failure that is waited for.
    const sent = await testFetch(directory, `${base}/v1/chats/${broken}/messages`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${people.ana.token}` }, body: JSON.stringify({ text: "Make the heading say Pay late", requestId: "request_pay_late_1" }) });
    await sent.text();
    for (let i = 0; i < 2200 && (await api("ana", "GET", `chats/${broken}/turns`)).body.turns[0]?.status !== "failed"; i++) await sleep(25);
    assert.ok(Date.now() - began < 60_000, "not after three minutes");
  } finally { fs.renameSync(moved, checkout); }
  assert.equal(agent.sent().length, replies);
  assert.equal((await api("ana", "GET", `chats/${broken}/messages`)).body.messages.at(-1).text, "Make the heading say Pay late");
  const [turn] = (await api("ana", "GET", `chats/${broken}/turns`)).body.turns;
  assert.equal(turn.status, "failed"); assert.match(turn.problem, /^The agent couldn't start, because the app's copy isn't ready\. Example app's checkout was not found/);
  assert.equal((await api("ana", "POST", `chats/${broken}/turns/${turn.id}/retry`)).status, 202);
  for (let i = 0; i < 300 && agent.sent().length === replies; i++) await sleep(50);
  assert.match(agent.sent().at(-1).text, /Make the heading say Pay late/);
});
