// Photos and files on a message that is waiting for the server (lib/offline-sends.ts). The queue itself keeps only
// their names and sizes; the files are kept here, one file per message on the phone, until the message goes out,
// the server refuses it, or the person signs out.
//
// Only phones keep them (a browser's page storage is too small, and the Mac app keeps accounts only): elsewhere a
// message with files that can't reach the server says so, as before. A document picked for the agent (sent in
// pieces, straight from where it lies on the device) is not kept either: it needs the server to start.
export type KeptFile = { name: string; data: string; width?: number; height?: number };
export type FileDisk = {
  write(id: string, files: KeptFile[]): Promise<void>;
  read(id: string): Promise<KeptFile[] | null>;
  remove(id: string): Promise<void>;
  list(): Promise<string[]>;
};

/** At most this many messages with files wait at once, and their files together stay under MAX_BYTES. */
export const MAX_MESSAGES = 10;
export const MAX_BYTES = 100 * 1024 * 1024;

const ID = /^[A-Za-z0-9_-]{8,100}$/;
/** Base64 is four characters for every three bytes. */
const bytesOf = (files: readonly { data: string }[]) => files.reduce((sum, f) => sum + Math.floor(f.data.length * 3 / 4), 0);

export function createOfflineFiles(disk: FileDisk | null) {
  const memory = new Map<string, KeptFile[]>();
  const sizes = new Map<string, number>();
  let listed: Promise<void> | null = null;
  const known = () => (listed ??= disk ? disk.list().then(ids => { for (const id of ids) if (!sizes.has(id)) sizes.set(id, 0); }).catch(() => {}) : Promise.resolve());
  const total = () => [...sizes.values()].reduce((a, b) => a + b, 0);

  return {
    /** Whether these can be kept for later: a phone, files already read in, and room left. */
    async canKeep(files: readonly { data?: string; document?: unknown; upload?: string }[]): Promise<boolean> {
      if (!disk || !files.length || files.some(f => f.document || f.upload || typeof f.data !== "string" || !f.data)) return false;
      await known();
      return sizes.size < MAX_MESSAGES && total() + bytesOf(files as { data: string }[]) <= MAX_BYTES;
    },
    /** Keeps the files of message `id`. False when they couldn't be written (the message then fails as before). */
    async keep(id: string, files: readonly KeptFile[]): Promise<boolean> {
      if (!disk || !ID.test(id)) return false;
      const kept = files.map(({ name, data, width, height }) => ({ name, data, ...(width && height ? { width, height } : {}) }));
      try { await disk.write(id, kept); } catch { return false; }
      memory.set(id, kept);
      sizes.set(id, bytesOf(kept));
      return true;
    },
    /** The files of message `id`, or null when they are no longer on this device. */
    async get(id: string): Promise<KeptFile[] | null> {
      const held = memory.get(id);
      if (held) return held;
      if (!disk || !ID.test(id)) return null;
      try { return await disk.read(id); } catch { return null; }
    },
    /** One file's contents, for drawing a waiting message's picture. */
    async content(id: string, index: number): Promise<string | null> {
      return (await this.get(id))?.[index]?.data ?? null;
    },
    async drop(id: string) {
      memory.delete(id);
      sizes.delete(id);
      if (disk && ID.test(id)) await disk.remove(id).catch(() => {});
    },
  };
}
export type OfflineFiles = ReturnType<typeof createOfflineFiles>;

/** A waiting message's picture is drawn from here: its attachment id is `waiting-<request id>-<index>`. */
export const waitingFileId = (requestId: string, index: number) => `waiting-${requestId}-${index}`;
export function parseWaitingFileId(id: string): { requestId: string; index: number } | null {
  const match = /^waiting-([A-Za-z0-9_-]{8,100})-(\d+)$/.exec(id);
  return match ? { requestId: match[1], index: Number(match[2]) } : null;
}
