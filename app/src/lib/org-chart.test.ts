import { test } from "node:test";
import assert from "node:assert/strict";
import { canChangeManager, everyoneUnder, managerChoices, reportsOf } from "./org-chart.ts";

// Ana (owner) > Jo > Pat, Sam; Ana > Riley. Lee's manager has left.
const people = [
  { id: "sam", name: "Sam Lee", managerId: "jo" },
  { id: "ana", name: "Ana Ruiz", owner: true },
  { id: "pat", name: "Pat Tester", managerId: "jo" },
  { id: "riley", name: "Riley Kim", managerId: "ana" },
  { id: "jo", name: "Jo Park", managerId: "ana" },
  { id: "lee", name: "Lee Chen", managerId: "gone" },
];

test("someone's reports are listed A to Z, and a loop never puts a person under themselves", () => {
  assert.deepEqual(reportsOf(people, "jo").map(p => p.name), ["Pat Tester", "Sam Lee"]);
  assert.equal(everyoneUnder([{ id: "a", name: "A", managerId: "b" }, { id: "b", name: "B", managerId: "a" }], "a").has("a"), false);
});

test("a manager is never chosen from the people under someone", () => {
  assert.deepEqual([...everyoneUnder(people, "ana")].sort(), ["jo", "pat", "riley", "sam"]);
  assert.deepEqual(managerChoices(people, "jo").map(p => p.name), ["Ana Ruiz", "Lee Chen", "Riley Kim"]);
  assert.deepEqual(managerChoices(people, "pat").map(p => p.name), ["Ana Ruiz", "Jo Park", "Lee Chen", "Riley Kim", "Sam Lee"]);
});

test("an owner or the current manager can change someone's manager; nobody changes their own or an owner's", () => {
  const pat = people[2], ana = people[1];
  assert.equal(canChangeManager(pat, { id: "ana", owner: true }), true);
  assert.equal(canChangeManager(pat, { id: "jo", owner: false }), true);
  assert.equal(canChangeManager(pat, { id: "sam", owner: false }), false);
  assert.equal(canChangeManager(pat, { id: "pat", owner: false }), false);
  assert.equal(canChangeManager(ana, { id: "ana", owner: true }), false);
});
