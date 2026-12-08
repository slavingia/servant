// Where lib/saved-copies.ts writes on this device: a file per person in the phone's cache folder, the page's
// storage in a browser, nothing in the Mac app (its storage is for accounts only; it keeps memory, as for media).
import { Platform } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { CopyDisk } from "./saved-copies";

const name = (scope: string) => bytesToHex(sha256(utf8ToBytes(scope))).slice(0, 32);
const root = () => new Directory(Paths.cache, "servant-copies");
const fileFor = (scope: string) => new File(root(), `${name(scope)}.json`);

const phone: CopyDisk = {
  read: async scope => { const file = fileFor(scope); return file.exists ? JSON.parse(await file.text()) : null; },
  write: async (scope, copies) => {
    const dir = root();
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const file = fileFor(scope);
    // Written beside it and moved into place, so a read never finds half a file.
    const part = new File(dir, `${file.name}.${Date.now()}.part`);
    try { part.write(JSON.stringify(copies)); part.move(file, { overwrite: true }); }
    catch (error) { if (part.exists) part.delete(); throw error; }
  },
  remove: async scope => { const file = fileFor(scope); if (file.exists) file.delete(); },
};

const KEY = (scope: string) => `servant.copies.${name(scope)}`;
const browser: CopyDisk = {
  read: async scope => { const text = globalThis.localStorage?.getItem(KEY(scope)); return text ? JSON.parse(text) : null; },
  write: async (scope, copies) => { globalThis.localStorage?.setItem(KEY(scope), JSON.stringify(copies)); },
  remove: async scope => { globalThis.localStorage?.removeItem(KEY(scope)); },
};

export function deviceCopyDisk(): CopyDisk | null {
  if (Platform.OS !== "web") return phone;
  if (typeof window === "undefined" || window.servantDesktop) return null;
  return browser;
}

/** Delete the files of people no longer signed in on this phone. Never throws. */
export function pruneCopies(scopes: readonly string[]) {
  try {
    if (Platform.OS === "web") {
      const keep = new Set(scopes.map(KEY));
      const storage = globalThis.localStorage;
      if (!storage || (typeof window !== "undefined" && window.servantDesktop)) return;
      for (let i = storage.length - 1; i >= 0; i--) { const key = storage.key(i); if (key?.startsWith("servant.copies.") && !keep.has(key)) storage.removeItem(key); }
      return;
    }
    const dir = root();
    if (!dir.exists) return;
    const keep = new Set(scopes.map(scope => `${name(scope)}.json`));
    for (const entry of dir.list()) if (!keep.has(entry.name)) entry.delete();
  } catch { /* tried again on the next change */ }
}
