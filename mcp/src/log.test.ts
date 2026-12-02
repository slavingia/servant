// Writing the log's files into a repository: a second run changes nothing, only the log's own files are touched,
// and the Jira keys the enterprise agent recorded are saved back to Servant.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { jiraKeysFromState, logSync, writeLogFiles } from "./log.ts";

const repo = () => fs.mkdtempSync(path.join(os.tmpdir(), "servant-log-sync-"));
const files = [
  { path: "servant-log/README.md", content: "# Servant log\n" },
  { path: "servant-log/entries/0001.md", content: "---\nservant: 1\n---\n\n# EA-1: Launch the form\n" },
  { path: "servant-log/work/2027-01-15.md", content: "---\ndate: 2027-01-15\n---\n" },
];
const account = { server: "http://example.invalid" } as never;

test("files are written once: a second run with the same log changes nothing", () => {
  const dir = repo();
  assert.deepEqual(writeLogFiles(dir, files), { written: files.map(f => f.path), unchanged: 0, removed: [] });
  const stamp = fs.statSync(path.join(dir, files[1]!.path)).mtimeMs;
  assert.deepEqual(writeLogFiles(dir, files), { written: [], unchanged: 3, removed: [] });
  assert.equal(fs.statSync(path.join(dir, files[1]!.path)).mtimeMs, stamp, "an unchanged file is not rewritten");
  const changed = files.map(f => f.path.endsWith("0001.md") ? { ...f, content: f.content + "\nMore.\n" } : f);
  assert.deepEqual(writeLogFiles(dir, changed).written, ["servant-log/entries/0001.md"]);
});

test("only the log's own Markdown files are written or pruned; jira.json and everything else is left alone", () => {
  const dir = repo();
  writeLogFiles(dir, files);
  fs.writeFileSync(path.join(dir, "servant-log/jira.json"), '{"issues":{}}');
  fs.writeFileSync(path.join(dir, "servant-log/entries/0009.md"), "gone from the log");
  fs.writeFileSync(path.join(dir, "servant-log/entries/notes.txt"), "someone's own file");
  fs.writeFileSync(path.join(dir, "README.md"), "the repository's own");
  assert.deepEqual(writeLogFiles(dir, files).removed, [], "nothing is removed unless asked");
  assert.deepEqual(writeLogFiles(dir, files, { prune: true }).removed, ["servant-log/entries/0009.md"]);
  assert.deepEqual(fs.readdirSync(path.join(dir, "servant-log/entries")).sort(), ["0001.md", "notes.txt"]);
  assert.ok(fs.existsSync(path.join(dir, "servant-log/jira.json")) && fs.existsSync(path.join(dir, "README.md")));
  for (const bad of ["../outside.md", "servant-log/../x.md", "servant-log/jira.json", "servant-log/entries/../../x.md", "/etc/passwd", "servant-log/entries/a/b.md", ".git/config"]) {
    assert.throws(() => writeLogFiles(dir, [{ path: bad, content: "x" }]), /does not write/, bad);
  }
});

test("the Jira agent's file gives each entry's key by its number", () => {
  assert.deepEqual([...jiraKeysFromState('{"issues":{"1":"APP-7","2":" app-8 ","x":"APP-9","3":"not a key","4":12},"worklogs":{"ev_1":"10023"}}')], [[1, "APP-7"], [2, "APP-8"]]);
  assert.deepEqual([...jiraKeysFromState("{}")], []);
  assert.throws(() => jiraKeysFromState("{oops"), /jira\.json is not valid JSON/);
});

test("a sync saves the recorded Jira keys to Servant first, then writes files that carry them", async () => {
  const dir = repo();
  fs.mkdirSync(path.join(dir, "servant-log"));
  fs.writeFileSync(path.join(dir, "servant-log/jira.json"), '{"issues":{"1":"APP-7","2":"APP-8","3":"APP-9"}}');
  const calls: string[] = [];
  let keyed = false;
  const request = async (_a: unknown, method: string, route: string, body?: unknown) => {
    calls.push(`${method} ${route}${body ? ` ${JSON.stringify(body)}` : ""}`);
    if (method === "PATCH") { keyed = true; return {}; }
    return { count: 3, files: files.map(f => f.path.endsWith("0001.md") && keyed ? { ...f, content: f.content.replace("---\n\n", 'jira: "APP-7"\n---\n\n') } : f),
      entries: [{ id: "todo_a", number: 1, key: "EA-1", jiraKey: keyed ? "APP-7" : null, canEdit: true }, { id: "todo_b", number: 2, key: "EA-2", jiraKey: "APP-8", canEdit: true }, { id: "todo_c", number: 3, key: "EA-3", jiraKey: null, canEdit: false }] };
  };
  const lines: string[] = [];
  const first = await logSync(account, dir, "example-app", { request: request as never, log: line => lines.push(line) });
  assert.deepEqual(calls, ["GET /v1/log/files?project=example-app", 'PATCH /v1/log/todo_a {"jiraKey":"APP-7"}', "GET /v1/log/files?project=example-app"]);
  assert.deepEqual([first.saved, first.skipped, first.written.length], [1, 1, 3]);
  assert.match(fs.readFileSync(path.join(dir, "servant-log/entries/0001.md"), "utf8"), /jira: "APP-7"/);
  assert.match(lines[0]!, /Recorded 1 Jira key from servant-log\/jira\.json; 1 entries are not yours to change\./);
  assert.match(lines[1]!, /3 log entries: wrote 3 files, 0 unchanged, in /);
  assert.match(lines[2]!, /^Commit and push them: git -C /);
  lines.length = 0;
  const second = await logSync(account, dir, "example-app", { request: request as never, log: line => lines.push(line) });
  assert.deepEqual([second.saved, second.written.length, second.unchanged], [0, 0, 3], "running it again changes nothing");
  assert.ok(!lines.some(line => line.startsWith("Commit")), "and asks for no commit");
  await assert.rejects(logSync(account, path.join(dir, "nowhere"), undefined, { request: request as never }), /is not a folder/);
  await assert.rejects(logSync(account, dir, "../x", { request: request as never }), /not a project id/);
});
