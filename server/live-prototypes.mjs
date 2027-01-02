// Live prototyping, the sessions (docs/live-prototyping.md). One per "Prototype the app" chat:
//   a git worktree of the project's checkout, on a branch of its own, with its own installed dependencies
//   the app's development server, started in it on a free port on 127.0.0.1, stopped when nobody uses it
//   the tokens that let a signed-in person's preview frame reach that server through live-proxy.mjs
// What must outlive a restart (where the worktree is, its branch) is kept on the chat by server.mjs. Everything here
// is in memory and comes back on demand: a development server is started again when its chat is opened.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { expandPath } from "./projects.mjs";
import { agentUser, personDir, portsOf, separate, spawnAs } from "./run-as.mjs";

export const DEFAULT_MAX = 2;
export const DEFAULT_IDLE_MS = 30 * 60_000;
export const TOKEN_IDLE_MS = 30 * 60_000;
export const TOKEN_MAX_MS = 12 * 60 * 60_000;
// How often a token's person is looked up again: someone who lost the chat keeps a preview at most this long.
export const TOKEN_RECHECK_MS = 30_000;
const DEFAULT_INSTALL = ["npm", "ci"];
const DEFAULT_COMMAND = ["npx", "expo", "start", "--web", "--port", "{port}"];
const hash = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const words = (value, fallback) => Array.isArray(value) && value.length && value.every(v => typeof v === "string" && v && v.length <= 400) && value.length <= 40 ? [...value] : fallback;
// A folder inside the repository: no "..", nothing absolute.
const inside = value => { const p = typeof value === "string" ? value.replace(/^\.?\/+|\/+$/g, "") : ""; return p && !p.split("/").some(s => s === ".." || s === "" || s.includes("\0")) && p.length <= 200 ? p : ""; };

/**
 * How a project says its app is run, from the `live` block in projects.json, or null when it has none or no checkout.
 * { app, install, command, env, checks } and, for an app made for a wide screen, frame: "desktop", and for one that signs
 * people in with cookies, cookies: true: see docs/live-prototyping.md.
 */
export function liveSettings(project) {
  const live = project?.live;
  if (!live || typeof live !== "object" || Array.isArray(live) || !project.path) return null;
  const env = {};
  if (live.env && typeof live.env === "object" && !Array.isArray(live.env)) {
    for (const [name, value] of Object.entries(live.env)) if (/^[A-Za-z_][A-Za-z0-9_]{0,80}$/.test(name) && ["string", "number", "boolean"].includes(typeof value)) env[name] = String(value).slice(0, 2000);
  }
  const checks = (Array.isArray(live.checks) ? live.checks : []).slice(0, 10).map((check, index) => {
    const command = words(check?.command, null);
    return command ? { name: typeof check.name === "string" && check.name.trim() ? check.name.trim().slice(0, 60) : `Check ${index + 1}`, command, ...(check.cwd === undefined ? {} : { cwd: inside(check.cwd) }) } : null;
  }).filter(Boolean);
  return { app: inside(live.app), install: live.install === false ? null : words(live.install, DEFAULT_INSTALL), command: words(live.command, DEFAULT_COMMAND), env, checks, ...(live.frame === "desktop" ? { frame: "desktop" } : {}), ...(live.cookies === true ? { cookies: true } : {}) };
}

/** The short name a chat's worktree and branch carry: `live-<short>` and `live/<short>`. */
export const liveShort = chatId => hash(chatId).slice(0, 10);

/** Run a command to its end. Never throws: { code, out } with the end of what it printed. */
export function runCommand(command, args, { cwd, env = process.env, timeoutMs = 10 * 60_000, keep = 6000, started, person } = {}) {
  return new Promise(resolve => {
    let out = "", child, done = false;
    const finish = code => { if (done) return; done = true; clearTimeout(timer); resolve({ code, out: out.trim() }); };
    try { const options = { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true };
      child = person === undefined ? spawn(command, args, options) : spawnAs(person, command, args, options); }
    catch (error) { return resolve({ code: 127, out: String(error.message || error) }); }
    started?.(child);
    const timer = setTimeout(() => { out += `\nStopped after ${Math.round(timeoutMs / 1000)} seconds.`; try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ } finish(124); }, timeoutMs);
    const take = chunk => { out = (out + chunk).slice(-keep); };
    child.stdout.on("data", take); child.stderr.on("data", take);
    child.on("error", error => { out += String(error.message || error); finish(127); });
    child.on("close", code => finish(code ?? 1));
  });
}

// What a development server or a check is started with: this computer's environment without Servant's own
// variables, and without CI, which makes Expo stop watching files.
export function liveEnv(extra = {}, base = process.env) {
  const env = Object.fromEntries(Object.entries(base).filter(([name]) => !/^(SERVANT_|NODE_OPTIONS$|NODE_ENV$|NODE_TEST|CI$)/.test(name)));
  return { ...env, EXPO_NO_TELEMETRY: "1", EXPO_NO_DOTENV: "1", BROWSER: "none", ...extra };
}

const freePort = (wanted = 0) => new Promise((resolve, reject) => {
  const listener = net.createServer();
  listener.once("error", reject);
  listener.listen(wanted, "127.0.0.1", () => { const { port } = listener.address(); listener.close(() => resolve(port)); });
});
const answers = port => new Promise(resolve => {
  const request = http.request({ host: "127.0.0.1", port, method: "HEAD", path: "/", timeout: 2000, agent: false }, response => { response.resume(); resolve(true); });
  request.on("timeout", () => { request.destroy(); resolve(false); });
  request.on("error", () => resolve(false));
  request.end();
});

const children = new Set();
const killAll = () => { for (const child of children) { try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ } } };
process.once("exit", killAll);

/**
 * root       where worktrees go (~/wt)
 * marks      where the notes of what is ready and installed go (beside the worktrees)
 * personOf   chatId => whose chat it is: its code runs as their agent's user, where that isn't the server's (run-as.mjs)
 * max        development servers running at once
 * idleMs     how long one runs with no preview request and no agent turn
 * busy       chatId => whether the agent is working in that chat right now
 */
export function createLivePrototypes({ root = path.join(os.homedir(), "wt"), marks = root, max = DEFAULT_MAX, idleMs = DEFAULT_IDLE_MS, busy = () => false, personOf = () => "", clock = Date.now,
  startTimeoutMs = 5 * 60_000, installTimeoutMs = 20 * 60_000, checkTimeoutMs = 30 * 60_000, sweepMs = 60_000, gh = "gh", log = console } = {}) {
  const sessions = new Map(); // chat id -> session
  const tokens = new Map();   // token hash -> grant
  const limits = { max, idleMs };
  let closed = false, ports = Promise.resolve();
  const reserved = new Set();

  // Whose chat it is, remembered: the chat may be gone by the time its folder is. A project's own preview is no person's.
  const owners = new Map();
  const personFor = chatId => {
    if (!separate()) return "";
    const known = owners.get(chatId);
    if (known) return known;
    if (chatId.startsWith("main:")) return `project_${chatId.slice(5)}`;
    // One begun before the team had one agent stays with the person whose files it is, until it is merged or discarded.
    const own = personOf(chatId), theirs = own && path.join(personDir(own), "wt", `live-${liveShort(chatId)}`);
    const person = own ? agentUser(own, fs.existsSync(theirs) ? theirs : undefined) : "";
    if (person) owners.set(chatId, person);
    return person;
  };
  // Where the agent is another user it has a clone of its own, which borrows the project's checkout and never writes to it.
  const repoOf = (chatId, project) => separate() && project ? path.join(personDir(personFor(chatId)), "repos", project.id) : expandPath(project?.path || "");
  const rootOf = chatId => separate() ? path.join(personDir(personFor(chatId)), "wt") : root;
  const paths = chatId => { const short = liveShort(chatId); return { short, worktree: path.join(rootOf(chatId), `live-${short}`), branch: `live/${short}`, ready: path.join(marks, `.live-${short}.ready`), installed: path.join(marks, `.live-${short}.installed`) }; };
  const git = (chatId, repo, args, options) => runCommand("git", ["-C", repo, ...args], { timeoutMs: 120_000, env: liveEnv(), person: personFor(chatId), ...options });
  async function ownClone(chatId, project) {
    const from = expandPath(project.path), repo = repoOf(chatId, project), person = personFor(chatId), done = path.join(repo, ".git", "servant-ready");
    if (!separate() || fs.existsSync(done) || !fs.existsSync(path.join(from, ".git"))) return;
    const run = (command, ...args) => runCommand(command, args, { timeoutMs: 300_000, env: liveEnv(), person });
    await run("rm", "-rf", repo);
    const made = await run("git", "clone", "--quiet", "--shared", "--no-checkout", from, repo);
    if (made.code !== 0) throw new Error(`${project.name} could not be copied for the agent: ${said(made.out)}`);
    const origin = await run("git", "-C", from, "config", "--get", "remote.origin.url");
    if (origin.code === 0) await run("git", "-C", repo, "remote", "set-url", "origin", origin.out);
    await run("touch", done);
  }

  /** The names a chat's live prototype will have. Decided before anything exists, so the chat can be saved at once. */
  function plan(chatId, project, person) {
    if (person && separate()) owners.set(chatId, agentUser(person)); // the chat isn't saved yet
    const settings = liveSettings(project);
    if (!settings) return null;
    const p = paths(chatId);
    return { short: p.short, worktree: p.worktree, branch: p.branch, app: settings.app };
  }

  /** The branch a project's work lands on: what origin calls its default, else the checkout's own. */
  async function defaultBranch(chatId, repo) {
    const head = await git(chatId, repo, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
    if (head.code === 0 && head.out.startsWith("origin/")) return { name: head.out.slice(7), remote: true };
    for (const name of ["main", "master"]) if ((await git(chatId, repo, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${name}`])).code === 0) return { name, remote: true };
    // A repository with no origin (kept only on this computer): its own main, whatever branch its checkout is on.
    for (const name of ["main", "master"]) if ((await git(chatId, repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`])).code === 0) return { name, remote: false };
    const local = await git(chatId, repo, ["symbolic-ref", "--short", "HEAD"]);
    return { name: local.code === 0 && local.out ? local.out : "main", remote: false };
  }

  // One git command that changes a repository's worktrees or branches at a time: two at once fight over its locks.
  const queues = new Map();
  function oneAtATime(repo, work) {
    const next = (queues.get(repo) || Promise.resolve()).then(work, work);
    queues.set(repo, next.catch(() => {}));
    return next;
  }
  // What git said went wrong, not the hint under it.
  const said = out => out.split("\n").find(line => /^(fatal|error):/.test(line))?.replace(/^(fatal|error):\s*/, "") || out.split("\n")[0] || "git failed";

  /** Make the worktree. Only the repository's .git is written to: the project's own checkout is not touched. */
  const makeWorktree = (chatId, project) => oneAtATime(repoOf(chatId, project), () => addWorktree(chatId, project));
  async function addWorktree(chatId, project) {
    const p = paths(chatId), repo = repoOf(chatId, project);
    if (fs.existsSync(p.ready) && fs.existsSync(p.worktree)) return { base: fs.readFileSync(p.ready, "utf8").trim() };
    await ownClone(chatId, project);
    if (!fs.existsSync(path.join(repo, ".git"))) throw new Error(`${project.name}'s checkout was not found on the server`);
    if (!separate()) fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(marks, { recursive: true });
    const base = await defaultBranch(chatId, repo);
    if (base.remote) await git(chatId, repo, ["fetch", "--quiet", "origin", base.name]); // offline: the last fetched main will do
    const from = base.remote ? `origin/${base.name}` : base.name;
    const existing = (await git(chatId, repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${p.branch}`])).code === 0;
    const made = await git(chatId, repo, ["worktree", "add", ...(existing ? [p.worktree, p.branch] : ["-b", p.branch, p.worktree, from])]);
    if (made.code !== 0) throw new Error(`The app's copy could not be made: ${said(made.out)}`);
    fs.writeFileSync(p.ready, `${base.name}\n`);
    return { base: base.name };
  }

  const view = s => ({
    state: s.state, ...(s.error ? { error: s.error } : {}), ...(s.stoppedFor ? { stoppedFor: s.stoppedFor } : {}),
    // How long this server lets one go unused, so the panel says the real number.
    ...(s.stoppedFor === "idle" ? { idleMinutes: Math.max(1, Math.round(limits.idleMs / 60_000)) } : {}),
    ...(s.state === "running" ? { startedAt: s.startedAt } : {}), viewers: s.sockets.size,
  });
  const session = chatId => {
    let s = sessions.get(chatId);
    if (!s) { s = { chatId, state: "stopped", sockets: new Set(), lastActivity: clock(), output: "" }; sessions.set(chatId, s); }
    return s;
  };
  const running = () => [...sessions.values()].filter(s => ["preparing", "installing", "starting", "running"].includes(s.state));

  function killChild(s) {
    const child = s.child;
    s.child = null; s.port = null;
    if (!child) return Promise.resolve();
    return new Promise(resolve => {
      const gone = () => { children.delete(child); resolve(); };
      if (child.exitCode !== null || child.signalCode) return gone();
      child.once("exit", gone);
      try { process.kill(-child.pid, "SIGTERM"); } catch { /* gone */ }
      setTimeout(() => { try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ } }, 3000).unref();
    });
  }

  /** Stop a chat's development server. The worktree stays. Its tokens and open sockets end with it. */
  async function stop(chatId, reason = "stopped") {
    const s = sessions.get(chatId);
    if (!s) return;
    s.generation = (s.generation || 0) + 1;
    for (const [key, grant] of tokens) if (grant.chatId === chatId) tokens.delete(key);
    for (const close of [...s.sockets]) close();
    s.sockets.clear();
    s.state = "stopped"; s.stoppedFor = reason; delete s.error;
    await killChild(s);
  }

  // One port is picked at a time, and stays set aside until its development server is listening on it (or has failed),
  // so two starting at once are never handed the same one.
  function takePort(chatId) {
    const next = ports.then(async () => {
      for (let attempt = 0; attempt < 20; attempt++) {
        const range = portsOf(personFor(chatId));
        const port = await freePort(range ? crypto.randomInt(range[0], range[1] + 1) : 0).catch(error => { if (range && error.code === "EADDRINUSE") return 0; throw error; });
        if (port && !reserved.has(port)) { reserved.add(port); return port; }
      }
      throw new Error("No free port for the development server");
    });
    ports = next.catch(() => {});
    return next;
  }

  /** Room for one more development server: stop the one longest unused that nobody has open, or say there is none. */
  async function makeRoom(forChat) {
    while (running().filter(s => s.chatId !== forChat).length >= limits.max) {
      const idle = running().filter(s => s.chatId !== forChat && s.state === "running" && !s.sockets.size && !busy(s.chatId)).sort((a, b) => a.lastActivity - b.lastActivity)[0];
      if (!idle) return false;
      await stop(idle.chatId, "room");
    }
    return true;
  }

  async function start(s, project) {
    const generation = s.generation = (s.generation || 0) + 1;
    const current = () => !closed && s.generation === generation;
    const fail = message => { if (current()) { s.state = "failed"; s.error = message; } };
    try {
      const settings = liveSettings(project);
      if (!settings) return fail("This project doesn't say how to run its app");
      const p = paths(s.chatId);
      s.state = "preparing"; delete s.error; delete s.stoppedFor;
      // The app's own cookies, for each person who has the preview open. They last as long as this session does.
      s.jars = settings.cookies ? s.jars || new Map() : null;
      // A project's own checkout (its preview of local main): run in place. Nothing is made, and dependencies are
      // installed only when the checkout has none, so the people and agents working there are not disturbed.
      const home = s.checkout ? repoOf(s.chatId, project) : p.worktree;
      if (s.checkout && separate()) {
        await ownClone(s.chatId, project);
        const base = await defaultBranch(s.chatId, home);
        await git(s.chatId, home, ["fetch", "--quiet", "origin", base.name]);
        await git(s.chatId, home, ["checkout", "--quiet", "--detach", `origin/${base.name}`]);
      }
      if (s.checkout) { if (!fs.existsSync(path.join(home, ".git"))) return fail(`${project.name}'s checkout was not found on the server`); }
      else await makeWorktree(s.chatId, project);
      if (!current()) return;
      const appDir = settings.app ? path.join(home, settings.app) : home;
      if (!fs.existsSync(appDir)) return fail(`The app's folder "${settings.app}" isn't in the repository`);
      if (settings.install && (s.checkout ? !fs.existsSync(path.join(appDir, "node_modules")) : !fs.existsSync(p.installed))) {
        s.state = "installing";
        const [command, ...args] = settings.install;
        const installed = await runCommand(command, args, { person: personFor(s.chatId), cwd: appDir, env: liveEnv(settings.env), timeoutMs: installTimeoutMs });
        if (!current()) return;
        if (installed.code !== 0) return fail(`Installing the app's dependencies failed:\n${installed.out.slice(-1500)}`);
        if (!s.checkout) fs.writeFileSync(p.installed, `${new Date(clock()).toISOString()}\n`);
      }
      s.state = "starting";
      const port = await takePort(s.chatId);
      try {
        if (!current()) return;
        const fill = value => value.replaceAll("{port}", String(port));
        const [command, ...args] = settings.command.map(fill);
        const env = liveEnv(Object.fromEntries(Object.entries(settings.env).map(([k, v]) => [k, fill(v)])));
        let child;
        try { child = spawnAs(personFor(s.chatId), command, args, { cwd: appDir, env, stdio: ["ignore", "pipe", "pipe"], detached: true }); }
        catch (error) { return fail(`The development server could not start: ${error.message}`); }
        children.add(child);
        s.child = child; s.output = "";
        const take = chunk => { s.output = (s.output + chunk).slice(-4000); };
        child.stdout.on("data", take); child.stderr.on("data", take);
        child.on("error", error => take(String(error.message || error)));
        child.once("exit", () => {
          children.delete(child);
          if (s.child !== child) return;
          // It stopped by itself: say so, and let the next open start it again.
          s.child = null; s.port = null;
          for (const [key, grant] of tokens) if (grant.chatId === s.chatId) tokens.delete(key);
          for (const close of [...s.sockets]) close();
          if (s.state === "running") { s.state = "failed"; s.error = `The development server stopped:\n${s.output.trim().slice(-1500)}`; }
        });
        const until = clock() + startTimeoutMs;
        while (current() && s.child === child && !(await answers(port))) {
          if (clock() > until) { await killChild(s); return fail(`The development server didn't answer in ${Math.round(startTimeoutMs / 60_000)} minutes:\n${s.output.trim().slice(-1500)}`); }
          await sleep(250);
        }
        if (!current()) { if (s.child === child) await killChild(s); return; }
        if (s.child !== child) return fail(`The development server stopped as it started:\n${s.output.trim().slice(-1500)}`);
        s.port = port; s.state = "running"; s.startedAt = clock(); s.lastActivity = clock();
      } finally { reserved.delete(port); }
    } catch (error) { fail(String(error.message || error)); }
  }

  /**
   * The chat was opened: make sure its development server is running or on its way, and say where it is at.
   * Never waits for it; the app asks again. `state` is preparing, installing, starting, running, waiting (no room),
   * stopped or failed. `checkout`: run in the project's own checkout instead of a worktree of the chat's own (a
   * project's live preview of local main, keyed by `main:<project id>`).
   */
  function open(chatId, project, { checkout = false } = {}) {
    const s = session(chatId);
    if (checkout) s.checkout = expandPath(project.path); else delete s.checkout;
    s.lastActivity = clock();
    if (closed || ["preparing", "installing", "starting", "running"].includes(s.state) || s.opening) return view(s);
    s.opening = (async () => {
      try {
        if (!(await makeRoom(chatId))) { s.state = "waiting"; s.error = `${limits.max} live previews are already running. This one starts when one of them is closed or has not been used for a while.`; return; }
        await start(s, project);
      } finally { s.opening = null; }
    })();
    // Shown as on its way at once, so two opens in a row start one server.
    if (s.state === "stopped" || s.state === "failed" || s.state === "waiting") { s.state = "preparing"; delete s.error; }
    return view(s);
  }

  /** A token for one person's preview frame. Only for a running development server. */
  function grant(chatId, { userId, deviceId = "" }) {
    const s = sessions.get(chatId);
    if (!s || s.state !== "running") return null;
    const now = clock();
    for (const [key, g] of tokens) if (now - g.usedAt > TOKEN_IDLE_MS || now - g.createdAt > TOKEN_MAX_MS) tokens.delete(key);
    const token = crypto.randomBytes(16).toString("hex");
    tokens.set(hash(token), { chatId, userId, deviceId, createdAt: now, usedAt: now, checkedAt: now });
    return { token, path: `/l/${token}/`, expiresAt: now + TOKEN_MAX_MS };
  }

  /**
   * Whose preview a token opens: { chatId, port, userId, track } or null. `still(grant)` is asked now and then
   * whether that person may still see it. Using a token counts as use of the development server.
   */
  function resolve(token, still = () => true) {
    const key = hash(token || ""), g = tokens.get(key), now = clock();
    if (!g) return null;
    const s = sessions.get(g.chatId);
    if (!s || s.state !== "running" || !s.port || now - g.usedAt > TOKEN_IDLE_MS || now - g.createdAt > TOKEN_MAX_MS) { tokens.delete(key); return null; }
    if (now - g.checkedAt >= TOKEN_RECHECK_MS) {
      if (!still({ chatId: g.chatId, userId: g.userId, deviceId: g.deviceId })) { tokens.delete(key); return null; }
      g.checkedAt = now;
    }
    g.usedAt = now; s.lastActivity = now;
    if (s.jars && !s.jars.has(g.userId)) s.jars.set(g.userId, new Map());
    return { chatId: g.chatId, port: s.port, userId: g.userId, cookies: s.jars?.get(g.userId) || null,
      /** An open socket belongs to the session: it is closed when the development server stops. */
      track(close) { s.sockets.add(close); return () => s.sockets.delete(close); } };
  }

  /** Stop what nobody is using. Runs on a timer; tests call it. */
  async function sweep() {
    const now = clock();
    for (const s of [...sessions.values()]) {
      if (s.state !== "running") continue;
      if (busy(s.chatId)) { s.lastActivity = now; continue; }
      if (now - s.lastActivity >= limits.idleMs) await stop(s.chatId, "idle");
    }
  }
  const timer = sweepMs ? setInterval(() => { void sweep().catch(error => log.error("[servant] live prototypes:", error.message)); }, sweepMs) : null;
  timer?.unref?.();

  /**
   * The chat is finished with (merged, discarded or deleted): stop the server and remove the worktree. The branch is
   * deleted too when asked; with `keepWork`, changes not yet committed are committed to it first and it stays.
   * Returns what could not be removed, in words, or "".
   */
  async function remove(chatId, project, options = {}) {
    personFor(chatId);
    await stop(chatId, "ended");
    sessions.delete(chatId);
    return oneAtATime(repoOf(chatId, project), () => removeWorktree(chatId, project, options));
  }
  async function removeWorktree(chatId, project, { deleteBranch = false, keepWork = false } = {}) {
    const p = paths(chatId), repo = repoOf(chatId, project);
    const problems = [];
    // What was changed and never committed goes onto the branch first, so removing the folder loses nothing.
    if (keepWork && !deleteBranch && fs.existsSync(p.worktree)) {
      await git(chatId, p.worktree, ["add", "-A"]);
      if ((await git(chatId, p.worktree, ["diff", "--cached", "--quiet"])).code !== 0) {
        const kept = await git(chatId, p.worktree, ["-c", "user.name=Servant", "-c", "user.email=servant@localhost", "commit", "--quiet", "--no-verify", "-m", "Work in progress, kept when its live prototype ended"]);
        if (kept.code !== 0) return `the work could not be saved to ${p.branch}, so its folder ${p.worktree} was left in place: ${said(kept.out)}`;
      }
    }
    if (fs.existsSync(p.worktree)) {
      const removed = repo ? await git(chatId, repo, ["worktree", "remove", "--force", p.worktree]) : { code: 1 };
      if (removed.code !== 0) { if (separate()) await runCommand("rm", ["-rf", p.worktree], { person: personFor(chatId) }); else fs.rmSync(p.worktree, { recursive: true, force: true }); if (repo) await git(chatId, repo, ["worktree", "prune"]); }
      if (fs.existsSync(p.worktree)) problems.push(`the folder ${p.worktree} is still there`);
    }
    for (const file of [p.ready, p.installed]) fs.rmSync(file, { force: true });
    if (deleteBranch && repo) {
      const gone = await git(chatId, repo, ["branch", "-D", p.branch]);
      if (gone.code !== 0 && !/not found/.test(gone.out)) problems.push(`the branch ${p.branch} could not be deleted`);
    }
    return problems.join("; ");
  }

  // Looks under way at whether a chat's copy differs from the branch it left: chat id -> promise.
  const looking = new Map();
  /**
   * Whether there is anything to merge: what Merge itself would find (see land), looked at without writing anything.
   * true or false, or null when it can't be told (no copy yet, a merge under way, git said no). Several
   * panels may ask at once: they share one look.
   */
  function changed(chatId) {
    const p = paths(chatId);
    if (merging.has(chatId) || !fs.existsSync(p.ready) || !fs.existsSync(p.worktree)) return Promise.resolve(null);
    if (looking.has(chatId)) return looking.get(chatId);
    const look = (...args) => git(chatId, p.worktree, ["--no-optional-locks", ...args], { timeoutMs: 10_000 });
    const asking = (async () => {
      const base = fs.readFileSync(p.ready, "utf8").trim();
      let fork = await look("merge-base", "HEAD", `refs/remotes/origin/${base}`);
      if (fork.code !== 0) fork = await look("merge-base", "HEAD", `refs/heads/${base}`);
      if (fork.code !== 0) return null;
      const tracked = await look("diff", "--quiet", fork.out.trim(), "--");
      if (tracked.code === 1) return true;
      if (tracked.code !== 0) return null;
      const added = await look("ls-files", "--others", "--exclude-standard", "--directory", "--no-empty-directory");
      return added.code === 0 ? !!added.out : null;
    })().catch(() => null).finally(() => looking.delete(chatId));
    looking.set(chatId, asking);
    return asking;
  }

  // Merges under way: chat id -> { step }. One per chat at a time.
  const merging = new Map();
  // Checks running now: they are ended when the server shuts down.
  const checking = new Set();
  /**
   * Land a chat's work the way its project lands everything (docs/live-prototyping.md#merge). Everything changed in
   * the worktree becomes one commit on top of the default branch as origin has it now. "main": the project's
   * checks run, then the commit is pushed to the default branch. "pr": the chat's branch is pushed and a pull
   * request opened; nothing is merged. Then the development server stops and the worktree and local branch go.
   * Never throws. { ok: true, kind: "main", sha, branch } or { ok: true, kind: "pr", url, sha, branch }, or
   * { ok: false, step, error, output? } with the worktree as it was, so the chat can carry on.
   */
  async function merge(chatId, project, { title, body = "", author = {} } = {}) {
    if (merging.has(chatId)) return { ok: false, step: "start", error: "A merge of this chat is already under way" };
    const at = { step: "Saving the changes" };
    merging.set(chatId, at);
    try { return await land(chatId, project, { title, body, author }, at); }
    catch (error) { return { ok: false, step: at.step, error: String(error?.message || error) }; }
    finally { merging.delete(chatId); }
  }
  async function land(chatId, project, { title, body, author }, at) {
    const p = paths(chatId), repo = repoOf(chatId, project), settings = liveSettings(project);
    const no = (error, output) => ({ ok: false, step: at.step, error, ...(output ? { output: output.slice(-4000) } : {}) });
    if (!settings || !fs.existsSync(p.worktree)) return no("This chat's copy of the code is not on the server any more");
    const tree = (args, options) => git(chatId, p.worktree, args, options);
    const base = await defaultBranch(chatId, repo);
    // No origin: the work lands on the repository's own branch, and only for a project that commits to main.
    if (!base.remote && project.workflow === "pr") return no(`${project.name}'s checkout has no origin to open a pull request on`);
    const subject = String(title || "").replace(/\s+/g, " ").trim().slice(0, 100) || "Changes from a live prototype";
    const who = ["-c", `user.name=${String(author.name || "Servant").replace(/[\r\n<>]/g, " ").trim() || "Servant"}`, "-c", `user.email=${/^[^\s<>@]+@[^\s<>@]+$/.test(author.email || "") ? author.email : "servant@localhost"}`, "-c", "commit.gpgsign=false"];

    // A merge that was cut short (the server stopped) may have left a rebase half done.
    await tree(["rebase", "--abort"]);
    if (base.remote) {
      const fetched = await tree(["fetch", "--quiet", "origin", base.name]);
      if (fetched.code !== 0) return no(`The latest ${base.name} could not be fetched: ${said(fetched.out)}`, fetched.out);
    }
    const onto = base.remote ? `origin/${base.name}` : base.name;
    const ontoAt = base.remote ? "" : (await tree(["rev-parse", `refs/heads/${base.name}`])).out.trim();
    // What is in the folder is saved first. That also finishes a merge of main the agent settled and left open, so
    // the branch then starts from the main it brought in.
    await tree(["add", "-A"]);
    const open = (await tree(["rev-parse", "--quiet", "--verify", "MERGE_HEAD"])).code === 0;
    if (open || (await tree(["diff", "--cached", "--quiet"])).code !== 0) {
      const saved = await tree([...who, "commit", "--quiet", "--no-verify", "-m", subject]);
      if (saved.code !== 0) return no(`The changes could not be saved: ${said(saved.out)}`, saved.out);
    }
    // One commit for the chat: whatever was committed along the way, since it left main.
    const fork = await tree(["merge-base", "HEAD", onto]);
    if (fork.code !== 0) return no("This chat's branch and the project's have nothing in common");
    await tree(["reset", "--quiet", "--soft", fork.out.trim()]);
    if ((await tree(["diff", "--cached", "--quiet"])).code === 0) return no("Nothing has changed yet, so there is nothing to merge");
    const committed = await tree([...who, "commit", "--quiet", "--no-verify", "-m", subject, ...(body.trim() ? ["-m", body.trim().slice(0, 4000)] : [])]);
    if (committed.code !== 0) return no(`The changes could not be committed: ${said(committed.out)}`, committed.out);

    at.step = `Bringing in the latest ${base.name}`;
    const rebased = await tree([...who, "rebase", onto]);
    if (rebased.code !== 0) {
      const files = (await tree(["diff", "--name-only", "--diff-filter=U"])).out;
      await tree(["rebase", "--abort"]);
      return no(`${base.name} has changed in the same places since this chat started. Ask the agent to bring in ${onto} and settle the differences (git merge ${onto}), then press Merge again`, files ? `Files that differ:\n${files}` : rebased.out);
    }
    const sha = (await tree(["rev-parse", "HEAD"])).out.trim();

    if (project.workflow === "pr") {
      at.step = "Opening the pull request";
      const pushed = await tree(["push", "--quiet", "--force", "origin", `HEAD:refs/heads/${p.branch}`]);
      if (pushed.code !== 0) return no(`The branch could not be pushed: ${said(pushed.out)}`, pushed.out);
      const opened = await runCommand(gh, ["pr", "create", "--base", base.name, "--head", p.branch, "--title", subject, "--body", body.trim() || subject], { person: personFor(chatId), cwd: p.worktree, env: liveEnv(), timeoutMs: 120_000 });
      // A second Merge of the same chat: the pull request is there already, and the push above updated it.
      const url = opened.out.match(/https?:\/\/\S+\/pull\/\d+/)?.[0];
      if (!url) return no(`The branch ${p.branch} was pushed, but the pull request could not be opened: ${opened.out.split("\n").filter(Boolean).pop() || "gh said nothing"}`, opened.out);
      at.step = "Tidying up";
      const left = await remove(chatId, project, { deleteBranch: true });
      return { ok: true, kind: "pr", url, sha, branch: p.branch, ...(left ? { left } : {}) };
    }

    for (const check of settings.checks) {
      at.step = `Checking: ${check.name}`;
      let child;
      const ran = await runCommand(check.command[0], check.command.slice(1), { person: personFor(chatId), cwd: path.join(p.worktree, check.cwd ?? settings.app), env: liveEnv({ ...settings.env, CI: "1" }), timeoutMs: checkTimeoutMs, keep: 12000, started: c => { child = c; checking.add(c); } });
      checking.delete(child);
      if (closed) return no("The server stopped while the checks ran, so nothing was merged. Press Merge again");
      if (ran.code !== 0) return no(`${check.name} did not pass, so nothing was merged`, ran.out);
    }
    at.step = `${base.remote ? "Pushing" : "Committing"} to ${base.name}`;
    if (base.remote) {
      const pushed = await tree(["push", "--quiet", "origin", `HEAD:refs/heads/${base.name}`]);
      if (pushed.code !== 0) return no(/rejected|non-fast-forward|fetch first/.test(pushed.out) ? `${base.name} changed while the checks ran. Press Merge again` : `The push to ${base.name} did not go through: ${said(pushed.out)}`, pushed.out);
    } else {
      // A checkout that has main open is moved forward with it (git keeps its other uncommitted changes, and refuses
      // if they are in the same files); moving only the branch would leave that checkout's files behind it.
      const listed = (await tree(["worktree", "list", "--porcelain"])).out.split("\n\n").map(block => block.split("\n"));
      const holder = listed.find(lines => lines.includes(`branch refs/heads/${base.name}`))?.find(line => line.startsWith("worktree "))?.slice(9);
      const moved = holder
        ? ((await git(chatId, holder, ["rev-parse", "HEAD"])).out.trim() === ontoAt ? await git(chatId, holder, ["merge", "--ff-only", "--quiet", sha]) : { code: 1, out: "" })
        : await tree(["update-ref", "-m", "Merged from a Servant live prototype", `refs/heads/${base.name}`, sha, ontoAt]); // only if main has not moved
      if (moved.code !== 0) return no(holder && moved.out ? `${base.name} is open in ${holder}, and its uncommitted changes are in the same files. Commit or put them away there, then press Merge again` : `${base.name} changed while the checks ran. Press Merge again`, moved.out);
    }
    at.step = "Tidying up";
    const left = await remove(chatId, project, { deleteBranch: true });
    return { ok: true, kind: "main", sha, branch: base.name, ...(left ? { left } : {}) };
  }

  return {
    plan, open, stop, remove, merge, changed, grant, resolve, sweep, makeWorktree, defaultBranch,
    /** Where a chat's development server is at; while its work is being merged, that and the step it is on. */
    status: chatId => { const at = view(sessions.get(chatId) || { state: "stopped", sockets: new Set() }); const m = merging.get(chatId); return m ? { ...at, state: "merging", step: m.step } : at; },
    merging: chatId => merging.has(chatId),
    touch(chatId) { const s = sessions.get(chatId); if (s) s.lastActivity = clock(); },
    /** Whether the worktree exists and is whole: an agent turn waits for this before it works there. */
    ready: chatId => fs.existsSync(paths(chatId).ready) && fs.existsSync(paths(chatId).worktree),
    paths, configure({ max: m, idleMs: i } = {}) { if (Number.isInteger(m) && m > 0) limits.max = m; if (Number.isFinite(i) && i > 0) limits.idleMs = i; },
    _sessions: sessions, _tokens: tokens,
    /** The server is shutting down: every development server stops. Worktrees stay. */
    async close() {
      closed = true;
      clearInterval(timer);
      for (const child of checking) { try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ } }
      await Promise.all([...sessions.keys()].map(chatId => stop(chatId, "shutdown")));
      tokens.clear();
    },
  };
}
