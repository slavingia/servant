import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { backInBox } from "./send-queue.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("words that could not be sent go back in the box without losing what was typed since", () => {
  assert.equal(backInBox("", "first"), "first");
  assert.equal(backInBox("  \n", "first"), "first");
  assert.equal(backInBox("typing the next one", "first"), "typing the next one\nfirst");
  assert.equal(backInBox("first", "second"), "first\nsecond", "two failures come back in the order they were sent");
  assert.equal(backInBox("first", "first"), "first", "not twice");
  assert.equal(backInBox("next\nfirst", "first"), "next\nfirst");
  assert.equal(backInBox("still here", ""), "still here");
});

test("the words leave the box as they are sent, and come back if sending fails", () => {
  const composer = read("../components/Messaging.tsx");
  assert.match(composer, /setText\(""\);\n\s+touch\.current\.sentAt = Date\.now\(\);\n\s+const ok = await onSend\(body, uploads, how\);/);
  assert.match(composer, /if \(ok\) \{ setFiles\(\[\]\); setInsertedSelection\(undefined\); \}\n\s+else setText\(current => backInBox\(current, restore\(\)\)\);/);
  assert.match(composer, /\} catch \{\n[^\n]+\n\s+setText\(current => backInBox\(current, restore\(\)\)\);/);
  assert.match(composer, /finally \{ sending\.current = false; setBusy\(false\); \}/);
});
