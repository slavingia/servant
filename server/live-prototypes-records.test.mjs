// Discard on a server that keeps records (docs/records-management.md): the work a live prototype's chat made is not
// destroyed. It is committed to the chat's branch, which stays; only the folder and the development server go.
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
const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "servant-live-records-")));
process.env.SERVANT_DATA_DIR = directory;
process.env.SERVANT_PUSH_CONFIG = path.join(directory, "push.json");
fs.writeFileSync(process.env.SERVANT_PUSH_CONFIG, "{}");
Object.assign(process.env, fakeMote(directory).env);
const sh = (cwd, ...args) => execFileSync(args[0], args.slice(1), { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const origin = path.join(directory, "origin.git"), checkout = path.join(directory, "example-app"), root = path.join(directory, "wt");
sh(directory, "git", "init", "--quiet", "--bare", "--initial-branch=main", origin);
sh(directory, "git", "clone", "--quiet", origin, checkout);
fs.writeFileSync(path.join(checkout, "app.txt"), "What do you need?\n");
fs.writeFileSync(path.join(checkout, ".gitignore"), "installed.txt\n");
for (const [k, v] of [["user.name", "Pat Tester"], ["user.email", "pat@example.gov"], ["commit.gpgsign", "false"]]) sh(checkout, "git", "config", k, v);
sh(checkout, "git", "add", "-A"); sh(checkout, "git", "commit", "--quiet", "-m", "Start"); sh(checkout, "git", "push", "--quiet", "origin", "HEAD:main"); sh(checkout, "git", "remote", "set-head", "origin", "main");
const config = { host: "127.0.0.1", port: 0, name: "Example team", agentName: "Agent", publicUrl: "https://team.example.gov", discoveryUrl: "", adminKey: "", recordsPreservation: { enabled: true },
  livePrototypes: { root }, agent: { command: FAKE_MOTE, home: path.join(directory, "agent", "home"), cwd: directory } };
fs.writeFileSync(path.join(directory, "projects.json"), JSON.stringify({ projects: [{ id: "example-app", name: "Example app", path: checkout, workflow: "main", rules: [], owners: [], access: { merge: [], write: [], read: [] }, files: [], stages: [], releases: [], live: fakeLive() }] }));

let server, base;
const pat = { id: "usr_pat", token: crypto.randomBytes(32).toString("base64url") };
before(async () => {
  const mod = await import("./server.mjs"); server = await mod.startServer(config); base = `http://127.0.0.1:${server.address().port}`;
  mod.mutateStateForTest(state => {
    state.users[pat.id] = { id: pat.id, name: "Pat Tester", role: "owner", createdAt: Date.now(), agentTier: 3 };
    state.devices[crypto.createHash("sha256").update(pat.token).digest("hex")] = { id: "dev_pat", userId: pat.id, label: "Phone", createdAt: Date.now(), lastSeenAt: Date.now() };
  });
});
after(async () => { await server?.shutdown(); fs.rmSync(directory, { recursive: true, force: true }); });
async function api(method, route) {
  const response = await testFetch(directory, `${base}/v1/${route}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${pat.token}` }, ...(method === "POST" ? { body: JSON.stringify({ projectId: "example-app", mode: "live" }) } : {}) });
  return { status: response.status, body: await response.json() };
}

test("with records kept, Discard keeps the work on the chat's branch and says so", async () => {
  const made = await api("POST", "chats");
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.chat.id, worktree = path.join(root, `live-${liveShort(id)}`), branch = `live/${liveShort(id)}`;
  for (let i = 0; i < 400 && (await api("POST", `chats/${id}/live/open`)).body.live.state !== "running"; i++) await sleep(50);
  fs.writeFileSync(path.join(worktree, "app.txt"), "Pay now\n");
  const gone = await api("POST", `chats/${id}/live/discard`);
  assert.equal(gone.status, 200, JSON.stringify(gone.body));
  assert.deepEqual({ state: gone.body.live.state, branch: gone.body.live.result.branch }, { state: "discarded", branch });
  assert.equal(fs.existsSync(worktree), false);
  assert.equal(sh(checkout, "git", "show", `${branch}:app.txt`), "Pay now", "what was changed and never committed is on the branch");
  const said = (await api("GET", `chats/${id}/messages`)).body.messages.pop().text;
  assert.equal(said, `Pat Tester discarded this prototype. The preview is closed and its copy of the code removed. The work is kept on the branch \`${branch}\`, because this server keeps records.`);
  assert.equal(sh(directory, "git", "-C", origin, "log", "--format=%s", "main"), "Start");
});

test("config.json's livePrototypes block reaches the server", async () => {
  const { loadConfig } = await import("./server.mjs");
  fs.writeFileSync(path.join(directory, "config.json"), JSON.stringify({ ...config, port: 8787, livePrototypes: { root: "~/elsewhere", max: 3, idleMinutes: 10 } }));
  assert.deepEqual(loadConfig().livePrototypes, { root: "~/elsewhere", max: 3, idleMinutes: 10 });
  fs.writeFileSync(path.join(directory, "config.json"), JSON.stringify({ ...config, port: 8787, livePrototypes: ["no"] }));
  assert.equal(loadConfig().livePrototypes, undefined);
  fs.rmSync(path.join(directory, "config.json"));
});
