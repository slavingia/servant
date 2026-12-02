// Changing the log by chatting, over the real API: a person tells their agent, the agent's reply carries the
// changes, and Servant applies them as that person, hides the block and says what changed.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { testFetch } from "./encrypted-test-client.mjs";
import { FAKE_MOTE, fakeMote } from "./fake-mote-control.mjs";

for (const key of Object.keys(process.env)) if (/^(SERVANT_|HERMES_)/.test(key) || key === "API_SERVER_KEY") delete process.env[key];
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "servant-log-http-"));
process.env.SERVANT_DATA_DIR = directory;
process.env.SERVANT_PUSH_CONFIG = path.join(directory, "push.json");
fs.writeFileSync(process.env.SERVANT_PUSH_CONFIG, "{}");
const config = { host: "127.0.0.1", port: 0, name: "Example team", agentName: "Agent", publicUrl: "", discoveryUrl: "", adminKey: "" };

// The stand-in agent answers with whatever the test set, a few characters at a time, and keeps what each turn was told.
let reply = "Done";
const replyFile = path.join(directory, "reply.txt");
const agent = fakeMote(directory, { script: `import fs from "node:fs";
export default () => { const reply = fs.readFileSync(${JSON.stringify(replyFile)}, "utf8"); return { pieces: reply.match(/[\\s\\S]{1,7}/g) }; };
` });
Object.assign(process.env, agent.env);
config.agent = { command: FAKE_MOTE, home: path.join(directory, "agent", "home"), cwd: directory };
// What Servant told the agent at the start of the last turn, ahead of the person's message.
const instructions = () => agent.sent().findLast(turn => turn.text.startsWith("(From Servant")).text;

const people = { owner: { name: "Ana Ruiz", role: "owner" }, jo: { name: "Jo Park", role: "member" }, pat: { name: "Pat Tester", role: "member" } };
let server, base, mod;
before(async () => {
  mod = await import("./server.mjs"); server = await mod.startServer(config); base = `http://127.0.0.1:${server.address().port}`;
  mod.mutateStateForTest(state => {
    let at = Date.now() - 10_000;
    for (const [key, p] of Object.entries(people)) {
      p.id = `usr_${key}`; p.token = crypto.randomBytes(32).toString("base64url");
      state.users[p.id] = { id: p.id, name: p.name, role: p.role, createdAt: at++, agentTier: 3 };
      state.devices[crypto.createHash("sha256").update(p.token).digest("hex")] = { id: `dev_${key}`, userId: p.id, label: "Phone", createdAt: Date.now(), lastSeenAt: Date.now() };
    }
  });
});
after(async () => { await server?.shutdown(); fs.rmSync(directory, { recursive: true, force: true }); });

async function api(who, method, route, body) {
  const response = await testFetch(directory, `${base}/v1/${route}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${people[who].token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, body: await response.json() };
}
let requestNumber = 0;
async function say(who, chatId, text) {
  fs.writeFileSync(replyFile, reply);
  const response = await testFetch(directory, `${base}/v1/chats/${chatId}/messages`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${people[who].token}` }, body: JSON.stringify({ text, requestId: `request_${++requestNumber}_${crypto.randomBytes(4).toString("hex")}` }) });
  const stream = await response.text();
  assert.equal(response.status, 200, stream);
  return stream.split("\n\n").map(block => ({ event: /^event: (.+)$/m.exec(block)?.[1], data: /^data: (.+)$/m.exec(block)?.[1] })).filter(e => e.event).map(e => ({ event: e.event, data: JSON.parse(e.data) }));
}
const block = (...ops) => `<servant-log>\n${ops.map(op => JSON.stringify(op)).join("\n")}\n</servant-log>`;
const lastReply = async (who, chatId) => (await api(who, "GET", `chats/${chatId}/messages`)).body.messages.findLast(m => m.role === "assistant").text;

test("a person tells their agent what happened; the reply's block changes the log as them and is never shown", async () => {
  const chat = (await api("pat", "POST", "chats", {})).body.chat;
  reply = `Logged both.\n\n${block({ op: "add", text: "Write the memo", type: "story", stage: "doing" }, { op: "add", text: "Reviewed the budget table", stage: "done", by: "me", minutes: 45 })}`;
  const events = await say("pat", chat.id, "Log that I reviewed the budget table and started writing the memo");
  const shown = events.filter(e => e.event === "delta").map(e => e.data.text).join("");
  assert.equal(shown.trim(), "Logged both.", "the block is not streamed to the screen");
  const saved = await lastReply("pat", chat.id);
  assert.equal(saved, "Logged both.\n\n**Log**\n- Added TODO-1: Write the memo (in progress)\n- Added TODO-2: Reviewed the budget table (done)");
  assert.match(instructions(), /People do not edit the log by hand/);
  assert.match(instructions(), /This person's log is empty\./, "the chat is about the log, so the entries are listed");

  const log = (await api("pat", "GET", "log?status=all")).body.todos;
  assert.deepEqual(log.map(t => [t.key, t.stage, t.via, t.createdByName, t.doneBy]).sort(), [["TODO-1", "doing", "agent", "Pat Tester", null], ["TODO-2", "done", "agent", "Pat Tester", "Pat Tester"]]);
  const history = (await api("pat", "GET", `log/${log.find(t => t.key === "TODO-2").id}/history`)).body.history;
  assert.deepEqual(history.map(e => [e.kind, e.via, e.minutes]), [["created", "agent", null], ["done", "agent", null], ["work", "agent", 45]]);
  assert.equal((await api("jo", "GET", "log?status=all")).body.todos.length, 0, "Pat's own entries are Pat's");

  // The next turn lists the entries and what the last block did; a refusal is said under the reply, not hidden.
  reply = `On it.\n\n${block({ op: "done", key: "TODO-1", by: "agent" }, { op: "start", key: "TODO-9" })}`;
  await say("pat", chat.id, "Finish the draft for me");
  assert.match(instructions(), /TODO-1 \| in progress \| story \| Write the memo/);
  assert.match(instructions(), /Your last log changes in this chat:\n- Added TODO-1/);
  assert.equal(await lastReply("pat", chat.id), "On it.\n\n**Log**\n- TODO-1: Write the memo is done (done by Agent)\n- Could not start TODO-9: No log entry TODO-9");
  const done = (await api("pat", "GET", "log?status=all")).body.todos.find(t => t.key === "TODO-1");
  assert.equal(done.doneBy, "agent", "the agent did this one, and is credited");
});

test("the same block in someone else's chat reaches only their own log", async () => {
  const chat = (await api("jo", "POST", "chats", {})).body.chat;
  reply = `Sure.\n\n${block({ op: "reopen", key: "TODO-1" }, { op: "remove", key: "TODO-2" }, { op: "comment", key: "TODO-1", text: "hello" })}`;
  await say("jo", chat.id, "What's the weather?");
  assert.doesNotMatch(instructions(), /Write the memo|budget table/, "Jo's agent is never told Pat's entries");
  assert.match(instructions(), /People do not edit the log by hand/);
  assert.doesNotMatch(instructions(), /log is empty/, "a chat that is not about the log does not carry the list");
  assert.match(await lastReply("jo", chat.id), /Could not reopen TODO-1: No log entry TODO-1\n- Could not remove TODO-2: No log entry TODO-2\n- Could not comment TODO-1/);
  const pats = (await api("pat", "GET", "log?status=all")).body.todos;
  assert.deepEqual(pats.map(t => [t.key, t.status, t.commentCount]).sort(), [["TODO-1", "done", 0], ["TODO-2", "done", 0]]);
});
