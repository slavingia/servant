import assert from "node:assert/strict";
import test from "node:test";
import { createMediaStore, prefetch, type MediaDisk } from "./media-store.ts";
import { createMediaCache } from "./media.ts";

const memoryDisk = () => {
  const files = new Map<string, string>();
  const disk: MediaDisk = { read: async key => files.get(key), write: async (key, data) => { files.set(key, data); }, remove: key => { files.delete(key); } };
  return { files, disk };
};
const photo = (id: string) => ({ id, name: `${id}.png`, mime: "image/png", size: 4 });

test("a picture fetched once is read back from disk after memory is cleared, without another request", async () => {
  const { files, disk } = memoryDisk();
  const store = createMediaStore({ disk });
  let requests = 0;
  const first = createMediaCache(async file => { requests++; return file.id.repeat(4); }, undefined, undefined, { store, namespace: "pat" });
  assert.equal(await first.load(photo("a")), "aaaa");
  await Promise.resolve();
  assert.equal(files.get("pat/a"), "aaaa");
  first.dispose();
  // Another screen of the same account draws it in the first frame.
  const second = createMediaCache(async () => { requests++; return "fetched"; }, undefined, undefined, { store, namespace: "pat" });
  assert.equal(second.peek("a"), "aaaa");
  // A new launch: memory is empty, the disk is not.
  store.clear();
  assert.equal(second.peek("a"), undefined);
  assert.equal(await second.load(photo("a")), "aaaa");
  assert.equal(second.peek("a"), "aaaa");
  assert.equal(requests, 1);
});

test("accounts do not share pictures, and retry drops the kept copy", async () => {
  const { files, disk } = memoryDisk();
  const store = createMediaStore({ disk });
  const pat = createMediaCache(async () => "pat's", undefined, undefined, { store, namespace: "pat" });
  const jo = createMediaCache(async () => "jo's", undefined, undefined, { store, namespace: "jo" });
  await pat.load(photo("a"));
  assert.equal(jo.peek("a"), undefined);
  assert.equal(await jo.load(photo("a")), "jo's");
  pat.invalidate("a");
  assert.equal(files.has("pat/a"), false);
  assert.equal(files.get("jo/a"), "jo's");
});

test("a disk that fails is skipped", async () => {
  const store = createMediaStore({ disk: { read: async () => { throw new Error("gone"); }, write: async () => { throw new Error("full"); }, remove: () => { throw new Error("no"); } } });
  const cache = createMediaCache(async () => "fresh", undefined, undefined, { store, namespace: "pat" });
  assert.equal(await cache.load(photo("a")), "fresh");
  cache.invalidate("a");
  assert.equal(await cache.load(photo("a")), "fresh");
});

test("prefetch keeps at most two loads going and survives failures", async () => {
  let running = 0, most = 0;
  const done: number[] = [];
  await prefetch([1, 2, 3, 4, 5], async n => {
    running++; most = Math.max(most, running);
    await new Promise(resolve => setTimeout(resolve, 1));
    running--;
    if (n === 2) throw new Error("offline");
    done.push(n);
  });
  assert.equal(most, 2);
  assert.deepEqual(done.sort(), [1, 3, 4, 5]);
});
