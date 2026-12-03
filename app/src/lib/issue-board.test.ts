import { test } from "node:test";
import assert from "node:assert/strict";
import { boardColumns, columnAt, orderIssues, shortDue, withMove, type BoardIssue } from "./issue-board.ts";

const issue = (number: number, o: Partial<BoardIssue> = {}): BoardIssue =>
  ({ number, file: `${number}-x.md`, title: `Issue ${number}`, milestone: "", blocker: "", labels: [], assignees: [], author: "", jira: "", updated: "", url: "", ...o });

test("columns: No release, unshipped releases soonest first, then milestones no release names", () => {
  const cols = boardColumns(
    [issue(1), issue(2, { milestone: "6.1" }), issue(3, { milestone: "Nov 17" }), issue(4, { milestone: "later" }), issue(5, { milestone: "Old" })],
    [{ name: "Dec 20", date: "2026-12-20" }, { name: "6.1", date: "2026-12-10" }, { name: "Old", date: "2026-11-01", shipped: { at: 1 } }]);
  assert.deepEqual(cols.map(c => c.title), ["No release", "6.1", "Dec 20", "later", "Nov 17", "Old"]);
  assert.deepEqual(cols.map(c => c.issues.map(i => i.number)), [[1], [2], [], [4], [3], [5]]);
  assert.equal(boardColumns([issue(6, { milestone: "6.1" })], [{ name: "6.1 ", date: "" }])[1]!.issues.length, 1, "names match in any case and spacing");
});

test("order: blocked first, then by number", () => {
  assert.deepEqual(orderIssues([issue(3), issue(1), issue(2, { blocker: "Waiting on design" })]).map(i => i.number), [2, 1, 3]);
});

test("filter matches number, title, label, assignee, Jira key and blocked", () => {
  const list = [issue(12, { title: "Dark mode" }), issue(13, { labels: ["bug"] }), issue(14, { assignees: ["jo-park"], jira: "TXE-9" }), issue(15, { blocker: "x" })];
  const ids = (f: string) => boardColumns(list, [], f)[0]!.issues.map(i => i.number);
  assert.deepEqual(ids("dark"), [12]);
  assert.deepEqual(ids("#13"), [13]);
  assert.deepEqual(ids("jo"), [14]);
  assert.deepEqual(ids("txe-9"), [14]);
  assert.deepEqual(ids("blocked"), [15]);
});

test("drop target and optimistic move", () => {
  const rects = [{ x: 0, width: 100 }, undefined, { x: 200, width: 100 }];
  assert.equal(columnAt(50, rects), 0);
  assert.equal(columnAt(250, rects), 2);
  assert.equal(columnAt(150, rects), null);
  assert.equal(withMove({ issues: [issue(1)] }, 1, "6.1").issues[0]!.milestone, "6.1");
  assert.equal(shortDue("2026-12-10"), "Dec 10");
  assert.equal(shortDue(""), "");
});
