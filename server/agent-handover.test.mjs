import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHandover, dropHandover } from "./agent-handover.mjs";
import { fakeAsPerson } from "./run-as-fixture.mjs";
import { agentInput } from "./media.mjs";

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "servant-handover-")), data = path.join(dir, "data"), said = [];
  fs.mkdirSync(data); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = (name, bytes) => { const at = path.join(data, name); fs.writeFileSync(at, bytes); return at; };
  return { dir, file, said, log: { error: (...words) => said.push(words.join(" ")) } };
}

test("where the agent is the server's own user, it is told Servant's path and nothing is copied", async t => {
  const { file } = setup(t), plan = file("plan.pdf", "%PDF"), given = createHandover({ person: "pat", chatId: "cht_1" });
  assert.equal(given.at(plan), plan); await given.ready();
});

test("a person's own agent is given copies in that person's folder, made as them", async t => {
  const { dir, file, log, said } = setup(t), { people, ran } = fakeAsPerson(t, dir);
  const bytes = Buffer.alloc(300_000, 7), plan = file("The 'plan' $(id) -v2.pdf", bytes), other = file("empty.txt", "");
  const given = createHandover({ person: "pat", chatId: "cht_1", log });
  const input = agentInput("Read this", [{ name: "plan.pdf", mime: "application/pdf", size: bytes.length, file: plan }], { full: true, at: given.at });
  const to = given.at(plan), empty = given.at(other);
  assert.ok(to.startsWith(path.join(people, "pat", "files", "cht_1") + path.sep)); assert.ok(input.text.includes(to)); assert.ok(!input.text.includes(plan), "Servant's own path is not told");
  await given.ready();
  assert.deepEqual(said, []); assert.ok(fs.readFileSync(to).equals(bytes)); assert.equal(fs.readFileSync(empty, "utf8"), "");
  assert.ok(ran().length && ran().every(line => line.startsWith("pat ")));
  // The same file in a later reply is not copied again.
  const before = ran().length, again = createHandover({ person: "pat", chatId: "cht_1", log });
  assert.equal(again.at(plan), to); await again.ready(); assert.equal(ran().length, before);
});

test("a file that is gone is said and does not stop the reply; a strange chat or person is refused", async t => {
  const { dir, file, log, said } = setup(t); fakeAsPerson(t, dir);
  const gone = file("gone.txt", "x"), kept = file("kept.txt", "here"), given = createHandover({ person: "pat", chatId: "cht_1", log });
  given.at(gone); const to = given.at(kept); fs.rmSync(gone);
  await given.ready();
  assert.equal(said.length, 1); assert.equal(fs.readFileSync(to, "utf8"), "here");
  assert.throws(() => createHandover({ person: "pat", chatId: "../jo" }).at(kept)); assert.throws(() => createHandover({ person: "../jo", chatId: "cht_1" }).at(kept));
});

test("deleting a chat removes the copies made for it, for everyone, and no others", async t => {
  const { dir, file, log, said } = setup(t); fakeAsPerson(t, dir);
  const plan = file("plan.pdf", "%PDF"), at = {};
  for (const [person, chatId] of [["pat", "cht_1"], ["jo", "cht_1"], ["pat", "cht_2"]]) { const given = createHandover({ person, chatId, log }); at[person + chatId] = given.at(plan); await given.ready(); }
  await dropHandover(["pat", "jo", "ana"], "cht_1", log);
  assert.deepEqual(said, []); assert.deepEqual(Object.values(at).map(p => fs.existsSync(p)), [false, false, true]);
});

test("with one agent for the team, its copies are in the team's folder, and deleting the chat removes them", async t => {
  const { dir, file, log, said } = setup(t), { people } = fakeAsPerson(t, dir, { agent: "team" }), plan = file("plan.pdf", "%PDF");
  const given = createHandover({ person: "pat", chatId: "cht_1", log }), to = given.at(plan); await given.ready();
  assert.ok(to.startsWith(path.join(people, "team", "files", "cht_1") + path.sep)); assert.ok(fs.existsSync(to));
  const old = createHandover({ person: "jo", chatId: "cht_1", workdir: path.join(people, "pat", "wt", "live-1"), log }), at = old.at(plan); await old.ready();
  assert.ok(at.startsWith(path.join(people, "pat", "files")), "a prototype that is still Pat's gets its copy where Pat's agent can read it");
  await dropHandover(["pat", "jo"], "cht_1", log);
  assert.deepEqual([fs.existsSync(to), fs.existsSync(at), said], [false, false, []]);
});
