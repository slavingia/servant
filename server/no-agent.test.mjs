import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStateStore } from './state-store.mjs';
import { testFetch } from './encrypted-test-client.mjs';

// A server whose agent isn't installed, or went missing: people still have their chats and each other.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-no-agent-'));
const saved = process.env.SERVANT_MOTE;
delete process.env.SERVANT_MOTE;
process.env.SERVANT_DATA_DIR = directory;
const hash = token => crypto.createHash('sha256').update(token).digest('hex');
let server, base, state;
before(async () => {
  fs.writeFileSync(path.join(directory, 'config.json'), JSON.stringify({ host: '127.0.0.1', port: 0, name: 'No agent test', publicUrl: '', agent: { command: path.join(directory, 'not-here') } }));
  state = createStateStore({ directory });
  state.mutate(s => { for (const [id, name, role] of [['pat', 'Pat Tester', 'owner'], ['jo', 'Jo Park', 'member']]) { s.users[id] = { id, name, role, agentTier: 3 }; s.devices[hash(`token-${id}`)] = { id: `${id}-device`, userId: id }; } });
  server = await (await import('./server.mjs')).startServer();
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await server?.shutdown(); state?.close(); fs.rmSync(directory, { recursive: true, force: true }); if (saved !== undefined) process.env.SERVANT_MOTE = saved; });
const api = async (who, method, route, body) => {
  const response = await testFetch(directory, `${base}/v1/${route}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer token-${who}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, body: await response.json() };
};

test('without an agent people list, start and share chats and write to each other; asking the agent says what is wrong', async () => {
  assert.deepEqual((await api('pat', 'GET', 'chats')).body.chats, []);
  const made = await api('pat', 'POST', 'chats', { memberIds: ['jo'] });
  assert.equal(made.status, 201);
  const messages = `chats/${made.body.chat.id}/messages`;
  assert.equal((await api('pat', 'POST', messages, { text: 'Are you free at 2?', agent: false })).status, 200);
  assert.equal((await api('jo', 'POST', messages, { text: 'Yes.', agent: false })).status, 200);
  for (const who of ['pat', 'jo']) {
    const asked = await api(who, 'POST', messages, { text: 'Sum this up' });
    assert.deepEqual([asked.status, asked.body.error], [503, { code: 'agent_unavailable', message: "The agent isn't set up on this server yet" }]);
  }
  assert.deepEqual((await api('jo', 'GET', messages)).body.messages.map(m => m.text), ['Are you free at 2?', 'Yes.'], 'what was refused is not kept');
  assert.equal((await api('pat', 'POST', 'chats', { mode: 'live' })).status, 503, 'a prototype is the agent\'s work');
});
