import assert from "node:assert/strict";
import test from "node:test";
import { MAX_MESSAGES, createOfflineFiles, parseWaitingFileId, waitingFileId, type FileDisk, type KeptFile } from "./offline-files.ts";

const disk = () => {
  const files = new Map<string, KeptFile[]>();
  const d: FileDisk = {
    write: async (id, f) => { files.set(id, f); }, read: async id => files.get(id) ?? null,
    remove: async id => { files.delete(id); }, list: async () => [...files.keys()],
  };
  return { files, d };
};
const photo = { name: "a.jpg", data: "/9j/4AAQ", width: 3, height: 4 };

test("a phone keeps a waiting message's files and gives them back, also after the app restarts", async () => {
  const { files, d } = disk();
  const kept = createOfflineFiles(d);
  assert.equal(await kept.canKeep([photo]), true);
  assert.equal(await kept.keep("aaaaaaaa-1", [photo]), true);
  assert.equal(files.size, 1);
  const restarted = createOfflineFiles(d);
  assert.deepEqual(await restarted.get("aaaaaaaa-1"), [photo]);
  assert.equal(await restarted.content("aaaaaaaa-1", 0), "/9j/4AAQ");
  await restarted.drop("aaaaaaaa-1");
  assert.equal(files.size, 0);
  assert.equal(await restarted.get("aaaaaaaa-1"), null);
});

test("files are not kept without a phone, for a document still to be sent in pieces, or past the limit", async () => {
  assert.equal(await createOfflineFiles(null).canKeep([photo]), false);
  const kept = createOfflineFiles(disk().d);
  assert.equal(await kept.canKeep([{ name: "big.pdf", data: "", document: { uri: "file:///big.pdf", size: 9 } }]), false);
  for (let i = 0; i < MAX_MESSAGES; i++) await kept.keep(`aaaaaaaa-${i}`, [photo]);
  assert.equal(await kept.canKeep([photo]), false);
});

test("a waiting picture's id names its message and place", () => {
  assert.deepEqual(parseWaitingFileId(waitingFileId("aaaaaaaa-1", 2)), { requestId: "aaaaaaaa-1", index: 2 });
  assert.equal(parseWaitingFileId("att_123"), null);
});
