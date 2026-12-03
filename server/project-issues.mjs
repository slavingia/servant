// A project's issues for the app's Issues board, read from its GitHub repo: one Markdown file per open issue in
// the repo's issues/ folder, named <number>-<short-title>.md, starting with a block of fields between --- lines
// (number, title, blocker, author, assignees, labels, milestone, ...). Read with the server's own gh login in one
// GraphQL call, held in memory for a short while so a board that re-reads every few seconds doesn't spend the API
// limit, and served stale (marked as such) when GitHub can't be reached. Moving an issue to another release
// rewrites only the file's milestone line, committed to the default branch through the contents API.
import { execFile } from "node:child_process";

export const ISSUES_DIR = "issues";
const FRESH_MS = 30 * 1000;
const MAX_FILE = 200_000;

/** gh, with an optional stdin. Resolves to the parsed JSON response. */
function gh(args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile("gh", args, { timeout: 20000, maxBuffer: 32 * 1024 * 1024 }, (error, stdout) => {
      if (error) return reject(error);
      try { resolve(stdout.trim() ? JSON.parse(stdout) : null); } catch (e) { reject(e); }
    });
    child.stdin.end(input ?? "");
  });
}

const QUERY = `query($owner:String!,$name:String!,$expr:String!){repository(owner:$owner,name:$name){defaultBranchRef{name} object(expression:$expr){... on Tree{entries{name oid object{... on Blob{text byteSize}}}}}}}`;

/** The issues folder's files on the default branch: [{ name, sha, text }], and the branch name. */
export async function fetchIssueFiles(repo, { run = gh } = {}) {
  const [owner, name] = repo.split("/");
  const r = await run(["api", "graphql", "-f", `query=${QUERY}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-f", `expr=HEAD:${ISSUES_DIR}`]);
  const repository = r?.data?.repository;
  if (!repository) throw new Error("No such repository");
  const entries = repository.object?.entries || [];
  return { branch: repository.defaultBranchRef?.name || "main",
    files: entries.filter(e => /^\d+-.*\.md$/.test(e.name) && typeof e.object?.text === "string").map(e => ({ name: e.name, sha: e.oid, text: e.object.text.slice(0, MAX_FILE) })) };
}

// A field's value: JSON when it parses (strings, arrays), else the words as written.
const fieldValue = raw => { const v = raw.trim(); try { return JSON.parse(v); } catch { return v; } };
const str = v => typeof v === "string" ? v : v == null ? "" : String(v);
const list = v => Array.isArray(v) ? v.map(str).filter(Boolean) : str(v) ? [str(v)] : [];

/** The field block at the top of an issue file, or null when it has none. */
export function parseFields(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!m) return null;
  const fields = {};
  for (const line of m[1].split(/\r?\n/)) {
    const f = /^([A-Za-z][\w-]*):(.*)$/.exec(line);
    if (f) fields[f[1]] = fieldValue(f[2]);
  }
  return fields;
}

/** One issue file as a board card. */
export function issueFromFile(file, repo, branch) {
  const fields = parseFields(file.text) || {};
  const number = Number(fields.number) || Number(file.name.split("-")[0]);
  return {
    number, file: file.name, title: str(fields.title) || file.name.replace(/^\d+-|\.md$/g, "").replace(/-/g, " "),
    milestone: str(fields.milestone).trim(), blocker: str(fields.blocker).trim(),
    labels: list(fields.labels).slice(0, 8), assignees: list(fields.assignees).slice(0, 6), author: str(fields.author),
    jira: str(fields.jira), updated: str(fields.updated).slice(0, 10),
    url: `https://github.com/${repo}/blob/${encodeURIComponent(branch)}/${ISSUES_DIR}/${encodeURIComponent(file.name)}`,
  };
}

/** The file with its milestone field set to `milestone` ("" for none); a missing field is added at the end of the block. */
export function withMilestone(text, milestone) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) throw new Error("This issue file has no field block");
  const line = `milestone: ${JSON.stringify(milestone)}`;
  const block = /^milestone:.*$/m.test(m[1]) ? m[1].replace(/^milestone:.*$/m, line) : `${m[1]}\n${line}`;
  return text.slice(0, m.index) + `---\n${block}\n---` + text.slice(m.index + m[0].length);
}

export function createIssueBoard({ fetcher = fetchIssueFiles, run = gh, now = Date.now } = {}) {
  const cache = new Map();
  const inflight = new Map();
  const refresh = repo => {
    if (!inflight.has(repo)) inflight.set(repo, fetcher(repo).then(r => {
      const entry = { repo, ...r, fetchedAt: now() };
      cache.set(repo, entry);
      return entry;
    }).finally(() => inflight.delete(repo)));
    return inflight.get(repo);
  };
  const view = (entry, stale) => ({ repo: entry.repo, branch: entry.branch, folder: ISSUES_DIR,
    issues: entry.files.map(f => issueFromFile(f, entry.repo, entry.branch)).sort((a, b) => a.number - b.number), fetchedAt: entry.fetchedAt, stale });
  const current = async repo => {
    const cached = cache.get(repo);
    if (cached && now() - cached.fetchedAt <= FRESH_MS) return cached;
    try { return await refresh(repo); } catch (e) { if (cached) return { ...cached, stale: true }; throw e; }
  };
  return {
    /** The board for owner/name: fresh from memory, else a fetch; the old copy, marked stale, when GitHub fails. */
    async read(repo) { const entry = await current(repo); return view(entry, !!entry.stale); },
    /** Set issue `number`'s milestone ("" for none), committed as `message`. Returns the issue as it now reads. */
    async move(repo, number, milestone, message) {
      let entry = await refresh(repo).catch(() => cache.get(repo));
      const file = entry?.files.find(f => issueFromFile(f, repo, entry.branch).number === number);
      if (!file) throw Object.assign(new Error("No such issue"), { status: 404 });
      const text = withMilestone(file.text, milestone);
      if (text === file.text) return issueFromFile(file, repo, entry.branch);
      const body = { message, content: Buffer.from(text).toString("base64"), sha: file.sha, branch: entry.branch };
      const r = await run(["api", "-X", "PUT", `repos/${repo}/contents/${ISSUES_DIR}/${encodeURIComponent(file.name)}`, "--input", "-"], JSON.stringify(body));
      const next = { ...file, text, sha: r?.content?.sha || file.sha };
      entry = cache.get(repo) || entry;
      cache.set(repo, { ...entry, files: entry.files.map(f => f.name === file.name ? next : f) });
      return issueFromFile(next, repo, entry.branch);
    },
  };
}
