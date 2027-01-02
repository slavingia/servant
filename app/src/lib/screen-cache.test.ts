import assert from "node:assert/strict";
import test from "node:test";
import { clearScreenCaches, createEarlyRequests, createScreenCache } from "./screen-cache.ts";

test("a screen gets back what it last showed", () => {
  const cache = createScreenCache<{ posts: string[] }>();
  assert.equal(cache.get("a:c1"), undefined);
  const shown = { posts: ["hello"] };
  cache.set("a:c1", shown);
  assert.equal(cache.get("a:c1"), shown);
  assert.equal(cache.get("a:c2"), undefined);
  // Another account's key never reads this one.
  assert.equal(cache.get("b:c1"), undefined);
  cache.delete("a:c1");
  assert.equal(cache.get("a:c1"), undefined);
});

test("only the screens gone back to most are kept", () => {
  const cache = createScreenCache<number>(3);
  cache.set("one", 1); cache.set("two", 2); cache.set("three", 3);
  // Opening "one" again keeps it; the oldest unopened one goes when a fourth arrives.
  assert.equal(cache.get("one"), 1);
  cache.set("four", 4);
  assert.equal(cache.size, 3);
  assert.equal(cache.get("two"), undefined);
  assert.deepEqual([cache.get("one"), cache.get("three"), cache.get("four")], [1, 3, 4]);
  // Saving again replaces without growing.
  cache.set("one", 10);
  assert.equal(cache.size, 3);
  assert.equal(cache.get("one"), 10);
});

test("signing out or changing account drops everything every screen kept", async () => {
  const conversations = createScreenCache<string>();
  const chats = createScreenCache<string>();
  const early = createEarlyRequests<Promise<string>>();
  conversations.set("a:c1", "posts");
  chats.set("a:chat1", "messages");
  early.start("a:c1", 0, async () => "on its way");
  clearScreenCaches();
  assert.equal(conversations.get("a:c1"), undefined);
  assert.equal(chats.get("a:chat1"), undefined);
  assert.equal(early.take("a:c1"), null);
});

test("a request started at the press is the one the screen uses, once", async () => {
  let clock = 1000, calls = 0;
  const early = createEarlyRequests<Promise<string>>(5000, () => clock);
  early.start("c1", 7, async () => { calls++; return "first page"; });
  // A second press on the same row does not ask twice.
  early.start("c1", 9, async () => { calls++; return "again"; });
  assert.equal(calls, 1);
  clock += 300;
  // Looking leaves it for the screen that takes it.
  assert.equal(await early.peek("c1")?.result, "first page");
  const taken = early.take("c1");
  assert.equal(taken?.mark, 7);
  assert.equal(await taken?.result, "first page");
  // Taken once: the screen's later reloads make their own request.
  assert.equal(early.take("c1"), null);
  assert.equal(early.peek("c1"), null);
  assert.equal(early.take("never-started"), null);
});

test("a request too old to trust is not used, and a new press starts another", async () => {
  let clock = 0, calls = 0;
  const early = createEarlyRequests<Promise<number>>(5000, () => clock);
  early.start("c1", 0, async () => ++calls);
  clock = 5001;
  assert.equal(early.take("c1"), null);
  early.start("c1", 0, async () => ++calls);
  clock = 9000;
  early.start("c1", 0, async () => ++calls);
  assert.equal(calls, 2, "the request from 5001 is still fresh at 9000");
  clock = 11000;
  early.start("c1", 0, async () => ++calls);
  assert.equal(calls, 3);
  assert.equal(await early.take("c1")?.result, 3);
});

test("several requests can be started together and awaited one by one", async () => {
  const early = createEarlyRequests<{ info: Promise<string>; messages: Promise<string[]> }>();
  early.start("chat1", 0, () => ({ info: Promise.resolve("mine"), messages: Promise.resolve(["hello"]) }));
  // One part answers a question before the screen exists; the screen then takes all of it.
  assert.equal(await early.peek("chat1")!.result.info, "mine");
  const taken = early.take("chat1")!.result;
  assert.deepEqual(await taken.messages, ["hello"]);
  assert.equal(early.peek("chat1"), null);
});

// The screens that use it.
const read = async (file: string) => (await import("node:fs")).readFileSync((await import("node:path")).join(import.meta.dirname, "..", file), "utf8");

test("kept screens are dropped when the signed-in account changes", async () => {
  const session = await read("lib/session.tsx");
  const changed = session.slice(session.indexOf("if (credentialChanged) {"));
  assert.match(changed.slice(0, changed.indexOf("}")), /clearScreenCaches\(\);/);
  // Nothing kept is written to the device.
  assert.doesNotMatch(await read("lib/screen-cache.ts"), /setItem|SecureStore|localStorage|AsyncStorage/);
});

test("a kept screen can be looked at and brought up to date without counting as a visit", () => {
  const cache = createScreenCache<string>(2);
  cache.set("old", "first");
  cache.set("new", "second");
  // A message arrives for the older one: it is updated where it is, not moved to the front.
  assert.equal(cache.peek("old"), "first");
  cache.update("old", "first, with the new message");
  cache.set("third", "third");
  assert.equal(cache.peek("old"), undefined, "the one visited longest ago still goes first");
  assert.equal(cache.peek("new"), "second");
  // Nothing is kept for a conversation that was never opened or loaded: an update does not start keeping it.
  cache.update("never", "x");
  assert.equal(cache.peek("never"), undefined);
  assert.equal(cache.size, 2);
});
