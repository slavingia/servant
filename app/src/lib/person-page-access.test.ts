// The person page shows everyone the same top half; what an owner may change sits below it. These guard who sees what.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const page = fs.readFileSync(path.join(import.meta.dirname, "../app/person/[id].tsx"), "utf8");

test("only an owner looking at someone else, who isn't an owner, gets the role, the limit and Remove", () => {
  assert.match(page, /const ownerManages = owner && !self && !person\.owner;/);
  assert.match(page, /const roleCard = ownerManages \?/);
  assert.match(page, /const limitCard = ownerManages && limitApplies\(person\) \?/);
  assert.match(page, /const removeCard = ownerManages \?/);
});

test("the manager can be changed only by someone allowed to", () => {
  assert.match(page, /const mayHandOn = !self && canChangeManager\(person, viewer\);/);
  assert.match(page, /action=\{mayHandOn \? <Button testID="change-manager"/);
});

test("nothing on the person page is cut off with an ellipsis", () => {
  assert.doesNotMatch(page, /numberOfLines/, "a long name, role line or work email wraps");
});
