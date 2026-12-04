import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { messagePlaceholder } from "./message-placeholder.ts";

test("a channel and one person are named", () => {
  assert.equal(messagePlaceholder("#refund-desk", 0), "Message #refund-desk");
  assert.equal(messagePlaceholder("Jo Park", 1), "Message Jo Park");
});

test("a group is not: eight names made a three-line placeholder", () => {
  const eight = "Priya, J, Jo, Christopher Alexander Montgomery III, Đặng Thị Ngọc Hân, Fox, Nour, 王秀英";
  assert.equal(messagePlaceholder(eight, 8), "Message the group");
  assert.equal(messagePlaceholder("Jo Park, Pat Tester", 2), "Message the group");
});

test("the conversation screen counts the other people only for a direct message", () => {
  const screen = fs.readFileSync(path.join(import.meta.dirname, "..", "app/c/[id].tsx"), "utf8");
  assert.match(screen, /placeholder=\{conv \? messagePlaceholder\(title, isChannel \? 0 : peers\.length\) : "Message"\}/);
});
