// Projects: a body of work the team shares. A project carries notes and
// reference files every chat in it sees, an optional GitHub repo and the path
// where the agent works on it, rules people and the agent both follow (the
// workflow: straight to main or pull requests, plus free-text rules) and who
// can read, write or merge. Projects live in projects.json beside the server data
// (docs/projects.md); the repo ships none. Files live on disk.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { safeName } from "./media.mjs";
import { emailAllowed, normalizeEmail } from "./email-verify.mjs";

export const MAX_PROJECTS = 100;
export const MAX_PROJECT_FILES = 25;
export const MAX_PROJECT_FILE = 20 * 1024 * 1024;
export const MAX_NOTES = 8000;
export const MAX_RULES = 30;
export const MAX_PEOPLE = 100;
// Each level includes the ones before it: merge ⊃ write ⊃ read.
export const LEVELS = ["read", "write", "merge"];
export const WORKFLOWS = ["main", "pr"];
// Prototyping chats build in this project: its checkout's components/ and assets/ are the design kit the server serves
// beside every prototype (it needs "path"; "pages" is only for chats made before prototypes moved onto the server).
// Its id is config.json's prototypesProject (default "prototypes"); server.mjs applies it with configureProjects.
export const DEFAULT_PROTOTYPES_PROJECT = "prototypes";
export let VIBE_PROJECT = DEFAULT_PROTOTYPES_PROJECT;
/** Applies config: { prototypesProject } sets VIBE_PROJECT when it is a valid project id, else the default. */
export function configureProjects({ prototypesProject } = {}) {
  VIBE_PROJECT = validProjectId(prototypesProject) ? prototypesProject : DEFAULT_PROTOTYPES_PROJECT;
  return VIBE_PROJECT;
}
// Text files up to this much are inlined for restricted (member) agents, which never get file paths.
const INLINE_TEXT_TOTAL = 24000;
const TEXT = /\.(txt|md|markdown|csv|json|html?|css|js|ts|tsx|yml|yaml)$/i;
const HOME = os.homedir();

const fault = (status, code, message) => Object.assign(new Error(message), { status, code });
export const validProjectId = id => typeof id === "string" && /^[a-z0-9][a-z0-9-]{0,47}$/.test(id);
export const rank = level => LEVELS.indexOf(level);
const lower = s => String(s).toLowerCase();
const text = (value, max) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";

export function cleanName(value) {
  const name = text(value, 60);
  if (!name) throw fault(400, "bad_request", "Give the project a name");
  return name;
}
export function cleanNotes(value) {
  if (typeof value !== "string") throw fault(400, "bad_request", "Notes must be text");
  if (value.length > MAX_NOTES) throw fault(413, "bad_request", `Keep notes under ${MAX_NOTES.toLocaleString("en-US")} characters`);
  return value;
}
export const cleanDescription = value => text(value, 200);
export const cleanPath = value => text(value, 300);
export function cleanRules(value) {
  if (!Array.isArray(value) || value.some(r => typeof r !== "string")) throw fault(400, "bad_request", "Rules must be a list of lines");
  const rules = value.map(r => text(r, 300)).filter(Boolean);
  if (rules.length > MAX_RULES) throw fault(413, "bad_request", `Keep it to ${MAX_RULES} rules`);
  return rules;
}
export function cleanWorkflow(value) {
  if (!WORKFLOWS.includes(value)) throw fault(400, "bad_request", 'Workflow is "main" or "pr"');
  return value;
}
export function cleanRepo(value) {
  const repo = text(value, 100).replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "");
  if (repo && (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split("/").some(p => /^\.+$/.test(p)))) throw fault(400, "bad_request", "A repo looks like owner/name");
  return repo;
}
export function cleanUrl(value) {
  const url = text(value, 300);
  if (url && !/^https:\/\/\S+$/.test(url)) throw fault(400, "bad_request", "Links start with https://");
  return url;
}
export function cleanLevel(value) {
  if (!LEVELS.includes(value)) throw fault(400, "bad_request", "Access is read, write or merge");
  return value;
}
export function cleanLogin(value) {
  const login = text(value, 40).replace(/^@/, "");
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/.test(login)) throw fault(400, "bad_request", "That isn't a GitHub username");
  return login;
}

/**
 * A project's outside reviewers (docs/prototype-reviews.md): business owners and subject matter experts who are not
 * on the server, named once so sharing a prototype or the app preview with them is one press. Each is a work email
 * and a few words on what they are there for ("Product owner"). Naming someone sends nothing and opens nothing:
 * they still get a link only when someone shares with them, and confirm a code each time.
 */
export const MAX_OUTSIDE_REVIEWERS = 10;
export function cleanOutsideReviewers(value, domains) {
  if (!Array.isArray(value)) throw fault(400, "bad_request", "Outside reviewers are a list of work emails, each with a few words on their role");
  const out = [];
  for (const entry of value) {
    const given = typeof entry === "string" ? { email: entry } : entry && typeof entry === "object" ? entry : {};
    const email = normalizeEmail(given.email);
    if (!email) throw fault(400, "email_invalid", `${JSON.stringify(String(given.email ?? "").slice(0, 80))} isn't an email address`);
    if (domains && !emailAllowed(email, domains)) throw fault(403, "email_not_allowed", `${email} can't be a reviewer here. Use an email that ends in ${domains.map(d => (d.includes(".") ? "@" + d : "." + d)).join(" or ")}`);
    if (out.some(r => r.email === email)) continue;
    out.push({ email, label: text(given.label, 60) });
  }
  if (out.length > MAX_OUTSIDE_REVIEWERS) throw fault(413, "bad_request", `Keep it to ${MAX_OUTSIDE_REVIEWERS} outside reviewers`);
  return out;
}
/** A project's outside reviewers as stored, with anything malformed in a hand-edited file left out. */
export const outsideReviewers = project => (Array.isArray(project?.outsideReviewers) ? project.outsideReviewers : [])
  .map(r => ({ email: normalizeEmail(r?.email), label: text(r?.label, 60) })).filter(r => r.email).slice(0, MAX_OUTSIDE_REVIEWERS);
/** A readable id from the name: "Refund tracker" → "refund-tracker", numbered when taken. */
export function slugId(name, taken = new Set()) {
  const base = lower(name).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "project";
  // The prototypes project (VIBE_PROJECT) serves its `path` folder to the public under /p/ and steers every business owner's chats,
  // so a typed name can never become it: it exists only when the server owner puts it in projects.json.
  const unavailable = id => taken.has(id) || id === VIBE_PROJECT;
  let id = base;
  for (let n = 2; unavailable(id); n++) id = `${base}-${n}`;
  return id;
}

export function newProject(body, ownerId, taken, now = Date.now()) {
  const name = cleanName(body.name);
  return { id: slugId(name, taken), name, description: cleanDescription(body.description), notes: cleanNotes(body.notes ?? ""),
    repo: cleanRepo(body.repo), path: cleanPath(body.path), workflow: body.workflow === undefined ? "main" : cleanWorkflow(body.workflow),
    rules: body.rules === undefined ? [] : cleanRules(body.rules),
    owners: [ownerId], access: { merge: [ownerId], write: [], read: [] }, files: [], createdAt: now, updatedAt: now };
}

// ---------- the file ----------

const EMPTY = { people: {}, projects: [] };
// "legacy": { "<old chat project id>": "<project id>" } renames ids that chats saved before projects.json existed.
function cleanLegacy(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out = Object.fromEntries(Object.entries(value).filter(([from, to]) => typeof from === "string" && from && validProjectId(to)));
  return Object.keys(out).length ? out : null;
}
function normalize(data) {
  const list = Array.isArray(data?.projects) ? data.projects : [];
  const legacy = cleanLegacy(data?.legacy);
  return { ...(legacy ? { legacy } : {}), people: data?.people && typeof data.people === "object" ? data.people : {},
    projects: list.filter(p => p && validProjectId(p.id)).map(p => ({ ...p, name: text(p.name, 60) || p.id, notes: typeof p.notes === "string" ? p.notes : "",
      workflow: WORKFLOWS.includes(p.workflow) ? p.workflow : "main", rules: Array.isArray(p.rules) ? p.rules.filter(r => typeof r === "string") : [],
      owners: Array.isArray(p.owners) ? p.owners.map(String) : [], access: Object.fromEntries(LEVELS.map(l => [l, Array.isArray(p.access?.[l]) ? p.access[l].map(String) : []])),
      files: Array.isArray(p.files) ? p.files : [] })) };
}

/**
 * projects.json: { "people": { "<GitHub login>": "<Servant name or id>" }, "projects": [...], "legacy"?: { "<old id>": "<id>" } }.
 * Re-read whenever the file changes on disk, so edits by hand need no restart.
 */
export function createProjectStore(file) {
  let cache = null, stamp = "";
  const read = () => {
    let stat = null;
    try { stat = fs.statSync(file); } catch { /* no file: no projects */ }
    const next = stat ? `${stat.mtimeMs}:${stat.size}` : "";
    if (cache && next === stamp) return cache;
    try { cache = normalize(stat ? JSON.parse(fs.readFileSync(file, "utf8")) : EMPTY); stamp = next; }
    catch (e) { console.error(`[servant] ${file}: ${e.message}`); cache ??= normalize(EMPTY); }
    return cache;
  };
  const save = data => {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(tmp, file);
    cache = null;
  };
  return { file, read, byId: id => read().projects.find(p => p.id === id) || null,
    // Nothing is saved when fn throws (validation errors come out of here).
    mutate(fn) { const data = structuredClone(read()); const out = fn(data); save(data); return out; } };
}

// ---------- people and access ----------

/**
 * Who a key in the file is: a Servant user (by id, or through the people map from a GitHub login), else just a GitHub
 * login. A display name is never an access key: people choose their own names, so matching on one would let anyone
 * rename themselves into someone else's access. Only the people map (set by an admin) may point at a name.
 */
export function resolvePerson(key, users, people = {}) {
  const k = String(key);
  const byName = name => Object.values(users).find(u => !u.removedAt && lower(u.name) === lower(name));
  const direct = Object.hasOwn(users, k) ? users[k] : null;
  if (direct) return { key: k, id: direct.id, name: direct.name };
  const mapped = (Object.hasOwn(people, k) ? people[k] : null) ?? Object.entries(people).find(([login]) => lower(login) === lower(k))?.[1];
  const user = mapped ? (Object.hasOwn(users, mapped) ? users[mapped] : null) || byName(mapped) : null;
  return user ? { key: k, id: user.id, name: user.name, github: k } : { key: k, name: k, github: k };
}

/** Everyone in a project with their highest level. Owners can merge. */
const EVERYONE = "*";
export function projectPeople(project, users, people) {
  const seen = new Map();
  const add = (key, level, owner) => {
    const p = resolvePerson(key, users, people);
    const id = p.id || lower(p.key);
    const prev = seen.get(id);
    if (!prev) return seen.set(id, { ...p, level, owner });
    if (rank(level) > rank(prev.level)) prev.level = level;
    prev.owner ||= owner;
    prev.github ||= p.github;
  };
  for (const level of LEVELS) for (const key of project.access[level]) if (key !== EVERYONE) add(key, level, false);
  for (const key of project.owners) add(key, "merge", true);
  return [...seen.values()].sort((a, b) => rank(b.level) - rank(a.level) || a.name.localeCompare(b.name));
}

/** What this person may do in a project. Servant admins (role owner) see and edit every project. */
export function accessOf(project, user, users, people) {
  const me = user ? projectPeople(project, users, people).find(p => p.id === user.id) : null;
  // "*" in a level is everyone on the server.
  const all = user && !user.removedAt ? LEVELS.filter(l => project.access[l].includes(EVERYONE)).sort((a, b) => rank(b) - rank(a))[0] : undefined;
  const level = all && rank(all) > rank(me?.level) ? all : me?.level ?? null;
  const canEdit = !!me?.owner || user?.role === "owner";
  return { level, owner: !!me?.owner, canEdit, canWrite: canEdit || rank(level) >= rank("write"), visible: canEdit || !!level };
}
export function accessibleProjects(data, user, users) {
  return data.projects.map(project => ({ project, access: accessOf(project, user, users, data.people) })).filter(x => x.access.visible);
}
/** Can this person read a chat because its author shared it with a project they are both in? */
export function projectSharedWith(data, users, chat, viewer) {
  if (!chat?.projectShared || !chat.projectId) return false;
  const project = data.projects.find(p => p.id === chat.projectId);
  return !!project && accessOf(project, viewer, users, data.people).visible;
}

/** Give one person (a Servant user id or GitHub login) exactly this level; owner true/false also changes who owns the project. */
export function setAccess(project, key, level, owner) {
  for (const l of LEVELS) project.access[l] = project.access[l].filter(k => k !== key);
  project.access[level].push(key);
  if (owner === true && !project.owners.includes(key)) project.owners.push(key);
  if (owner === false) project.owners = project.owners.filter(k => k !== key);
}
/** What everyone on the server may do here, or null when only the people listed can open it. */
export const everyoneLevel = project => [...LEVELS].reverse().find(l => project.access[l].includes(EVERYONE)) ?? null;
/** Open a project to everyone on the server at one level, or (null) only to the people listed. */
export function setEveryone(project, value) {
  const level = value === null ? null : cleanLevel(value);
  for (const l of LEVELS) project.access[l] = project.access[l].filter(k => k !== EVERYONE);
  if (level) project.access[level].push(EVERYONE);
}
/** Take someone out entirely: every key that refers to them (id, name or mapped GitHub login) goes. */
export function removeAccess(project, target, users, people) {
  const refers = key => key === target || resolvePerson(key, users, people).id === target;
  for (const l of LEVELS) project.access[l] = project.access[l].filter(k => !refers(k));
  project.owners = project.owners.filter(k => !refers(k));
}

export function projectView(project, access, viewer, users, people, chats = []) {
  const inProject = chats.filter(c => c.projectId === project.id && !c.deletedAt);
  const list = projectPeople(project, users, people);
  const owner = list.find(p => p.owner && p.id) || null;
  return { id: project.id, name: project.name, description: project.description || "", notes: project.notes, repo: project.repo || "", path: project.path || "",
    pages: project.pages || "", workflow: project.workflow, rules: project.rules, files: project.files.map(({ id, name, size }) => ({ id, name, size })),
    outsideReviewers: outsideReviewers(project),
    people: list.map(({ key, id, name, github, level, owner: isOwner }) => ({ key, ...(id ? { id } : {}), name, ...(github ? { github } : {}), level, owner: isOwner })),
    everyone: everyoneLevel(project), access: access.level, canEdit: access.canEdit, canWrite: access.canWrite,
    // Whether "Prototype the app" is offered (docs/live-prototyping.md): the project says how to run its app.
    live: !!(project.live && typeof project.live === "object" && !Array.isArray(project.live) && project.path),
    chatCount: inProject.filter(c => c.userId === viewer.id).length,
    sharedCount: inProject.filter(c => c.userId !== viewer.id && c.projectShared).length,
    // Old app builds read these: a project's releases, which are gone, and the Folders screen's three.
    stages: [], releases: [],
    role: access.canEdit ? "owner" : "member", owner: owner ? { id: owner.id, name: owner.name } : { id: "", name: "Admin" },
    members: list.filter(p => p.id && p.id !== owner?.id).map(p => ({ id: p.id, name: p.name })),
    createdAt: project.createdAt, updatedAt: project.updatedAt };
}

// ---------- files ----------

export function createProjectFiles(directory, { keep = () => false } = {}) {
  const quarantine = (from, label) => {
    if (!fs.existsSync(from)) return;
    const holding = path.join(directory, ".removed", String(Date.now()));
    fs.mkdirSync(holding, { recursive: true, mode: 0o700 });
    fs.renameSync(from, path.join(holding, label.replace(/[^\w.-]+/g, "_")));
  };
  const dir = projectId => path.join(directory, projectId);
  const fileFor = (projectId, file) => path.join(dir(projectId), file.id);
  return {
    add(project, name, bytes, now = Date.now()) {
      const clean = safeName(typeof name === "string" ? name.trim() : "");
      if (!clean || clean === "image") throw fault(400, "bad_request", "Name the file before adding it");
      if (!bytes.length) throw fault(400, "bad_request", "That file is empty");
      if (bytes.length > MAX_PROJECT_FILE) throw fault(413, "attachments", "Choose files under 20 MB each");
      if (project.files.length >= MAX_PROJECT_FILES) throw fault(409, "limit", `A project holds up to ${MAX_PROJECT_FILES} files`);
      const file = { id: `fil_${crypto.randomBytes(9).toString("base64url")}`, name: clean, size: bytes.length, addedAt: now };
      fs.mkdirSync(dir(project.id), { recursive: true, mode: 0o700 });
      fs.writeFileSync(fileFor(project.id, file), bytes, { mode: 0o600 });
      return file;
    },
    // Records preservation (config.recordsPreservation): a removed file or project is moved into `<dir>/.removed/<timestamp>/`, out of view and out of
    // every listing, instead of being deleted. `.removed` is never served: file ids are checked against the project record before any read.
    remove(projectId, file) {
      if (keep()) return void quarantine(fileFor(projectId, file), `${projectId}-${file.id}-${path.basename(fileFor(projectId, file))}`);
      fs.rmSync(fileFor(projectId, file), { force: true });
    },
    removeProject(projectId) {
      if (keep()) return void quarantine(dir(projectId), projectId);
      fs.rmSync(dir(projectId), { recursive: true, force: true });
    },
    // Migration: a folder's files directory becomes the project's.
    adopt(from, projectId) { if (fs.existsSync(from) && !fs.existsSync(dir(projectId))) { fs.mkdirSync(directory, { recursive: true, mode: 0o700 }); fs.renameSync(from, dir(projectId)); } },
    pathOf: fileFor,
    read(projectId, file) { return fs.readFileSync(fileFor(projectId, file)); },
  };
}

// ---------- what the agent is told ----------

export const expandPath = p => p ? p.replace(/^~(?=$|\/)/, HOME) : "";
const previewUrl = (project, folder) => `${project.pages.replace(/\/?$/, "/")}${folder}/`;
export const vibePreview = (project, chat) => project?.pages && chat.vibeFolder ? previewUrl(project, chat.vibeFolder) : "";

/** A short folder name for a new vibe-coding prototype. */
export function vibeFolder(chatId) {
  return `vibe-${chatId.replace(/^cht_/, "").replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toLowerCase()}`;
}

function vibeLines(project, chat, prototypes) {
  const folder = chat.vibeFolder;
  // Prototyping on this server: plain files in the chat's own folder, served by the server itself.
  if (chat.hosted === "server" && prototypes?.dir) {
    const mine = `${prototypes.dir}/${folder}`;
    return [
      "This chat is a prototyping session for someone who isn't a programmer. They describe what they want; you build it as a clickable web page.",
      `Build only inside ${mine}/ (create it if it doesn't exist). Start from ${prototypes.kit}/components/starter.html when you can: copy it to ${mine}/index.html and edit it. The design kit is served beside every prototype, so keep its relative links (../components/components.css, ../assets/...) exactly as they are in the starter. Use plain HTML, CSS and JavaScript only: no build step, no npm install, no servers.`,
      "The server hosts the folder by itself the moment you save a file. There is nothing to commit, push or publish: don't use git or GitHub for this, and don't touch any other folder or any repository.",
      prototypes.url ? `End every reply that changed the prototype with the preview link on its own line, exactly: PREVIEW: ${prototypes.url}` : "There is no public address for this server yet, so no preview link: tell them to ask the server owner.",
      // GitHub Pages is the backup copy, for agents that can push: the same folder, published from the project's repository.
      ...(prototypes.backup && project.pages && project.repo && project.path ? [
        `Backup: after the preview works, copy ${mine}/ to ${expandPath(project.path)}/${folder}/ (the git repository for GitHub: ${project.repo}), then \`git pull --rebase\`, commit only that folder and push to main. This is the only git you do here. If the push fails, say the backup didn't update; the preview still works.`,
        `Put the backup link on its own line just above the preview line (the preview line stays last), exactly: BACKUP: ${previewUrl(project, folder)}`,
      ] : []),
      "Use plain words. No code, file paths, commands or git terms in your replies unless they ask. Keep replies short: what changed and what they might try next.",
      "Use public information and made-up sample data only. Never touch other folders or other people's prototypes.",
    ];
  }
  return [
    "This chat is a prototyping session for someone who isn't a programmer. They describe what they want; you build it.",
    `Work only in the git repository at ${expandPath(project.path)} (GitHub: ${project.repo}), inside the folder ${folder}/. Create it from components/starter.html if it doesn't exist yet. Follow the repository's AGENTS.md.`,
    "Each time they ask for something: make the change, keep the folder's README current, run `git pull --rebase` then commit and push to main (only the files in your folder plus regenerated catalog files), then wait for the page to publish.",
    `End every reply that changed the prototype with the preview link on its own line, exactly: PREVIEW: ${previewUrl(project, folder)}`,
    "Use plain words. No code, file paths, commands or git terms in your replies unless they ask. Keep replies short: what changed and what they might try next.",
    "Use public information and made-up sample data only. Never touch other folders or other people's prototypes.",
  ];
}
// A live prototype (docs/live-prototyping.md): the agent works in the chat's own worktree, the app is already running
// from it beside the chat, and landing the work is the person's Merge button, not the agent's.
function liveLines(project, chat) {
  const dir = chat.live.app ? `${chat.live.worktree}/${chat.live.app}` : chat.live.worktree;
  return [
    `This chat is a live prototype of the app in the project "${project.name}"${project.description ? ` (${project.description})` : ""}. You work in a git worktree made for this chat, ${chat.live.worktree} (branch ${chat.live.branch}), not in the project's own checkout. Make every change there and nowhere else, and follow its AGENTS.md if it has one.${chat.live.app ? ` The app is in ${dir}.` : ""}`,
    "The app is already running from that worktree in a development server that Servant started, and the person sees it beside this chat at phone size. It updates by itself a moment after you save a file. Don't start another development server, don't stop that one, and don't open a browser to look: say what you changed and which screen to look at. Its dependencies may still be installing when the chat is new.",
    `Don't commit, push, switch branches or open a pull request. When the person is happy they press Merge in this chat, and Servant runs the project's checks and ${project.workflow === "pr" ? "opens a pull request" : project.repo ? "pushes to main" : "commits it to main"}. Keep the checks passing as you go.`,
    "The preview runs on sample data. Never add real accounts, credentials or people's data, and don't point it at a live service.",
    "Keep replies short: what changed and what they might try next.",
    // The last Merge did not go through: the agent is told what stopped it, since it was not there to see.
    ...(chat.live.failed ? [`The person pressed Merge and it did not finish (${chat.live.failed.step}): ${chat.live.failed.error}${chat.live.failed.output ? `\nWhat it printed:\n${String(chat.live.failed.output).slice(-3000)}` : ""}\nIf they ask, put that right in the worktree; they will press Merge again.`] : []),
  ];
}
// The two workflows, in the exact words people see in the app and the file.
export const WORKFLOW_TEXT = {
  main: "How we work: push to main, no PRs. Commit directly to main and push. Don't create feature branches or open pull requests.",
  pr: "How we work: open a PR, merge after checks. Work on a branch and open a pull request; merge it only after the checks pass and it has been reviewed.",
};
export function accessText(name, level) {
  if (level === "merge") return `${name} can merge: push and merge for them following the workflow above.`;
  if (level === "write") return `${name} can write but not merge: push following the workflow above, but never merge on their behalf; leave merging to someone who can.`;
  if (level === "read") return `${name} can read only: don't push or merge on their behalf; propose changes or open a PR for someone with write.`;
  return `${name} has no access to this project's repository: don't push, merge or change it on their behalf; propose changes instead.`;
}

/**
 * Instructions sent with every turn of a chat in a project (never saved in the
 * transcript): where the code is, how the team works, the rules, what the
 * person asking may do, then the shared notes and files.
 */
export function projectInstructions(project, { chat, asker, level, files, full, prototypes }) {
  if (!project) return "";
  const live = chat?.mode === "live" && chat.live?.status === "open" && !!chat.live.worktree;
  const vibe = chat?.mode === "vibe" || live;
  const repo = project.repo || project.path;
  const lines = live ? liveLines(project, chat) : vibe ? vibeLines(project, chat, prototypes) : [
    `This chat belongs to the project "${project.name}"${project.description ? ` (${project.description})` : ""}. Everyone's chats in this project share the context below.`
    + (repo ? ` Work in ${expandPath(project.path) || "its checkout"}${project.repo ? ` (GitHub: ${project.repo})` : ""} unless asked otherwise, and follow its AGENTS.md if it has one.` : ""),
  ];
  // A live prototype is landed by the Merge button: the agent is not told to push or open a pull request.
  if (repo && !live) lines.push(WORKFLOW_TEXT[project.workflow]);
  if (project.rules.length) lines.push(`Rules for this project, for you and for the people in it:\n${project.rules.map(r => `- ${r}`).join("\n")}`);
  if (repo && !vibe) lines.push(accessText(asker?.name || "The person asking", level));
  if (project.notes.trim()) lines.push(`Instructions for this project, from the team:\n${project.notes.trim()}`);
  const list = project.files;
  if (list.length && full) {
    lines.push(`Reference files for this project (read them when they help):\n${list.map(f => `- ${JSON.stringify(f.name)} (${f.size.toLocaleString("en-US")} bytes): ${files.pathOf(project.id, f)}`).join("\n")}`);
  } else if (list.length) {
    // Restricted agents never get local paths: share small text files inline, and only name the rest.
    let budget = INLINE_TEXT_TOTAL;
    const parts = [];
    for (const f of list) {
      if (TEXT.test(f.name) && f.size <= budget) {
        try {
          const content = files.read(project.id, f).toString("utf8");
          budget -= content.length;
          parts.push(`File ${JSON.stringify(f.name)}:\n${content}`);
          continue;
        } catch { /* fall through to name only */ }
      }
      parts.push(`File ${JSON.stringify(f.name)} (${f.size.toLocaleString("en-US")} bytes) exists but you can't open it in this chat.`);
    }
    lines.push(`Reference files for this project:\n${parts.join("\n\n")}`);
  }
  return lines.join("\n\n");
}

// ---------- migration from folders ----------

/**
 * Old per-person folders become projects: the person who made one owns it (and
 * can merge), its members can write. Chats follow (folderId → projectId,
 * folderShared → projectShared) and older chats' hard-coded "project" ids are
 * kept when the file knows them (renamed first through projects.json "legacy"). Returns how many folders were converted.
 */
export function migrateFolders(state, store, files, folderFilesDir) {
  const owners = Object.values(state.users).filter(u => u.folders && Object.keys(u.folders).length);
  const ids = {};
  if (owners.length) {
    store.mutate(data => {
      const taken = new Set(data.projects.map(p => p.id));
      for (const owner of owners) for (const f of Object.values(owner.folders)) {
        const id = slugId(f.name, taken);
        taken.add(id);
        ids[f.id] = id;
        data.projects.push({ id, name: f.name, description: "", notes: f.notes || "", repo: "", path: "", workflow: "main", rules: [],
          owners: [owner.id], access: { merge: [owner.id], write: [...(f.members || [])], read: [] }, files: f.files || [], createdAt: f.createdAt, updatedAt: f.updatedAt });
      }
    });
    for (const [from, to] of Object.entries(ids)) files.adopt(path.join(folderFilesDir, from), to);
    for (const owner of owners) delete owner.folders;
  }
  for (const c of Object.values(state.chats)) {
    if (c.folderId) {
      if (ids[c.folderId]) { c.projectId = ids[c.folderId]; if (c.folderShared) c.projectShared = true; }
      delete c.folderId; delete c.folderShared;
    }
    if (typeof c.project === "string") {
      // An id from the old hard-coded list maps through projects.json "legacy" when no project has it any more.
      const legacy = store.read().legacy, mapped = legacy && Object.hasOwn(legacy, c.project) ? legacy[c.project] : null;
      const id = mapped && !store.byId(c.project) ? mapped : c.project;
      if (!c.projectId && store.byId(id)) c.projectId = id;
      delete c.project;
    }
  }
  return Object.keys(ids).length;
}
/** True when there is anything for migrateFolders to do. */
export const needsMigration = state => Object.values(state.users).some(u => u.folders && Object.keys(u.folders).length)
  || Object.values(state.chats).some(c => c.folderId || typeof c.project === "string");
