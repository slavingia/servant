import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { managerChain, orgAround, personLog, sharedChats } from "./person-page.ts";

const people = [
  { id: "own", name: "Ana Ruiz", owner: true },
  { id: "jo", name: "Jo Park", managerId: "own" },
  { id: "pat", name: "Pat Tester", managerId: "jo" },
  { id: "lee", name: "Lee Chen", managerId: "jo" },
  { id: "a", name: "Loop A", managerId: "b" },
  { id: "b", name: "Loop B", managerId: "a" },
];

test("the chart around someone: their managers top first, and their reports A to Z", () => {
  assert.deepEqual(managerChain(people, "pat").map(p => p.id), ["own", "jo"]);
  assert.deepEqual(managerChain(people, "own"), []);
  assert.deepEqual(orgAround(people, "jo").reports.map(p => p.name), ["Lee Chen", "Pat Tester"]);
  assert.deepEqual(managerChain(people, "a").map(p => p.id), ["b"], "a loop stops instead of running forever");
});

test("shared chats: the direct message first, then the rest newest first; not your agent chat or archived ones", () => {
  const chats = [
    { id: "c1", kind: "channel" as const, title: "general", members: [{ id: "me" }, { id: "pat" }], updatedAt: 5 },
    { id: "c2", kind: "channel" as const, title: "design", members: [{ id: "me" }, { id: "pat" }], updatedAt: 9 },
    { id: "dm", kind: "dm" as const, title: "Pat Tester", members: [{ id: "me" }, { id: "pat" }], updatedAt: 1 },
    { id: "big", kind: "channel" as const, title: "everyone", updatedAt: 10 },
    { id: "old", kind: "channel" as const, title: "old", archived: true, members: [{ id: "me" }, { id: "pat" }], updatedAt: 11 },
    { id: "agent", kind: "dm" as const, title: "Agent", agentDm: true, members: [{ id: "me" }], updatedAt: 12 },
    { id: "jo", kind: "channel" as const, title: "jo only", members: [{ id: "me" }, { id: "jo" }], updatedAt: 13 },
  ];
  assert.deepEqual(sharedChats(chats, "pat", "me").map(c => c.id), ["dm", "c2", "c1"]);
  assert.deepEqual(sharedChats(chats, "me", "me"), [], "your own page lists no chats with yourself");
});

test("their log: open entries assigned to them, newest change first, and what they finished lately", () => {
  const day = 24 * 60 * 60 * 1000, now = 100 * day;
  const entry = (id: string, more: object) => ({ id, status: "open" as "open" | "done", assignee: { id: "pat", name: "Pat Tester" }, createdBy: "me", updatedAt: 0, doneAt: null as number | null, ...more });
  const log = personLog([
    entry("a", { updatedAt: 1 }),
    entry("b", { updatedAt: 3 }),
    entry("p", { proposed: true }),
    entry("x", { assignee: { id: "jo", name: "Jo Park" } }),
    entry("d1", { status: "done", doneAt: now - day }),
    entry("d2", { status: "done", doneAt: now - 40 * day }),
  ], "pat", now);
  assert.deepEqual(log.open.map(e => e.id), ["b", "a"]);
  assert.equal(log.doneLately, 1);
});

// People opens this page; the chat is one tap further, on the page or on the row's own chat button.
test("tapping a row on People opens the person's page, not their chat", () => {
  const source = fs.readFileSync(path.join(import.meta.dirname, "../app/(tabs)/members.tsx"), "utf8");
  assert.match(source, /onPress=\{\(\) => openPerson\(item\)\}/);
  assert.match(source, /router\.push\(\{ pathname: "\/person\/\[id\]", params: \{ id: person\.id \} \}\)/);
  assert.doesNotMatch(source, /<Modal visible=\{!!managed\}/, "the ••• sheet is gone: its choices live on the page");
});
