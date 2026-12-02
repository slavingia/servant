// The log's board, as plain rules: which column an entry stands in, its quiet line, when it is due, how a column is
// sorted and summed, the words a chat with Agent opens with, and how a line of history reads.
import test from "node:test";
import assert from "node:assert/strict";
import type { TodoItem } from "./server.ts";
import { boardColumns, columnPoints, dueLine, historyLine, logDraft, loggedBy, pointsText, shownStages, sortColumn, sortTodos, STAGE_LABEL, TODO_STAGES, todoCountLine, todoFilterSummary, todoMeta, todoStage, trackerMeta } from "./todo-list.ts";

const item = (id: string, over: Partial<TodoItem> = {}): TodoItem => ({
  id, text: id, status: "open", position: 1, assignee: null, projectId: null, projectName: null, releaseId: null, releaseName: null,
  channelId: null, channelName: null, source: null, chatId: null, withAgent: false, createdBy: "pat", createdByName: "Pat Tester",
  createdAt: 1, updatedAt: 1, doneAt: null, doneBy: null, canEdit: true, ...over,
});

test("the columns are Proposed, To do, In progress and Done, and every entry is in exactly one", () => {
  assert.deepEqual(TODO_STAGES.map(stage => STAGE_LABEL[stage]), ["Proposed", "To do", "In progress", "Done"]);
  assert.equal(todoStage(item("a")), "todo", "a server from before the board sends no stage: open is To do");
  assert.equal(todoStage(item("a", { stage: "doing" })), "doing");
  assert.equal(todoStage(item("a", { status: "done", stage: "doing" })), "done", "done wins");
  assert.equal(todoStage(item("a", { stage: "proposed", proposed: true })), "proposed");
  assert.equal(todoStage(item("a", { stage: "doing", blocked: { reason: "x", at: 1 } })), "doing", "blocked is said on the entry; it keeps its column");
  const columns = boardColumns([
    item("second", { position: 2 }), item("first", { position: 1 }), item("begun", { stage: "doing", position: 3 }),
    item("older", { status: "done", stage: "done", doneAt: 10, position: 4 }), item("newer", { status: "done", stage: "done", doneAt: 20, position: 5 }),
  ]);
  assert.deepEqual([columns.proposed, columns.todo.map(t => t.id), columns.doing.map(t => t.id), columns.done.map(t => t.id)], [[], ["first", "second"], ["begun"], ["newer", "older"]]);
  assert.deepEqual(shownStages(columns), ["todo", "doing", "done"], "no Proposed column while nothing is proposed");
  assert.deepEqual(shownStages(boardColumns([item("idea", { proposed: true })])), ["proposed", "todo", "doing", "done"]);
  assert.deepEqual(sortTodos([item("3", { position: 3 }), item("1", { position: 1, status: "done" }), item("2", { position: 2 })]).map(t => t.id), ["2", "3", "1"], "finished entries after open ones");
});

test("the due line: the day, today, or overdue once it has passed; a finished entry is not due", () => {
  const now = new Date(2026, 10, 14);
  const line = (due: string | null, status: "open" | "done" = "open") => dueLine({ status, due }, "2026-11-14", now);
  assert.deepEqual(line("2026-11-20"), { text: "Due Nov 20", overdue: false });
  assert.deepEqual(line("2026-11-14"), { text: "Due today", overdue: false });
  assert.deepEqual(line("2026-11-10"), { text: "Overdue, Nov 10", overdue: true });
  assert.deepEqual(line("2027-01-05"), { text: "Due Jan 5, 2027", overdue: false });
  assert.equal(line(null), null);
  assert.equal(line("soon"), null);
  assert.equal(line("2026-11-10", "done"), null);
});

test("who it is for and where it belongs is one quiet line, led on the board by its key and kind", () => {
  assert.equal(todoMeta({ status: "open", assignee: { name: "Ana Ruiz" }, projectName: "Example app", releaseName: "Spring release", channelName: "launch", withAgent: true }), "Ana Ruiz · Example app · Spring release · #launch · With Agent");
  assert.equal(todoMeta({ status: "open" }), "", "nothing to say, no line");
  assert.equal(todoMeta({ status: "done", doneBy: "agent" }), "Done by Agent");
  assert.equal(todoMeta({ status: "done", doneBy: "Jo Park", projectName: "Example app" }), "Example app · Done by Jo Park");
  assert.equal(todoMeta({ status: "open", doneBy: "Jo Park" }), "", "only a finished entry says who finished it");
  assert.deepEqual(trackerMeta({ key: "EA-42", type: "task", priority: null, estimate: null, parentText: null, commentCount: 0 }), { lead: "EA-42", tail: "" });
  assert.deepEqual(trackerMeta({ key: "EA-42", type: "bug", priority: "high", estimate: 3, parentText: "Guest mode", commentCount: 2 }), { lead: "EA-42 · Bug · High · 3 pts · Guest mode", tail: "2 comments" });
  assert.deepEqual(trackerMeta({ key: "EA-7", type: "epic", estimate: 1, commentCount: 1 }), { lead: "EA-7 · Epic · 1 pt", tail: "1 comment" });
  assert.deepEqual(trackerMeta({}), { lead: "", tail: "" }, "a server from before the tracker adds nothing");
  assert.deepEqual([pointsText(0.5), pointsText(0), pointsText(null), pointsText(undefined)], ["0.5 pts", "0 pts", "", ""]);
  assert.equal(todoCountLine(5, 2), "5 to do · 2 done");
  assert.equal(todoCountLine(0, 3), "All 3 done");
  assert.equal(todoCountLine(0, 0, "Mine"), "Mine", "an empty filtered list still says what is filtered");
  assert.equal(todoFilterSummary({ mine: false, done: false }), "");
  assert.equal(todoFilterSummary({ mine: true, project: "Example app", release: "Spring release", done: false }), "Mine · Example app · Spring release");
});

test("the open columns sort by priority or due date, and a column says how many points it holds", () => {
  const todos = [
    item("none", { position: 1 }), item("low", { position: 2, priority: "low", due: "2026-11-20" }),
    item("high", { position: 3, priority: "high", due: "2026-12-01" }), item("high-too", { position: 4, priority: "high", due: "2026-11-10" }),
  ];
  assert.deepEqual(sortColumn(todos, "manual").map(t => t.id), ["none", "low", "high", "high-too"]);
  assert.deepEqual(sortColumn(todos, "priority").map(t => t.id), ["high", "high-too", "low", "none"], "ties keep the logged order; no priority is last");
  assert.deepEqual(sortColumn(todos, "due").map(t => t.id), ["high-too", "low", "high", "none"], "no due date is last");
  assert.equal(columnPoints([item("a", { estimate: 3 }), item("b", { estimate: 0.5 }), item("c")]), "3.5 pts");
  assert.equal(columnPoints([item("a"), item("b")]), "", "no estimates, no total");
});

test("a chat with Agent opens with words that name the log and what it is about", () => {
  assert.equal(logDraft(), "About the log: ");
  assert.equal(logDraft({ key: "EA-42", text: "Draft the notice" }), 'About EA-42 "Draft the notice" in the log: ');
  assert.equal(logDraft({ text: "Draft the notice" }), 'About "Draft the notice" in the log: ');
  assert.equal(logDraft({ recording: "Planning call" }), 'About the follow-ups from "Planning call" in the log: ');
  // The server lists the log's entries for the agent once a message names the log (server/log-agent.mjs).
  for (const draft of [logDraft(), logDraft({ text: "x" }), logDraft({ recording: "x" })]) assert.match(draft, /\blog\b/);
});

test("a line of history says what happened, whose it was, and whether it was said to Agent", () => {
  const by = { id: "pat", name: "Pat Tester" };
  const line = (kind: string, over: object = {}) => historyLine({ kind, via: "person", credit: null, minutes: null, note: "", by, ...over } as never);
  assert.equal(line("created"), "Logged by Pat Tester");
  assert.equal(line("created", { via: "agent" }), "Logged by Pat Tester, through Agent");
  assert.equal(line("proposed", { via: "agent" }), "Proposed for Pat Tester by Agent");
  assert.equal(line("accepted", { via: "agent" }), "Accepted by Pat Tester, through Agent");
  assert.equal(line("blocked", { note: "Waiting on legal review" }), "Blocked: Waiting on legal review (Pat Tester)");
  assert.equal(line("done", { credit: "agent", via: "agent" }), "Done by Agent for Pat Tester");
  assert.equal(line("done", { credit: "person", via: "agent" }), "Done by Pat Tester, through Agent");
  assert.equal(line("work", { minutes: 90, note: "First draft" }), "Pat Tester spent 1h 30m: First draft");
  assert.equal(line("work", { minutes: 20, by: null }), "Someone spent 20m");
  assert.equal(line("edited", { note: "priority, due" }), "Changed by Pat Tester (priority, due)");
  assert.equal(loggedBy({ createdByName: "Pat Tester", via: "agent" }), "Pat Tester, through Agent");
  assert.equal(loggedBy({ createdByName: "Pat Tester" }), "Pat Tester");
});
