import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { TOKEN_IDLE_MS, TOKEN_MAX_MS, TOKEN_RECHECK_MS, createLivePrototypes, liveEnv, liveSettings, liveShort } from "./live-prototypes.mjs";
import { fakeLive } from "./live-fixture.mjs";

const sh = (cwd, ...args) => execFileSync(args[0], args.slice(1), { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

// A project the way a server has one: a checkout with an origin, and a `live` block that runs the stand-in app.
function fixture(t, live = fakeLive()) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "live-prototypes-")));
  const origin = path.join(dir, "origin.git"), checkout = path.join(dir, "example-app"), root = path.join(dir, "wt");
  sh(dir, "git", "init", "--quiet", "--bare", "--initial-branch=main", origin);
  sh(dir, "git", "clone", "--quiet", origin, checkout);
  fs.writeFileSync(path.join(checkout, "app.txt"), "What do you need?\n");
  for (const [k, v] of [["user.name", "Pat Tester"], ["user.email", "pat@example.gov"], ["commit.gpgsign", "false"]]) sh(checkout, "git", "config", k, v);
  sh(checkout, "git", "add", "-A"); sh(checkout, "git", "commit", "--quiet", "-m", "Start"); sh(checkout, "git", "push", "--quiet", "origin", "HEAD:main");
  sh(checkout, "git", "remote", "set-head", "origin", "main");
  let offset = 0;
  const state = { busy: new Set() };
  const make = (options = {}) => {
    const live = createLivePrototypes({ root, sweepMs: 0, clock: () => Date.now() + offset, busy: id => state.busy.has(id), log: { error() {} }, ...options });
    t.after(() => live.close());
    return live;
  };
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, origin, checkout, root, state, make, project: { id: "example-app", name: "Example app", path: checkout, workflow: "main", live }, later: ms => { offset += ms; } };
}
async function until(live, chatId, wanted, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const s = live.status(chatId); if (wanted.includes(s.state)) return s; await sleep(25); }
  assert.fail(`${chatId} is ${JSON.stringify(live.status(chatId))}, not ${wanted}`);
}
const page = async (live, token) => { const at = live.resolve(token); return fetch(`http://127.0.0.1:${at.port}/`).then(r => r.text()); };
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("a project's live block is read with defaults, and nothing in it can leave the repository", () => {
  assert.equal(liveSettings({ path: "~/x" }), null);
  assert.equal(liveSettings({ live: {} }), null, "no checkout, nothing to run");
  assert.deepEqual(liveSettings({ path: "~/x", live: {} }), { app: "", install: ["npm", "ci"], command: ["npx", "expo", "start", "--web", "--port", "{port}"], env: {}, checks: [] });
  const set = liveSettings({ path: "~/x", live: { app: "app/", install: false, command: ["npm", "run", "web"], env: { EXPO_PUBLIC_SAMPLE_DATA: 1, "bad name": "x", NESTED: {} },
    checks: [{ name: "Types", command: ["npx", "tsc", "--noEmit"] }, { command: ["npm", "test"], cwd: "../elsewhere" }, { name: "No command" }] } });
  assert.deepEqual(set, { app: "app", install: null, command: ["npm", "run", "web"], env: { EXPO_PUBLIC_SAMPLE_DATA: "1" },
    checks: [{ name: "Types", command: ["npx", "tsc", "--noEmit"] }, { name: "Check 2", command: ["npm", "test"], cwd: "" }] });
  assert.equal(liveSettings({ path: "~/x", live: { app: "../../etc" } }).app, "");
});

test("a development server never gets Servant's own variables, or CI, which stops Expo watching files", () => {
  const env = liveEnv({ EXPO_PUBLIC_SAMPLE_DATA: "1" }, { PATH: "/bin", SERVANT_DATA_DIR: "/secret", CI: "1", NODE_OPTIONS: "--x", HOME: "/Users/you" });
  assert.deepEqual(env, { PATH: "/bin", HOME: "/Users/you", EXPO_NO_TELEMETRY: "1", EXPO_NO_DOTENV: "1", BROWSER: "none", EXPO_PUBLIC_SAMPLE_DATA: "1" });
});

test("opening a chat makes a worktree on its own branch, installs there, starts the app and hands out a token", async t => {
  const f = fixture(t), live = f.make();
  const plan = live.plan("cht_first", f.project);
  assert.deepEqual(plan, { short: liveShort("cht_first"), worktree: path.join(f.root, `live-${liveShort("cht_first")}`), branch: `live/${liveShort("cht_first")}`, app: "" });
  assert.equal(live.plan("cht_first", { ...f.project, live: undefined }), null);
  assert.equal(live.ready("cht_first"), false);
  assert.equal(live.grant("cht_first", { userId: "usr_pat" }), null, "no token before there is a server");
  assert.equal(live.open("cht_first", f.project).state, "preparing");
  assert.equal(live.open("cht_first", f.project).state, "preparing", "opening twice starts one");
  await until(live, "cht_first", ["running"]);
  assert.equal(live.ready("cht_first"), true);
  assert.equal(sh(plan.worktree, "git", "branch", "--show-current"), plan.branch);
  assert.equal(sh(plan.worktree, "git", "rev-parse", "HEAD"), sh(f.checkout, "git", "rev-parse", "origin/main"));
  assert.equal(fs.readFileSync(path.join(plan.worktree, "installed.txt"), "utf8"), "yes", "its own install, in the worktree");
  assert.equal(fs.existsSync(path.join(f.checkout, "installed.txt")), false, "the project's checkout is not touched");
  assert.equal(sh(f.checkout, "git", "status", "--porcelain"), "");
  assert.equal(sh(f.checkout, "git", "branch", "--show-current"), "main");
  const grant = live.grant("cht_first", { userId: "usr_pat", deviceId: "dev_1" });
  assert.match(grant.token, /^[a-f0-9]{32}$/);
  assert.equal(grant.path, `/l/${grant.token}/`);
  assert.equal(JSON.stringify([...live._tokens.keys()]).includes(grant.token), false, "only a hash of the token is kept");
  assert.match(await page(live, grant.token), /What do you need\?/);
  // The app runs from the worktree: a change saved there is what it serves.
  fs.writeFileSync(path.join(plan.worktree, "app.txt"), "Pay now\n");
  assert.match(await page(live, grant.token), /Pay now/);
  assert.equal(live.resolve("f".repeat(32)), null);
});

test("a token stops with time, with the person's access, and with the development server", async t => {
  const f = fixture(t), live = f.make();
  live.open("cht_tokens", f.project);
  await until(live, "cht_tokens", ["running"]);
  const asked = [];
  let allowed = true;
  const still = grant => { asked.push(grant); return allowed; };
  const a = live.grant("cht_tokens", { userId: "usr_pat", deviceId: "dev_1" }).token;
  assert.equal(live.resolve(a, still).userId, "usr_pat");
  assert.equal(asked.length, 0, "not looked up on every request");
  f.later(TOKEN_RECHECK_MS + 1);
  assert.ok(live.resolve(a, still));
  assert.deepEqual(asked, [{ chatId: "cht_tokens", userId: "usr_pat", deviceId: "dev_1" }]);
  allowed = false;
  f.later(TOKEN_RECHECK_MS + 1);
  assert.equal(live.resolve(a, still), null, "the person lost the chat or the project");
  assert.equal(live.resolve(a), null, "and the token is gone for good");

  const b = live.grant("cht_tokens", { userId: "usr_pat" }).token;
  f.later(TOKEN_IDLE_MS - 1000);
  assert.ok(live.resolve(b), "use keeps it going");
  f.later(TOKEN_IDLE_MS + 1);
  assert.equal(live.resolve(b), null, "half an hour unused");

  const c = live.grant("cht_tokens", { userId: "usr_pat" }).token;
  for (let used = 0; used < TOKEN_MAX_MS; used += TOKEN_IDLE_MS / 2) { f.later(TOKEN_IDLE_MS / 2); live.resolve(c); }
  f.later(1000);
  assert.equal(live.resolve(c), null, "twelve hours, however much it was used");

  const d = live.grant("cht_tokens", { userId: "usr_pat" }).token;
  let closedSockets = 0;
  live.resolve(d).track(() => { closedSockets++; });
  assert.equal(live.status("cht_tokens").viewers, 1);
  await live.stop("cht_tokens");
  assert.equal(live.resolve(d), null);
  assert.equal(closedSockets, 1, "open sockets are closed with it");
  assert.deepEqual(live.status("cht_tokens"), { state: "stopped", stoppedFor: "stopped", viewers: 0 });
});

test("it stops after half an hour with no preview request and no agent turn, and starts again when the chat is opened", async t => {
  const f = fixture(t), live = f.make({ idleMs: 30 * 60_000 });
  live.open("cht_idle", f.project);
  await until(live, "cht_idle", ["running"]);
  const pid = live._sessions.get("cht_idle").child.pid;
  const token = live.grant("cht_idle", { userId: "usr_pat" }).token;
  f.later(20 * 60_000); live.resolve(token);           // a preview request
  f.later(20 * 60_000); await live.sweep();
  assert.equal(live.status("cht_idle").state, "running", "used 20 minutes ago");
  f.state.busy.add("cht_idle");
  f.later(40 * 60_000); await live.sweep();
  assert.equal(live.status("cht_idle").state, "running", "the agent is working in its chat");
  f.state.busy.delete("cht_idle");
  f.later(29 * 60_000); await live.sweep();
  assert.equal(live.status("cht_idle").state, "running");
  f.later(2 * 60_000); await live.sweep();
  assert.deepEqual(live.status("cht_idle"), { state: "stopped", stoppedFor: "idle", viewers: 0 });
  assert.equal(alive(pid), false, "the process is gone");
  assert.equal(live.ready("cht_idle"), true, "the worktree stays");
  // Opening the chat brings it back, without installing again.
  fs.rmSync(path.join(live.paths("cht_idle").worktree, "installed.txt"));
  live.open("cht_idle", f.project);
  await until(live, "cht_idle", ["running"]);
  assert.equal(fs.existsSync(path.join(live.paths("cht_idle").worktree, "installed.txt")), false);
  assert.match(await page(live, live.grant("cht_idle", { userId: "usr_pat" }).token), /What do you need\?/);
});

test("only so many run at once: one more waits while the others are in use, and takes the place of one that is not", async t => {
  const f = fixture(t), live = f.make({ max: 1 });
  live.open("cht_a", f.project);
  await until(live, "cht_a", ["running"]);
  const release = live.resolve(live.grant("cht_a", { userId: "usr_pat" }).token).track(() => {});
  live.open("cht_b", f.project);
  const waiting = await until(live, "cht_b", ["waiting"]);
  assert.match(waiting.error, /1 live previews are already running/);
  assert.equal(live.status("cht_a").state, "running", "someone has it open");
  release();
  f.state.busy.add("cht_a");
  live.open("cht_b", f.project);
  await until(live, "cht_b", ["waiting"]);
  assert.equal(live.status("cht_a").state, "running", "its agent is working");
  f.state.busy.delete("cht_a");
  live.open("cht_b", f.project);
  await until(live, "cht_b", ["running"]);
  assert.deepEqual(live.status("cht_a"), { state: "stopped", stoppedFor: "room", viewers: 0 });
});

test("two starting at once get ports of their own", async t => {
  const f = fixture(t), live = f.make({ max: 3 });
  for (const id of ["cht_1", "cht_2", "cht_3"]) live.open(id, f.project);
  for (const id of ["cht_1", "cht_2", "cht_3"]) await until(live, id, ["running"]);
  const ports = ["cht_1", "cht_2", "cht_3"].map(id => live._sessions.get(id).port);
  assert.equal(new Set(ports).size, 3);
  for (const id of ["cht_1", "cht_2", "cht_3"]) assert.match(await page(live, live.grant(id, { userId: "usr_pat" }).token), /What do you need\?/);
});

test("a failed install or a development server that dies is said in words, and the next open tries again", async t => {
  const f = fixture(t, fakeLive({ install: ["node", "-e", "console.error('lockfile is out of date'); process.exit(1)"] })), live = f.make();
  live.open("cht_bad", f.project);
  const failed = await until(live, "cht_bad", ["failed"]);
  assert.match(failed.error, /Installing the app's dependencies failed:\nlockfile is out of date/);
  f.project.live = fakeLive();
  live.open("cht_bad", f.project);
  await until(live, "cht_bad", ["running"]);
  const token = live.grant("cht_bad", { userId: "usr_pat" }).token;
  process.kill(live._sessions.get("cht_bad").child.pid, "SIGKILL");
  const died = await until(live, "cht_bad", ["failed"]);
  assert.match(died.error, /The development server stopped/);
  assert.equal(live.resolve(token), null);
  live.open("cht_bad", f.project);
  await until(live, "cht_bad", ["running"]);

  const never = f.make({ startTimeoutMs: 600 });
  f.project.live = fakeLive({ command: ["node", "-e", "console.log('Bundling'); setTimeout(() => {}, 60000)"] });
  never.open("cht_slow", f.project);
  assert.match((await until(never, "cht_slow", ["failed"])).error, /didn't answer in 0 minutes:\nBundling/);
  f.project.live = fakeLive({ app: "missing" });
  never.open("cht_nowhere", f.project);
  assert.match((await until(never, "cht_nowhere", ["failed"])).error, /The app's folder "missing" isn't in the repository/);
});

test("removing ends it: the server stops, the worktree goes, and the branch only when asked", async t => {
  const f = fixture(t), live = f.make();
  for (const id of ["cht_keep", "cht_drop"]) live.open(id, f.project);
  for (const id of ["cht_keep", "cht_drop"]) await until(live, id, ["running"]);
  const keep = live.paths("cht_keep"), drop = live.paths("cht_drop");
  const pid = live._sessions.get("cht_drop").child.pid;
  fs.writeFileSync(path.join(drop.worktree, "app.txt"), "Unsaved work\n");
  assert.equal(await live.remove("cht_keep", f.project), "");
  assert.equal(await live.remove("cht_drop", f.project, { deleteBranch: true }), "");
  for (const p of [keep, drop]) { assert.equal(fs.existsSync(p.worktree), false); assert.equal(fs.existsSync(p.ready), false); assert.equal(fs.existsSync(p.installed), false); }
  assert.equal(alive(pid), false);
  const branches = sh(f.checkout, "git", "branch", "--format=%(refname:short)").split("\n");
  assert.ok(branches.includes(keep.branch));
  assert.ok(!branches.includes(drop.branch));
  assert.equal(sh(f.checkout, "git", "worktree", "list").split("\n").length, 1);
  assert.equal(live.status("cht_drop").state, "stopped");
});

test("shutting down stops every development server and leaves the worktrees", async t => {
  const f = fixture(t), live = f.make();
  for (const id of ["cht_x", "cht_y"]) live.open(id, f.project);
  for (const id of ["cht_x", "cht_y"]) await until(live, id, ["running"]);
  const pids = ["cht_x", "cht_y"].map(id => live._sessions.get(id).child.pid);
  await live.close();
  assert.deepEqual(pids.map(alive), [false, false]);
  assert.equal(live.ready("cht_x"), true);
  assert.equal(live.open("cht_x", f.project).state, "stopped", "nothing starts after that");
});
