import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createStateStore } from './state-store.mjs';
import { testFetch } from './encrypted-test-client.mjs';

const tokens = { owner: 'event-test-owner', member: 'event-test-member', outsider: 'event-test-outsider' };
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
async function until(check, description) {
  for (let i = 0; i < 250; i++) {
    const result = check();
    if (result) return result;
    await sleep(20);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-events-'));
  const children = [], streams = [];
  const state = createStateStore({ directory: dir });
  state.mutate(s => {
    for (const [id, token] of Object.entries(tokens)) {
      s.users[id] = { id, name: id, role: id === 'owner' ? 'owner' : 'member' };
      s.devices[hash(token)] = { id: `${id}-device`, userId: id };
    }
  });
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ host: '127.0.0.1', port: 0 }));
  t.after(async () => {
    for (const stream of streams) await stream.stop();
    for (const { child } of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    const force = setTimeout(() => {
      for (const { child } of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }, 6000);
    try { await Promise.all(children.map(c => c.exited)); }
    finally { clearTimeout(force); }
    state.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  for (let i = 0; i < 2; i++) {
    const child = spawn(process.execPath, [new URL('./server.mjs', import.meta.url).pathname], {
      env: { ...process.env, SERVANT_DATA_DIR: dir, SERVANT_PORT: '0', SERVANT_SHUTDOWN_TIMEOUT_MS: '5000' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    const entry = { child, exited: once(child, 'close'), output: () => output };
    children.push(entry);
    entry.base = await until(() => {
      if (child.exitCode !== null) throw new Error(output);
      return output.match(/listening on (http:\/\/127.0.0.1:\d+)/)?.[1];
    }, 'isolated API startup');
  }
  const request = (index, route, { method = 'GET', body, who = 'owner', signal } = {}) => testFetch(dir, children[index].base + route, {
    method, signal, headers: { Authorization: `Bearer ${tokens[who]}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const api = async (index, route, options) => {
    const response = await request(index, route, options);
    const body = await response.json();
    assert.ok(response.ok, `${response.status}: ${JSON.stringify(body)}`);
    return body;
  };
  const events = async (index, { who = 'member', after, page } = {}) => {
    const controller = new AbortController();
    const response = await request(index, `/v1/events?${new URLSearchParams({ ...(after === undefined ? {} : { after }), ...(page ? { page } : {}) })}`, {
      method: 'POST', body: {}, who, signal: controller.signal,
    });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const stream = { received: [], ended: false, error: null };
    const done = (async () => {
      let buffer = '';
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          let boundary;
          while ((boundary = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            let event, data, id;
            for (const line of block.split('\n')) {
              if (line.startsWith('event:')) event = line.slice(6).trim();
              if (line.startsWith('data:')) data = line.slice(5).trim();
              if (line.startsWith('id:')) id = line.slice(3).trim();
            }
            if (event && data) stream.received.push({ event, data: JSON.parse(data), id });
          }
        }
      } catch (error) {
        if (!controller.signal.aborted) stream.error = error;
      } finally { stream.ended = true; }
    })();
    stream.stop = async () => { controller.abort(); await reader.cancel().catch(() => {}); await done; };
    stream.wait = predicate => until(() => {
      if (stream.error) throw stream.error;
      return stream.received.find(predicate);
    }, 'live event');
    stream.ready = () => stream.wait(e => e.event === 'ready');
    streams.push(stream);
    return stream;
  };
  // Something every open app is told about: the owner changes their name.
  const rename = async (name, index = 0) => { await api(index, '/v1/people/me', { method: 'PATCH', body: { name } }); };
  const stopApi = async index => {
    children[index].child.kill('SIGTERM');
    assert.deepEqual(await children[index].exited, [0, null], children[index].output());
  };
  return { dir, state, api, events, rename, stopApi };
}

test('events cross API processes and resume on the surviving API, each once and in order', { timeout: 20000 }, async t => {
  const f = await fixture(t);
  const live = await f.events(1);
  assert.equal((await live.ready()).data.reset, true);
  await f.rename('Before deploy');
  const received = await live.wait(e => e.event === 'person.updated' && e.data.name === 'Before deploy');
  assert.match(received.id, /^\d+$/);
  await f.stopApi(1);
  await until(() => live.ended, 'old API stream closure');
  await f.rename('During reconnect');
  await f.rename('Still during reconnect');
  const resumed = await f.events(0, { after: received.id });
  assert.equal((await resumed.ready()).data.reset, false);
  const replayed = resumed.received.filter(e => e.event === 'person.updated');
  // What is kept is who changed, never what it was: a replay says how they are now.
  assert.deepEqual(replayed.map(e => e.data.name), ['Still during reconnect', 'Still during reconnect']);
  assert.ok(Number(replayed[0].id) > Number(received.id) && Number(replayed[1].id) > Number(replayed[0].id));
  await f.rename('After reconnect');
  await resumed.wait(e => e.event === 'person.updated' && e.data.name === 'After reconnect');
});

test('what channels and direct messages left in the event log is never sent', { timeout: 20000 }, async t => {
  const f = await fixture(t);
  const initial = await f.events(1);
  const cursor = (await initial.ready()).id;
  await initial.stop();
  const db = new DatabaseSync(path.join(f.dir, 'messages.db'));
  try {
    const old = db.prepare("INSERT INTO live_events (conversation_id, event, payload, recipients, created_at) VALUES ('ch_old', ?, ?, '[\"owner\",\"member\"]', 1)");
    for (const [event, payload] of [['message.created', { messageId: '1' }], ['typing', { userId: 'owner', threadRoot: null }], ['messages.read', { userId: 'owner', messageIds: ['1'], readAt: 1 }], ['conversation.updated', {}], ['conversation.read', {}]]) old.run(event, JSON.stringify(payload));
  } finally { db.close(); }
  await f.rename('New name');
  const resumed = await f.events(1, { after: cursor });
  await resumed.ready();
  assert.deepEqual(resumed.received.filter(e => e.event !== 'ready').map(e => [e.event, e.data.name]), [['person.updated', 'New name']]);
});

test('revoking a device closes its existing event stream before delivering anything new', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  const live = await f.events(1);
  await live.ready();
  await f.api(0, '/v1/devices/member-device', { method: 'DELETE' });
  await f.rename('Must not reach a revoked device');
  await until(() => live.ended, 'revoked stream closure');
  assert.equal(live.received.some(e => e.data.name === 'Must not reach a revoked device'), false);
});

test('future and trimmed cursors explicitly request a fresh snapshot', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  await f.rename('Before pruning');
  const initial = await f.events(1);
  const cursor = Number((await initial.ready()).id);
  await initial.stop();
  await f.rename('Kept after pruning');
  const db = new DatabaseSync(path.join(f.dir, 'messages.db'));
  try { db.prepare('DELETE FROM live_events WHERE id <= ?').run(cursor); }
  finally { db.close(); }
  const stale = await f.events(1, { after: '0' });
  const reset = await stale.ready();
  assert.equal(reset.data.reset, true);
  assert.ok(Number(reset.id) > cursor);
  const future = await f.events(0, { after: String(Number.MAX_SAFE_INTEGER) });
  assert.equal((await future.ready()).data.reset, true);
});

test('a device that keeps reopening the live connection is refused until the minute passes; others are not', { timeout: 30000 }, async t => {
  const f = await fixture(t);
  // Six opens in a row from one device are served (an app coming back, a server restart, a flaky network).
  for (let i = 0; i < 6; i++) { const live = await f.events(1); await live.stop(); }
  // The seventh is refused before a stream is opened, with when to come back.
  await assert.rejects(f.events(1), error => /429/.test(String(error.message)), 'the seventh open in a minute is refused');
  await assert.rejects(f.events(1), error => /429/.test(String(error.message)), 'and stays refused');
  const tab = await f.events(1, { page: 'tab2' });
  await tab.stop(); // another tab of the same browser
  // Someone else's device is served as usual, and the refused device's other requests still work.
  const other = await f.events(1, { who: 'outsider' });
  await other.stop();
  assert.ok(Array.isArray((await f.api(1, '/v1/chats', { who: 'member' })).chats));
});
