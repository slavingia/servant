import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStateStore } from './state-store.mjs';
import { testFetch } from './encrypted-test-client.mjs';
import { createMessaging } from './messaging.mjs';

// What a person changes about themselves (PATCH /v1/people/me), and what is left of Deep work: a quiet mode that
// hid People and silenced notifications until the person switched it off. The switch is gone, so someone who had it
// on must not stay silenced by a field nothing can clear any more.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-people-me-'));
process.env.SERVANT_DATA_DIR = directory;
const token = 'people-me-device';
let server, base, state;

before(async () => {
  // The agent is a command that exists and is never started: no route here ever reaches it.
  fs.writeFileSync(path.join(directory, 'config.json'), JSON.stringify({
    host: '127.0.0.1', port: 0, name: 'People test', publicUrl: 'https://people.example.test', agent: { command: process.execPath },
  }));
  state = createStateStore({ directory });
  state.mutate(s => {
    s.users.owner = { id: 'owner', name: 'Jo Park', role: 'owner', agentTier: 3, deepWorkSince: 1 };
    s.devices[crypto.createHash('sha256').update(token).digest('hex')] = { id: 'owner-device', userId: 'owner' };
  });
  const { startServer } = await import('./server.mjs');
  server = await startServer();
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await server?.shutdown();
  state?.close();
  fs.rmSync(directory, { recursive: true, force: true });
});

async function api(route, method = 'GET', body) {
  const response = await testFetch(directory, base + route, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() };
}

test('a person renames themselves; nothing to change is refused', async () => {
  const renamed = await api('/v1/people/me', 'PATCH', { name: '  Jo   Parker ' });
  assert.deepEqual(renamed, { status: 200, body: { user: { id: 'owner', name: 'Jo Parker', role: 'owner' } } });
  const empty = await api('/v1/people/me', 'PATCH', {});
  assert.equal(empty.status, 400);
  assert.equal(empty.body.error.code, 'name_required');
});

test('someone who had Deep work on is shown as anyone else, and an old app cannot switch it on again', async () => {
  const me = await api('/v1/me');
  assert.equal(me.status, 200);
  assert.ok(!('deepWork' in me.body), 'an old app reads a missing answer as off');
  const people = await api('/v1/people');
  assert.ok(people.body.people.length && people.body.people.every(person => !('deepWork' in person)));
  const presence = await api('/v1/presence', 'POST', { sessionId: 'people-me-session-1', active: true });
  assert.equal(presence.status, 200);
  assert.ok(!('deepWork' in presence.body));
  const old = await api('/v1/people/me', 'PATCH', { deepWork: true });
  assert.equal(old.status, 400);
  assert.equal(old.body.error.code, 'name_required');
  assert.equal(state.read().users.owner.deepWorkSince, 1, 'what was saved stays as it was');
});

test('someone who had Deep work on is notified again', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-people-me-msg-'));
  const users = { a: { id: 'a', name: 'Ana Ruiz', role: 'owner' }, b: { id: 'b', name: 'Pat Tester', role: 'member', deepWorkSince: 1 } };
  const messaging = createMessaging({ file: path.join(dir, 'messages.db'), users: () => users, agentName: () => 'Agent', askAgent: async () => 'ok' });
  try {
    const message = messaging.post(messaging.openDm(users.a, ['b']), 'a', 'Are you back?');
    assert.ok(messaging.notificationFor(message.seq, users.b));
  } finally {
    messaging.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
