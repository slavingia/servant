// Where the agent is its own user of the computer (run-as.mjs), it can't open anything in Servant's data
// folder: not the document someone attached, a message too long to send, or a project's reference files. So a copy of
// each is put in the agent's folder before the reply starts, and the agent is told where that one is. It is made
// as that user, from bytes Servant reads, so nobody is given a way into Servant's folder. Elsewhere nothing is copied.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { agentUser, personDir, separate, spawnAs } from "./run-as.mjs";

const folderOf = (person, chatId) => {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(chatId || "")) throw new Error("There is no chat to keep these files for");
  return path.join(personDir(person), "files", chatId);
};
const done = child => new Promise(resolve => {
  let said = "";
  child.stderr?.on("data", chunk => { said = (said + chunk).slice(-500); });
  child.once("error", error => resolve(error.message)); child.once("close", code => resolve(code === 0 ? "" : said.trim() || `it ended with ${code}`));
});

async function copy(person, source, to) {
  const size = fs.statSync(source).size;
  // What is handed over never changes under the same name, so one already there is left as it is.
  try { if (fs.statSync(to).size === size) return ""; } catch { /* not there yet */ }
  const child = spawnAs(person, "/bin/sh", ["-c", 'mkdir -p "$1" && cat > "$1/.new" && [ "$(wc -c < "$1/.new")" -eq "$3" ] && mv -f "$1/.new" "$1/$2"', "sh", path.dirname(to), path.basename(to), String(size)], { stdio: ["pipe", "ignore", "pipe"] });
  const ended = done(child), from = fs.createReadStream(source);
  from.on("error", () => child.stdin.destroy()); child.stdin.on("error", () => from.destroy());
  from.pipe(child.stdin);
  return ended;
}

/**
 * For one reply: `at(file)` is the path to tell the agent, and `ready()` waits until everything told is there.
 * `workdir` is the folder the reply works in, when it has one: whose that is decides who the agent is (run-as.mjs).
 */
export function createHandover({ person: asker, chatId, workdir, log = console }) {
  const person = separate() ? agentUser(asker, workdir) : asker;
  const asked = new Map();
  return {
    at(source) {
      if (!separate()) return source;
      const to = path.join(folderOf(person, chatId), crypto.createHash("sha256").update(source).digest("hex").slice(0, 16), path.basename(source));
      asked.set(source, to);
      return to;
    },
    async ready() {
      for (const [source, to] of asked) {
        // The reply goes on without it, and the agent says it can't open the file.
        const problem = await copy(person, source, to).catch(error => error.message);
        if (problem) log.error("[servant] a file could not be given to the agent:", problem);
      }
    },
  };
}

/** The chat was deleted: the copies go with it. Servant's own are kept or removed by the rules for those. */
export async function dropHandover(people, chatId, log = console) {
  if (!separate()) return;
  for (const person of new Set([...people, ...people.map(one => agentUser(one))])) {
    const folder = folderOf(person, chatId);
    if (!fs.existsSync(folder)) continue;
    const problem = await done(spawnAs(person, "rm", ["-rf", "--", folder], { stdio: ["ignore", "ignore", "pipe"] }));
    if (problem) log.error("[servant] the agent kept its copies of a deleted chat's files:", problem);
  }
}
