// The live connection hands out four things that change at different times: what a screen can ask it to do
// (never changes), the conversation list, presence and the unread badges. One hook for all four made every
// screen that touched the connection re-render on every list refresh: an open conversation drew all of its
// messages again each time a message arrived anywhere, though it only listens. Each screen now reads the part
// it uses, and the provider keeps values that did not change.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const files = fs.readdirSync(root, { recursive: true, encoding: "utf8" }).filter(file => /\.tsx?$/.test(file) && !/\.test\.ts$/.test(file)).map(file => file.split(path.sep).join("/"));

test("no screen reads the whole live connection through one hook", () => {
  const all = files.filter(file => /\buseLive\s*\(/.test(read(file)));
  assert.deepEqual(all, [], "use useLiveActions, useLiveConnection or useLivePresence");
  assert.doesNotMatch(read("lib/live.tsx"), /export (function|const) useLive\b/);
});

test("an open chat, which draws a long list, takes the part that never re-renders it", () => {
  const source = read("app/chat/[id].tsx");
  assert.match(source, /useLiveActions\(\)/);
  assert.doesNotMatch(source, /useLivePresence\(\)/);
});

test("the provider gives each part its own context and keeps what a refresh did not change", () => {
  const source = read("lib/live.tsx");
  for (const context of ["ActionsCtx", "ConnectionCtx", "PresenceCtx"]) assert.match(source, new RegExp(`<${context}\\.Provider value=`), context);
  // A presence snapshot that says the same thing sets nothing.
  assert.equal(source.match(/setPresenceState\(current => (current\.identity !== identity \? current : )?reuseEqual\(current, /g)?.length, 3);
  assert.doesNotMatch(source, /setPresenceState\(\{/);
});
