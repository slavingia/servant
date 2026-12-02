// The agent changes the log for a person by ending its reply with a block of changes. These prove the block is read
// and hidden, that every change is made as that person with only their access, and that credit is recorded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLogAgent, createLogStream, mentionsLog, readLogBlock, LOG_RULES, MAX_OPS } from './log-agent.mjs';
import { setup, pat, jo, ana } from './log-fixture.mjs';

const block = (...ops) => `<servant-log>\n${ops.map(op => JSON.stringify(op)).join('\n')}\n</servant-log>`;
function agentFor(over = {}) {
  const made = setup(over);
  const agent = createLogAgent({
    todos: () => made.todos,
    projectsFor: user => ['pat', 'jo'].includes(user.id) ? [{ id: 'example-app', name: 'Example app', releases: [{ id: 'r1', name: 'Spring release', date: '2027-03-01' }] }] : [],
    channel: (userId, id) => id === 'c1' && ['pat', 'jo'].includes(userId) ? { name: 'example-team' } : null,
    recording: (user, id) => id === 'rec_1' && user.id === 'pat' ? { title: 'Planning call' } : null,
  });
  return { ...made, agent };
}

test('the block is taken out of the reply and read one change per line; a fenced example is left alone', () => {
  const read = readLogBlock(`Logged it.\n\n${block({ op: 'add', text: 'Draft the notice' }, { op: 'done', key: 'EA-2' })}\n`);
  assert.equal(read.text, 'Logged it.');
  assert.deepEqual(read.ops, [{ op: 'add', text: 'Draft the notice' }, { op: 'done', key: 'EA-2' }]);
  assert.deepEqual(readLogBlock('No changes.'), { text: 'No changes.', ops: [], errors: [] });
  const example = 'Like this:\n```\n<servant-log>\n{"op":"add","text":"x"}\n</servant-log>\n```';
  assert.deepEqual(readLogBlock(example), { text: example, ops: [], errors: [] });
  const bad = readLogBlock('<servant-log>\nnot json\n{"op":"explode","key":"EA-1"}\n{"op":"start","key":"EA-1"}\n</servant-log>');
  assert.equal(bad.ops.length, 1);
  assert.equal(bad.errors.length, 2);
  assert.match(bad.errors[0], /Could not read a log change: not json/);
  const many = readLogBlock(block(...Array.from({ length: MAX_OPS + 5 }, (_, i) => ({ op: 'add', text: `Step ${i}` }))));
  assert.equal(many.ops.length, MAX_OPS);
  assert.match(many.errors.at(-1), /Only the first 30 log changes/);
});

test('a reply that arrives in pieces never shows the block, however it is split', () => {
  const reply = `Done. I logged both.\n\n${block({ op: 'add', text: 'Draft the notice' })}\nAnything else?`;
  for (const size of [1, 3, 7, 13, 500]) {
    const stream = createLogStream();
    let shown = '';
    for (let at = 0; at < reply.length; at += size) shown += stream.push(reply.slice(at, at + size));
    shown += stream.flush();
    assert.equal(shown, 'Done. I logged both.\n\n\nAnything else?', `pieces of ${size}`);
  }
  const plain = createLogStream();
  assert.equal(plain.push('a < b and <servant') + plain.flush(), 'a < b and <servant', 'words that only look like the start are not lost');
  const cut = createLogStream();
  assert.equal(cut.push('Working.\n<servant-log>\n{"op":"add"') + cut.flush(), 'Working.\n', 'a block cut off mid-way stays hidden');
});

test('changes are made as the person, through the agent, with credit to whoever did the work', () => {
  const { agent, todos } = agentFor();
  const results = agent.apply(pat, readLogBlock(block(
    { op: 'add', text: 'Launch the form', type: 'epic', project: 'Example app' },
    { op: 'add', text: 'Draft the notice', type: 'story', priority: 'high', points: 3, for: 'Ana', project: 'example app', release: 'Spring release', epic: 'EA-1', due: '2027-01-05' },
    { op: 'add', text: 'Reviewed the budget table', stage: 'done', by: 'me', minutes: 45 },
    { op: 'start', key: 'EA-2' },
    { op: 'block', key: 2, reason: 'Waiting on legal review' },
    { op: 'comment', key: 'EA-2', text: 'Legal has it until Friday' },
    { op: 'work', key: 'EA-2', minutes: 30, note: 'First draft' },
  )).ops, { chatId: 'cht_1' });
  assert.deepEqual(results.map(r => r.ok), Array(7).fill(true), JSON.stringify(results));
  assert.deepEqual(results.map(r => r.line), [
    'Added EA-1: Launch the form', 'Added EA-2: Draft the notice', 'Added TODO-3: Reviewed the budget table (done)',
    'EA-2: Draft the notice is in progress', 'EA-2: Draft the notice is blocked: Waiting on legal review', 'Commented on EA-2', 'Logged 30 minutes on EA-2',
  ]);
  const story = todos.find(pat, 'EA-2');
  assert.deepEqual([story.type, story.priority, story.estimate, story.assignee.name, story.releaseName, story.parentText, story.due, story.stage, story.blocked.reason, story.via, story.createdBy],
    ['story', 'high', 3, 'Ana Ruiz', 'Spring release', 'Launch the form', '2027-01-05', 'doing', 'Waiting on legal review', 'agent', 'pat']);
  assert.ok(todos.history(pat, story.id).every(e => e.via === 'agent' && e.by.id === 'pat'), 'every line of history is Pat\'s, made through the agent');
  assert.equal(todos.find(pat, 3).doneBy, 'Pat Tester', 'work Pat reported is Pat\'s');
  agent.apply(pat, [{ op: 'unblock', key: 'EA-2' }, { op: 'done', key: 'EA-2', by: 'agent' }]);
  assert.equal(todos.find(pat, 2).doneBy, 'agent', 'work the agent did is the agent\'s');
  assert.equal(todos.workLog(pat).find(e => e.todoId === story.id).completedBy.kind, 'agent');
  assert.match(agent.summary(results), /^\*\*Log\*\*\n- Added EA-1: Launch the form\n/);
});

test('the agent reaches nothing the person could not: other people\'s entries, projects, channels and recordings are refused', () => {
  const { agent, todos } = agentFor();
  const private_ = todos.create(pat, { text: 'Pat\'s private note' });
  const shared = todos.create(pat, { text: 'Team entry', projectId: 'example-app' });
  const refused = agent.apply(ana, [
    { op: 'done', key: private_.key }, { op: 'update', key: shared.key, text: 'Hijacked' }, { op: 'comment', key: shared.key, text: 'hi' },
    { op: 'add', text: 'Sneak in', project: 'Example app' },
    { op: 'add', text: 'From a channel', propose: true, source: { kind: 'channel', id: 'c1' } },
    { op: 'add', text: 'From a memo', propose: true, source: { kind: 'recording', id: 'rec_1' } },
  ]);
  assert.deepEqual(refused.map(r => r.ok), Array(6).fill(false));
  assert.match(refused[0].line, /Could not done TODO-1: No log entry TODO-1/);
  assert.match(refused[3].line, /No project called "Example app" that you can see/);
  assert.match(refused[4].line, /not one you are in/);
  assert.match(refused[5].line, /not yours/);
  assert.equal(todos.list(ana, { status: 'all' }).length, 0);
  // Jo reads the project but cannot write to it: the agent cannot either, though Jo may comment and log time.
  const jos = agent.apply(jo, [{ op: 'update', key: shared.key, text: 'Changed' }, { op: 'block', key: shared.key, reason: 'x' }, { op: 'remove', key: shared.key }, { op: 'comment', key: shared.key, text: 'Looks right' }, { op: 'work', key: shared.key, minutes: 20 }]);
  assert.deepEqual(jos.map(r => r.ok), [false, false, false, true, true]);
  assert.match(jos[0].line, /You can't change this log entry/);
  assert.match(jos[2].line, /was made by Pat Tester; only they can remove it/);
  assert.equal(todos.find(pat, shared.key).text, 'Team entry');
  assert.match(agent.apply(pat, [{ op: 'dismiss', key: shared.key }])[0].line, /is not a proposal/);
  assert.equal(agent.apply(pat, [{ op: 'remove', key: shared.key }])[0].ok, true);
});

test('planning from a channel or a meeting makes proposals with their source, accepted or dismissed by chatting', () => {
  const { agent, todos, posts } = agentFor();
  const planned = agent.apply(pat, [
    { op: 'add', text: 'Confirm the venue', propose: true, source: { kind: 'channel', id: 'c1' }, project: 'Example app', for: 'Jo' },
    { op: 'add', text: 'Send the agenda', propose: true, source: { kind: 'recording', id: 'rec_1' }, stage: 'done' },
  ]);
  assert.deepEqual(planned.map(r => r.line), ['Proposed EA-1: Confirm the venue', 'Proposed TODO-2: Send the agenda']);
  const [venue, agenda] = [todos.find(pat, 1), todos.find(pat, 2)];
  assert.deepEqual([venue.stage, venue.source, agenda.stage, agenda.source], ['proposed', { kind: 'channel', id: 'c1', title: '#example-team' }, 'proposed', { kind: 'recording', id: 'rec_1', title: 'Planning call' }]);
  assert.deepEqual(todos.find(jo, 1).source, { kind: 'channel', id: 'c1', title: '#example-team' }, 'someone in the channel sees where it came from');
  assert.equal(posts.length, 0);
  assert.deepEqual(agent.apply(pat, [{ op: 'accept', key: 'EA-1' }, { op: 'dismiss', key: 2 }]).map(r => r.line), ['Accepted EA-1: Confirm the venue', 'Dismissed the proposal TODO-2: Send the agenda']);
  assert.equal(todos.find(pat, 1).stage, 'todo');
  assert.throws(() => todos.find(pat, 2), /No log entry 2/);
});

test('the agent is told how to change the log, what its last changes did, and (when asked) only what this person can see', () => {
  const { agent, todos } = agentFor();
  todos.create(pat, { text: 'Pat\'s private note' });
  todos.create(pat, { text: 'Team entry', projectId: 'example-app', releaseId: 'r1', blocked: 'No budget code' });
  assert.equal(agent.notes(pat), LOG_RULES, 'without the list it is only the rules');
  const full = agent.notes(pat, { entries: true });
  assert.match(full, /TODO-1 \| to do \| Pat's private note/);
  assert.match(full, /EA-2 \| to do \| blocked: No budget code \| Example app \/ Spring release \| due 2027-03-01 \| Team entry/);
  assert.match(full, /Their projects: Example app \(releases: Spring release 2027-03-01\)\./);
  const jos = agent.notes(jo, { entries: true });
  assert.match(jos, /Team entry/);
  assert.doesNotMatch(jos, /private note/, 'another person\'s private entry is never in someone else\'s instructions');
  assert.match(agent.notes(ana, { entries: true }), /This person's log is empty\./);
  agent.apply(pat, [{ op: 'start', key: 'EA-99' }], { chatId: 'cht_1' });
  assert.match(agent.notes(pat, { chatId: 'cht_1' }), /Your last log changes in this chat:\n- Could not start EA-99: No log entry EA-99/);
  assert.equal(agent.notes(pat, { chatId: 'cht_1' }), LOG_RULES, 'told once');
  assert.equal(createLogAgent({ todos: () => null }).notes(pat), '');
  assert.match(createLogAgent({ todos: () => null }).apply(pat, [{ op: 'add', text: 'x' }])[0].line, /not available on this server/);
});

test('talk about the log is recognized, so the entries are listed only when they are needed', () => {
  for (const text of ['Log that I finished the report', 'what is blocked?', 'EA-42 is done', 'my to-dos', 'write my standup', 'About the log: plan the release']) assert.ok(mentionsLog(text), text);
  for (const text of ['Summarize this PDF', 'What is the weather', 'logistics for the catalog']) assert.ok(!mentionsLog(text), text);
});
