import { test } from "node:test";
import assert from "node:assert/strict";
import { ALL_FEATURES, anyTalk, conversationHidden, landingHref, normalizeFeatures, sameFeatures } from "./features.ts";

// Everything a server can turn off.
const off = { channels: false, directMessages: false, home: false };

test("every flag is on unless the server said exactly false", () => {
  assert.deepEqual(normalizeFeatures(undefined), ALL_FEATURES);
  assert.deepEqual(normalizeFeatures(null), ALL_FEATURES);
  assert.deepEqual(normalizeFeatures("nope"), ALL_FEATURES);
  assert.deepEqual(normalizeFeatures([]), ALL_FEATURES);
  assert.deepEqual(normalizeFeatures({ channels: "false", directMessages: 0 }), ALL_FEATURES);
  assert.deepEqual(normalizeFeatures({ ...off, other: false }), off);
  assert.deepEqual(normalizeFeatures({ people: false }), ALL_FEATURES, "a server cannot hide People");
  assert.ok(sameFeatures(normalizeFeatures({}), ALL_FEATURES));
  assert.ok(!sameFeatures(normalizeFeatures({ channels: false }), ALL_FEATURES));
});

test("every server opens on the agent", () => {
  for (const features of [ALL_FEATURES, off]) assert.equal(landingHref(features), "/agent");
});

test("conversation ids the app must not open, and whether there is anywhere left to talk", () => {
  assert.equal(conversationHidden("ch_abc", ALL_FEATURES), false);
  assert.equal(conversationHidden("ch_abc", { ...ALL_FEATURES, channels: false, home: false }), true);
  assert.equal(conversationHidden("dm_abc", { ...ALL_FEATURES, channels: false, home: false }), false);
  assert.equal(conversationHidden("dm_abc", { ...ALL_FEATURES, directMessages: false }), true);
  assert.equal(conversationHidden("cht_abc", off), false, "agent chats are never hidden");
  assert.equal(conversationHidden(undefined, off), false);
  assert.ok(anyTalk(ALL_FEATURES) && anyTalk({ ...off, channels: true }) && anyTalk({ ...off, directMessages: true }));
  assert.ok(!anyTalk(off));
});

test("Home follows channels", () => {
  assert.equal(normalizeFeatures({ channels: false }).home, false);
  assert.equal(normalizeFeatures({}).home, true);
});
