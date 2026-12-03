import { test } from "node:test";
import assert from "node:assert/strict";
import { readTurnResult } from "./turn-result.mjs";

const block = obj => `Done.\n\n\`\`\`servant-result\n${typeof obj === "string" ? obj : JSON.stringify(obj)}\n\`\`\``;

test("a servant-result block reads back into the fixed shape", () => {
  assert.deepEqual(readTurnResult(block({ summary: "Fixed the bug", issues: [{ number: 12, url: "https://github.com/example-org/example-app/issues/12" }], pullRequests: [{ url: "https://github.com/example-org/example-app/pull/13", number: 13 }], branches: ["fix/refunds"], commits: ["abc1234"], tests: { passed: 40, failed: 0, command: "npm test" }, extra: "dropped" })), {
    summary: "Fixed the bug", issues: [{ number: 12, url: "https://github.com/example-org/example-app/issues/12" }], pullRequests: [{ number: 13, url: "https://github.com/example-org/example-app/pull/13" }], branches: ["fix/refunds"], commits: ["abc1234"], tests: { passed: 40, failed: 0, command: "npm test" } });
});

test("the last block counts; anything unsafe or malformed is left out", () => {
  assert.deepEqual(readTurnResult(`${block({ summary: "first" })}\n${block({ summary: "second" })}`), { summary: "second" });
  assert.equal(readTurnResult("no block here"), null);
  assert.equal(readTurnResult(block("{not json")), null);
  assert.equal(readTurnResult(block("[1,2]")), null);
  assert.equal(readTurnResult(block({ summary: "x".repeat(9000) })), null, "an oversized block");
  assert.deepEqual(readTurnResult(block({ pullRequests: [{ url: "javascript:alert(1)" }, { url: "http://example.gov/pr/1" }, { url: "https://example.gov/pr/2" }] })), { pullRequests: [{ url: "https://example.gov/pr/2" }] });
  assert.deepEqual(readTurnResult(block({ branches: ["ok", "bad name; rm -rf"], commits: ["zzz", "deadbeef"], issues: [{ number: -1 }, { number: 3 }] })), { branches: ["ok"], commits: ["deadbeef"], issues: [{ number: 3 }] });
  assert.equal(readTurnResult(block({ issues: Array(50).fill({ number: 1 }) })).issues.length, 20);
  assert.equal(readTurnResult(block({ unknown: 1 })), null);
});
