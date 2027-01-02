// What the app last showed is kept on the device as well as in memory, so opening it with no signal (on the
// subway, on a plane) shows the chats and their messages from last time instead of a loading
// ball, and a fresh copy replaces them once the server answers.
//
// One file per signed-in person on each server (`${accountId}:${userId}`), written a few seconds after
// something changes. On a phone it sits in the app's cache folder (lib/saved-copies-disk.ts: the system may
// clear it when space runs low, and iOS keeps it encrypted while the phone is locked after a restart); in a
// browser it is in the page's storage, beside the drafts. The Mac app keeps memory only. Signing out deletes it.
//
// Each kind of thing kept registers here by name: what to write (`dump`), what to do with what was read
// (`restore`), and how to empty itself when another person's copies are opened (`reset`).

export type CopyDisk = {
  read(scope: string): Promise<Record<string, unknown> | null>;
  write(scope: string, copies: Record<string, unknown>): Promise<void>;
  remove(scope: string): Promise<void>;
};
type Source = { dump(): unknown; restore(value: unknown): void; reset(): void };

// What earlier versions kept and nothing shows any more: channels, direct messages and threads. It leaves the device.
const GONE = ["conversations", "threads", "conversation-list"];

const WRITE_AFTER_MS = 3000;
const READ_TIMEOUT_MS = 1500;

export function createSavedCopies(setTimer = setTimeout, clearTimer = clearTimeout) {
  const sources = new Map<string, Source>();
  let disk: CopyDisk | null = null;
  let scope: string | null = null;
  let pending: ReturnType<typeof setTimeout> | null = null;
  let writing: Promise<void> = Promise.resolve();
  let opening: Promise<void> = Promise.resolve();
  // What was read for `scope`, for a kind that registers later (a screen's module loaded after start).
  let read: Record<string, unknown> | null = null;

  const dumpAll = () => {
    // A kind not registered yet keeps what was read for it.
    const out: Record<string, unknown> = { ...read };
    for (const [name, source] of sources) { try { out[name] = source.dump(); } catch { /* left out this time */ } }
    return out;
  };
  const writeNow = () => {
    if (pending) { clearTimer(pending); pending = null; }
    if (!disk || !scope) return writing;
    const target = disk, at = scope, copies = dumpAll();
    writing = writing.then(() => target.write(at, copies)).catch(() => { /* full or unavailable: memory still has it */ });
    return writing;
  };
  const copies = {
    /** Where copies are kept on this device; none means memory only. */
    useDisk(next: CopyDisk | null) { disk = next; },
    keep(name: string, source: Source) {
      sources.set(name, source);
      if (read && name in read) { try { source.restore(read[name]); } catch { /* skip */ } }
    },
    /** Something kept changed: write it out soon (several changes in a row are one write). */
    changed() {
      if (!disk || !scope || pending) return;
      pending = setTimer(() => { pending = null; void writeNow(); }, WRITE_AFTER_MS);
    },
    /** Write what is pending at once: the app is going to the background. */
    flush: () => writeNow(),
    /**
     * The person whose copies are shown: empties every kind of thing kept, then fills it from their file.
     * Never waits more than a moment for the disk: a slow read is applied when it arrives, if still theirs.
     */
    open(next: string | null): Promise<void> {
      if (next === scope) return opening;
      opening = copies.switchTo(next);
      return opening;
    },
    async switchTo(next: string | null) {
      if (pending) void writeNow();
      scope = next;
      read = null;
      for (const source of sources.values()) source.reset();
      if (!next || !disk) return;
      const reading = disk.read(next).catch(() => null);
      const apply = (data: Record<string, unknown> | null) => {
        if (scope !== next || !data) return;
        read = Object.fromEntries(Object.entries(data).filter(([name]) => !GONE.includes(name)));
        if (GONE.some(name => name in data)) copies.changed();
        for (const [name, source] of sources) if (name in data) { try { source.restore(data[name]); } catch { /* skip a kind that no longer reads */ } }
      };
      const quick = await Promise.race([reading.then(data => ({ data })), new Promise<null>(resolve => setTimer(() => resolve(null), READ_TIMEOUT_MS))]);
      if (quick) apply(quick.data);
      else void reading.then(apply);
    },
    /** Sign-out: this person's copies leave the device. */
    async forget(who: string) {
      if (who === scope) { if (pending) { clearTimer(pending); pending = null; } scope = null; read = null; for (const source of sources.values()) source.reset(); }
      await writing;
      await disk?.remove(who).catch(() => {});
    },
    get scope() { return scope; },
  };
  return copies;
}
export type SavedCopies = ReturnType<typeof createSavedCopies>;

/** The app's one set of saved copies. */
export const savedCopies = createSavedCopies();

/**
 * A single value kept on the device (a list a tab shows). `get` is what was last shown, or null; `set` is
 * called with each fresh copy. A screen already open hears about a value read from disk after it was drawn.
 */
export function savedValue<T>(name: string, copies: SavedCopies = savedCopies) {
  let value: T | null = null;
  const listeners = new Set<(value: T | null) => void>();
  const tell = () => { for (const listener of listeners) listener(value); };
  copies.keep(name, {
    dump: () => value,
    restore: saved => { if (value === null && saved != null) { value = saved as T; tell(); } },
    reset: () => { value = null; },
  });
  return {
    get: () => value,
    set(next: T) { value = next; copies.changed(); },
    subscribe(listener: (value: T | null) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
