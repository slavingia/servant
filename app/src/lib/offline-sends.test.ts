import assert from "node:assert/strict";
import test from "node:test";
import { createOfflineSends, draftKeyFor, newRequestId, type WaitingMessage } from "./offline-sends.ts";
import { UNREACHABLE_MESSAGE, isUnreachable } from "./unreachable.ts";
import type { Post } from "./server";

const memory = () => {
  const data = new Map<string, string>();
  return { data, get: async (k: string) => data.get(k) ?? null, set: async (k: string, v: string) => { data.set(k, v); }, remove: async (k: string) => { data.delete(k); } };
};
const user = { id: "u1", name: "Ada" } as WaitingMessage["user"];
const msg = (requestId: string, text: string, extra: Partial<WaitingMessage> = {}) =>
  ({ requestId, scope: "acct:u1", conversationId: "c1", threadRoot: null, text, user, ...extra });
const posted = (m: WaitingMessage) => ({ id: `p-${m.requestId}`, conversationId: m.conversationId, user: m.user, text: m.text, createdAt: m.createdAt } as Post);
const offline = () => Object.assign(new Error(UNREACHABLE_MESSAGE), { code: "unreachable" });
const settle = () => new Promise(r => setTimeout(r, 0));

test("waiting messages go out in the order they were written", async () => {
  const q = createOfflineSends(memory(), isUnreachable);
  await q.load();
  q.add(msg("aaaaaaaa-1", "first")); q.add(msg("aaaaaaaa-2", "second")); q.add(msg("aaaaaaaa-3", "third"));
  const sent: string[] = [];
  await q.flush("acct:u1", async m => { sent.push(m.text); return posted(m); });
  assert.deepEqual(sent, ["first", "second", "third"]);
  assert.equal(q.has("acct:u1", "c1"), false);
});

test("a send that can't reach the server stops the flush and keeps the rest waiting", async () => {
  const q = createOfflineSends(memory(), isUnreachable);
  await q.load();
  q.add(msg("bbbbbbbb-1", "one")); q.add(msg("bbbbbbbb-2", "two"));
  let calls = 0;
  await q.flush("acct:u1", async () => { calls++; throw offline(); });
  assert.equal(calls, 1);
  assert.equal(q.posts("acct:u1", "c1", null).length, 2);
});

test("a message the server refuses is dropped and reported, the next one still goes", async () => {
  const q = createOfflineSends(memory(), isUnreachable);
  await q.load();
  q.add(msg("cccccccc-1", "gone")); q.add(msg("cccccccc-2", "fine"));
  const refused: string[] = [];
  q.subscribe(e => { if (e.kind === "refused") refused.push(`${e.message.text}: ${e.reason}`); });
  const sent: string[] = [];
  await q.flush("acct:u1", async m => { if (m.text === "gone") throw new Error("Conversation not found"); sent.push(m.text); return posted(m); });
  assert.deepEqual(refused, ["gone: Conversation not found"]);
  assert.deepEqual(sent, ["fine"]);
});

test("waiting messages survive a restart and are cleared on sign-out for that person only", async () => {
  const store = memory();
  const first = createOfflineSends(store, isUnreachable);
  await first.load();
  first.add(msg("dddddddd-1", "mine")); first.add(msg("dddddddd-2", "theirs", { scope: "acct:u2" }));
  await settle();
  const second = createOfflineSends(store, isUnreachable);
  await second.load();
  assert.deepEqual(second.all("acct:u1").map(m => m.text), ["mine"]);
  await second.clear("acct:u1");
  assert.equal(second.all("acct:u1").length, 0);
  const third = createOfflineSends(store, isUnreachable);
  await third.load();
  assert.deepEqual(third.all("acct:u2").map(m => m.text), ["theirs"]);
  await third.clear("acct:u2");
  assert.equal(store.data.size, 0);
});

test("a waiting row is hidden once the server's copy is on screen, and kept per thread", async () => {
  const q = createOfflineSends(memory(), isUnreachable, () => 1_000_000);
  await q.load();
  q.add(msg("eeeeeeee-1", "hello")); q.add(msg("eeeeeeee-2", "in thread", { threadRoot: "r1" }));
  const rows = q.posts("acct:u1", "c1", null);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "waiting-eeeeeeee-1");
  assert.equal(rows[0].waiting, true);
  const server = { id: "p9", user, text: "hello", createdAt: 1_000_500, sending: false } as Post;
  assert.equal(q.posts("acct:u1", "c1", null, [server]).length, 0);
  assert.equal(q.posts("acct:u1", "c1", "r1").length, 1);
});

test("refused words land in the right composer's draft, and request ids are well formed", () => {
  assert.equal(draftKeyFor({ scope: "a:u", conversationId: "c1", threadRoot: null }), "account:a:u:c:c1");
  assert.equal(draftKeyFor({ scope: "a:u", conversationId: "c1", threadRoot: "r" }), "account:a:u:thread:c1:r");
  assert.match(newRequestId(), /^[A-Za-z0-9-]{8,64}$/);
});

test("a message to the agent waits in its chat, keeps what its new chat was started with, and is told apart from posts", async () => {
  const store = memory();
  const q = createOfflineSends(store, isUnreachable);
  await q.load();
  q.add(msg("bbbbbbbb-1", "build it", { conversationId: "cht_abcdefgh", agent: { newChat: { projectId: "prj_1", mode: "live" } } }));
  q.add(msg("bbbbbbbb-2", "hello", { conversationId: "cht_abcdefgh" }));
  assert.deepEqual(q.agent("acct:u1", "cht_abcdefgh").map(m => m.text), ["build it"]);
  assert.deepEqual(q.posts("acct:u1", "cht_abcdefgh", null).map(p => p.text), ["hello"]);
  assert.equal(draftKeyFor(q.agent("acct:u1", "cht_abcdefgh")[0]), "account:acct:u1:chat:cht_abcdefgh");
  // Read back after a restart with what the chat was started with.
  const again = createOfflineSends(store, isUnreachable);
  await again.load();
  assert.deepEqual(again.agent("acct:u1", "cht_abcdefgh")[0].agent, { newChat: { projectId: "prj_1", mode: "live" } });
  // The Agent tab lists the chat started offline, once, until it is made; not someone else's.
  assert.deepEqual(again.newChats("acct:u1").map(m => m.conversationId), ["cht_abcdefgh"]);
  assert.deepEqual(again.newChats("acct:u2"), []);
  const events: { conversationId: string; post: Post | null }[] = [];
  again.subscribe(e => { if (e.kind === "sent") events.push({ conversationId: e.conversationId, post: e.post }); });
  await again.flush("acct:u1", async m => m.agent ? null : posted(m));
  assert.deepEqual(events.map(e => [e.conversationId, e.post === null]), [["cht_abcdefgh", true], ["cht_abcdefgh", false]]);
  assert.deepEqual(again.newChats("acct:u1"), []);
});

test("a waiting message with files shows them, drawn from the phone by their waiting ids", async () => {
  const q = createOfflineSends(memory(), isUnreachable);
  await q.load();
  q.add(msg("aaaaaaaa-f1", "the receipt", { files: [{ name: "receipt.jpg", mime: "image/jpeg", size: 1200, width: 30, height: 40 }] }));
  const [row] = q.posts("acct:u1", "c1", null);
  assert.deepEqual(row.attachments, [{ id: "waiting-aaaaaaaa-f1-0", name: "receipt.jpg", mime: "image/jpeg", size: 1200, width: 30, height: 40 }]);
});

test("a waiting change to a sent message is not a new row: it gives the new wording by message id", async () => {
  const q = createOfflineSends(memory(), isUnreachable);
  await q.load();
  q.add(msg("aaaaaaaa-e1", "fixed typo", { edit: "p9" }));
  q.add(msg("aaaaaaaa-e2", "fixed typo again", { edit: "p9" }));
  assert.equal(q.posts("acct:u1", "c1", null).length, 0);
  assert.deepEqual([...q.edits("acct:u1", "c1")], [["p9", "fixed typo again"]]);
  assert.equal(q.has("acct:u1", "c1"), true, "a new message goes after the change");
});

test("every message that leaves the queue is reported, so its kept files are deleted", async () => {
  const gone: string[] = [];
  const q = createOfflineSends(memory(), isUnreachable, Date.now, id => gone.push(id));
  await q.load();
  q.add(msg("aaaaaaaa-d1", "sent")); q.add(msg("aaaaaaaa-d2", "refused")); q.add(msg("aaaaaaaa-d3", "signed out"));
  await q.flush("acct:u1", async m => {
    if (m.text === "refused") throw new Error("gone");
    if (m.text === "signed out") throw offline();
    return posted(m);
  });
  assert.deepEqual(gone, ["aaaaaaaa-d1", "aaaaaaaa-d2"]);
  await q.clear("acct:u1");
  assert.deepEqual(gone, ["aaaaaaaa-d1", "aaaaaaaa-d2", "aaaaaaaa-d3"]);
});
