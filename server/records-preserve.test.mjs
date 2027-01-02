import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createTeam } from "./team.mjs";
import { createChatMediaStore } from "./chat-media.mjs";
import { ensureRecordsSchema, preserve, recordsPreservationEnabled, verifyChain } from "./records-preserve.mjs";

const people = { ann: { id: "ann", name: "Ann", role: "owner" }, bo: { id: "bo", name: "Bo", role: "member" }, cy: { id: "cy", name: "Cy", role: "member" } };

function setup(t, { keeping = true } = {}) {
  const m = createTeam({ file: ":memory:", users: () => people, agentName: () => "Agent", recordsPreservation: () => keeping });
  t.after(() => m.close());
  return { m };
}
const archive = (m, where = "1=1", ...args) => m.db.prepare(`SELECT * FROM records_archive WHERE ${where} ORDER BY id`).all(...args);

test("it is off unless config turns it on, and then the schema does not even exist", () => {
  assert.equal(recordsPreservationEnabled(undefined), false);
  assert.equal(recordsPreservationEnabled({ enabled: "yes" }), false);
  assert.equal(recordsPreservationEnabled({ enabled: true }), true);
  const t = { after() {} };
  const { m } = setup(t, { keeping: false });
  assert.equal(m.keepAll([[{ event: "agent_chat_message", conversation_id: "chat1", text: "hello" }, []]]), null);
  assert.equal(m.db.prepare("SELECT name FROM sqlite_master WHERE name = 'records_archive'").get(), undefined, "a server that never turns it on is unchanged");
});

test("preserved records cannot be edited or erased, even by SQL", t => {
  const { m } = setup(t);
  ensureRecordsSchema(m.db);
  preserve(m.db, { event: "message_deleted", conversation_id: "c1", text: "original", author_id: "bo" });
  assert.throws(() => m.db.exec("UPDATE records_archive SET text = 'changed'"), /append-only/);
  assert.throws(() => m.db.exec("DELETE FROM records_archive"), /append-only/);
});

test("the hash chain notices an altered, removed or reordered entry, and an altered attachment", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "servant-records-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(path.join(dir, "a.db"));
  ensureRecordsSchema(db);
  for (let i = 1; i <= 4; i++) preserve(db, { event: "message_deleted", conversation_id: "c", text: `message ${i}`, author_id: "bo" }, i === 2 ? [{ name: "f.txt", mime: "text/plain", data: Buffer.from("file") }] : [], 1000 + i);
  assert.deepEqual(verifyChain(db), { ok: true, checked: 4, brokenAt: null });
  db.exec("DROP TRIGGER records_archive_no_update");
  db.exec("UPDATE records_archive SET text = 'forged' WHERE id = 3");
  const v = verifyChain(db);
  assert.equal(v.ok, false);
  assert.equal(v.brokenAt, 3, "pinpoints the first altered entry");
  db.exec("UPDATE records_archive SET text = 'message 3' WHERE id = 3");
  assert.equal(verifyChain(db).ok, true, "restoring the original makes it verify again");
  db.exec("DROP TRIGGER records_archive_files_no_update");
  db.exec("UPDATE records_archive_files SET data = x'00'");
  assert.equal(verifyChain(db).ok, false, "a changed attachment is noticed");
  db.close();
});

test("an agent chat's messages are Servant's own record: sending more never removes one, and only deleting the chat does", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "servant-records-media-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createChatMediaStore(path.join(dir, "m.db"));
  t.after(() => store.close());
  store.accept("chat1", "user", "first", [], "turn_1");
  store.accept("chat1", "assistant", "answer", [], "turn_1");
  store.accept("chat1", "user", "second", [], "turn_2");
  // The agent keeps its own copy of the conversation, and losing that copy takes nothing from this one.
  assert.deepEqual(store.history("chat1").map(m => m.text), ["first", "answer", "second"]);
  assert.deepEqual(store.preservable("chat1").map(m => m.text), ["first", "answer", "second"], "everything is there to archive before a delete");
  store.deleteChat("chat1");
  assert.deepEqual(store.history("chat1"), []);
});

// What the documentation promises must be true of the code. These read the destructive statements the audit found and check that each
// one is either preceded by a preservation hook or gated on the switch, so a future edit cannot quietly add a new unguarded delete.
test("every destructive path the records audit found is guarded by the preservation switch", () => {
  const read = f => fs.readFileSync(new URL(f, import.meta.url), "utf8");
  const check = (src, anchor, guard, why) => { const i = src.indexOf(anchor); assert.ok(i > 0, `${why}: anchor found`); assert.ok(src.slice(Math.max(0, i - 400), i).includes(guard), `${why}: ${guard} comes before ${anchor}`); };
  // Channels and direct messages were removed from Servant, and what was said in them stays where it is: no code touches it.
  for (const file of fs.readdirSync(new URL(".", import.meta.url)).filter(f => f.endsWith(".mjs") && !f.endsWith(".test.mjs")))
    assert.doesNotMatch(read(`./${file}`), /(DELETE FROM|UPDATE|DROP TABLE( IF EXISTS)?) (conversations|messages|members|attachments|reactions|message_reads)\b/, `${file} leaves old conversations alone`);
  const server = read("./server.mjs");
  check(server, 'mutateAuthenticated(req, (state, current) => { requireChat(state, current.user.id, chat.id).deletedAt = now(); });', "preserveAgentChat(", "agent chat delete");
  // An agent chat's messages are removed in one place only, when the chat is deleted, and that follows the archive step.
  const media = read("./chat-media.mjs");
  assert.deepEqual([...media.matchAll(/DELETE FROM chat_messages[^"]*/g)].map(m => m[0]), ["DELETE FROM chat_messages WHERE chat_id=?"], "the only removal of agent chat messages is the whole chat");
  assert.doesNotMatch(media, /UPDATE chat_messages SET (text|content)/, "nothing rewrites what was said in an agent chat");
  assert.equal([...server.matchAll(/chatMediaStore\(\)\.deleteChat\(/g)].length, 1, "exactly one place deletes an agent chat's messages");
  const removal = server.indexOf("chatMediaStore().deleteChat(");
  assert.ok(server.slice(removal - 1200, removal).includes("preserveAgentChat("), "the chat is archived before its messages are removed");
  assert.match(read("./projects.mjs"), /if \(keep\(\)\) return void quarantine/, "project file removal is gated");
  assert.match(read("./documents.mjs"), /if \(keep\(\) && fs\.existsSync\(from\)\)/, "chat documents are set aside");
  assert.match(read("./prototypes.mjs"), /if \(keep && fs\.existsSync\(from\)\)/, "prototypes are set aside");
});

test("keepAll is all-or-nothing: a failure part-way saves nothing, so a retry cannot archive the same content twice", t => {
  const { m } = setup(t);
  const entries = [1, 2, 3, 4].map(i => [{ event: "agent_chat_message", conversation_id: "chat1", text: `message ${i}` }, []]);
  m.keepAll(entries);
  assert.equal(archive(m, "conversation_id = 'chat1'").length, 4, "all four saved");
  // Now make the third entry fail: nothing from this batch may remain.
  m.db.exec("CREATE TEMP TRIGGER fail_third BEFORE INSERT ON records_archive WHEN NEW.text = 'boom' BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  const bad = [[{ event: "x", conversation_id: "chat2", text: "ok 1" }, []], [{ event: "x", conversation_id: "chat2", text: "ok 2" }, []], [{ event: "x", conversation_id: "chat2", text: "boom" }, []]];
  assert.throws(() => m.keepAll(bad), /disk full/);
  assert.equal(archive(m, "conversation_id = 'chat2'").length, 0, "the two that succeeded were rolled back with it");
  m.db.exec("DROP TRIGGER fail_third");
  m.keepAll(bad.slice(0, 2));
  assert.equal(archive(m, "conversation_id = 'chat2'").length, 2, "a retry saves it exactly once");
});
