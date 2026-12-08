// Where lib/offline-files.ts keeps a waiting message's photos and files: one file per message in the phone's
// documents folder (not the cache, which the phone may empty while the message still waits). Nothing elsewhere.
import { Platform } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { createOfflineFiles, type FileDisk, type KeptFile, type OfflineFiles } from "./offline-files";

const root = () => new Directory(Paths.document, "servant-outgoing");
const fileFor = (id: string) => new File(root(), `${id}.json`);

const phone: FileDisk = {
  read: async id => { const file = fileFor(id); return file.exists ? JSON.parse(await file.text()) as KeptFile[] : null; },
  write: async (id, files) => {
    const dir = root();
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const file = fileFor(id);
    // Written beside it and moved into place, so a read never finds half a file.
    const part = new File(dir, `${file.name}.${Date.now()}.part`);
    try { part.write(JSON.stringify(files)); part.move(file, { overwrite: true }); }
    catch (error) { if (part.exists) part.delete(); throw error; }
  },
  remove: async id => { const file = fileFor(id); if (file.exists) file.delete(); },
  list: async () => {
    const dir = root();
    if (!dir.exists) return [];
    const ids: string[] = [];
    for (const entry of dir.list()) {
      if (entry.name.endsWith(".json")) ids.push(entry.name.slice(0, -5));
      else if (entry.name.endsWith(".part")) entry.delete();
    }
    return ids;
  },
};

let shared: OfflineFiles | null = null;
export function offlineFiles(): OfflineFiles {
  shared ??= createOfflineFiles(Platform.OS === "web" ? null : phone);
  return shared;
}
