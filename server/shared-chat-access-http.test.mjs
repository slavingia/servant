// Who a reply in a shared chat is for, over the real API: the agent is told what the person being answered may see and
// do, never what the chat's starter may, and nothing private of anyone's once others can open the chat.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { testFetch } from "./encrypted-test-client.mjs";
import { FAKE_MOTE, fakeMote } from "./fake-mote-control.mjs";

for (const key of Object.keys(process.env)) if (/^(SERVANT_|HERMES_)/.test(key) || key === "API_SERVER_KEY") delete process.env[key];
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "servant-shared-http-"));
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
const project = { id: "example-app", name: "Example app", repo: "example-org/example-app", path: "", workflow: "main", rules: [], owners: [], access: { merge: [], write: ["usr_jo"], read: ["usr_pat"] }, files: [], stages: [], releases: [] };
fs.writeFileSync(path.join(directory, "projects.json"), JSON.stringify({ projects: [project] }));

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
const document = (who, title, isPrivate) => api(who, "POST", "documents", { title, body: `${title} says so`, projectId: "example-app", private: isPrivate });

test("a reply in someone else's chat is built from the access of the person it answers", async () => {
  assert.equal((await document("jo", "Jo's own plan", true)).status, 201); assert.equal((await document("jo", "Team plan", false)).status, 201);
  const chat = (await api("jo", "POST", "chats", { projectId: "example-app" })).body.chat;
  await say("jo", chat.id, "Where are we?");
  assert.match(instructions(), /Jo Park can write/); assert.match(instructions(), /Team plan says so/);
  assert.match(instructions(), /Jo's own plan says so/, "a private document is told in its own person's private chat");
  assert.equal((await api("jo", "PATCH", `chats/${chat.id}`, { shared: true })).status, 200);
  await say("owner", chat.id, "And from my side?");
  assert.match(instructions(), /Ana Ruiz/); assert.doesNotMatch(instructions(), /Jo Park can write/, "not the starter's level in the project");
  assert.match(instructions(), /Team plan says so/); assert.doesNotMatch(instructions(), /Jo's own plan/, "nor the starter's private documents");
});

test("once others can open a chat, private documents and the log stay out of it, for its starter too", async () => {
  for (const open of [{ shared: true }, { projectShared: true }, { members: ["usr_pat"] }]) {
    const chat = (await api("jo", "POST", "chats", { projectId: "example-app" })).body.chat;
    const { members, ...sharing } = open;
    const opened = members ? await api("jo", "POST", `chats/${chat.id}/members`, { userIds: members }) : await api("jo", "PATCH", `chats/${chat.id}`, sharing);
    assert.ok(opened.status < 300, JSON.stringify([open, opened]));
    reply = 'Noted.\n\n<servant-log>\n{"op":"add","text":"A private errand"}\n</servant-log>';
    await say("jo", chat.id, "Log this: a private errand");
    assert.match(instructions(), /Team plan says so/, JSON.stringify(open));
    assert.doesNotMatch(instructions(), /Jo's own plan/, JSON.stringify(open)); assert.doesNotMatch(instructions(), /People do not edit the log by hand/, JSON.stringify(open));
    assert.equal((await api("jo", "GET", "log?status=all")).body.todos.length, 0, `nothing was logged: ${JSON.stringify(open)}`);
    reply = "Done";
  }
});
