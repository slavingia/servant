// The app's one store for attachment bytes (media-store.ts), and on a phone the files behind it.
//
// Files live in the app's cache directory (the system may clear it when space runs low; iOS keeps it
// encrypted while the phone is locked after a restart), one folder per signed-in person on each server.
// When the saved accounts change, folders for accounts no longer signed in are deleted, and each kept
// folder is trimmed to MAX_DISK_BYTES, oldest first. The browser and the Mac app keep memory only.
import { Platform } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { accountId, type Account } from "./server";
import { clearWithScreenCaches } from "./screen-cache";
import { createMediaStore, type MediaDisk } from "./media-store";

const MAX_DISK_BYTES = 300 * 1024 * 1024;
const root = () => new Directory(Paths.cache, "servant-media");
const name = (value: string) => bytesToHex(sha256(utf8ToBytes(value))).slice(0, 32);

/** The folder (and memory prefix) for one person on one server: a new encryption pin starts a new one. */
export const mediaNamespace = (account: Account) => name(`${accountId(account)}\n${account.user.id}`);

function fileFor(key: string) {
  const slash = key.indexOf("/");
  const folder = new Directory(root(), key.slice(0, slash));
  return { folder, file: new File(folder, name(key.slice(slash + 1))) };
}

const nativeDisk: MediaDisk = {
  read: async key => {
    const { file } = fileFor(key);
    return file.exists ? await file.base64() : undefined;
  },
  write: async (key, data) => {
    const { folder, file } = fileFor(key);
    if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
    // Written beside it and moved into place, so a read never finds half a picture.
    const part = new File(folder, `${file.name}.${Date.now()}.part`);
    // (move points `part` at the new place, so it is only cleaned up when something failed)
    try { await part.write(data, { encoding: "base64" }); await part.move(file, { overwrite: true }); }
    catch (error) { if (part.exists) part.delete(); throw error; }
  },
  remove: key => { const { file } = fileFor(key); if (file.exists) file.delete(); },
};

export const appMediaStore = createMediaStore({ maxCharacters: 80 * 1024 * 1024, maxEntries: 300, disk: Platform.OS === "web" ? undefined : nativeDisk });
clearWithScreenCaches(appMediaStore);

/** Delete the files of accounts no longer signed in and trim the rest. Never throws. */
export function pruneMediaDisk(accounts: readonly Account[]) {
  if (Platform.OS === "web") return;
  try {
    const dir = root();
    if (!dir.exists) return;
    const keep = new Set(accounts.map(mediaNamespace));
    for (const entry of dir.list()) {
      if (!(entry instanceof Directory) || !keep.has(entry.name)) { entry.delete(); continue; }
      const files = entry.list().filter((item): item is File => item instanceof File && (!item.name.endsWith(".part") || (item.delete(), false)))
        .map(file => ({ file, size: file.size, at: file.modificationTime ?? 0 }))
        .sort((a, b) => b.at - a.at);
      let total = 0;
      for (const { file, size } of files) { total += size; if (total > MAX_DISK_BYTES) file.delete(); }
    }
  } catch { /* A cache that can't be trimmed now is trimmed on the next change. */ }
}
