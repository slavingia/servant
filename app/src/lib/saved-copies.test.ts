import assert from "node:assert/strict";
import test from "node:test";
import { createSavedCopies, savedCopies, savedValue, type CopyDisk } from "./saved-copies.ts";
import { createScreenCache } from "./screen-cache.ts";

const memoryDisk = () => {
  const files = new Map<string, Record<string, unknown>>();
  const disk: CopyDisk = {
    read: async scope => files.get(scope) ?? null,
    write: async (scope, copies) => { files.set(scope, JSON.parse(JSON.stringify(copies))); },
    remove: async scope => { files.delete(scope); },
  };
  return { files, disk };
};
// Timers run only when the test says so.
const manualTimers = () => {
  const queue: (() => void)[] = [];
  const set = ((fn: () => void) => { queue.push(fn); return queue.length as unknown as ReturnType<typeof setTimeout>; }) as unknown as typeof setTimeout;
  const clear = (() => {}) as unknown as typeof clearTimeout;
  return { set, clear, run: () => { const due = queue.splice(0); for (const fn of due) fn(); }, size: () => queue.length };
};

test("a value is read back for its person, and another person starts empty", async () => {
  const { files, disk } = memoryDisk();
  const timers = manualTimers();
  const copies = createSavedCopies(timers.set, timers.clear);
  copies.useDisk(disk);
  const list = savedValue<string[]>("list", copies);
  files.set("a:u1", { list: ["one", "two"] });
  await copies.open("a:u1");
  assert.deepEqual(list.get(), ["one", "two"]);
  await copies.open("a:u2");
  assert.equal(list.get(), null);
});

test("a kind registered after the file was read is still filled, and an unregistered kind is not dropped", async () => {
  const { files, disk } = memoryDisk();
  const timers = manualTimers();
  const copies = createSavedCopies(timers.set, timers.clear);
  copies.useDisk(disk);
  files.set("a:u1", { early: 1, late: ["kept"], other: { x: 1 } });
  const early = savedValue<number>("early", copies);
  await copies.open("a:u1");
  const late = savedValue<string[]>("late", copies);
  assert.deepEqual(late.get(), ["kept"]);
  early.set(2);
  await copies.flush();
  assert.deepEqual(files.get("a:u1"), { early: 2, late: ["kept"], other: { x: 1 } });
});

test("changes in a row are written once, after a pause", async () => {
  const { files, disk } = memoryDisk();
  const timers = manualTimers();
  const copies = createSavedCopies(timers.set, timers.clear);
  copies.useDisk(disk);
  const list = savedValue<number>("n", copies);
  await copies.open("a:u1");
  timers.run(); // the read timeout
  list.set(1); list.set(2); list.set(3);
  assert.equal(timers.size(), 1);
  assert.equal(files.get("a:u1"), undefined);
  timers.run();
  await copies.flush();
  assert.deepEqual(files.get("a:u1"), { n: 3 });
});

test("signing out removes that person's file and empties what is shown", async () => {
  const { files, disk } = memoryDisk();
  const timers = manualTimers();
  const copies = createSavedCopies(timers.set, timers.clear);
  copies.useDisk(disk);
  const list = savedValue<number>("n", copies);
  files.set("a:u1", { n: 5 });
  await copies.open("a:u1");
  await copies.forget("a:u1");
  assert.equal(list.get(), null);
  assert.equal(files.has("a:u1"), false);
  assert.equal(copies.scope, null);
});

test("without a disk (the Mac app) nothing is written", async () => {
  const timers = manualTimers();
  const copies = createSavedCopies(timers.set, timers.clear);
  const list = savedValue<number>("n", copies);
  await copies.open("a:u1");
  list.set(1);
  assert.equal(timers.size(), 0);
  assert.equal(list.get(), 1);
});

test("a screen cache's device copy survives a live reset but not a delete, and never holds more than it keeps", async () => {
  const { files, disk } = memoryDisk();
  savedCopies.useDisk(disk);
  const cache = createScreenCache<string>(30, { name: "test-screens", keep: 2 });
  await savedCopies.open("a:u1");
  cache.set("k1", "one"); cache.set("k2", "two"); cache.set("k3", "three");
  cache.clear();
  await savedCopies.flush();
  assert.deepEqual(files.get("a:u1")?.["test-screens"], [["k2", "two"], ["k3", "three"]]);
  cache.delete("k2");
  await savedCopies.flush();
  assert.deepEqual(files.get("a:u1")?.["test-screens"], [["k3", "three"]]);
  // Opened again (a restart): what was on the device is back.
  await savedCopies.open("a:u2");
  assert.equal(cache.peek("k3"), undefined);
  await savedCopies.open("a:u1");
  assert.equal(cache.peek("k3"), "three");
  savedCopies.useDisk(null);
});

test("what was kept of channels, direct messages and threads leaves the device the next time it is opened", async () => {
  const files = new Map<string, Record<string, unknown>>([["a:u", { conversations: [["c", { posts: ["private words"] }]], threads: [["t", 1]], "conversation-list": [1], "agent-list": { mine: [], others: [] } }]]);
  let write = () => {};
  const copies = createSavedCopies(((run: () => void, ms: number) => { if (ms === 3000) write = run; return 0; }) as never, (() => {}) as never);
  copies.useDisk({ read: async who => files.get(who) ?? null, write: async (who, data) => { files.set(who, data); }, remove: async who => { files.delete(who); } });
  await copies.open("a:u");
  write();
  await copies.flush();
  assert.deepEqual(files.get("a:u"), { "agent-list": { mine: [], others: [] } });
});
