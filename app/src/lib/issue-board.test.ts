import { test } from "node:test";
import assert from "node:assert/strict";
import { boardColumns, columnAt, filterBoard, filterChoices, orderIssues, pillText, shortDue, splitPast, todayKey, withMove, type BoardIssue } from "./issue-board.ts";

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

test("columns: a milestone names its release loosely (case, a bracketed note, the word release)", () => {
  const cols = boardColumns([issue(1, { milestone: "December 10 release" }), issue(2, { milestone: "December 1" }), issue(3)],
    [{ name: "December 10", date: "2026-12-10" }, { name: "December 1 (shipped as 2026.12.2)", date: "2026-12-01" }, { name: "Release", date: "2026-12-20" }]);
  assert.deepEqual(cols.map(c => [c.title, c.issues.map(i => i.number)]),
    [["No release", [3]], ["December 1 (shipped as 2026.12.2)", [2]], ["December 10", [1]], ["Release", []]]);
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

test("filters: release picks columns, label/assignee/blocked pick issues, any-of within a pill, and across pills", () => {
  const cols = boardColumns([issue(1, { labels: ["bug"], assignees: ["jo"] }), issue(2, { labels: ["ux"], blocker: "x" }), issue(3, { milestone: "6.1", labels: ["bug"] }), issue(4, { milestone: "7.0" })],
    [{ name: "6.1", date: "2026-12-10" }, { name: "7.0", date: "2026-12-20" }]);
  const ids = (f: Parameters<typeof filterBoard>[1]) => filterBoard(cols, f).map(c => `${c.title}:${c.issues.map(i => i.number).join(",")}`);
  assert.deepEqual(ids([]), ["No release:2,1", "6.1:3", "7.0:4"]);
  assert.deepEqual(ids([{ property: "release", values: ["none", "r:7.0"] }]), ["No release:2,1", "7.0:4"]);
  assert.deepEqual(ids([{ property: "label", values: ["bug", "ux"] }]), ["No release:2,1", "6.1:3", "7.0:"]);
  assert.deepEqual(ids([{ property: "label", values: ["bug"] }, { property: "blocked", values: ["not-blocked"] }]), ["No release:1", "6.1:3", "7.0:"]);
  assert.deepEqual(ids([{ property: "assignee", values: [""] }, { property: "release", values: ["none"] }]), ["No release:2"]);
  assert.deepEqual(ids([{ property: "label", values: [] }]), ids([]), "a pill with nothing chosen keeps everything");
});

test("filter choices and pill words", () => {
  const list = [issue(1, { labels: ["bug", "ux"], assignees: ["jo"] }), issue(2, { labels: ["bug"] })];
  const cols = boardColumns(list, [{ name: "6.1", date: "2026-12-10" }]);
  assert.deepEqual(filterChoices("label", cols, list).map(c => `${c.title}:${c.count}`), ["bug:2", "ux:1"]);
  assert.deepEqual(filterChoices("assignee", cols, list).map(c => `${c.title}:${c.count}`), ["@jo:1", "Nobody:1"]);
  assert.deepEqual(filterChoices("release", cols, list).map(c => c.title), ["No release", "6.1 · Dec 10"]);
  const rel = filterChoices("release", cols, list);
  assert.equal(pillText({ property: "release", values: [] }, rel), "Release");
  assert.equal(pillText({ property: "release", values: ["r:6.1"] }, rel), "Release: 6.1");
  assert.equal(pillText({ property: "label", values: ["bug", "ux"] }, filterChoices("label", cols, list)), "Label: bug, ux");
  assert.equal(pillText({ property: "label", values: ["a", "b", "c"] }, []), "Label: a +2");
});

test("past releases: hidden unless shown or picked in a Release pill", () => {
  const cols = boardColumns([issue(1, { milestone: "Old" })], [{ name: "Old", date: "2026-11-01" }, { name: "Next", date: "2026-12-20" }, { name: "Today", date: "2026-12-03" }]);
  const keys = (r: ReturnType<typeof splitPast>) => [r.columns.map(c => c.title), r.past.map(c => c.title)];
  assert.deepEqual(keys(splitPast(cols, "2026-12-03", false, [])), [["No release", "Today", "Next"], ["Old"]], "a release due today isn't past");
  assert.deepEqual(keys(splitPast(cols, "2026-12-03", true, [])), [["No release", "Old", "Today", "Next"], ["Old"]]);
  assert.deepEqual(keys(splitPast(cols, "2026-12-03", false, [{ property: "release", values: ["r:old"] }])), [["No release", "Old", "Today", "Next"], []]);
  assert.equal(todayKey(new Date(2026, 0, 5)), "2026-01-05");
});
