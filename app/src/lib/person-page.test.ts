import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { managerChain, orgAround, sharedChats } from "./person-page.ts";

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

test("your chats with someone: ones either of you added the other to, or that they started; newest first, no archived ones", () => {
  const chat = (id: string, updatedAt: number, extra: object = {}) => ({ id, updatedAt, ...extra }), pat = { id: "pat" };
  const lists = {
    mine: [chat("private", 9), chat("with-pat", 2, { members: [pat] }), chat("with-jo", 8, { members: [{ id: "jo" }] }), chat("old", 7, { members: [pat], archived: true })],
    others: [chat("pats", 5, { author: pat }), chat("jos-with-pat", 4, { author: { id: "jo" }, members: [{ id: "me" }, pat] }), chat("jos", 6, { author: { id: "jo" } })],
  };
  assert.deepEqual(sharedChats(lists, "pat").map(c => c.id), ["pats", "jos-with-pat", "with-pat"]);
  assert.deepEqual(sharedChats({ mine: [], others: [] }, "pat"), []);
});

// People opens this page; the chat is one tap further, on the page or on the row's own chat button.
test("tapping a row on People opens the person's page, not their chat", () => {
  const source = fs.readFileSync(path.join(import.meta.dirname, "../app/(tabs)/members.tsx"), "utf8");
  assert.match(source, /onPress=\{\(\) => openPerson\(item\)\}/);
  assert.match(source, /router\.push\(\{ pathname: "\/person\/\[id\]", params: \{ id: person\.id \} \}\)/);
  assert.doesNotMatch(source, /<Modal visible=\{!!managed\}/, "the ••• sheet is gone: its choices live on the page");
});
