import type { TodoItem } from "./server.ts";

// Updates a person pastes somewhere else, written from what the log already knows: a daily check-in, a weekly
// update, blockers, a release plan, and a short update for a Teams channel. Plain text only, so it pastes the same
// into Teams, an email or a ticket. Nothing here asks the server anything: it reads the entries on the screen.
export type LogReportKind = "daily" | "weekly" | "blockers" | "release" | "teams";
export const LOG_REPORTS: { kind: LogReportKind; label: string; detail: string }[] = [
  { kind: "daily", label: "Daily check-in", detail: "What you finished, what is next and what is blocking you" },
  { kind: "weekly", label: "Weekly update", detail: "The last seven days, person by person" },
  { kind: "blockers", label: "Blockers", detail: "What is blocked or overdue, and who has it" },
  { kind: "release", label: "Release plan", detail: "Each release: its date, what is done and what is left" },
  { kind: "teams", label: "Teams update", detail: "A short status to paste into a Teams channel" },
];
type Me = { id: string; name: string };
const DAY = 24 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Dec 1" for a time, in this device's own day. */
export const shortDay = (at: number | Date): string => { const d = new Date(at); return `${MONTHS[d.getMonth()]} ${d.getDate()}`; };
const weekDay = (at: number | Date): string => `${WEEKDAYS[new Date(at).getDay()]} ${shortDay(at)}`;
/** "Dec 3" for a YYYY-MM-DD day, with the year when it is not this one. */
function dueDay(day: string, now: Date): string {
  const [year, month, date] = day.split("-").map(Number);
  return `${MONTHS[(month ?? 1) - 1]} ${date}${year === now.getFullYear() ? "" : `, ${year}`}`;
}
const isoDay = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** The start of the working day before this one: Friday, on a Monday or a weekend. */
export function previousWorkingDay(now: Date): Date {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  do day.setDate(day.getDate() - 1); while (day.getDay() === 0 || day.getDay() === 6);
  return day;
}

const name = (e: TodoItem): string => `${e.key ? `${e.key} ` : ""}${e.text}`;
/** Who an entry is for: whoever it is assigned to, or the person who logged it. */
const owner = (e: TodoItem): string => e.assignee?.name || e.createdByName;
const isMine = (e: TodoItem, me: Me): boolean => e.assignee ? (e.assignee.id ? e.assignee.id === me.id : e.assignee.name === me.name) : e.createdBy === me.id;
const open = (e: TodoItem): boolean => e.status !== "done" && !e.proposed;
const doing = (e: TodoItem): boolean => open(e) && e.stage === "doing";
const blocked = (e: TodoItem): boolean => open(e) && !!e.blocked;
const overdue = (e: TodoItem, today: string): boolean => open(e) && !!e.due && e.due < today;
const doneSince = (entries: readonly TodoItem[], since: number): TodoItem[] =>
  entries.filter(e => e.status === "done" && (e.doneAt ?? 0) >= since).sort((a, b) => (a.doneAt ?? 0) - (b.doneAt ?? 0));
/** Credit, as the log records it: the agent did it, or a person did. */
const byAgent = (e: TodoItem): boolean => e.doneBy === "agent";
/** Who a finished entry is credited to: the person who finished it, or the person the agent finished it for. */
const creditedTo = (e: TodoItem): string => byAgent(e) || !e.doneBy ? owner(e) : e.doneBy;
const standing = (e: TodoItem, now: Date): string => [doing(e) ? "in progress" : "to do", e.due ? (e.due < isoDay(now) ? `was due ${dueDay(e.due, now)}` : e.due === isoDay(now) ? "due today" : `due ${dueDay(e.due, now)}`) : ""].filter(Boolean).join(", ");
const byDue = (a: TodoItem, b: TodoItem): number => (a.due || "9999").localeCompare(b.due || "9999") || a.position - b.position;
const section = (title: string, lines: string[], none = "None"): string => [title, ...(lines.length ? lines : [none])].join("\n");
const bullet = (text: string): string => `• ${text}`;

/** Your own check-in: what you finished since the last working day, what you are on today, and what is in your way. */
export function dailyCheckIn(entries: readonly TodoItem[], me: Me, now = new Date()): string {
  const since = previousWorkingDay(now);
  const mine = entries.filter(e => isMine(e, me));
  const today = isoDay(now);
  const next = mine.filter(e => open(e) && !e.blocked && (doing(e) || (!!e.due && e.due <= today) || e.priority === "high"))
    .sort((a, b) => Number(doing(b)) - Number(doing(a)) || byDue(a, b)).slice(0, 10);
  return [
    `Daily check-in, ${weekDay(now)}: ${me.name}`,
    section(`Done since ${weekDay(since)}`, doneSince(mine, since.getTime()).map(e => bullet(`${name(e)}${byAgent(e) ? " (done by Agent)" : ""}`)), "Nothing logged as done"),
    section("Today", next.map(e => bullet(`${name(e)} (${standing(e, now)})`)), "Nothing in progress or due"),
    section("Blockers", mine.filter(blocked).map(e => bullet(`${name(e)}: ${e.blocked!.reason}`))),
  ].join("\n\n");
}

/** The team's last seven days: what was finished, under the name of whoever gets the credit, then what is under way. */
export function weeklyUpdate(entries: readonly TodoItem[], now = new Date()): string {
  const since = now.getTime() - 7 * DAY;
  const done = doneSince(entries, since);
  const people = [...new Set(done.map(creditedTo))].sort((a, b) => a.localeCompare(b));
  const agent = done.filter(byAgent).length;
  const soon = isoDay(new Date(now.getTime() + 7 * DAY));
  const next = entries.filter(e => open(e) && !doing(e) && !e.blocked && !!e.due && e.due <= soon).sort(byDue).slice(0, 15);
  return [
    `Weekly update, ${shortDay(since)} to ${shortDay(now)}`,
    done.length ? [`Done (${done.length}: ${done.length - agent} by people, ${agent} by Agent)`,
      ...people.map(person => [person, ...done.filter(e => creditedTo(e) === person).map(e => bullet(`${name(e)}${byAgent(e) ? " (done by Agent)" : ""}`))].join("\n"))].join("\n\n") : "Done\nNothing logged as done this week",
    section(`In progress (${entries.filter(e => doing(e) && !e.blocked).length})`, entries.filter(e => doing(e) && !e.blocked).sort(byDue).map(e => bullet(`${name(e)}: ${owner(e)}${e.due ? `, ${standing(e, now).replace("in progress, ", "")}` : ""}`))),
    section(`Blocked (${entries.filter(blocked).length})`, entries.filter(blocked).map(e => bullet(`${name(e)}: ${owner(e)}, ${e.blocked!.reason}`))),
    section("Due in the next week", next.map(e => bullet(`${name(e)}: ${owner(e)}, ${standing(e, now).replace("to do, ", "")}`))),
  ].join("\n\n");
}

/** What is stuck: every blocked entry with its reason and since when, and every open entry past its day. */
export function blockersReport(entries: readonly TodoItem[], now = new Date()): string {
  const today = isoDay(now);
  const stuck = entries.filter(blocked).sort((a, b) => (a.blocked!.at ?? 0) - (b.blocked!.at ?? 0));
  const late = entries.filter(e => overdue(e, today) && !e.blocked).sort(byDue);
  return [
    `Blockers, ${weekDay(now)}`,
    section(`Blocked (${stuck.length})`, stuck.map(e => bullet(`${name(e)}: ${owner(e)}. ${e.blocked!.reason} (since ${shortDay(e.blocked!.at)})`)), "Nothing is blocked"),
    section(`Overdue (${late.length})`, late.map(e => bullet(`${name(e)}: ${owner(e)}, was due ${dueDay(e.due!, now)}`)), "Nothing is overdue"),
  ].join("\n\n");
}

/** Each release with entries: its date, how far along it is, and what is left, soonest release first. */
export function releasePlan(entries: readonly TodoItem[], now = new Date()): string {
  const planned = entries.filter(e => !e.proposed && e.releaseId);
  const releases = new Map<string, TodoItem[]>();
  for (const e of planned) { const key = `${e.projectId}/${e.releaseId}`; releases.set(key, [...(releases.get(key) ?? []), e]); }
  const dateOf = (list: TodoItem[]): string => list.find(e => e.dueFrom === "release" && e.due)?.due ?? "";
  const blocks = [...releases.values()].sort((a, b) => (dateOf(a) || "9999").localeCompare(dateOf(b) || "9999") || `${a[0]!.projectName} ${a[0]!.releaseName}`.localeCompare(`${b[0]!.projectName} ${b[0]!.releaseName}`)).map(list => {
    const date = dateOf(list), left = list.filter(open).sort((a, b) => Number(blocked(b)) - Number(blocked(a)) || Number(doing(b)) - Number(doing(a)) || byDue(a, b));
    const done = list.length - left.length;
    return [
      [list[0]!.projectName, list[0]!.releaseName, date ? dueDay(date, now) : "no date"].filter(Boolean).join(" · "),
      [`${done} of ${list.length} done`, left.filter(doing).length ? `${left.filter(doing).length} in progress` : "", left.filter(blocked).length ? `${left.filter(blocked).length} blocked` : ""].filter(Boolean).join(" · "),
      ...(left.length ? ["Left:", ...left.map(e => bullet(`${name(e)}: ${owner(e)} (${e.blocked ? `blocked: ${e.blocked.reason}` : doing(e) ? "in progress" : "to do"})`))] : ["Everything in it is done."]),
    ].join("\n");
  });
  const loose = entries.filter(e => open(e) && !e.releaseId).length;
  return [`Release plan, ${weekDay(now)}`, ...(blocks.length ? blocks : ["No entry is in a release yet. Tell Agent which release an entry belongs to."]),
    ...(loose && blocks.length ? [`${loose} open ${loose === 1 ? "entry is" : "entries are"} not in a release.`] : [])].join("\n\n");
}

/** A short status for a Teams channel: one line of counts, then what was done, what is under way and what is stuck. */
export function teamsUpdate(entries: readonly TodoItem[], now = new Date()): string {
  const done = doneSince(entries, now.getTime() - 7 * DAY);
  const agent = done.filter(byAgent).length;
  const under = entries.filter(e => doing(e) && !e.blocked).sort(byDue);
  const stuck = entries.filter(blocked);
  const waiting = entries.filter(e => open(e) && !doing(e) && !e.blocked);
  const dash = (text: string): string => `- ${text}`;
  return [
    `Team update, ${weekDay(now)}`,
    `Done this week: ${done.length}${agent ? ` (${agent} by Agent)` : ""} | In progress: ${under.length} | Blocked: ${stuck.length} | To do: ${waiting.length}`,
    ...(done.length ? [section("Done", done.map(e => dash(`${name(e)} (${creditedTo(e)}${byAgent(e) ? ", done by Agent" : ""})`)))] : []),
    ...(under.length ? [section("In progress", under.map(e => dash(`${name(e)} (${owner(e)}${e.due ? `, ${standing(e, now).replace("in progress, ", "")}` : ""})`)))] : []),
    ...(stuck.length ? [section("Blocked", stuck.map(e => dash(`${name(e)} (${owner(e)}): ${e.blocked!.reason}`)))] : []),
  ].join("\n\n");
}

/** The words for one of the updates, from the entries on the screen. */
export function logReport(kind: LogReportKind, entries: readonly TodoItem[], me: Me, now = new Date()): string {
  switch (kind) {
    case "daily": return dailyCheckIn(entries, me, now);
    case "weekly": return weeklyUpdate(entries, now);
    case "blockers": return blockersReport(entries, now);
    case "release": return releasePlan(entries, now);
    case "teams": return teamsUpdate(entries, now);
  }
}
