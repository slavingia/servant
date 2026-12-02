// The log's timeline: what happened to the entries a person can see, newest day first, a few days at a time.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { setup, pat, jo, ana } from './log-fixture.mjs';
import { MAX_TIMELINE_EVENTS } from './todos.mjs';

const DAY = 24 * 60 * 60 * 1000;
const lines = page => page.days.map(day => [day.day, ...day.events.map(e => `${e.kind}:${e.todo.key}`)]);

test('the timeline is what happened, newest day first, with who did it and which entry it was', () => {
  // The clock starts at 2027-01-15 08:00 UTC.
  const { todos, tick } = setup();
  const notice = todos.create(pat, { text: 'Publish the notice', projectId: 'example-app', assigneeId: 'jo' });
  tick(60_000); todos.update(pat, notice.id, { stage: 'doing' }, { via: 'agent' });
  tick(DAY); todos.update(pat, notice.id, { blocked: 'Waiting on legal review' });
  tick(60_000); todos.comment(jo, notice.id, { text: 'Legal has it until Friday' });
  tick(60_000); todos.logWork(jo, notice.id, { minutes: 45, note: 'first draft' });
  tick(DAY); todos.update(pat, notice.id, { priority: 'high', text: 'Publish the notice today' });
  tick(60_000); todos.update(pat, notice.id, { status: 'done' }, { via: 'agent', credit: 'agent' });

  const page = todos.timeline(pat);
  assert.deepEqual(lines(page), [
    ['2027-01-17', 'done:EA-1'],
    ['2027-01-16', 'work:EA-1', 'commented:EA-1', 'blocked:EA-1'],
    ['2027-01-15', 'started:EA-1', 'created:EA-1'],
  ], 'an edit of an entry\'s fields is in its history, not on the timeline');
  assert.equal(page.next, null, 'nothing older');
  const [done] = page.days[0].events;
  assert.deepEqual({ via: done.via, credit: done.credit, by: done.by, todo: done.todo }, { via: 'agent', credit: 'agent', by: { id: 'pat', name: 'Pat Tester' },
    todo: { id: notice.id, key: 'EA-1', text: 'Publish the notice today', status: 'done', projectId: 'example-app', projectName: 'Example app', assignee: { id: 'jo', name: 'Jo Park' } } });
  const [work, said, blocked] = page.days[1].events;
  assert.deepEqual([work.minutes, work.note, work.by.name], [45, 'first draft', 'Jo Park']);
  assert.deepEqual([said.note, said.by.name, said.via], ['Legal has it until Friday', 'Jo Park', 'person']);
  assert.equal(blocked.note, 'Waiting on legal review');
  assert.equal(page.days[2].events[0].via, 'agent', 'started by telling the agent');
});

test('the timeline shows a person only the entries they can see, and can be narrowed to a project or to their own', () => {
  const { todos, tick } = setup();
  const shared = todos.create(pat, { text: 'Shared work', projectId: 'example-app' });
  tick(1000); const own = todos.create(pat, { text: 'Pat\'s own note' });
  tick(1000); const forAna = todos.create(pat, { text: 'Something for Ana', assigneeId: 'ana' });
  tick(1000); todos.comment(jo, shared.id, { text: 'On it' });
  tick(1000); todos.create(pat, { text: 'From a call' }, { source: { kind: 'call', id: 'call1', title: 'Call' } });

  assert.deepEqual(lines(todos.timeline(pat)), [['2027-01-15', 'commented:EA-1', 'created:TODO-3', 'created:TODO-2', 'created:EA-1']], 'a call\'s own entries stay out');
  assert.deepEqual(lines(todos.timeline(jo)), [['2027-01-15', 'commented:EA-1', 'created:EA-1']], 'the project\'s, not Pat\'s own');
  assert.deepEqual(lines(todos.timeline(ana)), [['2027-01-15', 'created:TODO-3']], 'only what is for her');
  assert.deepEqual(todos.timeline(ana).days[0].events[0].todo.id, forAna.id);
  assert.deepEqual(lines(todos.timeline(null)), []);
  assert.deepEqual(lines(todos.timeline(pat, { project: 'example-app' })), [['2027-01-15', 'commented:EA-1', 'created:EA-1']]);
  assert.deepEqual(lines(todos.timeline(pat, { project: 'example-app', release: 'r1' })), []);
  // Mine: entries I logged or that are for me, and anything I did myself on someone else's.
  assert.deepEqual(lines(todos.timeline(jo, { mine: true })), [['2027-01-15', 'commented:EA-1']]);
  assert.deepEqual(lines(todos.timeline(pat, { mine: true })).flat().includes(`created:TODO-2`), true);
  todos.remove(pat, own.id);
  assert.equal(lines(todos.timeline(pat)).flat().includes('created:TODO-2'), false, 'a deleted entry leaves the timeline with its history');
});

test('the timeline comes a few days at a time; asking before the last moment loads the older days', () => {
  const { todos, tick } = setup();
  for (let day = 0; day < 5; day++) { todos.create(pat, { text: `Day ${day} first` }); tick(60_000); todos.create(pat, { text: `Day ${day} second` }); tick(DAY); }
  const first = todos.timeline(pat, { days: 2 });
  assert.deepEqual(lines(first), [['2027-01-19', 'created:TODO-10', 'created:TODO-9'], ['2027-01-18', 'created:TODO-8', 'created:TODO-7']]);
  assert.equal(first.next, first.days[1].events.at(-1).at, 'the oldest moment shown');
  const second = todos.timeline(pat, { days: 2, before: first.next });
  assert.deepEqual(lines(second), [['2027-01-17', 'created:TODO-6', 'created:TODO-5'], ['2027-01-16', 'created:TODO-4', 'created:TODO-3']]);
  const third = todos.timeline(pat, { days: 2, before: second.next });
  assert.deepEqual(lines(third), [['2027-01-15', 'created:TODO-2', 'created:TODO-1']]);
  assert.equal(third.next, null);
  assert.equal(todos.timeline(pat, { days: 0 }).days.length, 5, 'a number of days that makes no sense is the usual page');
});

test('a day is the reader\'s own: the same moments fall on different days in different time zones', () => {
  const { todos, tick } = setup();
  todos.create(pat, { text: 'Morning in UTC' });               // 2027-01-15 08:00 UTC, 03:00 in New York
  tick(-5 * 60 * 60 * 1000); todos.create(pat, { text: 'Earlier' });   // 03:00 UTC, the evening before in New York
  assert.deepEqual(lines(todos.timeline(pat)), [['2027-01-15', 'created:TODO-1', 'created:TODO-2']]);
  assert.deepEqual(lines(todos.timeline(pat, { timeZone: 'America/New_York' })), [['2027-01-15', 'created:TODO-1'], ['2027-01-14', 'created:TODO-2']]);
  assert.throws(() => todos.timeline(pat, { timeZone: 'Not/AZone' }), { status: 400, code: 'bad_request' });
});

test('a very busy stretch ends a page early, never between two things of one moment', () => {
  const { todos, tick } = setup();
  for (let i = 0; i < MAX_TIMELINE_EVENTS + 20; i++) { if (i % 3 === 0) tick(1); todos.create(pat, { text: `Entry ${i}` }); }
  const first = todos.timeline(pat, { days: 1 });
  const got = first.days.flatMap(day => day.events);
  assert.ok(got.length >= MAX_TIMELINE_EVENTS && got.length < MAX_TIMELINE_EVENTS + 3);
  const rest = todos.timeline(pat, { days: 1, before: first.next }).days.flatMap(day => day.events);
  assert.equal(got.length + rest.length, MAX_TIMELINE_EVENTS + 20);
  assert.equal(new Set([...got, ...rest].map(e => e.id)).size, MAX_TIMELINE_EVENTS + 20, 'every line once');
});

test('GET /v1/log/timeline takes before, days, project, mine and tz', async () => {
  const { todos, tick } = setup();
  todos.create(pat, { text: 'In the project', projectId: 'example-app' });
  tick(DAY); todos.create(jo, { text: 'Jo\'s own' });
  const call = async (user, pathname) => {
    let out;
    const handled = await todos.handle({}, { setHeader() {} }, { user, device: null, method: 'GET', parts: pathname.split('?')[0].split('/').filter(Boolean), url: new URL(pathname, 'http://x'),
      send: (res, status, data) => { out = { status, data }; }, fail: (res, status, code, message) => { out = { status, code, message }; }, readBody: async () => null });
    assert.equal(handled, true);
    return out;
  };
  const all = await call(jo, '/v1/log/timeline?tz=America/New_York');
  assert.equal(all.status, 200);
  assert.deepEqual(lines(all.data), [['2027-01-16', 'created:TODO-2'], ['2027-01-15', 'created:EA-1']]);
  const one = await call(jo, '/v1/log/timeline?days=1');
  assert.deepEqual(lines(one.data), [['2027-01-16', 'created:TODO-2']]);
  assert.deepEqual(lines((await call(jo, `/v1/log/timeline?days=1&before=${one.data.next}`)).data), [['2027-01-15', 'created:EA-1']]);
  assert.deepEqual(lines((await call(jo, '/v1/log/timeline?mine=1')).data), [['2027-01-16', 'created:TODO-2']]);
  assert.deepEqual(lines((await call(jo, '/v1/log/timeline?project=example-app')).data), [['2027-01-15', 'created:EA-1']]);
  assert.deepEqual(lines((await call(ana, '/v1/log/timeline')).data), []);
});
