// The agent's Google sign-in: what counts as expired, and that the team is told once when it is back.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { check, length, message, step, type State } from "./signin-watch.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "signin-watch-"));
const file = (name: string, body: unknown) => { const f = path.join(dir, name); fs.writeFileSync(f, typeof body === "string" ? body : JSON.stringify(body)); return f; };
const person = file("person.json", { type: "authorized_user", client_id: "id", client_secret: "s", refresh_token: "r" });
const google = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const settings = { conversation: "ch_team", mention: "@channel", timeZone: "America/New_York" };
const at = (iso: string) => Date.parse(iso);

test("only Google refusing the sign-in counts as expired; anything unclear changes nothing", async () => {
  assert.equal((await check(person, google(200, { access_token: "t", expires_in: 3600 })))[0], "ok");
  assert.deepEqual(await check(person, google(400, { error: "invalid_grant", error_subtype: "invalid_rapt" })), ["expired", "Google refused the sign-in (invalid_rapt)"]);
  assert.equal((await check(person, google(503, {})))[0], "unknown");
  assert.equal((await check(person, google(400, { error: "invalid_request" })))[0], "unknown");
  assert.equal((await check(person, (async () => { throw new TypeError("offline"); }) as unknown as typeof fetch))[0], "unknown");
  assert.equal((await check(path.join(dir, "missing.json")))[0], "unknown");
  assert.equal((await check(file("broken.json", "{not json")))[0], "unknown");
  assert.equal((await check(file("key.json", { type: "service_account" }), google(200, { access_token: "t" })))[0], "unknown", "a key does not expire this way and is never asked about");
});

test("the reason never holds what was sent to Google", async () => {
  const [, why] = await check(file("secret.json", { type: "authorized_user", client_id: "id", client_secret: "SECRET", refresh_token: "REFRESH" }), google(400, { error: "invalid_grant" }));
  assert.doesNotMatch(why, /SECRET|REFRESH/);
});

test("the message says how long, from when to when, why, and what to do", () => {
  assert.equal(message(at("2026-03-03T02:13:00Z"), at("2026-03-03T14:37:00Z"), settings),
    "@channel The agent is back. It was away for about 12.4 hours (Monday 9:13 PM to 9:37 AM) because the Google sign-in it runs on expired. If you asked it something in that time and got an error, ask again.");
  assert.equal(message(at("2026-03-03T14:30:00Z"), at("2026-03-03T14:37:00Z"), { timeZone: "America/New_York", reason: "my sign-in expired" }),
    "The agent is back. It was away for about 7 minutes (9:30 AM to 9:37 AM) because my sign-in expired. If you asked it something in that time and got an error, ask again.");
  assert.deepEqual([20000, 60000, 59 * 60000, 60 * 60000, 95 * 60000].map(length), ["1 minute", "1 minute", "59 minutes", "1 hour", "1.6 hours"]);
});

test("away then back posts once; a working sign-in, or one that stays expired, posts nothing", async () => {
  const posts: string[][] = [];
  const post = async (conversation: string, text: string) => { posts.push([conversation, text]); };
  let state: State = {};
  const run = async (seen: "ok" | "expired" | "unknown", now: string) => { const r = await step(state, seen, "why", settings, post, at(now)); state = r.state; return r.note; };

  assert.equal(await run("ok", "2026-03-03T01:00:00Z"), undefined);
  assert.equal(await run("expired", "2026-03-03T02:13:00Z"), "agent away: why");
  assert.equal(await run("expired", "2026-03-03T02:15:00Z"), undefined);
  assert.equal(state.downSince, at("2026-03-03T02:13:00Z"), "the first refusal is when it went away");
  assert.equal(await run("unknown", "2026-03-03T02:17:00Z"), "no change: why");
  assert.equal(posts.length, 0);

  assert.equal(await run("ok", "2026-03-03T14:37:00Z"), "agent back after 12.4 hours: told ch_team");
  assert.equal(posts.length, 1);
  assert.equal(posts[0]![0], "ch_team");
  assert.match(posts[0]![1]!, /^@channel The agent is back\. It was away for about 12\.4 hours/);
  assert.deepEqual(state, { lastAway: { from: at("2026-03-03T02:13:00Z"), to: at("2026-03-03T14:37:00Z") } });

  assert.equal(await run("ok", "2026-03-03T14:39:00Z"), undefined);
  assert.equal(posts.length, 1, "told once");
});

test("a post that fails is tried again, with the time it really came back", async () => {
  let up = false;
  const posts: string[] = [];
  const post = async (_: string, text: string) => { if (!up) throw new Error("Servant answered 502"); posts.push(text); };
  const first = await step({ downSince: at("2026-03-03T14:00:00Z") }, "ok", "", settings, post, at("2026-03-03T14:30:00Z"));
  assert.match(first.note!, /post failed and will be tried again: Servant answered 502/);
  assert.deepEqual(first.state, { downSince: at("2026-03-03T14:00:00Z"), upAt: at("2026-03-03T14:30:00Z") });
  up = true;
  const second = await step(first.state, "ok", "", settings, post, at("2026-03-03T15:10:00Z"));
  assert.match(posts[0]!, /about 30 minutes \(9:00 AM to 9:30 AM\)/);
  assert.deepEqual(second.state, { lastAway: { from: at("2026-03-03T14:00:00Z"), to: at("2026-03-03T14:30:00Z") } });
});
