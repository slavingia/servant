// The log is changed by chatting with the agent. Nobody edits it by hand in the app: a person says what happened or
// what should change, and the agent ends its reply with a block of changes,
//
//   <servant-log>
//   {"op":"add","text":"Draft the notice","for":"Ana Ruiz","due":"2026-12-05"}
//   {"op":"done","key":"EA-42","by":"me"}
//   </servant-log>
//
// which Servant takes out of the reply and applies as the person whose chat it is. Every change goes through the
// same store and the same checks as that person's own request would: the agent reaches nothing they could not, and
// each change is recorded as theirs, made through the agent. What changed (or could not) is added to the reply.
const OPEN = "<servant-log>", CLOSE = "</servant-log>";
export const MAX_OPS = 30;
const OPS = ["add", "update", "start", "done", "reopen", "block", "unblock", "comment", "work", "accept", "dismiss", "remove"];
const refuse = message => Object.assign(new Error(message), { code: "log" });
const fold = s => String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** What the agent is told about the log on every turn of a person's own chat. */
export const LOG_RULES = [
  "Servant keeps a log of this person's work: entries (task, bug, story or epic) that are proposed, to do, in progress or done, and may be blocked.",
  "People do not edit the log by hand; they tell you and you change it for them. To change it, end your reply with one block, one JSON object per line:",
  OPEN,
  '{"op":"add","text":"Draft the notice","type":"story","priority":"high","for":"a name","project":"a project name","due":"2026-12-05"}',
  '{"op":"done","key":"EA-42","by":"me","minutes":90}',
  CLOSE,
  "Ops: add (text; optional type, priority high|medium|low, points, description, for, project, release, epic (an epic's key), due, stage todo|doing|done, blocked, minutes, channel (a channel id, to post its updates there));",
  "update (key, and any of those fields); start; done (by \"me\" when the person did the work, \"agent\" when you did it in this chat; optional minutes); reopen; block (reason); unblock;",
  "comment (text); work (minutes, note: time the person spent); accept or dismiss (a proposal); remove (an entry this person made by mistake).",
  'When you plan from a meeting or a channel rather than from what the person told you to log, add each entry with "propose":true and "source":{"kind":"channel" or "recording","id":"..."}; it stays a proposal until the person accepts it.',
  "Servant applies the block as this person, with their access only, takes it out of your reply and adds a line saying what changed. Log only what the person asked for or reported. Use the keys listed here or ones the person gives; never invent one.",
].join("\n");

/** Does this message call for the list of entries? Talk about the log, a key such as EA-42, or the words of a check-in. */
const plainReason = reason => String(reason).replace(/\s+/g, " ").trim().slice(0, 200);
export const mentionsLog = text => /\b(log|logged|to-?dos?|backlog|blocked|blockers?|stand-?up|check-?in|epics?|stor(y|ies)|release plan|[A-Z][A-Z0-9]{1,4}-\d{1,9})\b/i.test(String(text ?? ""));

/**
 * Take the log block out of a reply. Returns the reply without it, the changes asked for, and what could not be
 * read. A block inside a code fence is an example, not a request, and is left where it is.
 */
export function readLogBlock(text) {
  const value = String(text ?? "");
  if (!value.includes(OPEN)) return { text: value, ops: [], errors: [] };
  const lines = value.split(/\r?\n/);
  const kept = [], ops = [], errors = [];
  let fence = null, inside = false;
  for (const line of lines) {
    const fenced = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!inside && fenced) {
      if (!fence) fence = fenced[1];
      else if (fenced[1][0] === fence[0] && fenced[1].length >= fence.length && !fenced[2].trim()) fence = null;
      kept.push(line);
      continue;
    }
    if (fence) { kept.push(line); continue; }
    const mark = line.trim();
    if (!inside && mark === OPEN) { inside = true; continue; }
    if (inside && mark === CLOSE) { inside = false; continue; }
    if (!inside) { kept.push(line); continue; }
    if (!mark) continue;
    if (ops.length + errors.length >= MAX_OPS) { if (errors.at(-1) !== TOO_MANY) errors.push(TOO_MANY); continue; }
    let op;
    try { op = JSON.parse(mark); } catch { op = null; }
    if (!op || typeof op !== "object" || Array.isArray(op) || !OPS.includes(op.op)) errors.push(`Could not read a log change: ${mark.slice(0, 80)}`);
    else ops.push(op);
  }
  return { text: kept.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd(), ops, errors };
}
const TOO_MANY = `Only the first ${MAX_OPS} log changes of a reply are applied. Ask for the rest again.`;

/**
 * For a reply that arrives in pieces: the log block never reaches the screen. Text that could be the start of the
 * block's opening line is held until it is known; once the block opens, everything to its end is dropped.
 */
export function createLogStream() {
  let held = "", inside = false;
  return {
    push(piece) {
      held += String(piece ?? "");
      let out = "";
      for (;;) {
        if (inside) {
          const end = held.indexOf(CLOSE);
          if (end < 0) { held = held.slice(-(CLOSE.length - 1)); return out; }
          held = held.slice(end + CLOSE.length); inside = false;
          continue;
        }
        const start = held.indexOf(OPEN);
        if (start >= 0) { out += held.slice(0, start); held = held.slice(start + OPEN.length); inside = true; continue; }
        // Keep back an ending that could still become the opening tag.
        let keep = 0;
        for (let k = Math.min(OPEN.length - 1, held.length); k > 0; k--) if (OPEN.startsWith(held.slice(-k))) { keep = k; break; }
        out += held.slice(0, held.length - keep);
        held = held.slice(held.length - keep);
        return out;
      }
    },
    flush() { const rest = inside ? "" : held; held = ""; return rest; },
  };
}

const STAGE_WORDS = { proposed: "proposed", todo: "to do", doing: "in progress", done: "done" };

/**
 * @param {object} o
 * @param {() => any} o.todos                               the log's store (server/todos.mjs), or null when it is not running
 * @param {(user:any) => {id:string,name:string,releases:{id:string,name:string,date?:string}[]}[]} o.projectsFor  the projects this person can see
 * @param {(userId:string, channelId:string) => {name:string}|null} o.channel   null unless they are in that channel
 * @param {(user:any, recordingId:string) => {title:string}|null} o.recording   null unless it is their recording
 */
export function createLogAgent({ todos, projectsFor = () => [], channel = () => null, recording = () => null }) {
  // What the last block in each chat did, told to the agent once at its next turn so it can correct a refusal.
  const last = new Map();

  function findProject(user, value) {
    const key = fold(value);
    const hit = projectsFor(user).find(p => p.id === value || fold(p.name) === key);
    if (!hit) throw refuse(`No project called "${String(value).slice(0, 60)}" that you can see`);
    return hit;
  }
  function findRelease(project, value) {
    const key = fold(value);
    const hit = project.releases.find(r => r.id === value || fold(r.name) === key);
    if (!hit) throw refuse(`${project.name} has no release called "${String(value).slice(0, 60)}"`);
    return hit;
  }
  /** The fields of an add or an update, as the store takes them. Only what the change names. */
  function fields(user, op, current) {
    const body = {};
    if ("text" in op) body.text = op.text;
    for (const name of ["type", "priority", "description"]) if (name in op) body[name] = op[name];
    if ("points" in op) body.estimate = op.points;
    if ("for" in op) body.assigneeName = op.for || "";
    if ("due" in op) body.dueDate = op.due || null;
    if ("channel" in op) body.channelId = op.channel || null;
    if ("blocked" in op) body.blocked = op.blocked;
    if ("project" in op || "release" in op) {
      const project = "project" in op ? (op.project ? findProject(user, op.project) : null)
        : current?.projectId ? projectsFor(user).find(p => p.id === current.projectId) ?? null : null;
      if ("project" in op) body.projectId = project?.id ?? null;
      if ("release" in op) {
        if (op.release && !project) throw refuse("Name the project before its release");
        body.releaseId = op.release ? findRelease(project, op.release).id : null;
      }
    }
    if ("epic" in op) body.parentId = op.epic ? todos().find(user, op.epic).id : null;
    return body;
  }
  function sourceOf(user, source) {
    if (!source || typeof source !== "object") return null;
    const id = String(source.id ?? "");
    if (source.kind === "channel") {
      const found = channel(user.id, id);
      if (!found) throw refuse("That channel is not one you are in, so it cannot be named as a source");
      return { kind: "channel", id, title: `#${found.name}` };
    }
    if (source.kind === "recording") {
      const found = recording(user, id);
      if (!found) throw refuse("That recording is not yours, so it cannot be named as a source");
      return { kind: "recording", id, title: String(found.title || "Voice memo").slice(0, 80) };
    }
    throw refuse("A source is a channel or a recording");
  }
  const named = entry => `${entry.key}: ${entry.text}`;

  function one(user, op) {
    const store = todos();
    const via = { via: "agent" };
    const credit = op.by === "agent" ? "agent" : "person";
    if (op.op === "add") {
      const propose = op.propose === true;
      let entry = store.create(user, fields(user, op, null), { ...via, proposed: propose, source: sourceOf(user, op.source) });
      if (!propose && (op.stage === "doing" || op.stage === "done")) entry = store.update(user, entry.id, { stage: op.stage }, { ...via, credit });
      if (!propose && op.minutes) store.logWork(user, entry.id, { minutes: op.minutes }, via);
      return propose ? `Proposed ${named(entry)}` : `Added ${named(entry)}${entry.stage === "todo" ? "" : ` (${STAGE_WORDS[entry.stage]})`}`;
    }
    const entry = store.find(user, op.key ?? op.id);
    switch (op.op) {
      case "update": {
        const body = fields(user, op, entry);
        if ("stage" in op) body.stage = op.stage;
        if (!Object.keys(body).length) throw refuse(`Nothing to change on ${entry.key}`);
        return `Changed ${named(store.update(user, entry.id, body, { ...via, credit }))}`;
      }
      case "start": return `${named(store.update(user, entry.id, { stage: "doing" }, via))} is in progress`;
      case "done": {
        if (op.minutes) store.logWork(user, entry.id, { minutes: op.minutes }, via);
        const done = store.update(user, entry.id, { stage: "done" }, { ...via, credit });
        return `${named(done)} is done (${credit === "agent" ? "done by Agent" : `done by ${user.name}`})`;
      }
      case "reopen": return `${named(store.update(user, entry.id, { stage: "todo" }, via))} is open again`;
      case "block": return `${named(store.update(user, entry.id, { blocked: op.reason || true }, via))} is blocked${op.reason ? `: ${plainReason(op.reason)}` : ""}`;
      case "unblock": return `${named(store.update(user, entry.id, { blocked: false }, via))} is no longer blocked`;
      case "comment": store.comment(user, entry.id, { text: op.text }); return `Commented on ${entry.key}`;
      case "work": { const work = store.logWork(user, entry.id, { minutes: op.minutes, note: op.note }, via); return `Logged ${work.minutes} minutes on ${entry.key}`; }
      case "accept": return `Accepted ${named(store.update(user, entry.id, { accept: true }, via))}`;
      case "dismiss":
        if (!entry.proposed) throw refuse(`${entry.key} is not a proposal. Mark it done, or remove it if it was made by mistake`);
        store.remove(user, entry.id); return `Dismissed the proposal ${named(entry)}`;
      case "remove":
        if (entry.createdBy !== user.id) throw refuse(`${entry.key} was made by ${entry.createdByName}; only they can remove it`);
        store.remove(user, entry.id); return `Removed ${named(entry)}`;
      default: throw refuse("Not a log change");
    }
  }

  /**
   * Apply the changes of one reply, in order, as this person. One that is refused does not stop the rest.
   * Returns a line for each: what changed, or why it could not.
   */
  function apply(user, ops, { chatId, errors = [] } = {}) {
    const results = errors.map(line => ({ ok: false, line }));
    if (!todos() || !user?.id) return ops.length ? [{ ok: false, line: "The log is not available on this server, so nothing was changed" }] : results;
    for (const op of ops.slice(0, MAX_OPS)) {
      try { results.push({ ok: true, line: one(user, op) }); }
      catch (error) {
        const what = op.op === "add" ? `add "${String(op.text ?? "").slice(0, 60)}"` : `${op.op} ${String(op.key ?? op.id ?? "an entry").slice(0, 30)}`;
        // The store's refusals and this file's are worded for people; anything else is said without its internals.
        const why = typeof error?.code === "string" && !error.code.startsWith("ERR_") ? error.message : "it failed. Try again";
        results.push({ ok: false, line: `Could not ${what}: ${why}` });
      }
    }
    if (chatId && results.length) last.set(String(chatId), results.map(r => r.line));
    if (last.size > 500) last.delete(last.keys().next().value);
    return results;
  }
  /** What is added to the end of the reply, so the person sees what their agent did to the log. */
  function summary(results) {
    if (!results.length) return "";
    return ["**Log**", ...results.map(r => `- ${r.line}`)].join("\n");
  }

  /** One line of the list the agent reads: key, where it stands, and what it says. */
  function listed(entry) {
    return [
      entry.key, STAGE_WORDS[entry.stage] || "to do", entry.blocked ? `blocked: ${entry.blocked.reason}` : "",
      entry.type !== "task" ? entry.type : "", entry.priority || "", entry.assignee ? `for ${entry.assignee.name}` : "",
      [entry.projectName, entry.releaseName].filter(Boolean).join(" / "), entry.due ? `due ${entry.due}` : "",
      entry.parentText ? `epic: ${entry.parentText}` : "", entry.source ? `from ${entry.source.kind} ${entry.source.title}` : "", entry.text,
    ].filter(Boolean).join(" | ");
  }
  /**
   * The instructions for a turn: how to change the log, and (when `entries` is set) the entries this person can see,
   * theirs first, with their projects and releases. Never more than this person could read on the Log screen.
   */
  function notes(user, { chatId, entries = false, max = 60 } = {}) {
    const store = todos();
    if (!store || !user?.id) return "";
    const parts = [LOG_RULES];
    const told = chatId ? last.get(String(chatId)) : null;
    if (told) { parts.push(`Your last log changes in this chat:\n${told.map(line => `- ${line}`).join("\n")}`); last.delete(String(chatId)); }
    if (entries) {
      const all = store.list(user, { status: "all" });
      const own = entry => entry.createdBy === user.id || entry.assignee?.id === user.id;
      const open = all.filter(e => e.status !== "done").sort((a, b) => Number(own(b)) - Number(own(a)));
      const done = all.filter(e => e.status === "done").sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0)).slice(0, 10);
      const shown = [...open.slice(0, max), ...done];
      parts.push(shown.length ? `The log as this person sees it (${open.length} open${open.length > max ? `, first ${max} shown` : ""}; the latest done after them):\n${shown.map(listed).join("\n")}` : "This person's log is empty.");
      const projects = projectsFor(user);
      if (projects.length) parts.push(`Their projects: ${projects.map(p => `${p.name}${p.releases.length ? ` (releases: ${p.releases.map(r => `${r.name}${r.date ? ` ${r.date}` : ""}`).join(", ")})` : ""}`).join("; ")}.`);
    }
    return parts.join("\n\n");
  }

  return { apply, summary, notes };
}
