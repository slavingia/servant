import { test } from "node:test";
import assert from "node:assert/strict";
import { presenceDot, presenceLabel } from "./message-status.ts";

const now = new Date(2026, 9, 30, 15, 45).getTime();

test("presence uses known times, handles clock skew and never implies online while disconnected", () => {
  assert.equal(presenceLabel({ online: true, lastSeenAt: now }, now), "Online");
  assert.equal(presenceLabel({ online: true, lastSeenAt: now }, now, false), "Last seen recently");
  assert.equal(presenceLabel({}, now), "");
  assert.equal(presenceLabel({ lastSeenAt: null }, now), "");
  assert.equal(presenceLabel({ lastSeenAt: NaN }, now), "");
  assert.equal(presenceLabel({ lastSeenAt: now + 30_000 }, now), "Last seen recently");
  assert.equal(presenceLabel({ lastSeenAt: now - 60_000 }, now), "Last seen recently");
  assert.equal(presenceLabel({ lastSeenAt: now - 2 * 60_000 }, now), "Last seen recently");
  assert.equal(presenceLabel({ lastSeenAt: now - 2 * 60 * 60_000 }, now), "Last seen today");
  assert.equal(presenceLabel({ lastSeenAt: now - 3 * 24 * 60 * 60_000 }, now), "Last seen this week");
  assert.equal(presenceLabel({ lastSeenAt: now - 30 * 24 * 60 * 60_000 }, now), "Last seen a while ago");
});

test("the avatar badge: green only for someone available, nothing for anyone else", () => {
  assert.equal(presenceDot({ online: true, lastSeenAt: now }), "online");
  assert.equal(presenceDot({ online: true, lastSeenAt: now }, false), "off", "never online while disconnected");
  assert.equal(presenceDot({ online: false, lastSeenAt: now }), "off");
  assert.equal(presenceDot({}), "off");
});
