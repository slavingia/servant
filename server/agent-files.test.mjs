import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agentDocuments, namedPath } from "./agent-files.mjs";
import { createDocumentStore } from "./documents.mjs";

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "servant-agent-files-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createDocumentStore(path.join(dir, "store"));
  return { dir, store, adopt: source => store.adopt({ chatId: "chat_1", source }) };
}

test("a document the agent names on a MEDIA line goes with the reply as a file, even with spaces in its name", t => {
  const { dir, store, adopt } = setup(t);
  const plan = path.join(dir, "Service recovery pilot plan (draft).docx");
  fs.writeFileSync(plan, "word bytes");
  const out = agentDocuments(`Here's the plan.\n\nMEDIA: ${plan}\n\nIt's also on your Desktop.`, { adopt });
  assert.equal(out.text, "Here's the plan.\n\nIt's also on your Desktop.");
  assert.equal(out.attachments.length, 1);
  const [file] = out.attachments;
  assert.equal(file.name, "Service recovery pilot plan (draft).docx");
  assert.equal(file.mime, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal(file.size, 10);
  assert.ok(store.owns(file.file));
  assert.equal(fs.readFileSync(file.file, "utf8"), "word bytes");
  // A copy: the agent changing its file later changes nothing that was sent.
  fs.writeFileSync(plan, "edited");
  assert.equal(fs.readFileSync(file.file, "utf8"), "word bytes");
});

test("quotes, ~ and file:// are read; the same file twice is sent once", t => {
  const { dir, adopt } = setup(t);
  fs.writeFileSync(path.join(dir, "a b.pdf"), "%PDF");
  const out = agentDocuments(`MEDIA: \`${dir}/a b.pdf\`\nMEDIA: file://${encodeURI(dir)}/a%20b.pdf`, { adopt });
  assert.equal(out.attachments.length, 1);
  assert.equal(out.text, "");
  assert.equal(namedPath("~/x.pdf", "/Users/me"), "/Users/me/x.pdf");
  assert.equal(namedPath("notes/x.pdf"), "");
});

test("pictures, missing files, hidden files, credential folders and unknown kinds are left as written", t => {
  const { dir, adopt } = setup(t);
  fs.mkdirSync(path.join(dir, ".ssh"));
  fs.writeFileSync(path.join(dir, ".ssh", "keys.txt"), "secret");
  fs.writeFileSync(path.join(dir, ".hidden.txt"), "x");
  fs.writeFileSync(path.join(dir, "shot.png"), "x");
  fs.writeFileSync(path.join(dir, "tool.bin"), "x");
  fs.writeFileSync(path.join(dir, "empty.pdf"), "");
  for (const name of [".ssh/keys.txt", ".hidden.txt", "shot.png", "tool.bin", "missing.pdf", "empty.pdf"]) {
    const text = `MEDIA: ${dir}/${name}`;
    assert.deepEqual(agentDocuments(text, { adopt }), { text, attachments: [] }, name);
  }
  assert.deepEqual(agentDocuments("no files", { adopt }), { text: "no files", attachments: [] });
});
