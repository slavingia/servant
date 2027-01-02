import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { moveDocuments } from "./moved-documents.mjs";
import { createProjectFiles, createProjectStore, MAX_PROJECT_FILES } from "./projects.mjs";

test("a project's shared documents become its files once; private ones, and those outside a project, stay where they are", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "moved-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(path.join(dir, "messages.db")), projects = createProjectStore(path.join(dir, "projects.json")), files = createProjectFiles(path.join(dir, "files"));
  const run = () => moveDocuments({ db, projects, files });
  assert.equal(run(), 0, "a server that never had Documents");
  const full = Array.from({ length: MAX_PROJECT_FILES }, (_, i) => ({ id: `fil_${i}`, name: i ? `${i}.txt` : "Architecture.md", size: 1, addedAt: 1 }));
  fs.writeFileSync(projects.file, JSON.stringify({ projects: [{ id: "example-app", name: "Example app", files: full }] }));
  db.exec("CREATE TABLE wiki_pages (id TEXT, title TEXT, body TEXT, position INTEGER, created_at INTEGER, project_id TEXT, private INTEGER)");
  const page = db.prepare("INSERT INTO wiki_pages VALUES (?,?,?,?,1,?,?)");
  for (const row of [["a", "Architecture", "One server.", 1, "example-app", 0], ["b", "Security / keys", "Pin keys.", 2, "example-app", 0], ["c", "My plan", "Mine only.", 3, "example-app", 1],
    ["d", "Handbook", "For everyone.", 4, null, 0], ["e", "Empty", " ", 5, "example-app", 0], ["f", "Lost", "No project.", 6, "gone", 0]]) page.run(...row);
  assert.equal(run(), 2, "even when the project already holds as many files as people may add");
  const added = projects.byId("example-app").files.slice(MAX_PROJECT_FILES);
  assert.deepEqual(added.map(file => file.name), ["Architecture 2.md", "Security _ keys.md"]);
  assert.equal(files.read("example-app", added[0]).toString(), "# Architecture\n\nOne server.\n");
  assert.equal(run(), 0, "once");
  assert.equal(projects.byId("example-app").files.length, MAX_PROJECT_FILES + 2);
  assert.equal(db.prepare("SELECT count(*) AS n FROM wiki_pages").get().n, 6, "nothing is taken out of the database");
});
