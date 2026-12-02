// The log: to-dos become entries with a history. An entry can be a proposal until someone accepts it, an open entry
// can be blocked with a reason, time can be logged against it, and every change says whose it was and whether it was
// made by chatting with the agent.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createTodos } from './todos.mjs';

const pat = { id: 'pat', name: 'Pat Tester', role: 'member' };
const jo = { id: 'jo', name: 'Jo Park', role: 'member' };
const ana = { id: 'ana', name: 'Ana Ruiz', role: 'member' };
const people = { pat, jo, ana };
const cleanup = [];
after(() => { for (const close of cleanup) close(); });
export function setup(over = {}, file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'servant-log-')), 'log.db')) {
  const posts = [];
  let clock = 1_800_000_000_000;
  const todos = createTodos({
    file, log: { error() {} }, now: () => clock,
    users: () => people,
    project: (user, pid, rid) => pid === 'example-app' && ['pat', 'jo'].includes(user.id) && (!rid || rid === 'r1')
      ? { projectName: 'Example app', releaseName: rid ? 'Spring release' : '', releaseDate: rid ? '2027-03-01' : '', canWrite: user.id === 'pat' } : null,
    channel: (userId, cid) => cid === 'c1' && ['pat', 'jo'].includes(userId) ? { name: 'example-team' } : null,
    announce: (channelId, userId, text) => posts.push({ channelId, userId, text }),
    canReadChat: () => true,
    startWork: async o => { const chat = { id: 'cht_1' }; o.beforeEnqueue(chat); return chat; },
    ...over,
  });
  cleanup.push(() => { try { todos.close(); } catch {} });
  return { todos, file, posts, tick: ms => { clock += ms; } };
}
const kinds = (todos, user, id) => todos.history(user, id).map(e => e.kind);

test('follow-ups from a voice memo are proposals, with the memo as their source, until they are accepted', () => {
  const { todos, posts } = setup();
  const [step] = todos.fromRecording(pat, 'rec_1', 'Planning call', [{ text: 'Send the agenda', owner: 'Jo' }]);
  assert.equal(step.stage, 'proposed');
  assert.equal(step.proposed, true);
  assert.deepEqual(step.source, { kind: 'recording', id: 'rec_1', title: 'Planning call' });
  assert.equal(todos.jiraExport(pat).count, 0, 'a proposal is not an issue yet');
  const accepted = todos.update(pat, step.id, { accept: true, channelId: 'c1' }, { via: 'agent' });
  assert.equal(accepted.stage, 'todo');
  assert.equal(accepted.proposed, false);
  assert.deepEqual(todos.history(pat, step.id).map(e => [e.kind, e.via]), [['proposed', 'person'], ['accepted', 'agent']]);
  assert.equal(todos.jiraExport(pat).count, 1);
  assert.match(posts.at(-1).text, /added a to-do: Send the agenda/, 'the channel hears about it once it is work');
  const [other] = todos.fromRecording(pat, 'rec_2', 'Standup', [{ text: 'Book the room' }]);
  assert.equal(todos.update(pat, other.id, { stage: 'doing' }).stage, 'doing', 'putting a proposal in a column accepts it');
  assert.deepEqual(kinds(todos, pat, other.id), ['proposed', 'accepted', 'started']);
});

test('an open entry can be blocked with a reason; finishing it clears that', () => {
  const { todos, tick } = setup();
  const entry = todos.create(pat, { text: 'Publish the notice', projectId: 'example-app' });
  assert.equal(entry.blocked, null);
  tick(1000);
  const stuck = todos.update(pat, entry.id, { blocked: 'Waiting on legal review' });
  assert.deepEqual(stuck.blocked, { reason: 'Waiting on legal review', at: 1_800_000_001_000 });
  assert.equal(stuck.stage, 'todo', 'blocked is said about an entry; it stays in its column');
  assert.equal(todos.update(pat, entry.id, { blocked: 'Waiting on legal review' }).updatedAt, stuck.updatedAt, 'saying the same thing again changes nothing');
  assert.throws(() => todos.update(jo, entry.id, { blocked: 'x' }), /can't change/, 'someone who can only read the project cannot block it');
  assert.equal(todos.update(pat, entry.id, { blocked: false }).blocked, null);
  todos.update(pat, entry.id, { blocked: true });
  const done = todos.update(pat, entry.id, { stage: 'done' });
  assert.equal(done.blocked, null);
  assert.deepEqual(kinds(todos, pat, entry.id), ['created', 'blocked', 'unblocked', 'blocked', 'done']);
  assert.equal(todos.create(pat, { text: 'Order badges', blocked: 'No budget code' }).blocked.reason, 'No budget code');
});

test('history says who changed what, whether through the agent, and who gets credit for finished work', () => {
  const { todos } = setup();
  const mine = todos.create(pat, { text: 'Write the summary' }, { via: 'agent' });
  assert.equal(mine.via, 'agent');
  todos.update(pat, mine.id, { priority: 'high', dueDate: '2027-01-05' }, { via: 'agent' });
  todos.update(pat, mine.id, { stage: 'done' }, { via: 'agent', credit: 'person' });
  assert.equal(todos.list(pat, { status: 'all' })[0].doneBy, 'Pat Tester', 'Pat did the work and told the agent');
  assert.deepEqual(todos.history(pat, mine.id).map(e => [e.kind, e.via, e.credit, e.note, e.by.name]), [
    ['created', 'agent', null, '', 'Pat Tester'],
    ['edited', 'agent', null, 'priority, due', 'Pat Tester'],
    ['done', 'agent', 'person', '', 'Pat Tester'],
  ]);
  const agents = todos.create(pat, { text: 'Draft the reply' });
  todos.update(pat, agents.id, { stage: 'done' }, { via: 'agent', credit: 'agent' });
  assert.equal(todos.list(pat, { status: 'all' }).find(t => t.id === agents.id).doneBy, 'agent');
  assert.equal(todos.workLog(pat).find(e => e.todoId === agents.id).completedBy.kind, 'agent', 'the work log credits the agent');
  assert.equal(todos.history(pat, agents.id).at(-1).credit, 'agent');
  assert.throws(() => todos.db.prepare("UPDATE todo_events SET note = 'x'").run(), /cannot be rewritten/);
});

test('time spent is a line of history with a name on it, for anyone who can see the entry', () => {
  const { todos } = setup();
  const entry = todos.create(pat, { text: 'Test the form', projectId: 'example-app' });
  const work = todos.logWork(jo, entry.id, { minutes: 90, note: '  Screen reader pass ' }, { via: 'agent' });
  assert.deepEqual([work.kind, work.minutes, work.note, work.by.name, work.via], ['work', 90, 'Screen reader pass', 'Jo Park', 'agent']);
  for (const minutes of [0, -5, 2000, 'soon']) assert.throws(() => todos.logWork(pat, entry.id, { minutes }), /minutes, from 1 to 1440/);
  assert.throws(() => todos.logWork(ana, entry.id, { minutes: 5 }), /gone/, 'not for someone who cannot see it');
  assert.throws(() => todos.history(ana, entry.id), /gone/);
});

test('deleting an entry takes its history with it, after a copy is kept when records are preserved', () => {
  const { todos } = setup({ recordsPreservation: () => true });
  const entry = todos.create(pat, { text: 'Old idea' });
  todos.logWork(pat, entry.id, { minutes: 15 });
  todos.update(pat, entry.id, { priority: 'low' });
  todos.db.exec("CREATE TRIGGER refuse_log_record BEFORE INSERT ON records_archive BEGIN SELECT RAISE(ABORT, 'test archive failure'); END");
  assert.throws(() => todos.remove(pat, entry.id), /record could not be saved/);
  assert.equal(todos.history(pat, entry.id).length, 3, 'nothing is deleted when the copy cannot be saved');
  todos.db.exec('DROP TRIGGER refuse_log_record');
  todos.remove(pat, entry.id);
  assert.equal(todos.db.prepare('SELECT COUNT(*) AS n FROM todo_events').get().n, 0);
  const copy = JSON.parse(todos.db.prepare("SELECT detail FROM records_archive WHERE event = 'todo_deleted'").get().detail);
  assert.deepEqual(copy.history.map(e => [e.kind, e.minutes]), [['created', null], ['work', 15], ['edited', null]]);
});

test('entries from before the log get the history that is known about them, once', () => {
  const first = setup();
  const a = first.todos.create(pat, { text: 'Started long ago' });
  first.todos.update(pat, a.id, { stage: 'doing' });
  const b = first.todos.create(pat, { text: 'Finished by the agent' });
  first.todos.update(pat, b.id, { stage: 'done' }, { credit: 'agent' });
  first.todos.close();
  const raw = new DatabaseSync(first.file);
  raw.exec("DELETE FROM todo_events; DELETE FROM todo_migrations WHERE name = 'events_v1'");
  raw.close();
  const again = setup({}, first.file);
  assert.deepEqual(kinds(again.todos, pat, a.id), ['created', 'started']);
  assert.deepEqual(again.todos.history(pat, b.id).map(e => [e.kind, e.credit]), [['created', null], ['done', 'agent']]);
  again.todos.close();
  const third = setup({}, first.file);
  assert.equal(third.todos.history(pat, a.id).length, 2, 'opening the store again adds nothing');
});

test('/v1/log answers like /v1/todos, with an entry\'s history and logged work', async () => {
  const { todos } = setup();
  const entry = todos.create(pat, { text: 'Review the draft' });
  const call = async (method, pathname, body) => {
    let out;
    const handled = await todos.handle({}, { setHeader() {} }, { user: pat, device: null, method, parts: pathname.split('/').filter(Boolean), url: new URL(pathname, 'http://x'),
      send: (res, status, data) => { out = { status, data }; }, fail: (res, status, code, message) => { out = { status, code, message }; }, readBody: async () => body });
    assert.equal(handled, true);
    return out;
  };
  assert.equal((await call('GET', '/v1/log')).data.todos[0].id, entry.id);
  assert.equal((await call('GET', '/v1/todos')).data.todos[0].id, entry.id);
  assert.equal((await call('POST', `/v1/log/${entry.id}/work`, { minutes: 30 })).data.work.minutes, 30);
  assert.deepEqual((await call('GET', `/v1/log/${entry.id}/history`)).data.history.map(e => e.kind), ['created', 'work']);
});
