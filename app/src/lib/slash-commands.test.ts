import { test } from "node:test";
import assert from "node:assert/strict";
import { helpText, parseSlash, queuedMessage, SLASH_COMMANDS, slashMatches } from "./slash-commands.ts";

const names = (text: string) => slashMatches(text)?.map(c => c.name) ?? null;

test("the command list shows while typing a slash at the start, filtered", () => {
  assert.deepEqual(names("/")!.sort(), ["archive", "help", "new", "people", "queue", "rename", "stop"]);
  assert.deepEqual(names("/ar"), ["archive"]);
  assert.deepEqual(names("/AR"), ["archive"]);
  assert.equal(names("hello /ar"), null);
  assert.equal(names("/rename x"), null, "the list closes once you add words");
});

test("commands parse; paths, unknown words and the ones channels had stay ordinary messages", () => {
  assert.equal(parseSlash("/RENAME  Refund form ")?.args, "Refund form");
  assert.equal(parseSlash("/archive old stuff")?.args, "old stuff");
  assert.equal(parseSlash("/stop")?.name, "stop");
  for (const text of ["/usr/local/bin is the path", "/notacommand hi", "hi /archive", "//", "/invite @pat", "/leave", "/browse", "/dm @pat hi"]) assert.equal(parseSlash(text), null, text);
});

test("/help has one line for each command", () => {
  const lines = helpText().split("\n");
  assert.equal(lines.length, SLASH_COMMANDS.length);
  assert.ok(lines.every(l => /^\/[a-z]+( .*)? — .+/.test(l)));
  assert.ok(lines.includes("/queue message — Send it after the current reply, not into it"));
});

test("/queue carries a message: the text after it is what gets sent later", () => {
  assert.equal(queuedMessage("/queue fix the title next"), "fix the title next");
  assert.equal(queuedMessage("  /QUEUE   two lines\nof text  "), "two lines\nof text");
  assert.equal(queuedMessage("/queue /stop"), "/stop", "what follows is a message, never a command to run");
  assert.equal(queuedMessage("/queue"), "", "nothing to send yet");
  assert.equal(queuedMessage("/queue   "), "");
  assert.equal(queuedMessage("/queued up"), null, "another word");
  assert.equal(queuedMessage("please /queue this"), null, "only at the start");
  assert.equal(queuedMessage("hello"), null);
  assert.equal(slashMatches("/q")?.[0]?.name, "queue", "offered as you type it");
});
