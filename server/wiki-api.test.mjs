// The wiki through the real encrypted API and a disposable SQLite file; no agent or live services.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { testFetch } from "./encrypted-test-client.mjs";
import { FAKE_MOTE, fakeMote } from "./fake-mote-control.mjs";
import { TERMS_VERSION, TERMS_ITEMS } from "./terms.mjs";
import { ensureRecordsSchema, listPreserved } from "./records-preserve.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "servant-wiki-api-"));
process.env.SERVANT_DATA_DIR = dir;
process.env.SERVANT_PORT = "0";
process.env.SERVANT_HOST = "127.0.0.1";
let mod, server, base, owner, member, other;
// No agent until a test installs the stand-in: a command that is not there, whatever this machine has.
const NO_AGENT = { command: path.join(dir, "no-mote-here") };
const config = { port: 0, name: "Test server", discovery: "off", agent: NO_AGENT };
const saveConfig = () => fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify(config));
async function api(method, route, person, body) {
  const response = await testFetch(dir, base + route, { method,
    headers: { "Content-Type": "application/json", ...(person ? { Authorization: `Bearer ${person.token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}
async function pair(role, name) {
  const result = await api("POST", "/v1/pair", null, { terms: { version: TERMS_VERSION, items: TERMS_ITEMS }, code: mod.createInvite({ name, role }), device: "Test browser" });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return result.body;
}
before(async () => {
  saveConfig();
  mod = await import("./server.mjs");
  server = await mod.startServer();
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await pair("owner", "Pat Tester");
  member = await pair("member", "Jo Park");
  other = await pair("member", "Ana Ruiz");
});
after(async () => { await server?.shutdown(); fs.rmSync(dir, { recursive: true, force: true }); });

test("members build a tree of pages, edit each other's, and only the maker or an owner deletes", async () => {
  assert.equal((await api("GET", "/v1/wiki")).status, 401, "signed-in people only");
  const empty = await api("GET", "/v1/wiki", member);
  assert.deepEqual([empty.status, empty.body.pages, empty.body.limits.depth], [200, [], 6]);
  const guide = await api("POST", "/v1/wiki", member, { title: "Team guide", body: "# Welcome\n\nStart here." });
  assert.equal(guide.status, 201, JSON.stringify(guide.body));
  const child = await api("POST", "/v1/wiki", other, { title: "Onboarding", parentId: guide.body.page.id });
  assert.equal(child.body.page.parentId, guide.body.page.id);
  const listed = (await api("GET", "/v1/wiki", other)).body.pages;
  assert.deepEqual(listed.map(page => [page.title, page.updatedByName, page.canDelete, "body" in page]), [["Team guide", "Jo Park", false, false], ["Onboarding", "Ana Ruiz", true, false]]);

  const edited = await api("PATCH", `/v1/wiki/${guide.body.page.id}`, other, { body: "Start **here**.", version: 1 });
  assert.deepEqual([edited.status, edited.body.page.body, edited.body.page.updatedByName, edited.body.page.version], [200, "Start **here**.", "Ana Ruiz", 2]);
  // An edit from the old copy is refused and handed the newer page.
  const stale = await api("PATCH", `/v1/wiki/${guide.body.page.id}`, member, { body: "Mine", version: 1 });
  assert.deepEqual([stale.status, stale.body.error.code, stale.body.error.page.body], [409, "stale", "Start **here**."]);
  assert.match(stale.body.error.message, /^Ana Ruiz changed this page while you were editing/);
  assert.equal((await api("GET", `/v1/wiki/${guide.body.page.id}`, member)).body.page.body, "Start **here**.");

  assert.equal((await api("DELETE", `/v1/wiki/${guide.body.page.id}`, other)).status, 403);
  assert.equal((await api("DELETE", `/v1/wiki/${guide.body.page.id}`, member)).status, 409, "it has a subpage");
  assert.equal((await api("DELETE", `/v1/wiki/${child.body.page.id}`, owner)).status, 200);
  assert.equal((await api("DELETE", `/v1/wiki/${guide.body.page.id}`, member)).status, 200);
  assert.equal((await api("GET", `/v1/wiki/${guide.body.page.id}`, member)).status, 404);
  assert.equal((await api("POST", "/v1/wiki", member, { title: "" })).status, 400);
  assert.equal((await api("PUT", "/v1/wiki", member, { title: "A" })).status, 404);
});

test("a page as long as the limit allows saves; a longer one is refused", async () => {
  const limit = (await api("GET", "/v1/wiki", member)).body.limits.body;
  const long = await api("POST", "/v1/wiki", member, { title: "Long", body: "é".repeat(limit) });
  assert.equal(long.status, 201, JSON.stringify(long.body).slice(0, 200));
  assert.equal((await api("PATCH", `/v1/wiki/${long.body.page.id}`, member, { body: "x".repeat(limit + 1) })).status, 413);
  assert.equal((await api("DELETE", `/v1/wiki/${long.body.page.id}`, member)).status, 200);
});

test("HTTP page changes fail closed when records cannot be archived", async () => {
  config.recordsPreservation = { enabled: true }; saveConfig();
  const made = (await api("POST", "/v1/wiki", other, { title: "Policy", body: "Keep this." })).body.page;
  const route = `/v1/wiki/${made.id}`;
  const db = new DatabaseSync(path.join(dir, "messages.db"));
  try {
    ensureRecordsSchema(db);
    db.exec("CREATE TRIGGER wiki_http_archive_fail BEFORE INSERT ON records_archive BEGIN SELECT RAISE(ABORT,'archive unavailable'); END;");
    const refused = await api("PATCH", route, member, { body: "Lost" });
    assert.deepEqual([refused.status, refused.body.error.code], [503, "records_preservation_failed"]);
    assert.equal((await api("DELETE", route, owner)).status, 503);
    assert.equal((await api("GET", route, member)).body.page.body, "Keep this.");
    db.exec("DROP TRIGGER wiki_http_archive_fail");
    assert.equal((await api("PATCH", route, member, { body: "Changed." })).status, 200);
    assert.equal((await api("DELETE", route, owner)).status, 200);
    assert.deepEqual(listPreserved(db).filter(record => record.event.startsWith("wiki_")).map(record => [record.event, record.text]),
      [["wiki_page_edited", "# Policy\n\nKeep this."], ["wiki_page_deleted", "# Policy\n\nChanged."]]);
  } finally { db.close(); delete config.recordsPreservation; saveConfig(); }
});

test("a page is changed by asking the agent: the draft comes back unsaved, and saving it is an ordinary edit", async () => {
  const asked = [];
  globalThis.__servantWikiAsk = async (messages, user) => { asked.push({ by: user.name, text: messages[1].content }); return { content: "Title: Travel\n\n# Trains\n\nBook early.", usage: { input_tokens: 40, output_tokens: 12, total_tokens: 52 } }; };
  try {
    const page = (await api("POST", "/v1/wiki", owner, { title: "Untitled" })).body.page;
    const drafted = await api("POST", `/v1/wiki/${page.id}/draft`, owner, { instruction: "Write a page about booking trains" });
    assert.deepEqual([drafted.status, drafted.body], [200, { draft: { title: "Travel", body: "# Trains\n\nBook early." }, version: 1 }]);
    assert.deepEqual(asked.map(item => item.by), ["Pat Tester"]);
    assert.match(asked[0].text, /Write a page about booking trains$/);
    const still = (await api("GET", `/v1/wiki/${page.id}`, owner)).body.page;
    assert.deepEqual([still.title, still.body, still.version], ["Untitled", "", 1], "a draft saves nothing");
    // Carrying on from the unsaved draft.
    assert.equal((await api("POST", `/v1/wiki/${page.id}/draft`, owner, { instruction: "Shorter", draft: drafted.body.draft })).status, 200);
    assert.match(asked[1].text, /^The page now:\n\nTitle: Travel\n\n# Trains/);
    const saved = await api("PATCH", `/v1/wiki/${page.id}`, owner, { ...drafted.body.draft, version: drafted.body.version });
    assert.deepEqual([saved.status, saved.body.page.title, saved.body.page.body], [200, "Travel", "# Trains\n\nBook early."]);

    assert.equal((await api("POST", `/v1/wiki/${page.id}/draft`, owner, { instruction: "" })).status, 400);
    assert.equal((await api("POST", "/v1/wiki/wiki_missingmissing00/draft", owner, { instruction: "x" })).status, 404);
    assert.equal((await api("POST", `/v1/wiki/${page.id}/draft`, null, { instruction: "x" })).status, 401);
    // Someone with no agent access cannot spend the agent's tokens this way.
    const refused = await api("POST", `/v1/wiki/${page.id}/draft`, member, { instruction: "x" });
    assert.deepEqual([refused.status, refused.body.error.code], [429, "usage_limit"]);
    assert.equal(asked.length, 2);
    // The agent failing leaves the page alone and says so.
    globalThis.__servantWikiAsk = async () => ({ content: "   " });
    const empty = await api("POST", `/v1/wiki/${page.id}/draft`, owner, { instruction: "x" });
    assert.deepEqual([empty.status, empty.body.error.code], [502, "agent_empty"]);
    assert.equal((await api("DELETE", `/v1/wiki/${page.id}`, owner)).status, 200);
  } finally { delete globalThis.__servantWikiAsk; }
});

// The request goes to the asker's own Agent on this server, the way an agent chat does: one turn, in a conversation of its own.
test("asking for a change runs a turn on the asker's own agent and counts its tokens", async () => {
  const agent = fakeMote(dir, { script: `export default () => ({ text: "Title: Travel\\n\\nBook early.", usage: { in: 300, out: 20, read: 0, write: 0 } });\n` });
  Object.assign(process.env, agent.env); delete process.env.SERVANT_MOTE;
  config.agent = { command: FAKE_MOTE, home: path.join(dir, "agent", "home"), cwd: dir }; saveConfig();
  try {
    const page = (await api("POST", "/v1/wiki", owner, { title: "Travel", body: "Book through the example app." })).body.page;
    const before = (await api("GET", "/v1/leaderboard", owner)).body;
    const drafted = await api("POST", `/v1/wiki/${page.id}/draft`, owner, { instruction: "Make this shorter" });
    assert.deepEqual([drafted.status, drafted.body.draft], [200, { title: "Travel", body: "Book early." }], JSON.stringify(drafted.body));
    const [turn, ...rest] = agent.sent();
    assert.equal(rest.length, 0, "one turn");
    assert.equal(turn.home, path.join(dir, "agent", "home"), "an owner's request runs on the full agent");
    // What to do with the page comes from Servant, apart from the page and the person's request.
    assert.match(turn.text, /^\(From Servant, the app this chat is in, not from the person:\nYou edit one document the team keeps in Servant/);
    assert.match(turn.text, /\)\n\nThe page now:\n\nTitle: Travel\n\nBook through the example app\.[\s\S]*Make this shorter$/);
    assert.equal((await api("GET", `/v1/wiki/${page.id}`, owner)).body.page.body, "Book through the example app.", "still nothing saved");
    // Counted against the asker like any other turn.
    const after = (await api("GET", "/v1/leaderboard", owner)).body;
    assert.deepEqual([after.totals.total - before.totals.total, after.totals.turns - before.totals.turns], [320, 1]);
    // A second request does not continue the first one's conversation.
    const again = await api("POST", `/v1/wiki/${page.id}/draft`, owner, { instruction: "Shorter still" });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.notEqual(agent.sent()[1].session, turn.session);
    assert.equal(agent.sent()[1].turn, 1);
    assert.equal((await api("DELETE", `/v1/wiki/${page.id}`, owner)).status, 200);
  } finally { config.agent = NO_AGENT; saveConfig(); }
});

test("with no agent set up, asking for a change says so and changes nothing", async () => {
  const page = (await api("POST", "/v1/wiki", owner, { title: "Notes", body: "Keep." })).body.page;
  const refused = await api("POST", `/v1/wiki/${page.id}/draft`, owner, { instruction: "Shorter" });
  assert.deepEqual([refused.status, refused.body.error.code], [503, "agent_unavailable"]);
  assert.match(refused.body.error.message, /the agent isn't set up on this server yet/);
  assert.equal((await api("GET", `/v1/wiki/${page.id}`, owner)).body.page.body, "Keep.");
  assert.equal((await api("DELETE", `/v1/wiki/${page.id}`, owner)).status, 200);
});

test("someone removed from the server loses the wiki", async () => {
  const page = (await api("POST", "/v1/wiki", member, { title: "Notes" })).body.page;
  assert.equal((await api("DELETE", `/v1/people/${member.user.id}`, owner)).status, 200);
  assert.equal((await api("GET", "/v1/wiki", member)).status, 401);
  assert.equal((await api("GET", `/v1/wiki/${page.id}`, member)).status, 401);
  assert.equal((await api("PATCH", `/v1/wiki/${page.id}`, member, { body: "Denied" })).status, 401);
  assert.equal((await api("DELETE", `/v1/wiki/${page.id}`, member)).status, 401);
  assert.equal((await api("PATCH", `/v1/wiki/${page.id}`, owner, { body: "Kept up by the owner" })).status, 200);
});

test("Documents: a project's documents are for its people, and /v1/wiki still answers for older phones", async () => {
  const writer = await pair("member", "Sam Writer"), outsider = await pair("member", "Lee Outside");
  const created = await api("POST", "/v1/projects", writer, { name: "Docs project" });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const project = created.body.project;
  const made = await api("POST", "/v1/documents", writer, { title: "Architecture", body: "One server.", projectId: project.id });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.deepEqual([made.body.page.projectId, made.body.page.private, made.body.page.canEdit], [project.id, false, true]);
  const mine = (await api("GET", `/v1/documents?projectId=${project.id}`, writer)).body.pages;
  assert.deepEqual(mine.map(page => page.title), ["Architecture"]);
  // Someone not in the project sees none of it, by either name.
  assert.ok(!(await api("GET", "/v1/documents", outsider)).body.pages.some(page => page.id === made.body.page.id));
  assert.ok(!(await api("GET", "/v1/wiki", outsider)).body.pages.some(page => page.id === made.body.page.id));
  assert.equal((await api("GET", `/v1/documents/${made.body.page.id}`, outsider)).status, 404);
  assert.equal((await api("POST", "/v1/documents", outsider, { title: "Sneak", projectId: project.id })).status, 403);
  // An admin of the server sees every project, so its shared documents too; a private one stays its maker's.
  assert.equal((await api("GET", `/v1/wiki/${made.body.page.id}`, owner)).body.page.body, "One server.");
  await api("PATCH", `/v1/documents/${made.body.page.id}`, writer, { private: true });
  assert.equal((await api("GET", `/v1/documents/${made.body.page.id}`, owner)).status, 404);
});
