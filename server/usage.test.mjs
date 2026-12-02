import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createUsageStore, normalizeUsage } from "./usage.mjs";

test("normalizeUsage takes the agent's counts with their cache split, OpenAI names too, and ignores empty or junk values", () => {
  assert.deepEqual(normalizeUsage({ input_tokens: 10, output_tokens: 5, total_tokens: 15 }), { input: 10, output: 5, total: 15, cacheRead: 0, cacheWrite: 0 });
  assert.deepEqual(normalizeUsage({ input_tokens: 3360, output_tokens: 69, total_tokens: 3429, cache_read_tokens: 1642, cache_write_tokens: 1712 }),
    { input: 3360, output: 69, total: 3429, cacheRead: 1642, cacheWrite: 1712 });
  assert.deepEqual(normalizeUsage({ prompt_tokens: 3, completion_tokens: 4 }), { input: 3, output: 4, total: 7, cacheRead: 0, cacheWrite: 0 });
  assert.equal(normalizeUsage({ input_tokens: 0, output_tokens: 0, total_tokens: 0 }), null);
  assert.equal(normalizeUsage(null), null);
  assert.deepEqual(normalizeUsage({ input_tokens: -5, output_tokens: "7", total_tokens: "x", cache_read_tokens: "junk" }), { input: 0, output: 7, total: 7, cacheRead: 0, cacheWrite: 0 });
});

test("replies are counted by the agent that ran them: rows from before mote are Hermes, and mote's keep the cache's part", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "servant-usage-"));
  const file = path.join(dir, "usage.db");
  try {
    // A database from before the agent was recorded: its rows have no agent and no cache counts.
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE token_usage (id INTEGER PRIMARY KEY, event_id TEXT UNIQUE, user_id TEXT NOT NULL, source TEXT NOT NULL,
      input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, total_tokens INTEGER NOT NULL, at INTEGER NOT NULL, chat_id TEXT)`);
    const add = old.prepare("INSERT INTO token_usage(event_id,user_id,source,input_tokens,output_tokens,total_tokens,at) VALUES (?,?,?,?,?,?,?)");
    add.run("chat:old1", "a", "chat", 37000, 100, 37100, 1000);
    add.run("chat:old2", "a", "chat", 40000, 300, 40300, 2000);
    add.run("chat:old3", "b", "channel", 900000, 5000, 905000, 3000);
    old.close();
    const store = createUsageStore(file);
    try {
      assert.equal(store.record({ eventId: "chat:new1", userId: "a", source: "chat", at: 5000,
        usage: { input_tokens: 3360, output_tokens: 69, total_tokens: 3429, cache_read_tokens: 1642, cache_write_tokens: 1712 } }), true);
      assert.equal(store.record({ eventId: "chat:new2", userId: "b", source: "chat", at: 6000,
        usage: { input_tokens: 1735, output_tokens: 43, total_tokens: 1778, cache_read_tokens: 1700, cache_write_tokens: 31 } }), true);
      const [before, after] = store.byAgent();
      assert.deepEqual(before, { agent: "hermes", replies: 3, input: 977000, output: 5400, total: 982400, cacheRead: 0, cacheWrite: 0, first: 1000, last: 3000,
        perReply: 327467, middleReply: 40300 });
      assert.deepEqual(after, { agent: "mote", replies: 2, input: 5095, output: 112, total: 5207, cacheRead: 3342, cacheWrite: 1743, first: 5000, last: 6000,
        perReply: 2604, middleReply: 1778 });
      // A period keeps only what was counted in it, and one with nothing has no rows.
      assert.deepEqual(store.byAgent({ since: 4000 }).map(r => [r.agent, r.replies]), [["mote", 2]]);
      assert.deepEqual(store.byAgent({ since: 1500, until: 5500 }).map(r => [r.agent, r.replies, r.middleReply]), [["hermes", 2, 40300], ["mote", 1, 3429]]);
      assert.deepEqual(store.byAgent({ since: 7000 }), []);
      // The daily limit and the leaderboard still count every row, whichever agent ran it.
      assert.equal(store.leaderboard().totals.total, 982400 + 5207);
    } finally { store.close(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a turn counts once, and the leaderboard ranks people by total with period filters", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "servant-usage-"));
  const store = createUsageStore(path.join(dir, "usage.db"));
  try {
    const now = Date.now();
    assert.equal(store.record({ eventId: "chat:1", userId: "a", source: "chat", usage: { input_tokens: 100, output_tokens: 50 }, at: now }), true);
    assert.equal(store.record({ eventId: "chat:1", userId: "a", source: "chat", usage: { input_tokens: 100, output_tokens: 50 }, at: now }), false, "retry ignored");
    store.record({ eventId: "channel:9", userId: "b", source: "channel", usage: { total_tokens: 400 }, at: now });
    store.record({ eventId: "chat:old", userId: "a", source: "chat", usage: { total_tokens: 1000 }, at: now - 40 * 864e5 });
    assert.equal(store.record({ eventId: "chat:empty", userId: "a", source: "chat", usage: {} }), false);
    const all = store.leaderboard();
    assert.deepEqual(all.people.map(p => [p.userId, p.total]), [["a", 1150], ["b", 400]]);
    assert.deepEqual(all.totals, { input: 100, output: 50, total: 1550, turns: 3 });
    const recent = store.leaderboard({ since: now - 30 * 864e5 });
    assert.deepEqual(recent.people.map(p => [p.userId, p.total, p.chat, p.channel]), [["b", 400, 0, 400], ["a", 150, 150, 0]]);
  } finally { store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("members stop at one million tokens a day, the owner never does, and the day resets", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "servant-usage-"));
  let now = new Date(2026, 10, 3, 12).getTime();
  const store = createUsageStore(path.join(dir, "usage.db"), { clock: () => now });
  const member = { id: "m", role: "member" }, owner = { id: "o", role: "owner" };
  store.record({ eventId: "a", userId: "m", usage: { total_tokens: 999_999 }, at: now });
  store.record({ eventId: "b", userId: "o", usage: { total_tokens: 9_000_000 }, at: now });
  assert.equal(store.overLimit(member), false);
  store.record({ eventId: "c", userId: "m", usage: { total_tokens: 1 }, at: now });
  assert.equal(store.overLimit(member), true);
  assert.equal(store.overLimit(owner), false);
  assert.equal(store.overLimit({ ...member, unlimitedTokens: true }), false);
  assert.equal(store.overLimit({ id: "other", role: "member" }), false);
  now = new Date(2026, 10, 4, 0, 1).getTime();
  assert.equal(store.overLimit(member), false);
  store.close();
});

test("a conversation's running total is kept per chat", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "servant-usage-"));
  const store = createUsageStore(path.join(dir, "usage.db"));
  store.record({ eventId: "a", userId: "u1", source: "chat", chatId: "c1", usage: { input_tokens: 100, output_tokens: 20 } });
  store.record({ eventId: "b", userId: "u1", source: "chat", chatId: "c1", usage: { input_tokens: 50, output_tokens: 10 } });
  store.record({ eventId: "c", userId: "u1", source: "chat", chatId: "c2", usage: { input_tokens: 5, output_tokens: 5 } });
  assert.deepEqual(store.chatTotals("c1"), { input: 150, output: 30, total: 180, turns: 2 });
  assert.equal(store.chatTotals("none").turns, 0);
  store.close();
});

test("usage stores counts only, never request text or topic labels", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "servant-usage-"));
  const file = path.join(dir, "usage.db");
  const store = createUsageStore(file);
  store.record({ eventId: "a", userId: "u", usage: { total_tokens: 900 }, text: "Private request text" });
  assert.equal(store.leaderboard().totals.total, 900);
  store.close();
  const db = new DatabaseSync(file);
  try {
    const columns = db.prepare("PRAGMA table_info(token_usage)").all().map(c => c.name);
    assert.deepEqual(columns.filter(c => ["text", "theme", "kind"].includes(c)), []);
    assert.equal(JSON.stringify(db.prepare("SELECT * FROM token_usage").all()).includes("Private request text"), false);
  } finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

import { agentTierOf, TIER_TOKEN_LIMITS } from './usage.mjs';
test('agent tiers scale the daily limit and tier 0 has no agent', () => {
  const store = createUsageStore(':memory:');
  assert.equal(agentTierOf({ role: 'owner' }), 3);
  assert.equal(agentTierOf({ role: 'member', agentTier: 0 }), 0);
  assert.equal(agentTierOf({ role: 'member' }), 1);
  assert.equal(agentTierOf({ role: 'member', vibeCoder: true }), 2);
  assert.ok(TIER_TOKEN_LIMITS[1] < TIER_TOKEN_LIMITS[2] && TIER_TOKEN_LIMITS[2] < TIER_TOKEN_LIMITS[3]);
  assert.equal(store.overLimit({ id: 'x', role: 'member', agentTier: 0 }), true);
  assert.equal(store.limitFor({ role: 'member', agentTier: 2 }), TIER_TOKEN_LIMITS[2]);
  store.record({ userId: 'u', source: 'chat', usage: { total_tokens: 1_500_000 } });
  assert.equal(store.overLimit({ id: 'u', role: 'member', agentTier: 1 }), true);
  assert.equal(store.overLimit({ id: 'u', role: 'member', agentTier: 2 }), false);
});

test('tier 4 is the researcher: its own limit, never promoted, owner stays 3', () => {
  assert.equal(agentTierOf({ role: 'member', agentTier: 4 }), 4);
  assert.equal(agentTierOf({ role: 'owner', agentTier: 4 }), 3);
  assert.equal(agentTierOf({ role: 'member', agentTier: 5 }), 5);
  assert.equal(agentTierOf({ role: 'member', agentTier: 6 }), 1);
  assert.ok(TIER_TOKEN_LIMITS[4] > 0);
  const store = createUsageStore(':memory:');
  assert.equal(store.limitFor({ role: 'member', agentTier: 4 }), TIER_TOKEN_LIMITS[4]);
  assert.equal(store.overLimit({ id: 'r', role: 'member', agentTier: 4 }), false);
});

test('a personal tokenLimit overrides the tier limit for members only, and must be a known step', () => {
  const store = createUsageStore(':memory:');
  assert.equal(store.limitFor({ role: 'member', agentTier: 1, tokenLimit: 20_000_000 }), 20_000_000);
  assert.equal(store.limitFor({ role: 'member', agentTier: 1, tokenLimit: 123 }), TIER_TOKEN_LIMITS[1]);
  assert.equal(store.limitFor({ role: 'member', agentTier: 0, tokenLimit: 20_000_000 }), 0);
  assert.equal(store.limitFor({ role: 'member', agentTier: 5 }), TIER_TOKEN_LIMITS[5]);
  store.record({ userId: 'u', source: 'chat', usage: { total_tokens: 1_500_000 } });
  assert.equal(store.overLimit({ id: 'u', role: 'member', agentTier: 1 }), true);
  assert.equal(store.overLimit({ id: 'u', role: 'member', agentTier: 1, tokenLimit: 5_000_000 }), false);
});

test("the store adds up tokens in and out since a moment, for pricing a limit", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "servant-usage-"));
  const store = createUsageStore(path.join(dir, "usage.db"));
  try {
    const now = Date.now();
    assert.deepEqual(store.mix(), { input: 0, output: 0 });
    store.record({ eventId: "chat:1", userId: "a", source: "chat", usage: { input_tokens: 900, output_tokens: 100 }, at: now });
    store.record({ eventId: "channel:2", userId: "b", source: "channel", usage: { input_tokens: 300, output_tokens: 200 }, at: now - 10 * 864e5 });
    store.record({ eventId: "chat:old", userId: "a", source: "chat", usage: { input_tokens: 5000, output_tokens: 5000 }, at: now - 40 * 864e5 });
    // A turn that reported only a total says nothing about the split, so it adds to neither side.
    store.record({ eventId: "chat:total", userId: "a", source: "chat", usage: { total_tokens: 700 }, at: now });
    assert.deepEqual(store.mix({ since: now - 30 * 864e5 }), { input: 1200, output: 300 });
    assert.deepEqual(store.mix({ since: now - 864e5 }), { input: 900, output: 100 });
    assert.deepEqual(store.mix(), { input: 6200, output: 5300 });
  } finally { store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
