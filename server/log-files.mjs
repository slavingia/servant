// The log as files in a repository: one Markdown file per entry, one per day of work and one per project's
// releases, under servant-log/. A person commits them to their organization's GitHub, where an agent that can reach
// Jira reads them (skills/jira-sync). Nothing here talks to GitHub or Jira: it only writes text.
//
// The files are made to be compared. The same log always gives the same bytes: no time of writing, keys in a fixed
// order, entries by number, lines by time then id. A change in the log is a small change in one or two files.
export const LOG_DIR = "servant-log";
const TYPE = { task: "task", bug: "bug", story: "story", epic: "epic" };
const STATUS = { proposed: "proposed", todo: "to-do", doing: "in-progress", done: "done" };

const iso = ms => Number.isFinite(ms) ? new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z") : null;
const day = ms => new Date(ms).toISOString().slice(0, 10);
const clock = ms => new Date(ms).toISOString().slice(11, 16);
const pad = number => String(number).padStart(4, "0");
/** A value in the front matter: text is quoted the way JSON quotes it, which YAML reads the same way. */
const scalar = value => typeof value === "string" ? JSON.stringify(value) : String(value);
/** `key: value` lines for what is set, in the order given. A plain word (a status, a date) is written bare. */
function frontMatter(pairs) {
  const lines = ["---"];
  for (const [key, value, bare] of pairs) {
    if (value === null || value === undefined || value === "") continue;
    if (Array.isArray(value)) {
      if (!value.length) continue;
      lines.push(`${key}:`);
      for (const item of value) {
        const set = item.filter(([, v]) => v !== null && v !== undefined && v !== "");
        set.forEach(([k, v, b], index) => lines.push(`${index ? "   " : "  -"} ${k}: ${b ? v : scalar(v)}`));
      }
    } else lines.push(`${key}: ${bare ? value : scalar(value)}`);
  }
  lines.push("---");
  return lines.join("\n");
}
/** Words that span lines, set under a list item so Markdown keeps them together. */
const hang = text => String(text).split("\n").join("\n  ");
const minutesText = minutes => minutes >= 60 ? `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ""}` : `${minutes}m`;
const through = event => event.via === "agent" ? " through Agent" : "";
/** The entry's status as the files say it: blocked wins over the column it sits in. */
export const fileStatus = entry => entry.status !== "done" && entry.blocked ? "blocked" : STATUS[entry.stage] || "to-do";

const EVENT_WORDS = { created: "logged", proposed: "proposed", accepted: "accepted", started: "started", stopped: "moved back to to-do", blocked: "blocked", unblocked: "unblocked", done: "done", reopened: "reopened", edited: "changed", work: "work" };
function eventLine(event) {
  const who = event.by?.name || "Someone";
  if (event.kind === "work") return `work ${minutesText(event.minutes ?? 0)} by ${who}${event.note ? `: ${event.note}` : ""}`;
  if (event.kind === "done") return `done by ${event.credit === "agent" ? `Agent for ${who}` : who}`;
  return `${EVENT_WORDS[event.kind] || event.kind} by ${who}${event.kind === "blocked" && event.note ? `: ${event.note}` : event.kind === "edited" && event.note ? ` (${event.note})` : ""}`;
}

function entryFile(entry) {
  const minutes = entry.history.filter(e => e.kind === "work").reduce((sum, e) => sum + (e.minutes ?? 0), 0);
  const head = frontMatter([
    ["servant", entry.number, true], ["key", entry.key], ["title", entry.text], ["type", TYPE[entry.type] || "task", true], ["status", fileStatus(entry), true],
    ["blocked", entry.status !== "done" ? entry.blocked?.reason : null], ["priority", entry.priority, true], ["points", entry.estimate, true],
    ["assignee", entry.assignee?.name], ["reporter", entry.createdByName],
    ["project", entry.projectId], ["project_name", entry.projectName], ["release", entry.releaseId], ["release_name", entry.releaseName],
    ["epic", entry.parentNumber, true], ["due", entry.due, true],
    ["created", iso(entry.createdAt), true], ["started", iso(entry.startedAt), true], ["done", iso(entry.doneAt), true],
    ["done_by", entry.status === "done" ? (entry.doneBy === "agent" ? "Agent" : entry.doneBy) : null], ["credit", entry.status === "done" && entry.doneBy ? (entry.doneBy === "agent" ? "agent" : "person") : null, true],
    ["minutes", minutes || null, true], ["source", entry.source ? `${entry.source.kind} ${entry.source.title}`.trim() : null], ["jira", entry.jiraKey],
  ]);
  const body = [`# ${entry.key}: ${entry.text}`];
  if (entry.description) body.push(entry.description);
  if (entry.comments.length) body.push(["## Comments", "", ...entry.comments.map(c => `- ${iso(c.createdAt)} ${c.author.name} (\`${c.id}\`): ${hang(c.text)}`)].join("\n"));
  if (entry.history.length) body.push(["## History", "", ...entry.history.map(e => `- ${iso(e.at)} ${eventLine(e)}${through(e)} (\`${e.id}\`)`)].join("\n"));
  return `${head}\n\n${body.join("\n\n")}\n`;
}

/** One day's work, in UTC: every line of history and every comment made that day, oldest first. */
function dayFile(date, lines) {
  const head = frontMatter([["date", date, true], ["work", lines.map(line => [
    ["id", line.id], ["at", iso(line.at), true], ["entry", line.entry.number, true], ["key", line.entry.key], ["what", line.kind, true],
    ["person", line.person], ["credit", line.credit, true], ["through", line.via === "agent" ? "agent" : null, true], ["minutes", line.minutes, true], ["note", line.note],
  ])]]);
  const body = lines.map(line => `- ${clock(line.at)} ${line.entry.key} ${line.entry.text}: ${line.words}`);
  return `${head}\n\n# Work log, ${date}\n\n${body.join("\n")}\n`;
}

function releasesFile(project, entries) {
  const sections = project.releases.map(release => {
    const mine = entries.filter(e => e.projectId === project.id && e.releaseId === release.id && !e.proposed);
    const done = mine.filter(e => e.status === "done").length;
    return [`## ${release.name}`, "", `- id: \`${release.id}\``, `- date: ${release.date || "not set"}`, `- entries: ${mine.length} (${done} done)`,
      ...(mine.length ? ["", ...mine.map(e => `- [${e.status === "done" ? "x" : " "}] ${e.key} ${e.text} (${fileStatus(e)}${e.assignee ? `, ${e.assignee.name}` : ""})`)] : [])].join("\n");
  });
  const head = frontMatter([["project", project.id], ["project_name", project.name], ["releases", project.releases.map(r => [["id", r.id], ["name", r.name], ["date", r.date || null, true]])]]);
  return `${head}\n\n# ${project.name} releases\n\n${sections.join("\n\n") || "No releases yet."}\n`;
}

const README = `# Servant log

These files are written by Servant (\`servant-mcp log-sync\`). They mirror a team's log: what was planned, who it
is for, what was done and by whom. Do not edit them by hand: change the log by telling Agent in Servant, then
sync again.

- \`entries/NNNN.md\`: one entry (task, bug, story or epic) with its status, release, epic, comments and history.
- \`work/YYYY-MM-DD.md\`: what happened that day (UTC): work started, blocked, finished, time spent, comments.
- \`releases/<project>.md\`: a project's releases, their dates and what is in each.
- \`jira.json\`: written by the agent that updates Jira (skills/jira-sync), never by Servant: which Jira issue,
  worklog, comment and version each of these became.
`;

/**
 * The files for these entries and projects, as [{ path, content }] sorted by path. Each entry is what the store
 * shows its reader, plus parentNumber, comments and history. Proposals are included, marked `status: proposed`.
 */
export function logFiles({ entries, projects = [], dir = LOG_DIR }) {
  const sorted = [...entries].sort((a, b) => a.number - b.number);
  const files = [{ path: `${dir}/README.md`, content: README }];
  for (const entry of sorted) files.push({ path: `${dir}/entries/${pad(entry.number)}.md`, content: entryFile(entry) });
  const days = new Map();
  const put = (at, line) => { const key = day(at); if (!days.has(key)) days.set(key, []); days.get(key).push({ at, ...line }); };
  for (const entry of sorted) {
    for (const event of entry.history) {
      if (event.kind === "edited") continue;
      put(event.at, { id: event.id, entry, kind: event.kind, person: event.by?.name || null, credit: event.kind === "done" || event.kind === "work" ? event.credit : null, via: event.via,
        minutes: event.kind === "work" ? event.minutes : null, note: event.note || null, words: `${eventLine(event)}${through(event)}` });
    }
    for (const comment of entry.comments) put(comment.createdAt, { id: comment.id, entry, kind: "comment", person: comment.author.name, credit: null, via: null, minutes: null, note: comment.text, words: `comment by ${comment.author.name}: ${comment.text.replace(/\s+/g, " ")}` });
  }
  for (const [date, lines] of days) {
    lines.sort((a, b) => a.at - b.at || a.entry.number - b.entry.number || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    files.push({ path: `${dir}/work/${date}.md`, content: dayFile(date, lines) });
  }
  for (const project of [...projects].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(project.id)) continue;
    files.push({ path: `${dir}/releases/${project.id}.md`, content: releasesFile(project, sorted) });
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
