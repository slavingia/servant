// The log as files for a repository: the same log always gives the same bytes, a change in the log changes only the
// files it touches, and a person's files hold only what that person can see.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileStatus } from './log-files.mjs';
import { setup, pat, jo, ana } from './log-fixture.mjs';

const projectsFor = user => ['pat', 'jo'].includes(user.id) ? [{ id: 'example-app', name: 'Example app', releases: [{ id: 'r1', name: 'Spring release', date: '2027-03-01' }, { id: 'r2', name: 'Later', date: '' }] }] : [];
function seeded() {
  const made = setup({ projectsFor });
  const { todos, tick } = made;
  const epic = todos.create(pat, { text: 'Launch the form', type: 'epic', projectId: 'example-app' });
  tick(60_000);
  const story = todos.create(pat, { text: 'Draft the notice: "plain words"', type: 'story', priority: 'high', estimate: 3, assigneeName: 'Ana', projectId: 'example-app', releaseId: 'r1', parentId: epic.id,
    description: 'Say what changes and when.\n\nKeep it to one page.' }, { via: 'agent' });
  tick(60_000); todos.update(pat, story.id, { stage: 'doing' }, { via: 'agent' });
  tick(60_000); todos.comment(jo, story.id, { text: 'Legal has it\nuntil Friday' });
  tick(60_000); todos.logWork(pat, story.id, { minutes: 90, note: 'First draft' }, { via: 'agent' });
  tick(60_000); todos.update(pat, story.id, { blocked: 'Waiting on legal review' });
  tick(24 * 3600_000); todos.update(pat, story.id, { stage: 'done', jiraKey: 'APP-7' }, { via: 'agent', credit: 'agent' });
  const own = todos.create(pat, { text: 'Pat\'s private note' });
  todos.fromRecording(pat, 'rec_1', 'Planning call', [{ text: 'Send the agenda' }]);
  return { ...made, epic, story, own };
}
const byPath = out => Object.fromEntries(out.files.map(f => [f.path, f.content]));
// The ids are random; the files name them, so the test reads them back rather than guessing.
const stable = text => text.replace(/`(ev|tc)_[A-Za-z0-9_-]+`/g, '`$1_ID`').replace(/id: "(ev|tc)_[A-Za-z0-9_-]+"/g, 'id: "$1_ID"');

test('an entry is one Markdown file: front matter a tracker can read, then its words, comments and history', () => {
  const { todos } = seeded();
  const files = byPath(todos.files(pat));
  assert.deepEqual(Object.keys(files), ['servant-log/README.md', 'servant-log/entries/0001.md', 'servant-log/entries/0002.md', 'servant-log/entries/0003.md', 'servant-log/entries/0004.md',
    'servant-log/releases/example-app.md', 'servant-log/work/2027-01-15.md', 'servant-log/work/2027-01-16.md']);
  assert.equal(stable(files['servant-log/entries/0002.md']), `---
servant: 2
key: "EA-2"
title: "Draft the notice: \\"plain words\\""
type: story
status: done
priority: high
points: 3
assignee: "Ana Ruiz"
reporter: "Pat Tester"
project: "example-app"
project_name: "Example app"
release: "r1"
release_name: "Spring release"
epic: 1
due: 2027-03-01
created: 2027-01-15T08:01:00Z
started: 2027-01-15T08:02:00Z
done: 2027-01-16T08:05:00Z
done_by: "Agent"
credit: agent
minutes: 90
jira: "APP-7"
---

# EA-2: Draft the notice: "plain words"

Say what changes and when.

Keep it to one page.

## Comments

- 2027-01-15T08:03:00Z Jo Park (\`tc_ID\`): Legal has it
  until Friday

## History

- 2027-01-15T08:01:00Z logged by Pat Tester through Agent (\`ev_ID\`)
- 2027-01-15T08:02:00Z started by Pat Tester through Agent (\`ev_ID\`)
- 2027-01-15T08:04:00Z work 1h 30m by Pat Tester: First draft through Agent (\`ev_ID\`)
- 2027-01-15T08:05:00Z blocked by Pat Tester: Waiting on legal review (\`ev_ID\`)
- 2027-01-16T08:05:00Z changed by Pat Tester (jiraKey) through Agent (\`ev_ID\`)
- 2027-01-16T08:05:00Z done by Agent for Pat Tester through Agent (\`ev_ID\`)
`);
  assert.match(files['servant-log/entries/0004.md'], /\nstatus: proposed\n/);
  assert.match(files['servant-log/entries/0004.md'], /\nsource: "recording Planning call"\n/);
  assert.equal(fileStatus({ status: 'open', stage: 'doing', blocked: { reason: 'x' } }), 'blocked');
  assert.equal(fileStatus({ status: 'done', stage: 'done', blocked: null }), 'done');
});

test('a day of work is one file: who did what, with credit and time, oldest first', () => {
  const { todos } = seeded();
  const files = byPath(todos.files(pat));
  const dayOne = stable(files['servant-log/work/2027-01-15.md']);
  assert.match(dayOne, /^---\ndate: 2027-01-15\nwork:\n  - id: "ev_ID"\n    at: 2027-01-15T08:00:00Z\n    entry: 1\n    key: "EA-1"\n    what: created\n    person: "Pat Tester"\n/);
  assert.match(dayOne, / {2}- id: "ev_ID"\n {4}at: 2027-01-15T08:04:00Z\n {4}entry: 2\n {4}key: "EA-2"\n {4}what: work\n {4}person: "Pat Tester"\n {4}credit: person\n {4}through: agent\n {4}minutes: 90\n {4}note: "First draft"\n/);
  assert.match(dayOne, /\n# Work log, 2027-01-15\n\n- 08:00 EA-1 Launch the form: logged by Pat Tester\n- 08:01 EA-2 Draft the notice: "plain words": logged by Pat Tester through Agent\n- 08:02 EA-2 [^\n]+: started by Pat Tester through Agent\n- 08:03 EA-2 [^\n]+: comment by Jo Park: Legal has it until Friday\n- 08:04 EA-2 [^\n]+: work 1h 30m by Pat Tester: First draft through Agent\n- 08:05 EA-2 [^\n]+: blocked by Pat Tester: Waiting on legal review\n$/);
  const dayTwo = files['servant-log/work/2027-01-16.md'];
  assert.match(dayTwo, /what: done\n {4}person: "Pat Tester"\n {4}credit: agent\n {4}through: agent\n/);
  assert.doesNotMatch(dayTwo, /what: edited/, 'small edits stay in the entry\'s own history');
  assert.match(files['servant-log/releases/example-app.md'], /^---\nproject: "example-app"\nproject_name: "Example app"\nreleases:\n {2}- id: "r1"\n {4}name: "Spring release"\n {4}date: 2027-03-01\n {2}- id: "r2"\n {4}name: "Later"\n---\n\n# Example app releases\n\n## Spring release\n\n- id: `r1`\n- date: 2027-03-01\n- entries: 1 \(1 done\)\n\n- \[x\] EA-2 Draft the notice: "plain words" \(done, Ana Ruiz\)\n\n## Later\n\n- id: `r2`\n- date: not set\n- entries: 0 \(0 done\)\n$/);
});

test('the same log gives the same files; one change touches only the files it concerns', () => {
  const { todos, epic, tick } = seeded();
  const first = byPath(todos.files(pat));
  assert.deepEqual(byPath(todos.files(pat)), first, 'written twice, nothing differs');
  tick(1000);
  todos.update(pat, epic.id, { priority: 'low' });
  const second = byPath(todos.files(pat));
  assert.deepEqual(Object.keys(second).filter(file => second[file] !== first[file]), ['servant-log/entries/0001.md']);
});

test('the files hold only what their reader can see, and one project\'s when asked', () => {
  const { todos } = seeded();
  const jos = byPath(todos.files(jo));
  assert.deepEqual(Object.keys(jos).filter(f => f.includes('/entries/')), ['servant-log/entries/0001.md', 'servant-log/entries/0002.md'], 'the project\'s entries, not Pat\'s own');
  assert.ok(!JSON.stringify(jos).includes('private note') && !JSON.stringify(jos).includes('Send the agenda'));
  // Ana is outside the project; she sees only the entry that is for her, without the project's name or release.
  const anas = byPath(todos.files(ana));
  assert.deepEqual(Object.keys(anas).filter(f => f.includes('/entries/') || f.includes('/releases/')), ['servant-log/entries/0002.md']);
  assert.match(anas['servant-log/entries/0002.md'], /\nkey: "TODO-2"\n/);
  assert.doesNotMatch(anas['servant-log/entries/0002.md'], /Example app|Spring release|Launch the form|\nepic:/);
  const scoped = todos.files(pat, { project: 'example-app' });
  assert.equal(scoped.count, 2);
  assert.deepEqual(scoped.entries.map(e => [e.number, e.key, e.jiraKey, e.canEdit]), [[1, 'EA-1', null, true], [2, 'EA-2', 'APP-7', true]]);
  assert.throws(() => todos.files(ana, { project: 'example-app' }), /No such project/);
});
