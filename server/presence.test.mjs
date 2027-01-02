import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTeam } from './team.mjs';

function fixture(t, persistent = false) {
  const people = {
    owner: { id: 'owner', name: 'Owner', role: 'owner' },
    member: { id: 'member', name: 'Member', role: 'member' },
    outsider: { id: 'outsider', name: 'Outsider', role: 'member' },
  };
  const dir = persistent ? fs.mkdtempSync(path.join(os.tmpdir(), 'servant-presence-')) : null;
  const instances = [];
  const open = () => {
    const m = createTeam({ file: dir ? path.join(dir, 'messages.db') : ':memory:', users: () => people, agentName: () => 'Agent' });
    instances.push(m);
    return m;
  };
  const first = open();
  t.after(() => {
    for (const m of instances) m.close();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });
  const route = async (m, userId, method, routePath, body = {}, extra = {}) => {
    let response;
    const context = {
      user: people[userId], method, parts: routePath.split('?')[0].split('/').filter(Boolean), url: new URL(routePath, 'http://local'),
      cors: {}, readBody: async () => body,
      send: (_res, status, data) => { response = { status, data }; },
      fail: (_res, status, code) => { response = { status, code }; },
      ...extra,
    };
    try { await m.handle({}, {}, context); }
    catch (error) {
      if (!error.status) throw error;
      response = { status: error.status, code: error.code };
    }
    return response;
  };
  const replay = async (m, userId, after) => {
    const res = new EventEmitter();
    const blocks = [];
    res.writeHead = () => {};
    res.write = block => { blocks.push(block); return true; };
    res.end = () => res.emit('close');
    const routePath = `/v1/events?after=${after}`;
    await m.handle({}, res, {
      user: people[userId], method: 'POST', parts: ['v1', 'events'], url: new URL(routePath, 'http://local'), cors: {},
      readBody: async () => ({}), send: () => assert.fail('Unexpected response'), fail: () => assert.fail('Unexpected error'),
    });
    res.emit('close');
    return blocks.filter(b => b.includes('event:')).map(block => ({
      event: block.match(/event: (.+)\n/)[1], data: JSON.parse(block.match(/data: (.+)\n/)[1]),
    }));
  };
  const head = m => m.db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM live_events').get().id;
  return { first, people, open, route, replay, head };
}

test('presence leases persist, combine multiple sessions, and expire without changing last seen', async t => {
  const f = fixture(t, true);
  let at = 1000000;
  t.mock.method(Date, 'now', () => at);
  const presence = (m, sessionId, active = true) => f.route(m, 'member', 'POST', '/v1/presence', { sessionId, active });
  const person = async m => (await f.route(m, 'owner', 'GET', '/v1/people')).data.people.find(p => p.id === 'member');
  assert.deepEqual(await person(f.first), { id: 'member', agentTier: 1, name: 'Member', lastSeenAt: null, online: false, owner: false });
  await presence(f.first, 'session-one');
  const second = f.open();
  assert.equal((await person(second)).online, true);
  at += 10000;
  await presence(second, 'session-two');
  at += 10000;
  await presence(f.first, 'session-one', false);
  assert.equal((await person(second)).online, true);
  const lastSeenAt = at;
  at += 50001;
  const expired = await person(second);
  assert.equal(expired.online, false);
  assert.equal(expired.lastSeenAt, lastSeenAt);
  const count = f.head(second);
  await person(f.first);
  assert.equal(f.head(second), count);
});

test('presence validation and authorization prevent invalid writes; replay resolves current state', async t => {
  const f = fixture(t);
  for (const body of [{ active: true }, { active: 'yes', sessionId: 'session-one' }, { active: false, sessionId: '../wrong' }]) {
    assert.equal((await f.route(f.first, 'member', 'POST', '/v1/presence', body)).status, 400);
  }
  const body = { active: true, sessionId: 'session-one' };
  assert.equal((await f.route(f.first, 'member', 'POST', '/v1/presence', body, { isAuthorized: () => false })).status, 401);
  assert.equal(f.first.db.prepare('SELECT COUNT(*) AS n FROM people_presence').get().n, 0);
  const before = f.head(f.first);
  await f.route(f.first, 'member', 'POST', '/v1/presence', body);
  await f.route(f.first, 'member', 'POST', '/v1/presence', { ...body, active: false });
  const events = (await f.replay(f.first, 'owner', before)).filter(e => e.event === 'presence.updated');
  assert.ok(events.length > 0);
  assert.ok(events.every(e => e.data.userId === 'member' && e.data.online === false && e.data.lastSeenAt > 0));
  delete f.people.member;
  assert.equal((await f.replay(f.first, 'owner', before)).some(e => e.event === 'presence.updated'), false);
});

