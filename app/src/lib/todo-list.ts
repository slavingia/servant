import type { LogEvent, TodoItem, TodoPriority, TodoStage, TodoType } from "./server.ts";
import { DATE_SHAPE, localDate, releaseDate } from "./releases.ts";
import { spentText } from "./log-timeline.ts";

export const sortTodos = (todos: readonly TodoItem[]): TodoItem[] => [...todos].sort((a, b) => Number(a.status === "done") - Number(b.status === "done") || a.position - b.position);

/** "5 to do", "5 to do · 2 done", "All 3 done", with the filters that are on after it. Empty when there is nothing to count. */
export function todoCountLine(open: number, done: number, filters = ""): string {
  const count = open ? `${open} to do${done ? ` · ${done} done` : ""}` : done ? `All ${done} done` : "";
  return [count, filters].filter(Boolean).join(" · ");
}

/**
 * Who a to-do is for and where it belongs, as one quiet line under its words: "Ana Ruiz · Example app · Spring
 * release · #launch". It was a row of colored chips, which made every line of the list as loud as its words.
 */
export function todoMeta(todo: { assignee?: { name: string } | null; projectName?: string | null; releaseName?: string | null; channelName?: string | null; withAgent?: boolean; status: string; doneBy?: string | null }): string {
  return [
    todo.assignee?.name, todo.projectName, todo.releaseName, todo.channelName ? `#${todo.channelName}` : "",
    todo.withAgent ? "With Agent" : "",
    todo.status === "done" && todo.doneBy ? (todo.doneBy === "agent" ? "Done by Agent" : `Done by ${todo.doneBy}`) : "",
  ].filter(Boolean).join(" · ");
}

/** The filters that are on, in a few words, for the line above the list. Nothing when the list is everyone's open to-dos. */
export function todoFilterSummary(on: { mine: boolean; project?: string; release?: string; done: boolean }): string {
  return [on.mine ? "Mine" : "", on.project ?? "", on.release ?? "", on.done ? "With done" : ""].filter(Boolean).join(" · ");
}

// Where an entry stands. To do and In progress are both open entries; In progress is one that has begun. Proposed is
// what Agent planned from a meeting or a channel and nobody has accepted yet.
export const TODO_STAGES: TodoStage[] = ["proposed", "todo", "doing", "done"];
export const STAGE_LABEL: Record<TodoStage, string> = { proposed: "Proposed", todo: "To do", doing: "In progress", done: "Done" };
/** Where an entry stands. A server from before stages sends none: open is To do. */
export const todoStage = (todo: Pick<TodoItem, "status" | "stage" | "proposed">): TodoStage =>
  todo.status === "done" ? "done" : todo.proposed || todo.stage === "proposed" ? "proposed" : todo.stage === "doing" ? "doing" : "todo";

/**
 * When a to-do is due, in a few words: "Due Nov 20", "Due today", or "Overdue, Nov 10" once the day has passed.
 * The day is its own, or its release's when it has none. A finished to-do is not due any more.
 */
export function dueLine(todo: Pick<TodoItem, "status" | "due">, today = localDate(), now = new Date()): { text: string; overdue: boolean } | null {
  if (todo.status === "done" || !todo.due || !DATE_SHAPE.test(todo.due)) return null;
  if (todo.due === today) return { text: "Due today", overdue: false };
  const day = releaseDate(todo.due, now);
  return todo.due < today ? { text: `Overdue, ${day}`, overdue: true } : { text: `Due ${day}`, overdue: false };
}

// The tracker: what kind of work a to-do is, how much it matters and how big it is.
export const TODO_TYPES: TodoType[] = ["task", "bug", "story", "epic"];
export const TYPE_LABEL: Record<TodoType, string> = { task: "Task", bug: "Bug", story: "Story", epic: "Epic" };
export const TODO_PRIORITIES: TodoPriority[] = ["high", "medium", "low"];
export const PRIORITY_LABEL: Record<TodoPriority, string> = { high: "High", medium: "Medium", low: "Low" };
/** "3 pts", "1 pt", "0.5 pts"; nothing without an estimate. */
export const pointsText = (estimate: number | null | undefined): string => estimate === null || estimate === undefined ? "" : `${estimate} ${estimate === 1 ? "pt" : "pts"}`;

// The log is read here and changed by telling Agent. These are the words the chat opens with, so the person only has
// to say what should change. Each names the log, which is how the agent knows to read its entries.
export function logDraft(about?: { key?: string; text: string } | { recording: string }): string {
  if (!about) return "About the log: ";
  if ("recording" in about) return `About the follow-ups from "${about.recording}" in the log: `;
  return `About ${about.key ? `${about.key} ` : ""}"${about.text}" in the log: `;
}

/**
 * One line of an entry's history: "Done by Agent for Pat Tester", "Pat Tester spent 1 hr 30 min: first draft", with
 * "through Agent" when it was said in a chat. Every kind has words, one this app has not heard of included, so a
 * time in the history never stands alone.
 */
export function historyLine(event: Pick<LogEvent, "via" | "credit" | "minutes" | "note" | "by"> & { kind: string }): string {
  const who = event.by?.name || "Someone";
  const through = event.via === "agent" ? ", through Agent" : "";
  const note = event.note ? `: ${event.note}` : "";
  switch (event.kind) {
    case "created": return `Logged by ${who}${through}`;
    case "proposed": return `Proposed for ${who}${event.via === "agent" ? " by Agent" : ""}`;
    case "accepted": return `Accepted by ${who}${through}`;
    case "started": return event.credit === "agent" ? `Started by Agent for ${who}` : `Started by ${who}${through}`;
    case "stopped": return `Moved back to To do by ${who}${through}`;
    case "blocked": return `Blocked${note} (${who}${through})`;
    case "unblocked": return `No longer blocked (${who}${through})`;
    case "done": return event.credit === "agent" ? `Done by Agent for ${who}` : `Done by ${who}${through}`;
    case "reopened": return `Reopened by ${who}${through}`;
    case "work": return `${who} spent ${spentText(event.minutes ?? 0)}${note}${through}`;
    case "commented": return `${who} commented${note}`;
    default: return `Changed by ${who}${event.note ? ` (${event.note})` : ""}${through}`;
  }
}
/** Who an entry was logged by, for its details: "Pat Tester", or "Pat Tester, through Agent". */
export const loggedBy = (todo: Pick<TodoItem, "createdByName" | "via">): string => `${todo.createdByName}${todo.via === "agent" ? ", through Agent" : ""}`;
