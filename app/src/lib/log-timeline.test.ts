// The Log is a timeline. The owner: "Log isn't todos just shows log of stuff done by day like timeline more then
// anything." These are its plain rules: a day's heading, the sentence for each thing that happened, the quiet line
// under it, and how older days loaded by scrolling back are kept beside the newest ones.
import test from "node:test";
import assert from "node:assert/strict";
import { dayHeading, foldDay, withoutOpenProposals, mergeDays, spentText, timeOfDay, timelineLine, timelineMeta, type TimelineDay, type TimelineEvent } from "./log-timeline.ts";

const ana = { id: "ana", name: "Ana Ruiz" };
const ben = { id: "ben", name: "Ben Okafor" };
const notice = { id: "todo_3", key: "EA-3", text: "Publish the notice", status: "open" as const, projectId: "example-app", projectName: "Example app", assignee: null };
const event = (kind: string, over: Partial<TimelineEvent> = {}): TimelineEvent =>
  ({ id: `ev_${kind}`, at: Date.UTC(2026, 11, 1, 19, 41), kind, via: "person", credit: null, minutes: null, note: "", by: ana, todo: notice, ...over }) as TimelineEvent;

test("a day is headed Today, Yesterday, then its weekday and date, with the year when it is another one", () => {
  assert.equal(dayHeading("2026-12-01", "2026-12-01"), "Today");
  assert.equal(dayHeading("2026-11-30", "2026-12-01"), "Yesterday");
  assert.equal(dayHeading("2026-11-29", "2026-12-01"), "Sun, Nov 29");
  assert.equal(dayHeading("2026-12-31", "2027-01-01"), "Yesterday", "across a new year");
  assert.equal(dayHeading("2026-12-30", "2027-01-01"), "Wed, Dec 30, 2026");
  assert.equal(dayHeading("2026-03-08", "2026-03-09"), "Yesterday", "a day the clocks changed is still one day");
  assert.equal(dayHeading("not a day", "2026-12-01"), "not a day");
});

test("each thing that happened is a sentence about who did what to which entry", () => {
  assert.equal(timelineLine(event("done")), "Ana Ruiz finished EA-3 Publish the notice");
  assert.equal(timelineLine(event("done", { credit: "agent", via: "agent" })), "Agent finished EA-3 Publish the notice for Ana Ruiz");
  assert.equal(timelineLine(event("started")), "Ana Ruiz started EA-3 Publish the notice");
  assert.equal(timelineLine(event("started", { credit: "agent" })), "Agent started EA-3 Publish the notice for Ana Ruiz", "handed to Agent");
  assert.equal(timelineLine(event("stopped")), "Ana Ruiz moved EA-3 Publish the notice back to To do");
  assert.equal(timelineLine(event("blocked", { note: "Waiting on legal review" })), "EA-3 Publish the notice blocked: Waiting on legal review");
  assert.equal(timelineLine(event("blocked")), "EA-3 Publish the notice blocked");
  assert.equal(timelineLine(event("unblocked")), "EA-3 Publish the notice is no longer blocked");
  assert.equal(timelineLine(event("work", { by: ben, minutes: 45, todo: { ...notice, key: "EA-2", text: "Draft the notice" } })), "Ben Okafor spent 45 min on EA-2 Draft the notice");
  assert.equal(timelineLine(event("work", { minutes: 90, note: "first draft" })), "Ana Ruiz spent 1 hr 30 min on EA-3 Publish the notice: first draft");
  assert.equal(timelineLine(event("created")), "Ana Ruiz logged EA-3 Publish the notice");
  assert.equal(timelineLine(event("proposed", { via: "agent", todo: { ...notice, assignee: { name: "Ben Okafor" } } })), "Agent proposed EA-3 Publish the notice for Ben Okafor");
  assert.equal(timelineLine(event("proposed", { via: "agent" })), "Agent proposed EA-3 Publish the notice for Ana Ruiz", "for whoever asked, when it is for nobody yet");
  assert.equal(timelineLine(event("accepted")), "Ana Ruiz accepted EA-3 Publish the notice");
  assert.equal(timelineLine(event("reopened")), "Ana Ruiz reopened EA-3 Publish the notice");
  assert.equal(timelineLine(event("commented", { by: ben, note: "Legal has it until Friday" })), "Ben Okafor commented on EA-3 Publish the notice: Legal has it until Friday");
  assert.equal(timelineLine(event("edited", { note: "priority" })), "Ana Ruiz changed EA-3 Publish the notice (priority)");
  assert.deepEqual([spentText(1), spentText(60), spentText(125)], ["1 min", "1 hr", "2 hr 5 min"]);
});

test("every kind has a sentence, one this app does not know included", () => {
  for (const kind of ["created", "proposed", "accepted", "started", "stopped", "blocked", "unblocked", "done", "reopened", "edited", "work", "commented", "something new", ""]) {
    const line = timelineLine({ kind, via: "person", credit: null, minutes: null, note: "", by: null, todo: { key: "", text: "", assignee: null } } as never);
    assert.ok(line.trim().length > 8, `${kind || "an empty kind"}: "${line}"`);
    assert.doesNotMatch(line, /undefined|null|NaN|  /);
  }
});

test("under the sentence: the time, the credit the sentence does not give, and the project", () => {
  const zone = { timeZone: "America/New_York" };
  assert.equal(timeOfDay(Date.UTC(2026, 11, 1, 19, 41), "America/New_York"), "2:41 PM");
  assert.equal(timelineMeta(event("done"), zone), "2:41 PM · Example app");
  assert.equal(timelineMeta(event("done", { via: "agent", credit: "person" }), zone), "2:41 PM · through Agent · Example app", "said to Agent, and the person's own work");
  assert.equal(timelineMeta(event("done", { via: "agent", credit: "agent" }), zone), "2:41 PM · Example app", "the sentence already says Agent finished it");
  assert.equal(timelineMeta(event("proposed", { via: "agent" }), zone), "2:41 PM · Example app");
  assert.equal(timelineMeta(event("blocked", { via: "agent" }), zone), "2:41 PM · Ana Ruiz, through Agent · Example app", "a blocked line names who said so here");
  assert.equal(timelineMeta(event("unblocked"), zone), "2:41 PM · Ana Ruiz · Example app");
  assert.equal(timelineMeta(event("work"), { ...zone, project: false }), "2:41 PM", "one project's timeline does not name it on every row");
  assert.equal(timelineMeta(event("created", { todo: { ...notice, projectName: null } }), zone), "2:41 PM");
});

test("the newest days are re-read in place, and older days loaded by scrolling back stay", () => {
  const day = (name: string, ...ids: string[]): TimelineDay => ({ day: name, events: ids.map(id => event("done", { id })) });
  const ids = (days: TimelineDay[]) => days.map(d => [d.day, ...d.events.map(e => e.id)]);
  const have = [day("2026-12-01", "a"), day("2026-11-30", "b"), day("2026-11-20", "old")];
  assert.deepEqual(ids(mergeDays(have, [day("2026-12-02", "new"), day("2026-12-01", "a2", "a")])),
    [["2026-12-02", "new"], ["2026-12-01", "a2", "a"], ["2026-11-30", "b"], ["2026-11-20", "old"]]);
  assert.deepEqual(ids(mergeDays(have, [day("2026-11-10", "older")])).at(-1), ["2026-11-10", "older"]);
  assert.deepEqual(ids(mergeDays([], [])), []);
});

test("logging, finishing and the time spent, said in one breath, are one line; anything apart stays its own", () => {
  const venue = { ...notice, id: "todo_6", key: "EA-6", text: "Confirm the venue" };
  const t = Date.UTC(2026, 11, 1, 19, 41);
  const day = [
    event("work", { id: "w", at: t + 40, minutes: 30, todo: venue, via: "agent" }),
    event("done", { id: "d", at: t + 20, todo: venue, via: "agent", credit: "person" }),
    event("created", { id: "c", at: t, todo: venue, via: "agent" }),
    event("created", { id: "other", at: t, todo: notice }),
    event("work", { id: "noted", at: t + 30, minutes: 15, note: "called them", todo: venue }),
    event("work", { id: "earlier", at: t - 3_600_000, minutes: 20, todo: venue }),
  ];
  const folded = foldDay(day);
  assert.deepEqual(folded.map(e => e.id), ["d", "other", "noted", "earlier"]);
  assert.equal(timelineLine(folded[0]!), "Ana Ruiz finished EA-6 Confirm the venue, 30 min");
  assert.deepEqual(foldDay([event("created", { id: "c" }), event("blocked", { id: "b" })]).map(e => e.id), ["c", "b"], "nothing finished, nothing folded");
  assert.equal(day.length, 6, "the day it was given is left as it was");
});

test("an open proposal is in the box above the timeline, not on it as well; once accepted its line comes back", () => {
  const rows = [event("proposed", { id: "p", via: "agent" }), event("blocked", { id: "b" })];
  assert.deepEqual(withoutOpenProposals(rows, new Set([rows[0]!.todo.id])).map(e => e.id), ["b"]);
  assert.deepEqual(withoutOpenProposals(rows, new Set()).map(e => e.id), ["p", "b"]);
});
