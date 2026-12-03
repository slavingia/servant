// Where an attachment's bytes are kept once they have loaded, so a picture seen once is not fetched again.
//
// Two layers. Memory, a most-recently-used store with a size budget, gives a picture back in the first frame.
// Disk (native only, given by the caller) keeps pictures across launches: opening a conversation again paints
// its pictures from the phone instead of a spinner and another trip through the encrypted transport. Every key
// starts with the account it belongs to, and a signed-out account's files are deleted (media-disk.ts).

export type MediaDisk = {
  read: (key: string) => Promise<string | undefined>;
  write: (key: string, data: string) => Promise<void>;
  remove: (key: string) => void;
};

export type MediaStore = {
  /** What memory holds for `key`, without a trip to disk. Counts as a visit. */
  peek: (key: string) => string | undefined;
  /** Memory, then disk; a disk hit is kept in memory for the next frame. */
  read: (key: string) => Promise<string | undefined>;
  write: (key: string, data: string) => void;
  remove: (key: string) => void;
  /** Memory only: the disk copy belongs to the account, not the session. */
  clear: () => void;
};

export function createMediaStore({ maxCharacters = 20 * 1024 * 1024, maxEntries = 8, disk }: { maxCharacters?: number; maxEntries?: number; disk?: MediaDisk } = {}): MediaStore {
  const entries = new Map<string, string>();
  let characters = 0;
  const drop = (key: string) => {
    const value = entries.get(key);
    if (value !== undefined) characters -= value.length;
    entries.delete(key);
  };
  const keep = (key: string, data: string) => {
    drop(key);
    if (data.length > maxCharacters) return;
    while (entries.size && (characters + data.length > maxCharacters || entries.size >= maxEntries)) drop(entries.keys().next().value!);
    entries.set(key, data); characters += data.length;
  };
  const peek = (key: string) => {
    const hit = entries.get(key);
    if (hit !== undefined) { entries.delete(key); entries.set(key, hit); }
    return hit;
  };
  return {
    peek,
    read: async key => {
      const hit = peek(key);
      if (hit !== undefined || !disk) return hit;
      const stored = await disk.read(key).catch(() => undefined);
      if (stored) keep(key, stored);
      return stored || undefined;
    },
    write: (key, data) => {
      keep(key, data);
      disk?.write(key, data).catch(() => { /* The disk copy is a convenience: the next view fetches again. */ });
    },
    remove: key => {
      drop(key);
      try { disk?.remove(key); } catch { /* already gone */ }
    },
    clear: () => { entries.clear(); characters = 0; },
  };
}

/** Run at most `limit` of the loads at once, newest first; the rest wait their turn. Failures are left to the view. */
export async function prefetch<T>(items: readonly T[], load: (item: T) => Promise<unknown>, limit = 2) {
  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await load(item).catch(() => undefined);
  };
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, worker));
}
