import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { activityProps, createLiveActivities } from './live-activities.mjs';

function rig(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-live-activities-'));
  let now = 1_000_000;
  const turns = {}, sent = [];
  const result = { ok: true };
  const store = createLiveActivities({ file: path.join(dir, 'live.db'), latest: id => turns[id] || null, clock: () => now,
    send: async (activity, message) => { sent.push({ activity, ...message }); return typeof result.next === 'function' ? result.next() : result; }, log: () => {} });
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { store, turns, sent, result, advance: ms => { now += ms; } };
}
const token = 'a'.repeat(64);

test('props say what the reply is doing, the same way the app does', () => {
  assert.deepEqual(activityProps({ status: 'running', activity: 'Reading files', startedAt: 5, stepCount: 3 }, { chatId: 'cht_1', title: 'Taxes' }),
    { chatId: 'cht_1', title: 'Taxes', line: 'Reading files', state: 'working', startedAt: 5, steps: 3 });
  assert.equal(activityProps({ status: 'running' }, { chatId: 'c' }).line, 'Thinking');
  assert.equal(activityProps({ status: 'queued' }, { chatId: 'c' }).line, 'Up next');
  assert.equal(activityProps({ status: 'failed' }, { chatId: 'c' }).state, 'failed');
  assert.equal(activityProps({ status: 'interrupted' }, { chatId: 'c' }).line, 'Cut off before it finished');
  assert.equal(activityProps(null, { chatId: 'c', title: '' }).title, 'Agent');
});

test('a running reply is pushed when it changes, no faster than every four seconds, and ended when done', async t => {
  const { store, turns, sent, advance } = rig(t);
  turns.cht_1 = { status: 'running', activity: 'Thinking', startedAt: 10, stepCount: 0 };
  store.register({ token, chatId: 'cht_1', userId: 'u1', title: 'Plan the trip', accent: '#123456', app: 'com.example.servant' });
  await store.tick();
  assert.equal(sent.length, 0, 'what the app started with is not sent again');
  turns.cht_1 = { ...turns.cht_1, activity: 'Searching the web', stepCount: 1 };
  await store.tick();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].event, 'update');
  assert.deepEqual(sent[0].activity, { token, app: 'com.example.servant', environment: 'production' });
  assert.deepEqual(sent[0].props, { chatId: 'cht_1', title: 'Plan the trip', line: 'Searching the web', state: 'working', startedAt: 10, steps: 1, accent: '#123456' });
  turns.cht_1 = { ...turns.cht_1, activity: 'Reading files', stepCount: 2 };
  advance(1000); await store.tick();
  assert.equal(sent.length, 1, 'too soon after the last');
  advance(4000); await store.tick();
  assert.equal(sent.length, 2);
  turns.cht_1 = { status: 'completed', startedAt: 10, stepCount: 2 };
  await store.tick();
  assert.equal(sent[2].event, 'end');
  assert.equal(sent[2].props.state, 'replied');
  assert.ok(sent[2].dismissAt > 0);
  assert.deepEqual(store.list('u1'), [], 'gone once ended');
});

test('a token APNs refuses is dropped; only its owner can take a token off; old ones expire', async t => {
  const { store, turns, result, advance } = rig(t);
  turns.c1 = { status: 'running', stepCount: 0 };
  turns.c2 = { status: 'running', stepCount: 0 };
  store.register({ token, chatId: 'c1', userId: 'u1', title: 'One' });
  store.register({ token: 'b'.repeat(64), chatId: 'c2', userId: 'u1', title: 'Two' });
  assert.equal(store.remove({ token, userId: 'someone-else' }), 0);
  result.ok = false; result.invalid = true;
  turns.c1 = { status: 'running', activity: 'Busy', stepCount: 1 };
  await store.tick();
  assert.deepEqual(store.list('u1').map(r => r.chatId), ['c2']);
  assert.equal(store.remove({ chatId: 'c2', userId: 'u1' }), 1);
  store.register({ token, chatId: 'c1', userId: 'u1', title: 'One' });
  advance(9 * 3600 * 1000); await store.tick();
  assert.deepEqual(store.list('u1'), []);
  assert.throws(() => store.register({ token: 'not hex', chatId: 'c1', userId: 'u1' }), /INVALID_TOKEN/);
});
