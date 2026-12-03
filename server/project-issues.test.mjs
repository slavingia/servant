import test from "node:test";
import assert from "node:assert/strict";
import { createIssueBoard, fetchIssueFiles, issueFromFile, parseFields, withMilestone } from "./project-issues.mjs";

const file = (number, fields = {}) => ({ name: `${number}-a-thing.md`, sha: `sha${number}`, text: [
  "---", `number: ${number}`, `title: "Thing ${number}"`, `blocker: ${JSON.stringify(fields.blocker ?? "")}`, 'author: "pat"',
  `assignees: ${JSON.stringify(fields.assignees ?? [])}`, 'labels: ["bug", "pro"]', `milestone: ${JSON.stringify(fields.milestone ?? "")}`,
  "created: 2026-10-28T18:49:42Z", "updated: 2026-11-02T10:00:00Z", "---", "", `# Thing ${number}`, "", "Body: with a colon", "---", "not fields"].join("\n") });

test("issue files: fields parsed, card shaped, link to the file", () => {
  const f = parseFields(file(7, { blocker: "Waiting on design" }).text);
  assert.equal(f.number, 7);
  assert.deepEqual(f.labels, ["bug", "pro"]);
  assert.equal(parseFields("# no block"), null);
  const card = issueFromFile(file(7, { blocker: "Waiting on design", milestone: "6.1", assignees: ["jo"] }), "o/r", "main");
  assert.deepEqual([card.number, card.title, card.milestone, card.blocker, card.assignees, card.updated], [7, "Thing 7", "6.1", "Waiting on design", ["jo"], "2026-11-02"]);
  assert.equal(card.url, "https://github.com/o/r/blob/main/issues/7-a-thing.md");
});

test("milestone rewrite touches only that line, adds it when missing", () => {
  const before = file(7).text;
  const after = withMilestone(before, "6.1");
  assert.equal(after, before.replace('milestone: ""', 'milestone: "6.1"'));
  assert.equal(withMilestone(after, ""), before);
  assert.match(withMilestone("---\nnumber: 1\n---\nbody", "6.2"), /^---\nnumber: 1\nmilestone: "6\.2"\n---\nbody$/);
  assert.throws(() => withMilestone("no block", "x"));
});

test("fetch: one GraphQL call, only numbered Markdown files", async () => {
  let args;
  const run = async a => { args = a; return { data: { repository: { defaultBranchRef: { name: "main" }, object: { entries: [
    { name: "README.md", oid: "r", object: { text: "# Issues" } }, { ...file(3), oid: "s3", object: { text: file(3).text } },
  ] } } } }; };
  const r = await fetchIssueFiles("o/r", { run });
  assert.deepEqual(r.files.map(f => [f.name, f.sha]), [["3-a-thing.md", "s3"]]);
  assert.ok(args.includes("expr=HEAD:issues"));
  await assert.rejects(fetchIssueFiles("o/r", { run: async () => ({ data: { repository: null } }) }));
});

test("board: cached briefly, stale when GitHub fails, a move commits the file with its sha", async () => {
  let t = 0, calls = 0, down = false;
  const fetcher = async () => { calls++; if (down) throw new Error("down"); return { branch: "main", files: [file(1), file(2)] }; };
  const sent = [];
  const run = async (args, input) => { sent.push([args, JSON.parse(input)]); return { content: { sha: "new" } }; };
  const board = createIssueBoard({ fetcher, run, now: () => t });
  assert.deepEqual((await board.read("o/r")).issues.map(i => i.number), [1, 2]);
  await board.read("o/r");
  assert.equal(calls, 1, "fresh copy, no fetch");
  t += 60_000; down = true;
  assert.equal((await board.read("o/r")).stale, true);
  await assert.rejects(createIssueBoard({ fetcher, run }).read("o/r"));
  down = false;
  const moved = await board.move("o/r", 2, "6.1", "Issues: #2 to 6.1");
  assert.equal(moved.milestone, "6.1");
  const [args, body] = sent[0];
  assert.deepEqual(args.slice(0, 4), ["api", "-X", "PUT", "repos/o/r/contents/issues/2-a-thing.md"]);
  assert.deepEqual([body.sha, body.branch, body.message], ["sha2", "main", "Issues: #2 to 6.1"]);
  assert.match(Buffer.from(body.content, "base64").toString(), /milestone: "6\.1"/);
  await assert.rejects(board.move("o/r", 99, "6.1", "x"), e => e.status === 404);
});
