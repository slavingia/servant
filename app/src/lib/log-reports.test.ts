// The owner's ask: "export daily, weekly, more via copy to clipboard buttons (teams update daily check in blockers
// release plan etc)". Each update is plain text written from the log's entries, with credit to whoever did the work.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { blockersReport, dailyCheckIn, LOG_REPORTS, logReport, previousWorkingDay, releasePlan, teamsUpdate, weeklyUpdate } from "./log-reports.ts";
import type { TodoItem } from "./server.ts";

// Tuesday, December 1, 2026, mid-morning, in whatever zone the test runs in.
const now = new Date(2026, 11, 1, 10, 0);
const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).getTime();
const pat = { id: "pat", name: "Pat Tester" };
let position = 0;
const entry = (key: string, text: string, over: Partial<TodoItem> = {}): TodoItem => ({
  id: key, key, text, status: "open", stage: "todo", position: ++position, assignee: null, projectId: null, projectName: null, releaseId: null, releaseName: null,
  channelId: null, channelName: null, source: null, chatId: null, withAgent: false, createdBy: "pat", createdByName: "Pat Tester", createdAt: 0, updatedAt: 0, doneAt: null, doneBy: null, canEdit: true, ...over });
const spring = { projectId: "example-app", projectName: "Example app", releaseId: "r1", releaseName: "Spring release", due: "2027-03-01", dueFrom: "release" as const };
const ana = { assignee: { id: "ana", name: "Ana Ruiz" } };
const log: TodoItem[] = [
  entry("EA-1", "Draft the notice", { status: "done", stage: "done", doneAt: at(0, 15), doneBy: "agent", ...spring }),
  entry("EA-2", "Review the budget table", { status: "done", stage: "done", doneAt: at(0, 9), doneBy: "Pat Tester" }),
  entry("EA-3", "Old work", { status: "done", stage: "done", doneAt: new Date(2026, 10, 2).getTime(), doneBy: "Pat Tester" }),
  entry("EA-4", "Test the form", { stage: "doing", ...ana, ...spring, due: "2026-12-03", dueFrom: "own" }),
  entry("EA-5", "Publish the notice", { stage: "doing", blocked: { reason: "Waiting on legal review", at: at(-2) }, ...spring }),
  entry("EA-6", "Book the room", { due: "2026-11-27", dueFrom: "own", ...ana }),
  entry("EA-7", "Write the summary", { stage: "doing", due: "2026-12-01", dueFrom: "own" }),
  entry("EA-8", "Screen reader pass", { status: "done", stage: "done", doneAt: at(-3), doneBy: "Ana Ruiz", ...ana, ...spring }),
  entry("EA-9", "Maybe a survey", { stage: "proposed", proposed: true, ...spring }),
  entry("EA-10", "Someday", {}),
];

test("the last working day before a Monday is Friday", () => {
  assert.equal(previousWorkingDay(new Date(2026, 11, 1, 10)).getDate(), 30);
  assert.deepEqual([previousWorkingDay(new Date(2026, 11, 7, 8)).getDate(), previousWorkingDay(new Date(2026, 11, 6, 8)).getDate()], [4, 4], "from Monday the 7th and Sunday the 6th: Friday the 4th");
});

test("a daily check-in is your own: done since the last working day, today, and blockers", () => {
  assert.equal(dailyCheckIn(log, pat, now), `Daily check-in, Tue Dec 1: Pat Tester

Done since Mon Nov 30
• EA-2 Review the budget table
• EA-1 Draft the notice (done by Agent)

Today
• EA-7 Write the summary (in progress, due today)

Blockers
• EA-5 Publish the notice: Waiting on legal review`);
  assert.equal(dailyCheckIn([], pat, now), "Daily check-in, Tue Dec 1: Pat Tester\n\nDone since Mon Nov 30\nNothing logged as done\n\nToday\nNothing in progress or due\n\nBlockers\nNone");
  assert.doesNotMatch(dailyCheckIn(log, pat, now), /Ana|Test the form|survey/, "not other people's work, and not proposals");
});

test("a weekly update credits each person, and says what the agent did for them", () => {
  assert.equal(weeklyUpdate(log, now), `Weekly update, Nov 24 to Dec 1

Done (3: 2 by people, 1 by Agent)

Ana Ruiz
• EA-8 Screen reader pass

Pat Tester
• EA-2 Review the budget table
• EA-1 Draft the notice (done by Agent)

In progress (2)
• EA-7 Write the summary: Pat Tester, due today
• EA-4 Test the form: Ana Ruiz, due Dec 3

Blocked (1)
• EA-5 Publish the notice: Pat Tester, Waiting on legal review

Due in the next week
• EA-6 Book the room: Ana Ruiz, was due Nov 27`);
});

test("blockers lists what is blocked, why and since when, and what is overdue", () => {
  assert.equal(blockersReport(log, now), `Blockers, Tue Dec 1

Blocked (1)
• EA-5 Publish the notice: Pat Tester. Waiting on legal review (since Nov 28)

Overdue (1)
• EA-6 Book the room: Ana Ruiz, was due Nov 27`);
  assert.equal(blockersReport([entry("EA-1", "Fine")], now), "Blockers, Tue Dec 1\n\nBlocked (0)\nNothing is blocked\n\nOverdue (0)\nNothing is overdue");
});

test("a release plan says how far along each release is and what is left, blocked first", () => {
  assert.equal(releasePlan(log, now), `Release plan, Tue Dec 1

Example app · Spring release · Mar 1, 2027
2 of 4 done · 2 in progress · 1 blocked
Left:
• EA-5 Publish the notice: Pat Tester (blocked: Waiting on legal review)
• EA-4 Test the form: Ana Ruiz (in progress)

3 open entries are not in a release.`);
  assert.match(releasePlan([entry("EA-1", "Loose")], now), /No entry is in a release yet\. Tell Agent which release an entry belongs to\./);
});

test("a Teams update is one line of counts, then short lists, in plain text", () => {
  const text = teamsUpdate(log, now);
  assert.equal(text, `Team update, Tue Dec 1

Done this week: 3 (1 by Agent) | In progress: 2 | Blocked: 1 | To do: 2

Done
- EA-8 Screen reader pass (Ana Ruiz)
- EA-2 Review the budget table (Pat Tester)
- EA-1 Draft the notice (Pat Tester, done by Agent)

In progress
- EA-7 Write the summary (Pat Tester, due today)
- EA-4 Test the form (Ana Ruiz, due Dec 3)

Blocked
- EA-5 Publish the notice (Pat Tester): Waiting on legal review`);
  assert.doesNotMatch(text, /[*_#`]|•/, "nothing Teams would show as stray marks");
});

test("there is one button for each update, and the screen copies its words", () => {
  assert.deepEqual(LOG_REPORTS.map(r => r.label), ["Daily check-in", "Weekly update", "Blockers", "Release plan", "Teams update"]);
  for (const report of LOG_REPORTS) assert.ok(logReport(report.kind, log, pat, now).length > 20, report.label);
  const list = fs.readFileSync(path.join(import.meta.dirname, "../components/LogTimeline.tsx"), "utf8");
  assert.match(list, /LOG_REPORTS\.map\(report => <Button key=\{report\.kind\} testID=\{`log-copy-\$\{report\.kind\}`\}/);
  assert.match(list, /Clipboard\.setStringAsync\(logReport\(kind, todos, account\.user\)\)/);
});
