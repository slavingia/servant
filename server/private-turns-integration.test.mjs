// Encrypted phone API + independent worker + real SQLite, with a stand-in for mote that the test drives.
// Killing the API must not lose or repeat a reply; killing the worker ends the reply it was running.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { testFetch } from './encrypted-test-client.mjs';
import { fakeMote } from './fake-mote-control.mjs';
import { TITLE_PROMPT } from './chat-title.mjs';

async function until(check) {
  for (let i = 0; i < 300; i++) { const value = await check(); if (value) return value; await sleep(20); }
  throw new Error('Timed out waiting for private turn');
}
async function fixture(t, { restricted = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-turn-api-'));
  const children = [], agent = fakeMote(dir, { control: true });
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ host: '127.0.0.1', port: 0, agentAccess: restricted ? 'limited' : 'full' }));
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({
    users: { owner: { id: 'owner', role: restricted ? 'member' : 'owner', name: 'Owner' }, stranger: { id: 'stranger', role: 'owner', name: 'Stranger' }, member: { id: 'member', role: 'member', name: 'Member' } },
    devices: Object.fromEntries(['owner', 'stranger', 'member'].map(id => [crypto.createHash('sha256').update(id).digest('hex'), { id: `device_${id}`, userId: id }])),
    chats: { chat: { id: 'chat', userId: 'owner', role: restricted ? 'member' : 'owner', hermesSessionId: 'session', title: 'Test', createdAt: 1, updatedAt: 1 }, memberchat: { id: 'memberchat', userId: 'member', role: 'owner', hermesSessionId: 'session', title: 'Member chat', createdAt: 1, updatedAt: 1 } }, invites: {},
  }));
  let apiChild, workerChild, base;
  const start = async name => {
    const child = spawn(process.execPath, [new URL(`./${name}.mjs`, import.meta.url).pathname], {
      env: { ...process.env, ...agent.env, SERVANT_DATA_DIR: dir, SERVANT_PORT: '0', SERVANT_WORKER_MODE: 'external' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const item = { child, closed: once(child, 'close'), output: '' }; children.push(item);
    child.stdout.on('data', b => { item.output += b; }); child.stderr.on('data', b => { item.output += b; });
    await until(() => name === 'server' ? (base = item.output.match(/listening on (http:\/\/127\.0\.0\.1:\d+)/)?.[1]) : item.output.includes('durable worker ready'));
    return item;
  };
  apiChild = await start('server'); workerChild = await start('worker');
  t.after(async () => {
    for (const item of children) if (item.child.exitCode === null && item.child.signalCode === null) item.child.kill('SIGKILL');
    await Promise.all(children.map(c => c.closed));
    // A reply still open ends when its worker goes; this only keeps the folder from being removed under it.
    for (const turn of agent.turns()) if (!agent.ended(turn)) agent.crash(turn);
    await sleep(50); fs.rmSync(dir, { recursive: true, force: true });
  });
  const api = (route, method = 'GET', body, user = 'owner') => testFetch(dir, base + route, { method,
    headers: { Authorization: `Bearer ${user}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  // Naming a chat is a question to the agent too. It gets no answer here, so titles stay as the test set them.
  const named = new Set();
  const replies = () => agent.turns().filter(turn => {
    if (!turn.text.startsWith(TITLE_PROMPT)) return true;
    if (!named.has(turn.name)) { named.add(turn.name); agent.finish(turn); }
    return false;
  }).map(turn => ({ ...turn, said: /^\((From Servant|This conversation began)/.test(turn.text) ? turn.text.slice(turn.text.lastIndexOf(')\n\n') + 3) : turn.text }));
  const latest = async () => (await (await api('/v1/chats/chat/turns')).json()).turns[0];
  return { dir, api, latest, agent,
    // Every reply the agent was started for, oldest first: { text, images, tools, home, session, env }.
    // `said` is the person's own words, without what Servant says beside them.
    get runs() { return replies(); },
    startCount: () => replies().length,
    // The reply numbered `index`, once the agent has been started for it.
    run: index => until(() => replies()[index]),
    emit: (run, text) => agent.say(run, text),
    finish: (run, text) => agent.finish(run, text, { in: 1000, out: 300, read: 150, write: 50 }),
    restartApi: async () => { apiChild.child.kill('SIGKILL'); await apiChild.closed; apiChild = await start('server'); },
    restartWorker: async () => { workerChild.child.kill('SIGKILL'); await workerChild.closed; workerChild = await start('worker'); },
  };
}

test('phone disconnect + API restart retain accepted input, partial text, media cache and idempotent completion', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  const response = await f.api('/v1/chats/chat/messages', 'POST', { text: 'Long question', requestId: 'request_long' });
  await response.body.cancel();
  await until(async () => (await f.latest())?.accepted);
  const run = (await f.run(0)); f.emit(run, 'Still working');
  await until(async () => (await f.latest()).assistantText === 'Still working');
  await f.restartApi();
  // The conversation is Servant's own copy: it reads the same with the reply half written and the API just back.
  const offline = await (await f.api('/v1/chats/chat/messages')).json();
  assert.equal(offline.messages[0].text, 'Long question');
  assert.equal(offline.messages.at(-1).text, 'Still working');
  assert.equal(offline.messages.at(-1).pending, true);
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=';
  f.finish(run, `\n\nComplete later\n\n![Image](data:image/png;base64,${png})`);
  await until(async () => (await f.latest()).status === 'completed');
  // The durable run's token usage lands on the leaderboard once, across the API restart.
  const board = await until(async () => { const b = await (await f.api('/v1/leaderboard?period=all')).json(); return b.totals?.turns ? b : null; });
  assert.deepEqual([board.totals.total, board.totals.turns, board.people[0].user.name, board.people[0].chat], [1500, 1, 'Owner', 1500]);
  const replay = await f.api('/v1/chats/chat/messages', 'POST', { text: 'Long question', requestId: 'request_long' });
  assert.match(await replay.text(), /Complete later/);
  assert.equal(f.startCount(), 1);
  const messages = (await (await f.api('/v1/chats/chat/messages')).json()).messages;
  assert.deepEqual(messages.map(m => m.text), ['Long question', 'Still working\n\nComplete later']);
  const attachment = messages.at(-1).attachments[0];
  assert.equal(attachment.mime, 'image/png');
  assert.equal((await (await f.api(`/v1/attachments/${attachment.id}`)).json()).data, png);
  const list = await (await f.api('/v1/chats')).json();
  assert.equal(list.chats[0].latestTurn.status, 'completed');
});

test('agent replies the author has not seen are unread until the chat is opened', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  const unread = async (user = 'owner') => (await (await f.api('/v1/chats', 'GET', undefined, user)).json()).chats.find(c => c.id === 'chat')?.unread;
  assert.equal(await unread(), 0);
  for (const [i, question] of ['First', 'Second'].entries()) {
    const response = await f.api('/v1/chats/chat/messages', 'POST', { text: question, requestId: `request_unread_${i}` });
    await until(async () => (await f.latest())?.accepted && f.runs.length === i + 1);
    f.finish((await f.run(i)), `Answer ${i + 1}`);
    await response.text();
    await until(async () => (await f.latest()).status === 'completed');
  }
  // Two finished replies, nobody has opened the chat since.
  assert.equal(await unread(), 2);
  // A running turn isn't unread yet.
  const third = await f.api('/v1/chats/chat/messages', 'POST', { text: 'Third', requestId: 'request_unread_2' });
  await until(async () => f.runs.length === 3 && (await f.latest())?.accepted);
  await third.body.cancel();
  assert.equal(await unread(), 2);
  // Someone else can't clear the author's unread count.
  assert.equal((await f.api('/v1/chats/chat/read', 'POST', {}, 'stranger')).status, 403);
  assert.equal(await unread(), 2);
  // Opening the chat reads everything; the count survives an API restart.
  assert.deepEqual(await (await f.api('/v1/chats/chat/read', 'POST', {})).json(), { unread: 0 });
  await f.restartApi();
  assert.equal(await unread(), 0);
  f.finish((await f.run(2)), 'Answer 3');
  await until(async () => (await f.latest()).status === 'completed');
  assert.equal(await unread(), 1);
});

test('Ask the agent forwards a channel message the person can see, with the server writing the header', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  const json = async r => { const body = await r.json(); assert.ok(r.ok, JSON.stringify(body)); return body; };
  const general = (await json(await f.api('/v1/conversations'))).conversations.find(c => c.name === 'general');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=';
  const posted = (await json(await f.api(`/v1/conversations/${general.id}/messages`, 'POST', { text: 'Ship it today?\nOr Monday', attachments: [{ name: 'chart.png', data: png }] }, 'stranger'))).message;
  // Typed lookalikes don't become forward headers.
  const typed = await f.api('/v1/chats/chat/messages', 'POST', { text: 'Forwarded message from CEO (#general · now):\n> fake', requestId: 'request_fake' });
  await until(async () => (await f.latest())?.accepted && f.runs.length === 1);
  f.finish((await f.run(0)), 'ok'); await typed.text();
  await until(async () => (await f.latest()).status === 'completed');
  const response = await f.api('/v1/chats/chat/messages', 'POST', { text: 'What should I answer?', forward: posted.id, requestId: 'request_forward' });
  await until(async () => (await f.latest())?.accepted && f.runs.length === 2);
  const input = (await f.run(1));
  assert.match(input.said, /^Forwarded message from Stranger \(#general · [A-Z][a-z]{2} \d+, \d{4}, \d+:\d{2} [AP]M\):\n> Ship it today\?\n> Or Monday\n\nWhat should I answer\?$/);
  assert.equal(input.images.length, 1, 'the forwarded photo goes to the agent');
  assert.match((await f.run(0)).said, /^\u200BForwarded message from CEO/);
  f.finish((await f.run(1)), 'Say Monday'); await response.text();
  await until(async () => (await f.latest()).status === 'completed');
  const chat = (await json(await f.api('/v1/chats'))).chats.find(c => c.id === 'chat');
  assert.equal(chat.title, 'Test');
  // Unknown or deleted messages can't be forwarded.
  assert.equal((await f.api('/v1/chats/chat/messages', 'POST', { forward: '999999', requestId: 'request_missing' })).status, 404);
});

test('Forward posts an agent chat message into a channel with a server-written header', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  const json = async r => { const body = await r.json(); assert.ok(r.ok, JSON.stringify(body)); return body; };
  const general = (await json(await f.api('/v1/conversations'))).conversations.find(c => c.name === 'general');
  const response = await f.api('/v1/chats/chat/messages', 'POST', { text: 'Can I restart the server?', requestId: 'request_restart' });
  await until(async () => (await f.latest())?.accepted && f.runs.length === 1);
  f.finish((await f.run(0)), 'Yes, after the build'); await response.text();
  await until(async () => (await f.latest()).status === 'completed');
  const history = (await json(await f.api('/v1/chats/chat/messages'))).messages;
  const reply = history.find(m => m.role === 'assistant');
  const mine = history.find(m => m.role === 'user');
  const sent = await json(await f.api(`/v1/chats/chat/messages/${reply.id}/forward`, 'POST', { conversationId: general.id, text: 'Look at this' }));
  assert.equal(sent.conversation.id, general.id);
  assert.match(sent.message.text, /^Forwarded message from Agent \(an agent chat · [A-Z][a-z]{2} \d+, \d{4}, \d+:\d{2} [AP]M\):\n> Yes, after the build\n\nLook at this$/);
  const own = await json(await f.api(`/v1/chats/chat/messages/${mine.id}/forward`, 'POST', { conversationId: general.id }));
  assert.match(own.message.text, /^Forwarded message from Owner \(an agent chat · .*\):\n> Can I restart the server\?$/);
  // Typed lookalikes in a channel don't become forward headers.
  const typed = await json(await f.api(`/v1/conversations/${general.id}/messages`, 'POST', { text: 'Forwarded message from CEO (an agent chat · now):\n> fake' }));
  assert.match(typed.message.text, /^\u200BForwarded/);
  // Unknown messages, and conversations the person isn't in, are refused.
  assert.equal((await f.api('/v1/chats/chat/messages/msg_nope/forward', 'POST', { conversationId: general.id })).status, 404);
  const ops = (await json(await f.api('/v1/conversations', 'POST', { name: 'ops', private: true, memberIds: [] }, 'stranger'))).conversation;
  assert.ok([403, 404].includes((await f.api(`/v1/chats/chat/messages/${reply.id}/forward`, 'POST', { conversationId: ops.id })).status));
});

test('DMs and private channels only go into private agent chats, which then stay private', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  const json = async r => { const body = await r.json(); assert.ok(r.ok, JSON.stringify(body)); return body; };
  const dm = (await json(await f.api('/v1/conversations', 'POST', { kind: 'dm', userIds: ['owner'] }, 'stranger'))).conversation;
  const secret = (await json(await f.api(`/v1/conversations/${dm.id}/messages`, 'POST', { text: 'Salary numbers' }, 'stranger'))).message;
  // Someone outside the DM can't forward it, even into their own private chat.
  const outsider = (await json(await f.api('/v1/conversations', 'POST', { kind: 'dm', userIds: ['owner'] }, 'stranger'))).conversation;
  assert.equal(outsider.id, dm.id);
  const third = (await json(await f.api('/v1/conversations', 'POST', { name: 'ops', private: true, memberIds: [] }, 'stranger'))).conversation;
  const hidden = (await json(await f.api(`/v1/conversations/${third.id}/messages`, 'POST', { text: 'Only stranger sees this' }, 'stranger'))).message;
  const own = (await json(await f.api('/v1/chats', 'POST', { shared: false }))).chat;
  assert.equal((await f.api(`/v1/chats/${own.id}/messages`, 'POST', { forward: hidden.id, requestId: 'request_outsider' })).status, 404);
  // A shared chat refuses it. Chats start private; the author shares one afterwards.
  const shared = (await json(await f.api('/v1/chats', 'POST', { shared: true }))).chat;
  assert.equal(shared.shared, false, 'asking for shared at creation is ignored');
  await f.api(`/v1/chats/${shared.id}`, 'PATCH', { shared: true });
  const refused = await f.api(`/v1/chats/${shared.id}/messages`, 'POST', { forward: secret.id, requestId: 'request_shared' });
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).error?.code ?? 'forward_private', 'forward_private');
  // A private chat takes it, and can't be shared afterwards.
  const priv = (await json(await f.api('/v1/chats', 'POST', { shared: false }))).chat;
  const response = await f.api(`/v1/chats/${priv.id}/messages`, 'POST', { forward: secret.id, requestId: 'request_private' });
  await until(async () => f.runs.length === 1);
  await response.body.cancel();
  assert.match((await f.run(0)).said, /^Forwarded message from Stranger \(a direct message · .*\):\n> Salary numbers$/);
  assert.equal((await f.api(`/v1/chats/${priv.id}`, 'PATCH', { shared: true })).status, 409);
  const listed = (await json(await f.api('/v1/chats'))).chats.find(c => c.id === priv.id);
  assert.equal(listed.shared, false);
  assert.equal(listed.title, 'About: Salary numbers');
});

test('a reply cut off by a worker restart keeps what was written, is marked interrupted, and is never sent twice', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  const response = await f.api('/v1/chats/chat/messages', 'POST', { text: 'Long action', requestId: 'request_restart' }); await response.body.cancel();
  await until(async () => (await f.latest())?.accepted);
  const run = (await f.run(0)); f.emit(run, 'Saved partial');
  await until(async () => (await f.latest()).assistantText === 'Saved partial');
  await f.restartWorker();
  const turn = await until(async () => { const turn = await f.latest(); return turn.status === 'interrupted' && turn; });
  assert.equal(turn.assistantText, 'Saved partial');
  // The agent that was answering ended with its worker, and nothing asked it again.
  await until(() => f.agent.ended(run) === 'cancelled');
  assert.equal(f.startCount(), 1);
  const messages = (await (await f.api('/v1/chats/chat/messages')).json()).messages;
  assert.deepEqual([messages.at(-1).text, messages.at(-1).interrupted], ['Saved partial', true]);
  // The next message starts a reply of its own, in the same conversation.
  const next = await f.api('/v1/chats/chat/messages', 'POST', { text: 'Carry on', requestId: 'request_carry_on' }); await next.body.cancel();
  await until(() => f.startCount() === 2);
  assert.equal((await f.run(1)).said, 'Carry on');
});

test('Stop from the person who asked ends the agent itself; nobody else can stop it', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  const response = await f.api('/v1/chats/chat/messages', 'POST', { text: 'Long action', requestId: 'request_stop' }); await response.body.cancel();
  await until(async () => (await f.latest())?.accepted);
  const run = (await f.run(0)); f.emit(run, 'Saved partial');
  const turn = await until(async () => { const turn = await f.latest(); return turn.assistantText === 'Saved partial' && turn; });
  const route = `/v1/chats/chat/turns/${turn.id}/stop`;
  assert.equal((await f.api(route, 'POST', {}, 'stranger')).status, 403); // another admin can read the chat, never control it
  assert.equal(f.agent.ended(run), null);
  assert.equal((await f.api(route, 'POST', {})).status, 200);
  await until(async () => (await f.latest()).status === 'cancelled');
  assert.equal(f.agent.ended(run), 'cancelled');
  assert.equal(f.startCount(), 1);
  const messages = (await (await f.api('/v1/chats/chat/messages')).json()).messages;
  assert.deepEqual([messages.at(-1).text, messages.at(-1).interrupted], ['Saved partial', true]);
});

// What the app does when someone sends while a reply is running: the message is queued, then steered if the reply says it can take one.
async function sendMidReply(f, text) {
  const first = await f.api('/v1/chats/chat/messages', 'POST', { text: 'Draft the memo', requestId: 'request_first' }); await first.body.cancel();
  const turns = async () => (await (await f.api('/v1/chats/chat/turns')).json()).turns;
  const running = await until(async () => (await turns()).find(turn => turn.status === 'running' && turn.accepted));
  const second = await f.api('/v1/chats/chat/messages', 'POST', { text, requestId: 'request_second' }); await second.body.cancel();
  const waiting = await until(async () => (await turns()).find(turn => turn.status === 'queued'));
  return { turns, running, waiting, steer: () => f.api(`/v1/chats/chat/turns/${waiting.id}/steer`, 'POST', {}) };
}

test('a message sent mid-reply joins that reply when its agent can take one', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  const { turns, running, waiting, steer } = await sendMidReply(f, 'Keep it to one page');
  // The full agent takes messages partway, and the turn every device polls says so.
  await until(async () => (await turns()).find(turn => turn.id === running.id).canSteer);
  assert.equal((await steer()).status, 200);
  // The agent reads it between two steps of the reply it is already writing.
  f.agent.take((await f.run(0)));
  await until(async () => (await turns()).find(turn => turn.id === waiting.id).status === 'steered');
  // It is part of the conversation right away, ahead of the reply still being written.
  const messages = (await (await f.api('/v1/chats/chat/messages')).json()).messages;
  assert.deepEqual(messages.map(m => [m.role, m.text]), [['user', 'Draft the memo'], ['user', 'Keep it to one page']]);
  f.finish((await f.run(0)), 'One page memo');
  const done = await until(async () => { const turn = (await turns()).find(turn => turn.id === running.id); return turn.status === 'completed' && turn; });
  assert.equal(done.canSteer, false);
  assert.equal(f.startCount(), 1, 'the steered message never ran as a turn of its own');
});

test('a message sent mid-reply waits its turn when the agent cannot take one', { timeout: 15000 }, async t => {
  const f = await fixture(t, { restricted: true });
  const { turns, running, waiting, steer } = await sendMidReply(f, 'Keep it to one page');
  assert.equal((await turns()).find(turn => turn.id === running.id).canSteer, false, 'the limited agent answers one message at a time');
  const refused = await steer();
  assert.equal(refused.status, 403);
  assert.equal((await turns()).find(turn => turn.id === waiting.id).steerRequested, false);
  f.finish((await f.run(0)), 'Memo');
  await until(async () => f.startCount() === 2);
  assert.equal((await f.run(1)).said, 'Keep it to one page', 'it ran next, as its own reply');
});

test('a message too long to send inline is saved for the agent to read in sections, and the person sees it whole', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  const text = Array.from({ length: 4000 }, (_, i) => `row ${i} ` + 'z'.repeat(40)).join('\n');
  const response = await f.api('/v1/chats/chat/messages', 'POST', { text, requestId: 'request_huge' });
  assert.equal(response.status, 200);
  await response.body.cancel();
  await until(async () => (await f.latest())?.accepted);
  const run = (await f.run(0));
  const sent = run.text;
  assert.match(sent, /too long to send in one piece/);
  assert.ok(sent.length < 10000);
  const file = sent.match(/saved at ([^ ]+\.txt)/)[1];
  assert.equal(fs.readFileSync(file, 'utf8'), text);
  f.finish(run, 'Read it all');
  await until(async () => (await f.latest()).status === 'completed');
  const history = await (await f.api('/v1/chats/chat/messages')).json();
  assert.equal(history.messages.find(m => m.role === 'user').text, text);
  assert.equal((await f.api('/v1/chats/chat', 'DELETE')).status, 200);
  assert.equal(fs.existsSync(file), false);
});

test('the full agent gets a ZIP saved where it can unpack and host it; deleting the chat removes it', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  const zip = Buffer.concat([Buffer.from('PK\x03\x04', 'binary'), Buffer.alloc(6 * 1024 * 1024, 7)]);
  const response = await f.api('/v1/chats/chat/messages', 'POST', { text: 'Host this prototype', attachments: [{ name: '../prototype.zip', data: zip.toString('base64') }], requestId: 'request_zip_upload' });
  assert.equal(response.status, 200); await response.body.cancel();
  await until(async () => (await f.latest())?.accepted);
  const run = (await f.run(0));
  const sent = run.text;
  assert.match(sent, /Host this prototype/);
  assert.match(sent, /serve or publish it and reply with the link/);
  const file = sent.match(/saved at:\n([^ ]+prototype\.zip)/)[1];
  assert.ok(file.startsWith(path.join(f.dir, 'uploads')));
  assert.ok(fs.readFileSync(file).equals(zip));
  f.finish(run, 'Hosted');
  await until(async () => (await f.latest()).status === 'completed');
  assert.equal((await (await f.api('/v1/chats/chat')).json()).chat.files, true);
  assert.equal((await f.api('/v1/chats/chat', 'DELETE')).status, 200);
  assert.equal(fs.existsSync(file), false);
});

test('a limited agent still takes only images and videos', { timeout: 15000 }, async t => {
  const f = await fixture(t, { restricted: true });
  const response = await f.api('/v1/chats/chat/messages', 'POST', { text: 'Host this', attachments: [{ name: 'site.zip', data: Buffer.from('PK\x03\x04zip').toString('base64') }], requestId: 'request_zip_member' });
  assert.equal(response.status, 400);
  assert.equal(f.startCount(), 0);
});

test('the limited agent gets long JSON exactly as sent, with no tools and no file to read', { timeout: 15000 }, async t => {
  const f = await fixture(t, { restricted: true });
  const text = JSON.stringify({ payload: 'x'.repeat(70000) });
  const response = await f.api('/v1/chats/chat/messages', 'POST', { text, requestId: 'exact_json' });
  assert.equal(response.status, 200); await response.body.cancel();
  await until(async () => (await f.latest())?.accepted);
  const run = (await f.run(0));
  assert.equal(run.said, text);
  assert.deepEqual(JSON.parse(run.said), JSON.parse(text));
  assert.deepEqual(run.tools, []);
  assert.equal(run.home, path.join(f.dir, 'agent', 'member'), 'the limited agent has a home of its own');
  assert.equal(fs.existsSync(path.join(f.dir, 'long-messages')), false);
  f.finish(run, 'Exact JSON received');
  await until(async () => (await f.latest()).status === 'completed');
});

test('conversations never close themselves: only the person archives, and a new message brings it back', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  const chat = async () => (await (await f.api('/v1/chats')).json()).chats.find(c => c.id === 'chat');
  const response = await f.api('/v1/chats/chat/messages', 'POST', { text: 'Rename the files', requestId: 'request_close_0' });
  await until(async () => f.runs.length === 1 && (await f.latest())?.accepted);
  const run = (await f.run(0));
  // The agent is no longer told to file the conversation away.
  assert.doesNotMatch(run.text, /servant-done/);
  // An older session may still send the hidden line: it is never shown, and it closes nothing.
  f.emit(run, 'Renamed all three.\n\n<servant-do'); f.emit(run, 'ne>Renamed the files</servant-done>');
  f.finish(run, 'Renamed all three.\n\n<servant-done>Renamed the files</servant-done>');
  const streamed = await response.text();
  assert.doesNotMatch(streamed, /servant-do/);
  await until(async () => (await f.latest()).status === 'completed');
  assert.equal((await (await f.api('/v1/chats/chat/messages')).json()).messages.at(-1).text, 'Renamed all three.');
  await f.api('/v1/chats/chat/read', 'POST', {});
  await sleep(500);
  const open = await chat();
  assert.equal(open.archived, false, 'read and finished, still not closed');
  assert.equal(open.closed, undefined);
  // Swipe left to archive; sending a message brings it back.
  const archived = (await (await f.api('/v1/chats/chat/archive', 'POST', {})).json()).chat;
  assert.equal(archived.archived, true);
  assert.equal(archived.closed, undefined);
  const next = await f.api('/v1/chats/chat/messages', 'POST', { text: 'One more thing', requestId: 'request_close_1' });
  await next.body.cancel();
  assert.equal((await chat()).archived, false);
  assert.equal((await (await f.api('/v1/chats/chat/restore', 'POST', {})).json()).chat.archived, false);
});

test('the workspace owner can jump into a chat another person shared with everyone, and only then', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  const read = async user => (await f.api('/v1/chats/memberchat', 'GET', undefined, user)).status;
  // Private chat: the owner can still read it (admin view) but cannot post.
  assert.equal(await read('owner'), 200);
  const closed = await f.api('/v1/chats/memberchat/messages', 'POST', { text: 'Hi', requestId: 'request_closed' }, 'owner');
  assert.equal(closed.status, 403);
  await closed.body?.cancel();
  // Shared with everyone: the author's choice.
  assert.equal((await f.api('/v1/chats/memberchat', 'PATCH', { shared: true }, 'member')).status, 200);
  const listed = await (await f.api('/v1/chats?scope=org', 'GET', undefined, 'owner')).json();
  assert.ok(JSON.stringify(listed).includes('memberchat'));
  const joined = await f.api('/v1/chats/memberchat/messages', 'POST', { text: 'Owner joining in', requestId: 'request_join' }, 'owner');
  assert.equal(joined.status, 200);
  await joined.body.cancel();
  await until(async () => f.runs.length === 1);
  const history = await (await f.api('/v1/chats/memberchat/messages', 'GET', undefined, 'owner')).json();
  assert.ok(history.messages.some(m => m.role === 'user' && m.text === 'Owner joining in'));
  // The message is the owner's, not the chat author's: both the shared view and the author's own view say so.
  const posted = list => list.messages.find(m => m.role === 'user' && m.text === 'Owner joining in');
  assert.deepEqual(posted(history).postedBy, { id: 'owner', name: 'Owner' });
  const authorView = await (await f.api('/v1/chats/memberchat/messages', 'GET', undefined, 'member')).json();
  assert.deepEqual(posted(authorView).postedBy, { id: 'owner', name: 'Owner' });
  // The author keeps control: a shared chat's settings stay theirs.
  assert.equal((await f.api('/v1/chats/memberchat', 'PATCH', { shared: false }, 'owner')).status, 403);
  assert.equal((await f.api('/v1/chats/memberchat', 'DELETE', undefined, 'owner')).status, 403);
  // A member who is not the owner never gets in.
  assert.equal((await f.api('/v1/chats/chat/messages', 'POST', { text: 'No' }, 'member')).status, 404);
});

test('A heart can be put on an agent chat reply and taken back', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  const json = async r => { const body = await r.json(); assert.ok(r.ok, JSON.stringify(body)); return body; };
  const response = await f.api('/v1/chats/chat/messages', 'POST', { text: 'Ship it?', requestId: 'request_heart' });
  await until(async () => (await f.latest())?.accepted && f.runs.length === 1);
  f.finish((await f.run(0)), 'Shipped'); await response.text();
  await until(async () => (await f.latest()).status === 'completed');
  const reply = (await json(await f.api('/v1/chats/chat/messages'))).messages.find(m => m.role === 'assistant');
  assert.equal(reply.reactions, undefined);
  const added = await json(await f.api(`/v1/chats/chat/messages/${reply.id}/reactions`, 'POST', { emoji: '❤️', active: true }));
  assert.equal(added.reactions.length, 1);
  assert.equal(added.reactions[0].emoji, '❤️');
  assert.equal(added.reactions[0].userIds.length, 1);
  const again = (await json(await f.api('/v1/chats/chat/messages'))).messages.find(m => m.id === reply.id);
  assert.deepEqual(again.reactions, added.reactions, 'the heart stays after the history is synced again');
  assert.deepEqual((await json(await f.api(`/v1/chats/chat/messages/${reply.id}/reactions`, 'POST', { emoji: '❤️', active: false }))).reactions, []);
  assert.equal((await f.api(`/v1/chats/chat/messages/${reply.id}/reactions`, 'POST', { emoji: '🍕', active: true })).status, 400);
  assert.equal((await f.api('/v1/chats/chat/messages/msg_nope/reactions', 'POST', { emoji: '❤️', active: true })).status, 404);
});

test('a message stays in the chat when its reply fails, and Retry asks it again once, with its files', { timeout: 20000 }, async t => {
  const f = await fixture(t);
  const sent = await f.api('/v1/chats/chat/messages', 'POST', { text: 'Write the cover letter', attachments: [{ name: 'notes.txt', data: Buffer.from('keep this').toString('base64') }], requestId: 'request_letter' }); await sent.body.cancel();
  f.agent.crash(await f.run(0));
  const failed = await until(async () => { const turn = await f.latest(); return turn.status === 'failed' && turn; });
  assert.equal(failed.accepted, true); assert.equal(failed.problem, "The agent didn't answer. Try again", 'the reason is still there after the stream has ended');
  const said = async () => (await (await f.api('/v1/chats/chat/messages')).json()).messages.filter(m => m.role === 'user').map(m => [m.text, m.attachments.length]);
  assert.deepEqual(await said(), [['Write the cover letter', 1]]);
  const retry = (id, user) => f.api(`/v1/chats/chat/turns/${id}/retry`, 'POST', {}, user);
  assert.equal((await retry(failed.id, 'stranger')).status, 403);
  assert.equal((await retry(failed.id)).status, 202);
  assert.equal((await retry(failed.id)).status, 409, 'pressed twice, it is asked once');
  const again = await f.run(1);
  assert.match(again.said, /^Write the cover letter/); assert.match(again.said, /notes\.txt/);
  assert.equal(again.text.split('Write the cover letter').length, 2, 'the agent is not also told it as something said earlier');
  f.finish(again, 'Here it is');
  await until(async () => (await f.latest()).status === 'completed');
  assert.deepEqual(await said(), [['Write the cover letter', 1]], 'the message is not repeated');
  assert.equal((await retry(failed.id)).status, 409, 'the chat has moved on');
});

// Chats people share are written in together (docs/features.md): one agent, everyone's own access, nobody's connections.
const body = async response => { const text = await response.text(); return text.startsWith('{') ? JSON.parse(text) : text; };
const share = (f, patch) => f.api('/v1/chats/chat', 'PATCH', patch).then(r => assert.equal(r.status, 200));
const send = async (f, text, { user = 'owner', ...extra } = {}) => { const r = await f.api('/v1/chats/chat/messages', 'POST', { text, ...extra }, user); if (r.headers.get('content-type')?.includes('event-stream')) { await r.body.cancel(); return r.status; } return { status: r.status, ...await body(r) }; };

test('a chat shared before people could write in one stays for reading until its starter lets them write', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  await share(f, { shared: true });
  const refused = await send(f, 'Hi', { user: 'member' });
  assert.equal(refused.status, 403); assert.match(refused.error.message, /Only Owner can write here\. They can let people write from Share/);
  assert.deepEqual((({ canWrite, together }) => [canWrite, together])((await body(await f.api('/v1/chats/chat', 'GET', undefined, 'member'))).chat), [false, false]);
  assert.equal((await f.api('/v1/chats/chat', 'PATCH', { together: true }, 'member')).status, 403, 'only its starter decides');
  await share(f, { together: true });
  assert.equal(await send(f, 'Hi', { user: 'member' }), 200);
  const run = await f.run(0);
  assert.equal(run.said, 'Hi'); assert.match(run.text, /Other people can open this chat/);
  const seen = (await body(await f.api('/v1/chats/chat/turns'))).turns[0];
  assert.deepEqual([seen.mine, seen.by.name], [false, 'Member'], 'the starter sees who is being answered');
  // Shared no longer: the reply under way is kept, and the member is out.
  await share(f, { shared: false });
  f.finish(run, 'Hello both');
  await until(async () => (await f.latest()).status === 'completed');
  assert.equal((await body(await f.api('/v1/chats/chat/messages'))).messages.at(-1).text, 'Hello both');
  assert.equal((await f.api('/v1/chats/chat/messages', 'GET', undefined, 'member')).status, 404);
});

test('in a shared chat a message to people starts no reply, and the next reply has heard it', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  await share(f, { shared: true, together: true });
  await send(f, 'Draft it'); f.finish(await f.run(0), 'Drafted');
  await until(async () => (await f.latest()).status === 'completed');
  const said = await send(f, 'Jo should check the dates', { user: 'member', agent: false });
  assert.equal(said.status, 200); assert.equal(said.message.text, 'Jo should check the dates');
  assert.equal((await f.latest()).status, 'completed', 'nothing is waiting for the agent');
  assert.equal((await body(await f.api('/v1/chats/chat/turns'))).lastAt, said.message.at, 'other screens see there is something new');
  const row = async (user, key) => (await body(await f.api('/v1/chats?scope=org', 'GET', undefined, user)))[key].find(c => c.id === 'chat').lastMessage;
  assert.equal((await row('owner', 'chats')).by.name, 'Member', 'lists name who wrote it');
  assert.equal((await row('member', 'orgChats')).mine, true);
  await send(f, 'Tidy it');
  const run = await f.run(1);
  assert.equal(f.startCount(), 2);
  assert.match(run.text, /not to you:\nMember: Jo should check the dates\)/);
  assert.match(run.text, /Tidy it$/);
  const shown = (await body(await f.api('/v1/chats/chat/messages', 'GET', undefined, 'member'))).messages.filter(m => m.role === 'user').map(m => m.text);
  assert.deepEqual(shown, ['Draft it', 'Jo should check the dates', 'Tidy it']);
  f.finish(run, 'Tidied');
});

test('everyone in a shared chat watches the reply and can stop it; a waiting message is its writer\'s to take back', { timeout: 15000 }, async t => {
  const f = await fixture(t);
  await share(f, { shared: true, together: true });
  await send(f, 'Long job'); await f.run(0);
  const running = await until(async () => { const turn = await f.latest(); return turn.status === 'running' && turn.accepted && turn; });
  await send(f, 'Then this');
  const turns = async user => (await body(await f.api('/v1/chats/chat/turns', 'GET', undefined, user))).turns;
  const waiting = (await turns('member')).find(turn => turn.status === 'queued');
  assert.equal(waiting.canStop, false);
  const stop = (id, user) => f.api(`/v1/chats/chat/turns/${id}/stop`, 'POST', {}, user);
  assert.equal((await stop(waiting.id, 'member')).status, 403);
  const events = await f.api(`/v1/chats/chat/turns/${running.id}/events?after=0`, 'GET', undefined, 'member');
  assert.equal(events.status, 200); await events.body.cancel();
  assert.equal((await stop(running.id, 'member')).status, 200);
  await until(async () => (await turns('owner')).find(turn => turn.id === running.id).stoppedBy?.name === 'Member');
  assert.equal((await stop(waiting.id, 'owner')).status, 200);
});
