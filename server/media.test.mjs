import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeMediaContent, validateUploads, agentInput, createMediaDeltaFilter, mediaMime, MAX_VIDEO, MAX_FILE, MAX_UPLOAD_TOTAL, MAX_UPLOAD_BODY } from "./media.mjs";
import { createChatMediaStore } from "./chat-media.mjs";
import { createMessaging } from "./messaging.mjs";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=";
const uri = `data:image/png;base64,${png}`;
const upload = { name: "photo.png", data: png };
const attachment = validateUploads([upload])[0];
const mp4 = Buffer.from("000000186674797069736f6d0000020069736f6d6d703432000000086d646174", "hex");
const videoUri = `data:video/mp4;base64,${mp4.toString("base64")}`;
function directory(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "servant-media-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("agent media normalizes supported inline formats without trusting filenames, URLs or local paths", () => {
  const formats = [
    `Here it is.\n\n![../Rendered photo](${uri})`,
    [{ type: "text", text: "Here it is." }, { type: "image_url", image_url: { url: uri } }],
    [{ type: "text", text: "Here it is." }, { type: "image", source: { type: "base64", media_type: "image/png", data: png } }],
  ];
  for (const content of formats) {
    const result = normalizeMediaContent(content);
    assert.equal(result.text, "Here it is.");
    assert.equal(result.attachments.length, 1);
    assert.equal(result.attachments[0].mime, "image/png");
    assert.equal(result.attachments[0].data.toString("base64"), png);
    assert.ok(!result.attachments[0].name.includes("/"));
  }
  assert.equal(normalizeMediaContent(`![one](${uri}) ![two](${uri})`).attachments.length, 1);
  for (const content of ["MEDIA: /private/secrets.png", "![secret](file:///private/secrets.png)", "![remote](https://example.test/image.png)",
    [{ type: "image_url", image_url: { url: "http://169.254.169.254/secrets.png" } }],
    `![html](data:image/png;base64,${Buffer.from("<script>secret</script>").toString("base64")})`]) {
    assert.equal(normalizeMediaContent(content).attachments.length, 0);
  }
  assert.throws(() => validateUploads([{ name: "fake.png", data: Buffer.from("not an image").toString("base64") }], { imagesOnly: true }), /Agent chats accept/);
  assert.deepEqual(agentInput("", [attachment]), { text: "", images: [uri] });
});

test("streaming image markup is hidden even when split one character at a time", () => {
  const filter = createMediaDeltaFilter();
  const content = `Look here. ![Photo](${uri})\nMEDIA: /private/photo.png\nDone M`;
  const result = [...content].map(char => filter(char)).join("") + filter("", true);
  assert.equal(result, "Look here. \n\nDone M");
  assert.ok(!result.includes(png));
});

test("video containers are identified from bounded headers, never extensions or declared MIME", () => {
  assert.equal(mediaMime(mp4), "video/mp4");
  const mov = Buffer.from(mp4); mov.write("qt  ", 8);
  assert.equal(mediaMime(mov), "video/quicktime");
  const webm = Buffer.from("1a45dfa3874282847765626d1853806780", "hex");
  assert.equal(mediaMime(webm), "video/webm");
  for (const brand of ["avif", "heic", "mif1", "M4A ", "M4B "]) {
    const other = Buffer.from(mp4); other.write(brand, 8);
    assert.equal(mediaMime(other), "application/octet-stream");
  }
  for (const broken of [mp4.subarray(0, 17), Buffer.from("000000086674797069736f6d00000000", "hex"), webm.subarray(0, 9), Buffer.from("clip.mp4"), Buffer.from("<video>webm</video>")]) {
    assert.equal(mediaMime(broken), "application/octet-stream");
    assert.throws(() => validateUploads([{ name: "pretend.mp4", mime: "video/mp4", data: broken.toString("base64") }], { mediaOnly: true }), /Agent chats accept/);
  }
});

test("inline video links, content parts, and HTML normalize without leaking encoded bytes", () => {
  for (const content of [`Watch this. [Clip](${videoUri})`, `Watch this. ![Clip](${videoUri})`,
    `Watch this. <video controls src="${videoUri}"></video>`, `Watch this. <video><source src='${videoUri}' type='video/mp4'></video>`,
    [{ type: "text", text: "Watch this." }, { type: "video_url", video_url: { url: videoUri }, name: "Clip.mp4" }],
    [{ type: "text", text: "Watch this." }, { type: "video", source: { type: "base64", media_type: "video/mp4", data: mp4.toString("base64") } }]]) {
    const normalized = normalizeMediaContent(content);
    assert.equal(normalized.text, "Watch this.");
    assert.equal(normalized.attachments.length, 1);
    assert.equal(normalized.attachments[0].mime, "video/mp4");
    assert.deepEqual(normalized.attachments[0].data, mp4);
  }
  assert.equal(normalizeMediaContent("", [{ name: "movie.mp4", mime: "video/mp4", data: mp4.toString("base64") }]).attachments.length, 1);
  assert.equal(normalizeMediaContent("MEDIA: /private/clip.mp4").text, "[Video unavailable]");
  assert.deepEqual(normalizeMediaContent([{ type: "video_url", video_url: { url: "http://169.254.169.254/clip.mp4" } }]), { text: "[Video unavailable]", attachments: [] });
  assert.equal(normalizeMediaContent(`[Fake](data:video/mp4;base64,${Buffer.from("<script>fake</script>").toString("base64")})`).text, "[Video unavailable]");
});

test("video delta filtering is bounded across huge payload chunks and split delimiters", () => {
  for (const markup of [`[Clip](${videoUri})`, `![Clip](${videoUri})`, `<video src="${videoUri}"></video>`, `MEDIA: /private/clip.mp4\n`]) {
    const filter = createMediaDeltaFilter();
    const result = [...`Before ${markup} After`].map(char => filter(char)).join("") + filter("", true);
    assert.equal(result, markup.startsWith("MEDIA:") ? "Before \n After" : "Before  After");
  }
  const filter = createMediaDeltaFilter();
  assert.equal(filter("Start [Video](data:video/mp4;base64,"), "Start ");
  for (let i = 0; i < 64; i++) assert.equal(filter("A".repeat(128 * 1024)), "");
  assert.equal(filter(") End [normal](https://example.test).", true), " End [normal](https://example.test).");
});

test("video size budgets allow clips while retaining smaller image/file and total caps", () => {
  const clip = size => { const data = Buffer.alloc(size); mp4.copy(data); return { name: "clip.mp4", data: data.toString("base64") }; };
  assert.equal(validateUploads([clip(MAX_VIDEO)], { mediaOnly: true })[0].data.length, MAX_VIDEO);
  assert.throws(() => validateUploads([clip(MAX_VIDEO + 1)]), /25 MB/);
  assert.throws(() => validateUploads([{ name: "photo.png", data: Buffer.concat([Buffer.from(png, "base64"), Buffer.alloc(MAX_FILE)]).toString("base64") }]), /Images must be under 5 MB/);
  // ZIPs and other files skip the image cap: they never go to the model inline.
  assert.equal(validateUploads([{ name: "site.zip", data: Buffer.alloc(MAX_FILE + 1).toString("base64") }])[0].mime, "application/octet-stream");
  assert.throws(() => validateUploads([clip(16 * 1024 * 1024), clip(16 * 1024 * 1024)]), /30 MB total/);
  assert.ok(Math.ceil(MAX_UPLOAD_TOTAL / 3) * 4 + 64 * 1024 < MAX_UPLOAD_BODY);
  assert.ok(Math.ceil((MAX_UPLOAD_BODY + 64 * 1024) / 3) * 4 < 56 * 1024 * 1024);
});

test("a video is kept for people and only named to the agent: its bytes are never sent", t => {
  const store = createChatMediaStore(path.join(directory(t), "chat.db"));
  try {
    const firstClip = validateUploads([{ name: "trip.mp4", data: mp4.toString("base64") }], { mediaOnly: true })[0];
    const secondClip = { ...firstClip, data: Buffer.concat([mp4, Buffer.from("second clip")]) };
    const first = store.accept("video", "user", "", [firstClip]);
    const second = store.accept("video", "user", "", [secondClip]);
    const input = agentInput("", [firstClip]);
    assert.match(input.text, /have not received the video bytes/);
    assert.deepEqual(input.images, []);
    assert.ok(!JSON.stringify(input).includes(mp4.toString("base64")));
    assert.notEqual(input.text, agentInput("", [secondClip]).text, "each clip is named by its own bytes");
    assert.deepEqual(store.history("video"), [first, second]);
    assert.deepEqual(store.media("video", {}).map(a => a.messageId), [first.id, second.id]);
  } finally { store.close(); }
});

test("what was said is the record: kept as it is accepted, the same after reopening, and scoped per chat", t => {
  const file = path.join(directory(t), "chat.db");
  let store = createChatMediaStore(file);
  const user = store.accept("a", "user", "", [attachment], "turn_1");
  const assistant = store.accept("a", "assistant", "Here it is.", [attachment], "turn_1");
  // A worker that recovers and delivers the same turn again adds nothing.
  assert.deepEqual(store.accept("a", "user", "", [attachment], "turn_1"), user);
  assert.deepEqual(store.accept("a", "assistant", "Here it is.", [attachment], "turn_1"), assistant);
  assert.deepEqual(store.history("a"), [user, assistant]);
  store.close();
  store = createChatMediaStore(file);
  try {
    assert.deepEqual(store.history("a"), [user, assistant]);
    assert.equal(store.media("a", { id: "human", name: "Human" }, "Agent")[1].sender.name, "Agent");
    assert.equal(store.media("b", { id: "human", name: "Human" }).length, 0);
    assert.deepEqual(store.history("b"), []);
    assert.equal(store.attachment(user.attachments[0].id).chat_id, "a");
    store.deleteChat("a");
    assert.equal(store.attachment(user.attachments[0].id), undefined);
    assert.deepEqual(store.history("a"), []);
  } finally { store.close(); }
});

test("two messages with the same caption keep their own pictures", t => {
  const store = createChatMediaStore(path.join(directory(t), "chat.db"));
  try {
    const different = { ...attachment, data: Buffer.concat([attachment.data, Buffer.from("different")]) };
    const first = store.accept("a", "user", "Photo", [attachment]);
    const second = store.accept("a", "user", "Photo", [different]);
    assert.notEqual(first.id, second.id);
    assert.deepEqual(store.history("a").map(m => m.id), [first.id, second.id]);
    assert.equal(store.attachment(first.attachments[0].id).size, attachment.data.length);
    assert.equal(store.attachment(second.attachments[0].id).size, different.data.length);
  } finally { store.close(); }
});

test("a path the agent names that was never made a picture shows as unavailable, without the path", () => {
  const result = normalizeMediaContent("Past image\nMEDIA: /private/old.png");
  assert.equal(result.text, "Past image\n[Image unavailable]");
  assert.deepEqual(result.attachments, []);
  assert.ok(!JSON.stringify(result).includes("/private"));
});

test("channel agent workers receive human image bytes and persist returned images with their threaded reply", async t => {
  let received;
  const people = { a: { id: "a", name: "Alice" } };
  const messages = createMessaging({ file: path.join(directory(t), "messages.db"), users: () => people,
    agentName: () => "Agent", externalWorker: true,
    askAgent: async args => { received = args; return { text: "", attachments: [attachment] }; } });
  try {
    const channel = messages.createChannel(people.a, { name: "images" });
    const root = messages.post(channel, "a", "@agent make a picture", null, { attachments: [attachment] });
    await messages.processAgentJob("media-test");
    assert.equal(received.attachments.length, 1);
    assert.deepEqual(Buffer.from(received.attachments[0].data), attachment.data);
    const reply = messages.db.prepare("SELECT * FROM messages WHERE user_id='agent' AND thread_root=?").get(root.seq);
    assert.equal(reply.pending, 0);
    assert.equal(reply.text, "");
    assert.equal(messages.db.prepare("SELECT COUNT(*) AS n FROM attachments WHERE message_seq=?").get(reply.seq).n, 1);
  } finally { messages.close(); }
});


test("the agent is sent a long message as one unchanged value, and pictures beside it", () => {
  const lines = Array.from({ length: 5000 }, (_, i) => `line ${i} ` + "x".repeat(40)).join("\n");
  assert.deepEqual(agentInput(lines), { text: lines, images: [] });
  assert.deepEqual(agentInput("short"), { text: "short", images: [] });
  // Long JSON, a long line with no newline to cut at, and text beside a picture: none is split or changed.
  const text = JSON.stringify({ payload: "x".repeat(70000) + "😀" + " with spaces".repeat(1000) });
  assert.equal(agentInput(text).text, text);
  assert.deepEqual(JSON.parse(agentInput(text).text), JSON.parse(text));
  const image = { mime: "image/png", data: Buffer.from("synthetic image bytes") };
  assert.deepEqual(agentInput(text, [image]), { text, images: [`data:image/png;base64,${image.data.toString("base64")}`] });
});
