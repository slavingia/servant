// The log as files in a repository, in one command, run by a person on a computer that reaches their Servant server.
//
//   servant-mcp log-sync <repo dir> [project id] [--prune]
//
// It writes servant-log/ in that repository: one file per entry, one per day of work, one per project's releases
// (server/log-files.mjs). The person commits and pushes them to their organization's GitHub. There, an agent that
// can reach Jira reads them and updates Jira (skills/jira-sync), and records which issue each entry became in
// servant-log/jira.json. The next log-sync reads that file and saves those keys on the entries in Servant.
//
// Nothing here signs in to GitHub or Jira or runs git: it reads one file and writes the others.
import fs from "node:fs";
import path from "node:path";
import { call, type Account } from "./client.ts";

type LogFile = { path: string; content: string };
type Synced = { files: LogFile[]; count: number; entries: { id: string; number: number; key: string; jiraKey: string | null; canEdit: boolean }[] };
type Request = <T>(account: Account, method: string, path: string, body?: unknown) => Promise<T>;
export const LOG_DIR = "servant-log";
// The only paths this command writes: the note, and the three folders of Markdown files.
const WRITABLE = /^servant-log\/(README\.md|(entries|work|releases)\/[A-Za-z0-9][A-Za-z0-9_.-]{0,90}\.md)$/;
const JIRA_KEY = /^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,8}$/;

/** The Jira key of each entry, by its number, from the file the Jira agent keeps (servant-log/jira.json). */
export function jiraKeysFromState(text: string): Map<number, string> {
  const found = new Map<number, string>();
  let state: unknown;
  try { state = JSON.parse(text); } catch { throw new Error(`${LOG_DIR}/jira.json is not valid JSON. Fix it or delete it, then sync again.`); }
  const issues = state && typeof state === "object" ? (state as { issues?: unknown }).issues : null;
  if (!issues || typeof issues !== "object") return found;
  for (const [number, key] of Object.entries(issues as Record<string, unknown>)) {
    const value = typeof key === "string" ? key.trim().toUpperCase() : "";
    if (/^[1-9][0-9]{0,9}$/.test(number) && JIRA_KEY.test(value)) found.set(Number(number), value);
  }
  return found;
}

/**
 * Write these files under the repository, touching only the ones whose words changed. With prune, entry, work and
 * release files that are no longer in the log are removed. jira.json and anything else there is left alone.
 */
export function writeLogFiles(repoDir: string, files: LogFile[], { prune = false }: { prune?: boolean } = {}): { written: string[]; unchanged: number; removed: string[] } {
  const written: string[] = [], removed: string[] = [];
  let unchanged = 0;
  const keep = new Set<string>();
  for (const file of files) {
    if (!WRITABLE.test(file.path) || file.path.includes("..")) throw new Error(`The server sent a file this command does not write: ${file.path.slice(0, 80)}`);
    keep.add(file.path);
    const target = path.join(repoDir, file.path);
    let current: string | null = null;
    try { current = fs.readFileSync(target, "utf8"); } catch { /* not written yet */ }
    if (current === file.content) { unchanged++; continue; }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.content);
    written.push(file.path);
  }
  if (prune) for (const folder of ["entries", "work", "releases"]) {
    let names: string[] = [];
    try { names = fs.readdirSync(path.join(repoDir, LOG_DIR, folder)); } catch { /* no such folder yet */ }
    for (const name of names.sort()) {
      const relative = `${LOG_DIR}/${folder}/${name}`;
      if (!name.endsWith(".md") || keep.has(relative)) continue;
      fs.rmSync(path.join(repoDir, relative));
      removed.push(relative);
    }
  }
  return { written, unchanged, removed };
}

export async function logSync(account: Account, repoDir: string, project?: string, { prune = false, log = console.error, request = call as Request }: { prune?: boolean; log?: (line: string) => void; request?: Request } = {}) {
  if (project && !/^[A-Za-z0-9_-]{1,80}$/.test(project)) throw new Error("That is not a project id");
  if (!fs.existsSync(repoDir) || !fs.statSync(repoDir).isDirectory()) throw new Error(`${repoDir} is not a folder. Give the folder of the repository the log is kept in.`);
  const route = `/v1/log/files${project ? `?project=${encodeURIComponent(project)}` : ""}`;
  let out = await request<Synced>(account, "GET", route);
  // Keys the Jira agent recorded come back first, so the files written below already carry them.
  let saved = 0, skipped = 0;
  const stateFile = path.join(repoDir, LOG_DIR, "jira.json");
  if (fs.existsSync(stateFile)) {
    const keys = jiraKeysFromState(fs.readFileSync(stateFile, "utf8"));
    for (const entry of out.entries) {
      const key = keys.get(entry.number);
      if (!key || key === entry.jiraKey) continue;
      if (!entry.canEdit) { skipped++; continue; }
      await request(account, "PATCH", `/v1/log/${encodeURIComponent(entry.id)}`, { jiraKey: key });
      saved++;
    }
    if (saved) out = await request<Synced>(account, "GET", route);
  }
  const result = writeLogFiles(repoDir, out.files, { prune });
  if (saved || skipped) log(`Recorded ${saved} Jira ${saved === 1 ? "key" : "keys"} from ${LOG_DIR}/jira.json${skipped ? `; ${skipped} entries are not yours to change` : ""}.`);
  log(`${out.count} log ${out.count === 1 ? "entry" : "entries"}: wrote ${result.written.length} ${result.written.length === 1 ? "file" : "files"}, ${result.unchanged} unchanged${result.removed.length ? `, removed ${result.removed.length}` : ""}, in ${path.join(repoDir, LOG_DIR)}.`);
  if (result.written.length || result.removed.length) log(`Commit and push them: git -C ${JSON.stringify(repoDir)} add ${LOG_DIR} && git -C ${JSON.stringify(repoDir)} commit -m "Servant log" && git -C ${JSON.stringify(repoDir)} push`);
  return { ...result, saved, skipped, count: out.count };
}
