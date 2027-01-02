// Prototypes, before they were removed: a chat's prototype was plain files in <data>/prototypes/<folder>/. Nothing
// serves them any more. They stay on disk with their chat, and go when someone deletes that chat.
import fs from "node:fs";
import path from "node:path";

const FOLDER = /^[a-z0-9][a-z0-9-]{2,40}$/;
/** Delete a chat's prototype files (when the chat is deleted). Only ever touches a folder directly inside `dir`. */
export function removePrototype(dir, folder, { keep = false } = {}) {
  if (!FOLDER.test(folder || "")) return;
  const from = path.join(dir, folder);
  try {
    // Records preservation: move the files aside, so nothing is destroyed.
    // FOLDER names cannot start with a dot, so `.removed` is never a chat's folder.
    if (keep && fs.existsSync(from)) {
      const holding = path.join(dir, ".removed", String(Date.now()));
      fs.mkdirSync(holding, { recursive: true, mode: 0o700 });
      fs.renameSync(from, path.join(holding, folder));
      return;
    }
    fs.rmSync(from, { recursive: true, force: true });
  } catch { /* already gone */ }
}
