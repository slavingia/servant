// Exercise the encrypted API, the real SQLite stores and a reply from the agent together. The agent is the stand-in
// mote (fake-mote.mjs): it answers with a picture or a video written inline, as mote's replies reach Servant.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeMote, FAKE_MOTE } from "./fake-mote-control.mjs";
import { testFetch } from "./encrypted-test-client.mjs";
import { TERMS_VERSION, TERMS_ITEMS } from "./terms.mjs";
const ACCEPT = { version: TERMS_VERSION, items: TERMS_ITEMS };

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=";
const uri = `data:image/png;base64,${png}`;
const upload = { name: "photo.png", data: png };
const mp4 = Buffer.from("000000186674797069736f6d0000020069736f6d6d703432000000086d646174", "hex").toString("base64");
const videoUri = `data:video/mp4;base64,${mp4}`;
const videoUpload = { name: "Trip.mp4", data: mp4 };
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "servant-media-api-"));
process.env.SERVANT_DATA_DIR = dataDir;
// What the stand-in does next is read from a file, so a test can change it while the server runs.
const modeFile = path.join(dataDir, "agent-mode");
const setMode = value => fs.writeFileSync(modeFile, value);
const agent = fakeMote(dataDir, { script: `
import fs from "node:fs";
const png = ${JSON.stringify(png)}, mp4 = ${JSON.stringify(mp4)};
export default async () => {
  let mode = "normal";
  try { mode = fs.readFileSync(${JSON.stringify(modeFile)}, "utf8"); } catch {}
  if (mode === "fail-after-accept") return { fail: "private agent details" };
  if (mode === "truncated") {
    // The agent's process dies part-way through a picture.
    await new Promise(resolve => process.stdout.write(JSON.stringify({ type: "text", text: "Partial text ![Broken](data:image/png;base64," + png.slice(0, 12) }) + "\\n", resolve));
    process.exit(1);
  }
  if (mode === "document") return "Here's the plan.\\n\\nMEDIA: " + ${JSON.stringify(path.join(dataDir, "Pilot plan (draft).docx"))} + "\\n\\nAlso on your Desktop.";
  if (mode === "video") return { pieces: ["A clip for you.\\n\\n[Clip](data:vi", "deo/mp4;base64,", mp4, ")"] };
  return { pieces: ["Here you go.\\n\\n!", "[Picture](data:", "image/png;base64," + png, ")"] };
};
` });
// A mote that cannot start (not signed in, a broken install): it ends before it takes anything.
const command = path.join(dataDir, "mote-or-not");
fs.writeFileSync(command, `#!/bin/sh
if [ "$(cat ${JSON.stringify(modeFile)} 2>/dev/null)" = "cannot-start" ]; then echo "mote: no model is set up" >&2; exit 1; fi
exec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE_MOTE)} "$@"
`, { mode: 0o755 });
Object.assign(process.env, agent.env, { SERVANT_MOTE: command });
const turns = () => agent.sent();
let server, base, mod;
before(async () => {
  const cfg = { port: 0, name: "Media test", agentName: "Agent" };
  fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({ defaultAgentTier: 3, ...cfg }));
  mod = await import("./server.mjs");
  server = await mod.startServer();
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await server.shutdown();
  fs.rmSync(dataDir, { recursive: true, force: true });
});
async function api(method, route, token, body) {
  const res = await testFetch(dataDir, base + route, { method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch {}
  return { status: res.status, text, json };
}
async function pair(name) {
  const response = await api("POST", "/v1/pair", undefined, { terms: ACCEPT, code: mod.createInvite({ name, role: "member" }), device: "Media test" });
  assert.equal(response.status, 201, response.text);
  return response.json.token;
}
const events = text => text.split("\n\n").filter(block => block.startsWith("event:")).map(block => {
  const [event, data] = block.split("\n");
  return { event: event.slice(7), data: JSON.parse(data.slice(6)) };
});
// Private chats: these tests check that outsiders can't reach the media.
// Shared chats (the default) are covered in server.test.mjs.
const chat = async token => (await api("POST", "/v1/chats", token, { shared: false })).json.chat;

test("image-only private sends acknowledge stable media and the agent's images survive history reload securely", async () => {
  const token = await pair("Image author"), outsider = await pair("Image outsider");
  const c = await chat(token), route = `/v1/chats/${c.id}`;
  const response = await api("POST", route + "/messages", token, { attachments: [upload] });
  assert.equal(response.status, 200, response.text);
  const streamed = events(response.text);
  const accepted = streamed.find(e => e.event === "sent").data.message;
  const assistant = streamed.find(e => e.event === "message").data;
  assert.ok(streamed.findIndex(e => e.event === "sent") < streamed.findIndex(e => e.event === "message"));
  assert.equal(accepted.text, "");
  assert.equal(accepted.role, "user");
  assert.equal(assistant.text, "Here you go.");
  assert.equal(assistant.role, "assistant");
  const deltas = streamed.filter(e => e.event === "delta").map(e => e.data.text).join("");
  assert.equal(deltas, "Here you go.\n\n");
  assert.ok(Number.isFinite(accepted.at));
  // The agent got the picture itself, beside the words and not in them.
  assert.deepEqual(turns().at(-1).images, [uri]);
  assert.ok(!turns().at(-1).text.includes(png));
  for (const message of [accepted, assistant]) {
    assert.equal(message.attachments.length, 1);
    const a = message.attachments[0];
    assert.equal(a.mime, "image/png");
    assert.equal(a.data, undefined);
    assert.equal((await api("GET", `/v1/attachments/${a.id}`, token)).json.data, png);
    assert.equal((await api("GET", `/v1/attachments/${a.id}`, outsider)).status, 404);
    assert.equal((await api("GET", `/v1/attachments/${a.id}`)).status, 401);
  }
  for (let i = 0; i < 2; i++) {
    const history = await api("GET", route + "/messages", token);
    assert.deepEqual(history.json.messages, [accepted, assistant]);
    assert.ok(!history.text.includes(png));
  }
  const first = await api("GET", route + "/media?limit=1", token);
  assert.equal(first.json.items[0].messageId, accepted.id);
  assert.equal(first.json.items[0].sender.name, "Image author");
  const second = await api("GET", route + `/media?limit=1&after=${first.json.nextCursor}`, token);
  assert.equal(second.json.items[0].messageId, assistant.id);
  assert.equal(second.json.items[0].sender.name, "Agent");
  assert.equal(second.json.items[0].sender.agent, true);
  assert.equal(second.json.nextCursor, null);
  assert.equal((await api("GET", route + "/media", outsider)).status, 404);
  assert.equal((await api("GET", route + "/media?after=missing", token)).status, 400);
  await api("DELETE", route, token);
  assert.equal((await api("GET", route + "/media", token)).status, 404);
  assert.equal((await api("GET", `/v1/attachments/${accepted.attachments[0].id}`, token)).status, 404);
});

test("a rejected upload is never acknowledged; a message and its picture are kept when the agent cannot start or fails", async () => {
  const token = await pair("Delivery states"), c = await chat(token), route = `/v1/chats/${c.id}`;
  const before = turns().length;
  assert.equal((await api("POST", route + "/messages", token, { attachments: [{ name: "pretend.png", data: "not base64!" }] })).status, 400);
  assert.equal(turns().length, before);
  try {
    setMode("cannot-start");
    const rejected = events((await api("POST", route + "/messages", token, { attachments: [upload] })).text);
    assert.ok(rejected.some(e => e.event === "error"));
    const waiting = rejected.find(e => e.event === "sent").data.message;
    assert.deepEqual((await api("GET", route + "/messages", token)).json.messages, [waiting]);
    assert.equal(turns().length, before);
    setMode("fail-after-accept");
    const failed = events((await api("POST", route + "/messages", token, { attachments: [upload] })).text);
    const accepted = failed.find(e => e.event === "sent").data.message;
    assert.ok(failed.some(e => e.event === "error"));
    assert.deepEqual((await api("GET", route + "/messages", token)).json.messages, [waiting, accepted]);
    assert.equal((await api("GET", `/v1/attachments/${accepted.attachments[0].id}`, token)).json.data, png);
  } finally { setMode("normal"); }
});

test("gallery includes all threaded files in order and excludes deleted messages and unauthorized viewers", async () => {
  const token = await pair("Channel author"), outsider = await pair("Channel outsider");
  const c = (await api("POST", "/v1/conversations", token, { name: "media-gallery", private: true })).json.conversation;
  const route = `/v1/conversations/${c.id}`;
  const root = (await api("POST", route + "/messages", token, { text: "Root", attachments: [upload] })).json.message;
  const threaded = (await api("POST", route + "/messages", token, { threadRoot: root.id, attachments: [{ name: "notes.txt", data: "aGVsbG8=" }] })).json.message;
  const last = (await api("POST", route + "/messages", token, { text: "Last", attachments: [upload] })).json.message;
  const ids = [], messageIds = []; let after;
  do {
    const page = await api("GET", route + `/media?limit=1${after ? `&after=${after}` : ""}`, token);
    assert.equal(page.status, 200, page.text);
    ids.push(...page.json.items.map(a => a.id));
    messageIds.push(...page.json.items.map(a => a.messageId));
    after = page.json.nextCursor;
  } while (after);
  assert.deepEqual(messageIds, [root.id, threaded.id, last.id]);
  assert.equal(new Set(ids).size, 3);
  assert.equal((await api("GET", route + "/media", outsider)).status, 404);
  await api("DELETE", `/v1/messages/${threaded.id}`, token);
  const remaining = (await api("GET", route + "/media", token)).json.items;
  assert.deepEqual(remaining.map(a => a.messageId), [root.id, last.id]);
  assert.equal((await api("GET", `/v1/attachments/${threaded.attachments[0].id}`, token)).status, 404);
});

test("truncated assistant streams never become completed messages or expose partial image payloads", async () => {
  const token = await pair("Interrupted image"), c = await chat(token), route = `/v1/chats/${c.id}`;
  try {
    setMode("truncated");
    const response = await api("POST", route + "/messages", token, { attachments: [upload] });
    const stream = events(response.text);
    const accepted = stream.find(e => e.event === "sent").data.message;
    assert.ok(stream.some(e => e.event === "error"));
    assert.ok(!stream.some(e => e.event === "message"));
    assert.ok(!response.text.includes("data:image"));
    setMode("normal");
    const history = (await api("GET", route + "/messages", token)).json.messages;
    assert.deepEqual(history[0], accepted);
    assert.equal(history[1].text, "Partial text");
    assert.equal(history[1].interrupted, true);
    assert.equal(history[1].pending, false);
    assert.deepEqual(history[1].attachments, []);
  } finally { setMode("normal"); }
});

test("private video-only sends and inline agent videos retain bytes, ownership, gallery order and stable reload IDs", async () => {
  const token = await pair("Video author"), outsider = await pair("Video outsider");
  const c = await chat(token), route = `/v1/chats/${c.id}`;
  try {
    setMode("video");
    const response = await api("POST", route + "/messages", token, { attachments: [videoUpload] });
    assert.equal(response.status, 200, response.text);
    const stream = events(response.text);
    const accepted = stream.find(e => e.event === "sent").data.message;
    const assistant = stream.find(e => e.event === "message").data;
    assert.equal(accepted.text, "");
    assert.equal(assistant.text, "A clip for you.");
    assert.match(turns().at(-1).text, /have not received the video bytes/);
    assert.deepEqual(turns().at(-1).images, []);
    assert.ok(!JSON.stringify(turns().at(-1)).includes(mp4));
    assert.equal(stream.filter(e => e.event === "delta").map(e => e.data.text).join(""), "A clip for you.\n\n");
    for (const message of [accepted, assistant]) {
      const file = message.attachments[0];
      assert.equal(file.mime, "video/mp4");
      assert.equal((await api("GET", `/v1/attachments/${file.id}`, token)).json.data, mp4);
      assert.equal((await api("GET", `/v1/attachments/${file.id}`, outsider)).status, 404);
    }
    for (let i = 0; i < 2; i++) assert.deepEqual((await api("GET", route + "/messages", token)).json.messages, [accepted, assistant]);
    const media = (await api("GET", route + "/media", token)).json.items;
    assert.deepEqual(media.map(file => file.messageId), [accepted.id, assistant.id]);
    assert.deepEqual(media.map(file => file.sender.agent || false), [false, true]);
    await api("DELETE", route, token);
    assert.equal((await api("GET", `/v1/attachments/${assistant.attachments[0].id}`, token)).status, 404);
  } finally { setMode("normal"); }
});

test("pictures come with their width and height: a channel message, its gallery and an agent chat", async () => {
  // Three pixels wide and two tall.
  const wide = { name: "wide.png", data: "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGPkqjjBAAZMEIqBgQEAFrIBTmrNSIkAAAAASUVORK5CYII=" };
  const shapes = files => files.map(file => [file.width, file.height]);
  const token = await pair("Picture sizes author");
  const c = (await api("POST", "/v1/conversations", token, { name: "picture-sizes", private: true })).json.conversation;
  const route = `/v1/conversations/${c.id}`;
  // The picture's size is read from its bytes; a video's is what the sender's app measured.
  const sent = await api("POST", route + "/messages", token, { attachments: [wide, { ...videoUpload, width: 1920, height: 1080 }, { name: "notes.txt", data: "aGVsbG8=" }] });
  assert.equal(sent.status, 201, sent.text);
  const post = sent.json.message;
  assert.deepEqual(shapes(post.attachments), [[3, 2], [1920, 1080], [undefined, undefined]]);
  assert.deepEqual((await api("GET", route + "/messages", token)).json.messages.find(message => message.id === post.id).attachments, post.attachments);
  assert.deepEqual(shapes((await api("GET", route + "/media", token)).json.items), [[3, 2], [1920, 1080], [undefined, undefined]]);
  setMode("normal");
  const chatRoute = `/v1/chats/${(await chat(token)).id}`;
  const streamed = events((await api("POST", chatRoute + "/messages", token, { attachments: [wide] })).text);
  assert.deepEqual(shapes(streamed.find(e => e.event === "sent").data.message.attachments), [[3, 2]], "the picture just sent");
  assert.deepEqual(shapes(streamed.find(e => e.event === "message").data.attachments), [[1, 1]], "the picture the agent answered with");
  assert.deepEqual((await api("GET", chatRoute + "/messages", token)).json.messages.map(message => shapes(message.attachments)), [[[3, 2]], [[1, 1]]]);
  assert.deepEqual(shapes((await api("GET", chatRoute + "/media", token)).json.items), [[3, 2], [1, 1]]);
});

test("mixed photo/video channel and thread media keeps authenticated downloads and deletion behavior", async () => {
  const token = await pair("Mixed media author"), outsider = await pair("Mixed media outsider");
  const c = (await api("POST", "/v1/conversations", token, { name: "mixed-gallery", private: true })).json.conversation;
  const route = `/v1/conversations/${c.id}`;
  const root = (await api("POST", route + "/messages", token, { attachments: [upload, videoUpload] })).json.message;
  const reply = (await api("POST", route + "/messages", token, { threadRoot: root.id, attachments: [videoUpload] })).json.message;
  const media = (await api("GET", route + "/media", token)).json.items;
  assert.deepEqual(media.map(file => file.mime), ["image/png", "video/mp4", "video/mp4"]);
  assert.equal((await api("GET", `/v1/attachments/${reply.attachments[0].id}`, token)).json.data, mp4);
  assert.equal((await api("GET", `/v1/attachments/${reply.attachments[0].id}`, outsider)).status, 404);
  await api("DELETE", `/v1/messages/${reply.id}`, token);
  assert.equal((await api("GET", route + "/media", token)).json.items.length, 2);
  assert.equal((await api("GET", `/v1/attachments/${reply.attachments[0].id}`, token)).status, 404);
});

test("the full agent sends a document it names on a MEDIA line: a file in the reply, downloadable by the chat only", async () => {
  const doc = path.join(dataDir, "Pilot plan (draft).docx");
  fs.writeFileSync(doc, "PK word bytes");
  const response = await api("POST", "/v1/pair", undefined, { terms: ACCEPT, code: mod.createInvite({ name: "Document owner", role: "owner" }), device: "Media test" });
  assert.equal(response.status, 201, response.text);
  const token = response.json.token, outsider = await pair("Document outsider");
  setMode("document");
  try {
    const route = `/v1/chats/${(await chat(token)).id}`;
    const streamed = events((await api("POST", route + "/messages", token, { text: "send me the plan" })).text);
    const reply = streamed.find(e => e.event === "message").data;
    assert.equal(reply.text, "Here's the plan.\n\nAlso on your Desktop.");
    assert.deepEqual(reply.attachments.map(a => [a.name, a.mime, a.size]), [["Pilot plan (draft).docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", 13]]);
    const id = reply.attachments[0].id;
    const got = (await api("GET", `/v1/attachments/${id}`, token)).json;
    assert.equal(Buffer.from(got.data, "base64").toString(), "PK word bytes");
    assert.equal((await api("GET", `/v1/attachments/${id}`, outsider)).status, 404);
    assert.deepEqual((await api("GET", route + "/messages", token)).json.messages.at(-1).attachments.map(a => a.name), ["Pilot plan (draft).docx"]);
  } finally { setMode("normal"); }
});
