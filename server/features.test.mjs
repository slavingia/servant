import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStateStore } from './state-store.mjs';
import { testFetch } from './encrypted-test-client.mjs';
import { DatabaseSync } from 'node:sqlite';
import { removedMessage } from './features.mjs';

// Parts of Servant that were removed (features.mjs): an app from before then is told so, config.json can't bring
// one back, and what they stored is left exactly as it was.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-features-'));
process.env.SERVANT_DATA_DIR = directory;
const tokens = { owner: 'features-owner-device', member: 'features-member-device' };
let server, base, state;

const OFF = { channels: false, directMessages: false, secureInbox: false };
// What a server that used channels has in messages.db.
const OLD = `
  CREATE TABLE conversations (id TEXT PRIMARY KEY, kind TEXT, name TEXT, created_at INTEGER);
  CREATE TABLE messages (seq INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id TEXT, user_id TEXT, text TEXT, created_at INTEGER);
  INSERT INTO conversations VALUES ('ch_general', 'channel', 'general', 1), ('dm_one', 'dm', NULL, 2);
  INSERT INTO messages (conversation_id, user_id, text, created_at) VALUES ('ch_general', 'owner', 'Kept from the channel', 3), ('dm_one', 'member', 'Kept from the direct message', 4);`;
function configure(features) {
  // The agent is a command that exists and is never started: only agent routes that never call it are exercised.
  fs.writeFileSync(path.join(directory, 'config.json'), JSON.stringify({
    host: '127.0.0.1', port: 0, name: 'Removed parts test', publicUrl: 'https://features.example.test',
    agent: { command: process.execPath },
    ...(features ? { features } : {}),
  }));
}

before(async () => {
  configure(null);
  const old = new DatabaseSync(path.join(directory, 'messages.db')); old.exec(OLD); old.close();
  state = createStateStore({ directory });
  state.mutate(s => {
    for (const [id, token] of Object.entries(tokens)) {
      s.users[id] = { id, name: `${id} Flags`, role: id === 'owner' ? 'owner' : 'member', agentTier: 3 };
      s.devices[crypto.createHash('sha256').update(token).digest('hex')] = { id: `${id}-device`, userId: id };
    }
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

async function request(route, { who = 'owner', method = 'GET', body } = {}) {
  return testFetch(directory, base + route, {
    method,
    headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: `Bearer ${tokens[who] ?? who}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function api(route, options) {
  const response = await request(route, options);
  const result = await response.json();
  assert.ok(response.ok, `${options?.method || 'GET'} ${route} -> ${response.status}: ${JSON.stringify(result)}`);
  return result;
}
async function refused(route, feature, options) {
  const response = await request(route, options);
  const result = await response.json();
  assert.equal(response.status, 404, `${options?.method || 'GET'} ${route} -> ${response.status}: ${JSON.stringify(result)}`);
  assert.deepEqual(result.error, { code: 'feature_off', message: removedMessage(feature) }, `${route}`);
}
const me = (who = 'owner') => api('/v1/me', { who }).then(r => r.features);

const stored = () => {
  const db = new DatabaseSync(path.join(directory, 'messages.db'), { readOnly: true });
  try { return JSON.stringify(['conversations', 'messages'].map(table => db.prepare(`SELECT * FROM ${table}`).all())); } finally { db.close(); }
};

test('channels and direct messages: an old app is told they are off and has none to show; what they held stays', async () => {
  const before = stored();
  assert.match(before, /Kept from the channel.*Kept from the direct message/);
  for (const who of ['owner', 'member']) {
    assert.deepEqual(await me(who), OFF);
    assert.deepEqual(await api('/v1/conversations', { who }), { conversations: [] }, 'the list it asks for again and again');
  }
  for (const [route, options] of [
    ['/v1/conversations', { method: 'POST', body: { name: 'another-room' } }], ['/v1/conversations/ch_general'], ['/v1/conversations/ch_general/messages'],
    ['/v1/conversations/ch_general/messages', { method: 'POST', body: { text: 'nope' } }], ['/v1/conversations/dm_one/threads/2'],
    ['/v1/channels/browse'], ['/v1/messages/1', { method: 'PATCH', body: { text: 'edited' } }], ['/v1/messages/1', { method: 'DELETE' }],
    ['/v1/messages/1/reactions', { method: 'POST', body: { emoji: '👍', active: true } }], ['/v1/search?q=kept'], ['/v1/releases/latest'],
  ]) await refused(route, route.split(/[/?]/)[2], options);
  assert.equal(stored(), before);
  assert.equal((await request('/v1/conversations', { who: 'nobody' })).status, 401, 'only people on the server are answered');
});

test('everything else still works', async () => {
  assert.ok((await api('/v1/people')).people.some(p => p.id === 'member'));
  assert.equal((await api('/v1/people/me', { method: 'PATCH', body: { name: 'owner Flags' } })).user.name, 'owner Flags');
  assert.ok(Array.isArray((await api('/v1/chats?scope=org')).chats));
  assert.ok(Array.isArray((await api('/v1/projects')).projects));
  assert.equal(typeof (await api('/v1/notifications')).registered, 'boolean');
  assert.ok(await api('/v1/presence', { method: 'POST', body: { active: true, sessionId: 'features-session-1' } }));
  assert.ok(Array.isArray((await api('/v1/leaderboard')).people));
  assert.ok(Array.isArray((await api('/v1/devices')).devices));
});

test('a removed part says so to an app from before it was removed, whatever config.json says', async () => {
  configure({ social: true, secureInbox: true, channels: true, directMessages: true });
  assert.deepEqual(await me(), OFF);
  for (const [route, options] of [['/v1/social'], ['/v1/social/posts'], ['/v1/social/replies', { method: 'POST', body: { text: 'Hello' } }]]) await refused(route, 'social', options);
  for (const address of ['file-drop', 'feedback', 'code-requests', 'inbox', 'recordings', 'todos', 'log/timeline', 'work-log', 'saved-messages', 'documents', 'wiki', 'lexicon', 'channels', 'conversations/ch_general', 'messages/1', 'search', 'releases/latest']) await refused(`/v1/${address}`, address.split('/')[0]);
  const contact = await fetch(base + '/contact');
  assert.equal(contact.status, 410); assert.match(await contact.text(), /This page is closed/, 'a visitor with a saved link is told in words');
  assert.equal((await request('/v1/social', { who: 'nobody' })).status, 401, 'only people on the server are answered');
});
