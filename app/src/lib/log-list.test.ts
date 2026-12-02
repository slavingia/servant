// The log's entries, as plain rules: where an entry stands, its quiet line, when it is due, the words a chat with
// Agent opens with, and how a line of history reads.
import test from "node:test";
import assert from "node:assert/strict";
import type { TodoItem } from "./server.ts";
import { dueLine, historyLine, logDraft, loggedBy, pointsText, sortTodos, STAGE_LABEL, TODO_STAGES, todoCountLine, todoFilterSummary, todoMeta, todoStage } from "./todo-list.ts";

const item = (id: string, over: Partial<TodoItem> = {}): TodoItem => ({
  id, text: id, status: "open", position: 1, assignee: null, projectId: null, projectName: null, releaseId: null, releaseName: null,
  channelId: null, channelName: null, source: null, chatId: null, withAgent: false, createdBy: "pat", createdByName: "Pat Tester",
  createdAt: 1, updatedAt: 1, doneAt: null, doneBy: null, canEdit: true, ...over,
});

test("an entry is Proposed, To do, In progress or Done, and exactly one of them", () => {
  assert.deepEqual(TODO_STAGES.map(stage => STAGE_LABEL[stage]), ["Proposed", "To do", "In progress", "Done"]);
  assert.equal(todoStage(item("a")), "todo", "a server from before the board sends no stage: open is To do");
  assert.equal(todoStage(item("a", { stage: "doing" })), "doing");
  assert.equal(todoStage(item("a", { status: "done", stage: "doing" })), "done", "done wins");
  assert.equal(todoStage(item("a", { stage: "proposed", proposed: true })), "proposed");
  assert.equal(todoStage(item("a", { stage: "doing", blocked: { reason: "x", at: 1 } })), "doing", "blocked is said on the entry; it stays in progress");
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

test("who it is for and where it belongs is one quiet line", () => {
  assert.equal(todoMeta({ status: "open", assignee: { name: "Ana Ruiz" }, projectName: "Example app", releaseName: "Spring release", channelName: "launch", withAgent: true }), "Ana Ruiz · Example app · Spring release · #launch · With Agent");
  assert.equal(todoMeta({ status: "open" }), "", "nothing to say, no line");
  assert.equal(todoMeta({ status: "done", doneBy: "agent" }), "Done by Agent");
  assert.equal(todoMeta({ status: "done", doneBy: "Jo Park", projectName: "Example app" }), "Example app · Done by Jo Park");
  assert.equal(todoMeta({ status: "open", doneBy: "Jo Park" }), "", "only a finished entry says who finished it");
  assert.deepEqual([pointsText(0.5), pointsText(0), pointsText(null), pointsText(undefined)], ["0.5 pts", "0 pts", "", ""]);
  assert.equal(todoCountLine(5, 2), "5 to do · 2 done");
  assert.equal(todoCountLine(0, 3), "All 3 done");
  assert.equal(todoCountLine(0, 0, "Mine"), "Mine", "an empty filtered list still says what is filtered");
  assert.equal(todoFilterSummary({ mine: false, done: false }), "");
  assert.equal(todoFilterSummary({ mine: true, project: "Example app", release: "Spring release", done: false }), "Mine · Example app · Spring release");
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
  assert.equal(line("started"), "Started by Pat Tester");
  assert.equal(line("started", { credit: "agent" }), "Started by Agent for Pat Tester", "handed to Agent");
  assert.equal(line("stopped"), "Moved back to To do by Pat Tester");
  assert.equal(line("blocked", { note: "Waiting on legal review" }), "Blocked: Waiting on legal review (Pat Tester)");
  assert.equal(line("unblocked", { via: "agent" }), "No longer blocked (Pat Tester, through Agent)");
  assert.equal(line("done", { credit: "agent", via: "agent" }), "Done by Agent for Pat Tester");
  assert.equal(line("done", { credit: "person", via: "agent" }), "Done by Pat Tester, through Agent");
  assert.equal(line("reopened"), "Reopened by Pat Tester");
  assert.equal(line("work", { minutes: 90, note: "First draft" }), "Pat Tester spent 1 hr 30 min: First draft");
  assert.equal(line("work", { minutes: 20, by: null }), "Someone spent 20 min");
  assert.equal(line("edited", { note: "priority, due" }), "Changed by Pat Tester (priority, due)");
  assert.equal(line("commented", { note: "Legal has it until Friday" }), "Pat Tester commented: Legal has it until Friday");
  assert.equal(loggedBy({ createdByName: "Pat Tester", via: "agent" }), "Pat Tester, through Agent");
  assert.equal(loggedBy({ createdByName: "Pat Tester" }), "Pat Tester");
});

// A time in an entry's history once stood with no words beside it. Every kind the server writes has a line, and so
// does one this app has never heard of, with nobody's name and nothing noted.
test("every kind of history has words, one this app does not know included", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const server = fs.readFileSync(path.join(import.meta.dirname, "../../../server/todos.mjs"), "utf8");
  const kinds = JSON.parse(server.match(/export const EVENT_KINDS = (\[[^\]]*\]);/)![1]!) as string[];
  assert.ok(kinds.length >= 11);
  for (const kind of [...kinds, "commented", "something new", ""]) {
    for (const via of ["person", "agent"]) {
      const text = historyLine({ kind, via, credit: null, minutes: null, note: "", by: null } as never);
      assert.ok(text.trim().length > 8, `${kind || "an empty kind"} (${via}) says something: "${text}"`);
      assert.doesNotMatch(text, /undefined|null|NaN/);
    }
  }
  // In the details the words come first and the time under them.
  const details = fs.readFileSync(path.join(import.meta.dirname, "../components/LogList.tsx"), "utf8");
  assert.match(details, /<Text selectable style=\{styles\.commentText\}>\{historyLine\(event\)\}<\/Text>\n\s*<Text style=\{styles\.commentBy\}>\{savedWorkLabel\(event\.at\)\}<\/Text>/);
});
