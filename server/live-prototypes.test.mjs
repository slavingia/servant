import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { TOKEN_IDLE_MS, TOKEN_MAX_MS, TOKEN_RECHECK_MS, createLivePrototypes, liveEnv, liveSettings, liveShort } from "./live-prototypes.mjs";
import { fakeLive } from "./live-fixture.mjs";
import { fakeAsPerson } from "./run-as-fixture.mjs";

const sh = (cwd, ...args) => execFileSync(args[0], args.slice(1), { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

// A project the way a server has one: a checkout with an origin, and a `live` block that runs the stand-in app.
function fixture(t, live = fakeLive()) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "live-prototypes-")));
  const origin = path.join(dir, "origin.git"), checkout = path.join(dir, "example-app"), root = path.join(dir, "wt");
  sh(dir, "git", "init", "--quiet", "--bare", "--initial-branch=main", origin);
  sh(dir, "git", "clone", "--quiet", origin, checkout);
  fs.writeFileSync(path.join(checkout, "app.txt"), "What do you need?\n");
  fs.writeFileSync(path.join(checkout, ".gitignore"), "installed.txt\n"); // what the stand-in install leaves, as node_modules would be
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
  assert.equal(liveSettings({ path: "~/x", live: { frame: "desktop" } }).frame, "desktop", "a website is shown wide");
  assert.equal("frame" in liveSettings({ path: "~/x", live: { frame: "billboard" } }), false, "anything else is a phone");
  assert.equal(liveSettings({ path: "~/x", live: { cookies: true } }).cookies, true);
  assert.equal("cookies" in liveSettings({ path: "~/x", live: { cookies: "yes" } }), false, "off unless it is turned on");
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
  assert.deepEqual(live.status("cht_idle"), { state: "stopped", stoppedFor: "idle", idleMinutes: 30, viewers: 0 });
  assert.equal(alive(pid), false, "the process is gone");
  assert.equal(live.ready("cht_idle"), true, "the worktree stays");
  // Opening the chat brings it back, without installing again.
  fs.rmSync(path.join(live.paths("cht_idle").worktree, "installed.txt"));
  live.open("cht_idle", f.project);
  await until(live, "cht_idle", ["running"]);
  assert.equal(fs.existsSync(path.join(live.paths("cht_idle").worktree, "installed.txt")), false);
  assert.match(await page(live, live.grant("cht_idle", { userId: "usr_pat" }).token), /What do you need\?/);
});

test("whether there is anything to merge is what Merge itself would find, and looking writes nothing", async t => {
  const f = fixture(t), live = f.make();
  assert.equal(await live.changed("cht_new"), null, "no copy yet: it can't be told");
  live.open("cht_new", f.project);
  await until(live, "cht_new", ["running"]);
  const { worktree } = live.paths("cht_new");
  const now = () => live.changed("cht_new");
  assert.equal(now(), now(), "two panels asking at once share one look");
  assert.equal(await now(), false, "what the install left is ignored, and nothing else is there");
  fs.writeFileSync(path.join(worktree, "app.txt"), "Pay now\n");
  assert.equal(await now(), true, "a file the agent changed");
  sh(worktree, "git", "-c", "user.name=Pat Tester", "-c", "user.email=pat@example.gov", "-c", "commit.gpgsign=false", "commit", "--quiet", "-am", "Along the way");
  assert.equal(await now(), true, "committed along the way is still a change");
  fs.writeFileSync(path.join(worktree, "app.txt"), "What do you need?\n");
  assert.equal(await now(), false, "put back to what main has");
  fs.mkdirSync(path.join(worktree, "screens")); assert.equal(await now(), false, "an empty folder is nothing to git");
  fs.writeFileSync(path.join(worktree, "screens", "new.txt"), "x");
  assert.equal(await now(), true, "a new file");
  assert.ok(sh(worktree, "git", "status", "--porcelain").includes("?? screens/"), "it was not added");
  assert.equal(sh(worktree, "git", "diff", "--cached", "--name-only"), "");
  // Main moving on is not a change made here.
  fs.rmSync(path.join(worktree, "screens"), { recursive: true });
  fs.writeFileSync(path.join(f.checkout, "other.txt"), "x"); sh(f.checkout, "git", "add", "-A"); sh(f.checkout, "git", "commit", "--quiet", "-m", "Other"); sh(f.checkout, "git", "push", "--quiet", "origin", "HEAD:main");
  sh(worktree, "git", "fetch", "--quiet", "origin");
  assert.equal(await now(), false);
  assert.equal((await live.merge("cht_new", f.project, { title: "x" })).error, "Nothing has changed yet, so there is nothing to merge", "and Merge agrees");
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

// Merge (docs/live-prototyping.md#merge).
const originLog = (f, ref = "main") => sh(f.dir, "git", "-C", f.origin, "log", "--format=%s|%an|%ae", ref).split("\n");
const originFile = (f, file, ref = "main") => sh(f.dir, "git", "-C", f.origin, "show", `${ref}:${file}`);
// Someone else lands work on main while the chat is open.
function elsewhere(f, file, text) {
  fs.writeFileSync(path.join(f.checkout, file), text);
  sh(f.checkout, "git", "add", "-A"); sh(f.checkout, "git", "commit", "--quiet", "-m", `Change ${file}`); sh(f.checkout, "git", "push", "--quiet", "origin", "HEAD:main");
}
const pat = { name: "Pat Tester", email: "pat@example.gov" };

test("merge to main: one commit on top of the latest main, checked, pushed, and the worktree and branch are gone", async t => {
  const ran = "ran.txt";
  const f = fixture(t, fakeLive({ checks: [{ name: "Words", command: ["node", "-e", `require("fs").appendFileSync(${JSON.stringify(path.join(os.tmpdir(), "x"))}.slice(0,0)+process.env.RAN, process.env.CI + "\\n")`] }], env: { RAN: "" } }));
  f.project.live.env.RAN = path.join(f.dir, ran);
  const live = f.make();
  live.open("cht_m", f.project);
  await until(live, "cht_m", ["running"]);
  const p = live.paths("cht_m"), pid = live._sessions.get("cht_m").child.pid, grant = live.grant("cht_m", { userId: "usr_pat" });
  fs.writeFileSync(path.join(p.worktree, "app.txt"), "Pay now\n");
  // The agent committed part of it along the way, against what it was told. It still lands as one commit.
  sh(p.worktree, "git", "-c", "user.name=Agent", "-c", "user.email=agent@example.gov", "commit", "--quiet", "-am", "wip");
  fs.writeFileSync(path.join(p.worktree, "new-screen.txt"), "Refund status\n");
  elsewhere(f, "other.txt", "Landed meanwhile\n");
  const result = await live.merge("cht_m", f.project, { title: "Make the heading say Pay now", body: "From a live prototype chat", author: pat });
  assert.deepEqual({ ok: result.ok, kind: result.kind, branch: result.branch }, { ok: true, kind: "main", branch: "main" });
  assert.deepEqual(originLog(f), ["Make the heading say Pay now|Pat Tester|pat@example.gov", "Change other.txt|Pat Tester|pat@example.gov", "Start|Pat Tester|pat@example.gov"]);
  assert.equal(sh(f.dir, "git", "-C", f.origin, "rev-parse", "main"), result.sha);
  assert.equal(originFile(f, "app.txt"), "Pay now");
  assert.equal(originFile(f, "new-screen.txt"), "Refund status");
  assert.equal(originFile(f, "other.txt"), "Landed meanwhile");
  assert.throws(() => originFile(f, "installed.txt"), "what the install left is not part of the work");
  assert.equal(fs.readFileSync(path.join(f.dir, ran), "utf8"), "1\n", "the check ran once, with CI set");
  assert.equal(fs.existsSync(p.worktree), false);
  assert.ok(!sh(f.checkout, "git", "branch", "--format=%(refname:short)").split("\n").includes(p.branch));
  assert.equal(alive(pid), false);
  assert.equal(live.resolve(grant.token), null);
  assert.equal(fs.readFileSync(path.join(f.checkout, "app.txt"), "utf8"), "What do you need?\n", "the project's own checkout was not touched");
});

test("a repository with no origin: the worktree starts from its own main, and Merge lands there, moving a checkout that has main open", async t => {
  const f = fixture(t);
  sh(f.checkout, "git", "remote", "remove", "origin");
  sh(f.checkout, "git", "switch", "--quiet", "-c", "someone-elses-work");
  fs.writeFileSync(path.join(f.checkout, "theirs.txt"), "Not committed\n");
  const live = f.make();
  const land = async (chatId, words) => {
    live.open(chatId, f.project);
    await until(live, chatId, ["running"]);
    assert.equal(sh(live.paths(chatId).worktree, "git", "rev-parse", "HEAD"), sh(f.checkout, "git", "rev-parse", "main"), "it starts from main, not the branch the checkout is on");
    fs.writeFileSync(path.join(live.paths(chatId).worktree, "app.txt"), words);
    return live.merge(chatId, f.project, { title: `Say ${words.trim()}`, body: "", author: pat });
  };
  const first = await land("cht_l1", "Pay now\n");
  assert.deepEqual({ ok: first.ok, kind: first.kind, branch: first.branch }, { ok: true, kind: "main", branch: "main" });
  assert.equal(sh(f.checkout, "git", "rev-parse", "main"), first.sha);
  assert.equal(sh(f.checkout, "git", "show", "main:app.txt"), "Pay now");
  assert.equal(sh(f.checkout, "git", "branch", "--show-current"), "someone-elses-work", "the checkout stays on its branch");
  assert.equal(fs.readFileSync(path.join(f.checkout, "app.txt"), "utf8"), "What do you need?\n");

  // With main open in the checkout, the checkout moves with it and keeps what was not committed.
  sh(f.checkout, "git", "switch", "--quiet", "main");
  const second = await land("cht_l2", "Pay later\n");
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(sh(f.checkout, "git", "rev-parse", "HEAD"), second.sha);
  assert.equal(fs.readFileSync(path.join(f.checkout, "app.txt"), "utf8"), "Pay later\n");
  assert.equal(fs.readFileSync(path.join(f.checkout, "theirs.txt"), "utf8"), "Not committed\n");

  // Uncommitted changes in the same file: nothing moves, and it says why.
  fs.writeFileSync(path.join(f.checkout, "app.txt"), "Half typed\n");
  const third = await land("cht_l3", "Pay soon\n");
  assert.equal(third.ok, false);
  assert.match(third.error, /main is open in .*uncommitted changes are in the same files/);
  assert.equal(sh(f.checkout, "git", "rev-parse", "main"), second.sha);
  assert.equal(fs.readFileSync(path.join(f.checkout, "app.txt"), "utf8"), "Half typed\n");

  const pr = await live.merge("cht_l3", { ...f.project, workflow: "pr" }, { title: "x", body: "", author: pat });
  assert.match(pr.error, /no origin to open a pull request on/);
});

test("a check that fails stops the merge: nothing is pushed, the output is kept, and the chat carries on", async t => {
  const f = fixture(t, fakeLive({ checks: [{ name: "Types", command: ["node", "-e", "setTimeout(() => { console.error('app.txt(1): heading is not a number'); process.exit(2); }, 400)"] }, { name: "Never", command: ["node", "-e", "require('fs').writeFileSync('never.txt','')"] }] }));
  const live = f.make();
  live.open("cht_c", f.project);
  await until(live, "cht_c", ["running"]);
  const p = live.paths("cht_c");
  fs.writeFileSync(path.join(p.worktree, "app.txt"), "Pay now\n");
  const going = live.merge("cht_c", f.project, { title: "Pay now", author: pat });
  const during = await until(live, "cht_c", ["merging"]);
  assert.ok(during.step);
  assert.equal((await live.merge("cht_c", f.project, { title: "Again" })).error, "A merge of this chat is already under way");
  const result = await going;
  assert.equal(result.ok, false);
  assert.equal(result.step, "Checking: Types");
  assert.equal(result.error, "Types did not pass, so nothing was merged");
  assert.match(result.output, /heading is not a number/);
  assert.deepEqual(originLog(f), ["Start|Pat Tester|pat@example.gov"]);
  assert.equal(fs.existsSync(path.join(p.worktree, "never.txt")), false, "later checks did not run");
  assert.equal(live.status("cht_c").state, "running", "the app is still up");
  assert.equal(fs.readFileSync(path.join(p.worktree, "app.txt"), "utf8"), "Pay now\n");
  // Put right, the same chat merges.
  f.project.live.checks = [];
  assert.equal((await live.merge("cht_c", f.project, { title: "Pay now", author: pat })).ok, true);
  assert.equal(originLog(f)[0], "Pay now|Pat Tester|pat@example.gov");
});

test("main changed in the same place: the merge says so, and leaves the work as it was", async t => {
  const f = fixture(t), live = f.make();
  live.open("cht_x", f.project);
  await until(live, "cht_x", ["running"]);
  const p = live.paths("cht_x");
  fs.writeFileSync(path.join(p.worktree, "app.txt"), "Pay now\n");
  elsewhere(f, "app.txt", "Pay later\n");
  const result = await live.merge("cht_x", f.project, { title: "Pay now", author: pat });
  assert.equal(result.ok, false);
  assert.match(result.error, /^main has changed in the same places since this chat started\. Ask the agent to bring in origin\/main/);
  assert.match(result.output, /app\.txt/);
  assert.equal(fs.readFileSync(path.join(p.worktree, "app.txt"), "utf8"), "Pay now\n");
  assert.equal(sh(p.worktree, "git", "status", "--porcelain"), "", "no rebase left half done");
  assert.equal(originFile(f, "app.txt"), "Pay later");
  // The agent brings main in and settles it; the next Merge lands one commit.
  try { sh(p.worktree, "git", "merge", "origin/main"); } catch { /* the conflict */ }
  fs.writeFileSync(path.join(p.worktree, "app.txt"), "Pay now or later\n");
  const again = await live.merge("cht_x", f.project, { title: "Pay now", author: pat });
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(originFile(f, "app.txt"), "Pay now or later");
  assert.deepEqual(originLog(f).slice(0, 2), ["Pay now|Pat Tester|pat@example.gov", "Change app.txt|Pat Tester|pat@example.gov"]);
});

test("nothing changed, nothing to merge", async t => {
  const f = fixture(t), live = f.make();
  live.open("cht_n", f.project);
  await until(live, "cht_n", ["running"]);
  const result = await live.merge("cht_n", f.project, { title: "Nothing" });
  assert.deepEqual(result, { ok: false, step: "Saving the changes", error: "Nothing has changed yet, so there is nothing to merge" });
  assert.equal(live.status("cht_n").state, "running");
  assert.equal((await live.merge("cht_gone", f.project, { title: "x" })).error, "This chat's copy of the code is not on the server any more");
});

test("a pull request project: the branch is pushed and a pull request opened, and main is left alone", async t => {
  const f = fixture(t, fakeLive({ checks: [{ name: "Never", command: ["node", "-e", "process.exit(1)"] }] }));
  f.project.workflow = "pr";
  // A stand-in gh: it writes down what it was asked and answers with the pull request's address.
  const asked = path.join(f.dir, "gh.json"), gh = path.join(f.dir, "gh");
  fs.writeFileSync(gh, `#!${process.execPath}\nrequire("fs").writeFileSync(${JSON.stringify(asked)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), servant: Object.keys(process.env).filter(k => k.startsWith("SERVANT_")) }));\nif (process.env.GH_FAILS) { console.error("gh: not signed in"); process.exit(1); }\nconsole.log("https://github.com/example-org/example-app/pull/12");\n`, { mode: 0o755 });
  const live = f.make({ gh });
  live.open("cht_p", f.project);
  await until(live, "cht_p", ["running"]);
  const p = live.paths("cht_p");
  fs.writeFileSync(path.join(p.worktree, "app.txt"), "Pay now\n");
  process.env.GH_FAILS = "1";
  t.after(() => { delete process.env.GH_FAILS; });
  const failed = await live.merge("cht_p", f.project, { title: "Pay now", author: pat });
  assert.equal(failed.ok, false);
  assert.match(failed.error, /was pushed, but the pull request could not be opened: gh: not signed in/);
  assert.equal(fs.existsSync(p.worktree), true);
  delete process.env.GH_FAILS;
  const result = await live.merge("cht_p", f.project, { title: "Pay now", body: "Asked for in chat", author: pat });
  assert.deepEqual({ ok: result.ok, kind: result.kind, url: result.url, branch: result.branch }, { ok: true, kind: "pr", url: "https://github.com/example-org/example-app/pull/12", branch: p.branch });
  const said = JSON.parse(fs.readFileSync(asked, "utf8"));
  assert.deepEqual(said.args, ["pr", "create", "--base", "main", "--head", p.branch, "--title", "Pay now", "--body", "Asked for in chat"]);
  assert.deepEqual(said.servant, []);
  assert.deepEqual(originLog(f), ["Start|Pat Tester|pat@example.gov"], "main is not pushed to, and the checks are the pull request's to run");
  assert.deepEqual(originLog(f, p.branch), ["Pay now|Pat Tester|pat@example.gov", "Start|Pat Tester|pat@example.gov"]);
  assert.equal(fs.existsSync(p.worktree), false);
});

test("shutting down ends a check that is running, and the merge says why it stopped", async t => {
  const f = fixture(t, fakeLive({ checks: [{ name: "Slow", command: ["node", "-e", "setTimeout(() => {}, 60000)"] }] })), live = f.make();
  live.open("cht_s", f.project);
  await until(live, "cht_s", ["running"]);
  fs.writeFileSync(path.join(live.paths("cht_s").worktree, "app.txt"), "Pay now\n");
  const going = live.merge("cht_s", f.project, { title: "Pay now", author: pat });
  while (live.status("cht_s").step !== "Checking: Slow") await sleep(25);
  await sleep(200);
  await live.close();
  const result = await going;
  assert.equal(result.error, "The server stopped while the checks ran, so nothing was merged. Press Merge again");
  assert.deepEqual(originLog(f), ["Start|Pat Tester|pat@example.gov"]);
});

test("where people are kept apart, a chat's code is cloned, installed and run as its own person, in their folder", async t => {
  const f = fixture(t), as = fakeAsPerson(t, f.dir), live = f.make({ personOf: id => ({ cht_pat: "usr_pat", cht_jo: "usr_jo" })[id], marks: path.join(f.dir, "marks") });
  assert.ok(live.plan("cht_new", f.project, "usr_pat").worktree.startsWith(path.join(as.people, "usr_pat")), "planned before the chat is saved");
  live.open("cht_pat", f.project); await until(live, "cht_pat", ["running"]);
  const mine = live.paths("cht_pat").worktree;
  assert.ok(mine.startsWith(path.join(as.people, "usr_pat", "wt")));
  assert.deepEqual([...new Set(as.ran().map(line => line.split(" ")[0]))], ["usr_pat"]);
  for (const command of ["git", process.execPath]) assert.ok(as.ran().some(line => line.startsWith(`usr_pat ${command}`)), command);
  assert.equal(sh(mine, "git", "config", "--get", "remote.origin.url"), f.origin, "their clone pushes where the project's does");
  assert.equal(fs.existsSync(f.root), false); assert.equal(sh(f.checkout, "git", "worktree", "list").split("\n").length, 1, "the shared checkout is not written to");
  live.open("cht_jo", f.project); await until(live, "cht_jo", ["running"]);
  assert.ok(live.paths("cht_jo").worktree.startsWith(path.join(as.people, "usr_jo")));
  // The project's own preview runs its code too, so it is nobody's, and never the server's.
  await live.stop("cht_pat"); live.open("main:example-app", f.project, { checkout: true }); await until(live, "main:example-app", ["running"]);
  assert.ok(as.ran().at(-1).startsWith("project_example-app "));
  // A chat whose person isn't known runs nothing.
  live.open("cht_nobody", f.project); assert.match((await until(live, "cht_nobody", ["failed", "waiting"])).error || "", /./);
  assert.ok(!as.ran().some(line => line.startsWith(" ")));
  fs.writeFileSync(path.join(mine, "app.txt"), "Pay now\n");
  const merged = await live.merge("cht_pat", f.project, { title: "Pay now" });
  assert.equal(merged.ok, true, merged.error); assert.equal(sh(f.origin, "git", "show", "main:app.txt"), "Pay now");
});

test("with one agent for the team, every chat's code is the agent's, and a prototype begun before stays with its person", async t => {
  const f = fixture(t), as = fakeAsPerson(t, f.dir), people = { personOf: id => ({ cht_pat: "usr_pat", cht_jo: "usr_jo" })[id], marks: path.join(f.dir, "marks") };
  const before = f.make(people);
  before.open("cht_pat", f.project); await until(before, "cht_pat", ["running"]);
  const mine = before.paths("cht_pat").worktree; fs.writeFileSync(path.join(mine, "app.txt"), "Pay now\n"); await before.stop("cht_pat");
  process.env.SERVANT_AGENT_USER = "team";
  const live = f.make(people);
  assert.ok(live.plan("cht_new", f.project, "usr_pat").worktree.startsWith(path.join(as.people, "team", "wt")));
  live.open("cht_jo", f.project); await until(live, "cht_jo", ["running"]);
  assert.ok(live.paths("cht_jo").worktree.startsWith(path.join(as.people, "team", "wt")));
  assert.ok(as.ran().at(-1).startsWith("team "));
  assert.equal(live.paths("cht_pat").worktree, mine, "its work is where it was");
  const merged = await live.merge("cht_pat", f.project, { title: "Pay now" });
  assert.equal(merged.ok, true, merged.error); assert.equal(sh(f.origin, "git", "show", "main:app.txt"), "Pay now");
});
