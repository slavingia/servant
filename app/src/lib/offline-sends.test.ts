import assert from "node:assert/strict";
import test from "node:test";
import { createOfflineSends, draftKeyFor, newRequestId, type WaitingMessage } from "./offline-sends.ts";
import { UNREACHABLE_MESSAGE, isUnreachable } from "./unreachable.ts";

const memory = () => {
  const data = new Map<string, string>();
  return { data, get: async (k: string) => data.get(k) ?? null, set: async (k: string, v: string) => { data.set(k, v); }, remove: async (k: string) => { data.delete(k); } };
};
const user = { id: "u1", name: "Ada" } as WaitingMessage["user"];
const msg = (requestId: string, text: string, extra: Partial<WaitingMessage> = {}) =>
  ({ requestId, scope: "acct:u1", conversationId: "c1", text, user, agent: {}, ...extra });
const offline = () => Object.assign(new Error(UNREACHABLE_MESSAGE), { code: "unreachable" });
const settle = () => new Promise(r => setTimeout(r, 0));

test("waiting messages go out in the order they were written", async () => {
  const q = createOfflineSends(memory(), isUnreachable);
  await q.load();
  q.add(msg("aaaaaaaa-1", "first")); q.add(msg("aaaaaaaa-2", "second")); q.add(msg("aaaaaaaa-3", "third"));
  const sent: string[] = [];
  await q.flush("acct:u1", async m => { sent.push(m.text); });
  assert.deepEqual(sent, ["first", "second", "third"]);
  assert.deepEqual(q.all("acct:u1"), []);
});

test("a send that can't reach the server stops the flush and keeps the rest waiting", async () => {
  const q = createOfflineSends(memory(), isUnreachable);
  await q.load();
  q.add(msg("bbbbbbbb-1", "one")); q.add(msg("bbbbbbbb-2", "two"));
  let calls = 0;
  await q.flush("acct:u1", async () => { calls++; throw offline(); });
  assert.equal(calls, 1);
  assert.equal(q.agent("acct:u1", "c1").length, 2);
});

test("a message the server refuses is dropped and reported, the next one still goes", async () => {
  const q = createOfflineSends(memory(), isUnreachable);
  await q.load();
  q.add(msg("cccccccc-1", "gone")); q.add(msg("cccccccc-2", "fine"));
  const refused: string[] = [];
  q.subscribe(e => { if (e.kind === "refused") refused.push(`${e.message.text}: ${e.reason}`); });
  const sent: string[] = [];
  await q.flush("acct:u1", async m => { if (m.text === "gone") throw new Error("Conversation not found"); sent.push(m.text); });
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

test("refused words land in the chat's draft, and request ids are well formed", () => {
  assert.equal(draftKeyFor({ scope: "a:u", conversationId: "cht_1" }), "account:a:u:chat:cht_1");
  assert.match(newRequestId(), /^[A-Za-z0-9-]{8,64}$/);
});

test("a message waits in its chat, and keeps what its new chat was started with and its files", async () => {
  const store = memory();
  const q = createOfflineSends(store, isUnreachable);
  await q.load();
  const files = [{ name: "receipt.jpg", mime: "image/jpeg", size: 1200, width: 30, height: 40 }];
  q.add(msg("bbbbbbbb-1", "build it", { conversationId: "cht_abcdefgh", agent: { newChat: { projectId: "prj_1", mode: "live" } }, files }));
  q.add(msg("bbbbbbbb-2", "elsewhere"));
  assert.deepEqual(q.agent("acct:u1", "cht_abcdefgh").map(m => m.text), ["build it"]);
  // Read back after a restart.
  const again = createOfflineSends(store, isUnreachable);
  await again.load();
  const [kept] = again.agent("acct:u1", "cht_abcdefgh");
  assert.deepEqual([kept.agent, kept.files], [{ newChat: { projectId: "prj_1", mode: "live" } }, files]);
  // The chat list shows the chat started offline, once, until it is made; not someone else's.
  assert.deepEqual(again.newChats("acct:u1").map(m => m.conversationId), ["cht_abcdefgh"]);
  assert.deepEqual(again.newChats("acct:u2"), []);
  const sent: string[] = [];
  again.subscribe(e => { if (e.kind === "sent") sent.push(e.conversationId); });
  await again.flush("acct:u1", async () => {});
  assert.deepEqual(sent, ["cht_abcdefgh", "c1"]);
  assert.deepEqual(again.newChats("acct:u1"), []);
});

test("one left from a channel, a direct message or a thread leaves the device with its files, and the rest still go", async () => {
  const store = memory(), gone: string[] = [];
  const old = { ...msg("cccccccc-1", "to a channel"), agent: undefined, createdAt: 1, threadRoot: null }, mine = { ...msg("cccccccc-2", "to the agent"), createdAt: 2, threadRoot: null };
  store.data.set("servant.outgoing", JSON.stringify([old, mine]));
  const q = createOfflineSends(store, isUnreachable, Date.now, id => gone.push(id));
  await q.load();
  await settle();
  assert.deepEqual(q.all("acct:u1").map(m => m.text), ["to the agent"]);
  assert.deepEqual(gone, ["cccccccc-1"]);
  assert.doesNotMatch(store.data.get("servant.outgoing")!, /to a channel/);
});

test("every message that leaves the queue is reported, so its kept files are deleted", async () => {
  const gone: string[] = [];
  const q = createOfflineSends(memory(), isUnreachable, Date.now, id => gone.push(id));
  await q.load();
  q.add(msg("aaaaaaaa-d1", "sent")); q.add(msg("aaaaaaaa-d2", "refused")); q.add(msg("aaaaaaaa-d3", "signed out"));
  await q.flush("acct:u1", async m => {
    if (m.text === "refused") throw new Error("gone");
    if (m.text === "signed out") throw offline();
   
  });
  assert.deepEqual(gone, ["aaaaaaaa-d1", "aaaaaaaa-d2"]);
  await q.clear("acct:u1");
  assert.deepEqual(gone, ["aaaaaaaa-d1", "aaaaaaaa-d2", "aaaaaaaa-d3"]);
});
