import type { LogEvent } from "./server.ts";
import { DATE_SHAPE, localDate } from "./releases.ts";

// The log is a timeline: what happened, newest day first. The server sends it a few days at a time, already cut into
// the reader's own days (GET /v1/log/timeline); these turn a day into its heading and a thing that happened into the
// sentence, the time and the credit shown on its row.

/** The entry a line of the timeline is about, in brief. */
export type TimelineEntry = { id: string; key: string; text: string; status: "open" | "done"; projectId: string | null; projectName: string | null; assignee: { id?: string; name: string } | null };
/** One thing that happened: a line of an entry's history, or a comment on it, with the entry it is about. */
export type TimelineEvent = Omit<LogEvent, "kind"> & { kind: LogEvent["kind"] | "commented"; todo: TimelineEntry };
export type TimelineDay = { day: string; events: TimelineEvent[] };
export type TimelinePage = { days: TimelineDay[]; next: number | null };

/** A day's heading: "Today", "Yesterday", then "Mon, Nov 30", with the year when it is not this one. */
export function dayHeading(day: string, today = localDate()): string {
  const m = DATE_SHAPE.exec(day), t = DATE_SHAPE.exec(today);
  if (!m || !t) return day;
  if (day === today) return "Today";
  // Plain days, compared at noon UTC so a change of clocks cannot move one.
  const date = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, 12));
  const now = new Date(Date.UTC(+t[1]!, +t[2]! - 1, +t[3]!, 12));
  if (Math.round((now.getTime() - date.getTime()) / 86_400_000) === 1) return "Yesterday";
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", ...(m[1] !== t[1] ? { year: "numeric" as const } : {}) }).format(date);
}

/** The time of day something happened, in the reader's zone: "2:41 PM". */
export const timeOfDay = (at: number, timeZone?: string): string =>
  new Intl.DateTimeFormat("en-US", { ...(timeZone ? { timeZone } : {}), hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(at));

/** Time spent, in words: "45 min", "1 hr", "1 hr 30 min". */
export const spentText = (minutes: number): string => {
  const whole = Math.max(0, Math.round(minutes));
  return whole >= 60 ? `${Math.floor(whole / 60)} hr${whole % 60 ? ` ${whole % 60} min` : ""}` : `${whole} min`;
};

type Line = Pick<TimelineEvent, "kind" | "via" | "credit" | "minutes" | "note" | "by"> & { todo: Pick<TimelineEntry, "key" | "text" | "assignee"> };
/**
 * What happened, as a sentence: "Ana Ruiz finished EA-3 Publish the notice", "Agent finished EA-3 Publish the notice
 * for Ana Ruiz", "Ben Okafor spent 45 min on EA-2 Draft the notice", "EA-3 Publish the notice blocked: Waiting on
 * legal review". Every kind of line has one, a kind this app has not heard of included.
 */
export function timelineLine(event: Line): string {
  const who = event.by?.name || "Someone";
  const entry = [event.todo.key, event.todo.text].filter(Boolean).join(" ") || "an entry";
  const note = event.note ? `: ${event.note}` : "";
  switch (event.kind) {
    // Work said in the same breath as finishing ("I finished the venue, half an hour") is part of the one line.
    case "done": return `${event.credit === "agent" ? `Agent finished ${entry} for ${who}` : `${who} finished ${entry}`}${event.minutes ? `, ${spentText(event.minutes)}` : ""}`;
    case "started": return event.credit === "agent" ? `Agent started ${entry} for ${who}` : `${who} started ${entry}`;
    case "stopped": return `${who} moved ${entry} back to To do`;
    case "blocked": return `${entry} blocked${note}`;
    case "unblocked": return `${entry} is no longer blocked`;
    case "work": return `${who} spent ${spentText(event.minutes ?? 0)} on ${entry}${note}`;
    case "created": return `${who} logged ${entry}`;
    case "proposed": return event.via === "agent" ? `Agent proposed ${entry} for ${event.todo.assignee?.name || who}` : `${who} proposed ${entry}`;
    case "accepted": return `${who} accepted ${entry}`;
    case "reopened": return `${who} reopened ${entry}`;
    case "commented": return `${who} commented on ${entry}${note}`;
    default: return `${who} changed ${entry}${event.note ? ` (${event.note})` : ""}`;
  }
}

/** Does the sentence already say Agent did it? Then "through Agent" is not said again under it. */
const saysAgent = (event: Pick<TimelineEvent, "kind" | "via" | "credit">) =>
  ((event.kind === "done" || event.kind === "started") && event.credit === "agent") || (event.kind === "proposed" && event.via === "agent");
/** Does the sentence name who did it? Blocked and unblocked are about the entry, so the name goes under them. */
const namesWho = (kind: TimelineEvent["kind"]) => kind !== "blocked" && kind !== "unblocked";

/**
 * The quiet line under the sentence: the time, who gets the credit when the sentence does not say ("through Agent",
 * or "Ana Ruiz, through Agent" under a blocked line), and the project unless the timeline is already one project's.
 */
export function timelineMeta(event: Pick<TimelineEvent, "at" | "kind" | "via" | "credit" | "by"> & { todo: Pick<TimelineEntry, "projectName"> }, options: { timeZone?: string; project?: boolean } = {}): string {
  const through = event.via === "agent" && !saysAgent(event);
  const who = namesWho(event.kind) ? (through ? "through Agent" : "") : `${event.by?.name || "Someone"}${through ? ", through Agent" : ""}`;
  return [timeOfDay(event.at, options.timeZone), who, options.project === false ? "" : event.todo.projectName ?? ""].filter(Boolean).join(" · ");
}

/**
 * Put a page into the days already shown: a day the page has replaces the one held (the newest days are re-read
 * while the screen is open), and older days loaded by scrolling back stay. Newest day first.
 */
export function mergeDays(have: readonly TimelineDay[], page: readonly TimelineDay[]): TimelineDay[] {
  const days = new Map(have.map(day => [day.day, day] as const));
  for (const day of page) days.set(day.day, day);
  return [...days.values()].sort((a, b) => b.day.localeCompare(a.day));
}

// Telling Agent "I finished the venue confirmation, it took half an hour" logs the entry, finishes it and records the
// time within a moment. On the timeline that is one thing that happened, not three.
const SAME_BREATH_MS = 5000;
/** The rows to show: an open proposal sits in the "Proposed by Agent" box, so its "proposed" line is left out until it is accepted. */
export const withoutOpenProposals = (events: readonly TimelineEvent[], openProposalIds: ReadonlySet<string>): TimelineEvent[] =>
  events.filter(event => !(event.kind === "proposed" && openProposalIds.has(event.todo.id)));

/** A day's rows: a finished line takes in the entry's logged, accepted, started and time-spent lines of the same moment. */
export function foldDay(events: readonly TimelineEvent[]): TimelineEvent[] {
  const out: TimelineEvent[] = [];
  const dropped = new Set<string>();
  for (const event of events) {
    if (event.kind !== "done") continue;
    for (const other of events) {
      if (other === event || other.todo.id !== event.todo.id || Math.abs(other.at - event.at) > SAME_BREATH_MS) continue;
      if (other.kind === "created" || other.kind === "accepted" || other.kind === "started" || (other.kind === "work" && !other.note && other.by?.id === event.by?.id)) dropped.add(other.id);
    }
  }
  for (const event of events) {
    if (dropped.has(event.id)) continue;
    if (event.kind !== "done") { out.push(event); continue; }
    const minutes = events.filter(other => dropped.has(other.id) && other.kind === "work" && other.todo.id === event.todo.id && Math.abs(other.at - event.at) <= SAME_BREATH_MS).reduce((sum, other) => sum + (other.minutes ?? 0), 0);
    out.push(minutes ? { ...event, minutes } : event);
  }
  return out;
}
