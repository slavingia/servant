import { fakeMote } from "./fake-mote-control.mjs";
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { createAgentTurns } from './agent-turns.mjs';
import { createChatMediaStore } from './chat-media.mjs';
import { acquireWorkerLock, startWorker } from './worker.mjs';
import { createStateStore } from './state-store.mjs';

const people = { a: { id: 'a', name: 'Alice' }, b: { id: 'b', name: 'Bob' } };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-worker-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}
const turnsIn = (directory, answer = async () => 'Finished') => createAgentTurns({ file: path.join(directory, 'agent-turns.db'),
  execute: async turn => { const text = await answer(turn); return { status: 'completed', notification: { kind: 'agent', eventId: turn.id, chatId: turn.chat_id, userId: turn.user_id, text } }; } });
const ask = (turns, chat, text, role = 'owner') => turns.enqueue({ chat: { id: chat, userId: 'a', role, hermesSessionId: `s_${chat}` }, user: people.a, device: { id: 'd' }, text, attachments: [] });
const services = (agentTurns, queued = []) => () => ({ team: { close: () => {} }, agentTurns, push: { enqueue: event => queued.push(event), drain: async () => {}, shutdown: async () => {} } });
async function until(check) {
  for (let i = 0; i < 250; i++) { if (check()) return; await sleep(20); }
  throw new Error('Timed out waiting for test process');
}

test('worker ownership excludes another process and becomes available after process death', async t => {
  const dir = fixture(t);
  const code = `import { acquireWorkerLock } from ${JSON.stringify(new URL('./worker.mjs', import.meta.url).href)};
    acquireWorkerLock(process.argv[1]); global.gc(); console.log('locked'); setInterval(()=>{global.gc()},1000);`;
  const child = spawn(process.execPath, ['--expose-gc', '--input-type=module', '-e', code, dir], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const closed = once(child, 'close');
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await closed; });
  await until(() => output.includes('locked'));
  assert.throws(() => acquireWorkerLock(dir), /Another Servant worker/);
  child.kill('SIGKILL');
  await closed;
  const release = acquireWorkerLock(dir);
  release(); release();
});

test('worker shutdown waits for its current answer and leaves queued messages for its replacement', async t => {
  const dir = fixture(t);
  const started = deferred(), finish = deferred(), queued = [];
  const turns = turnsIn(dir, async () => { started.resolve(); return finish.promise; });
  ask(turns, 'cht_one', 'first'); ask(turns, 'cht_one', 'second');
  const worker = await startWorker({ directory: dir, intervalMs: 0, createServices: services(turns, queued) });
  const running = worker.tickPrivate();
  await started.promise;
  let finished = false;
  const stopping = worker.shutdown().then(() => { finished = true; });
  await sleep(20);
  assert.equal(finished, false);
  finish.resolve('Finished before exit');
  await running; await stopping;
  const next = turnsIn(dir);
  try {
    assert.deepEqual(next.latest('cht_one').map(turn => turn.status).sort(), ['completed', 'queued']);
    assert.deepEqual(queued.map(event => event.text), ['Finished before exit'], 'the answer is announced before it exits');
    const release = acquireWorkerLock(dir); release();
  } finally { next.close(); }
});

test('a worker asked to stop while a reply never ends gives up after its patience and takes new work again', async t => {
  const dir = fixture(t);
  const started = deferred(), finish = deferred();
  let asked = 0;
  const turns = turnsIn(dir, async () => { if (++asked > 1) return 'Second answered'; started.resolve(); return finish.promise; });
  ask(turns, 'cht_one', 'first');
  const worker = await startWorker({ directory: dir, intervalMs: 0, createServices: services(turns) });
  const running = worker.tickPrivate();
  await started.promise;
  const stopping = worker.shutdown({ patienceMs: 30 });
  assert.equal(await worker.tickPrivate(), false);  // while it drains, nothing new starts
  assert.equal(await stopping, false);  // the reply did not end: the worker did not close
  assert.throws(() => acquireWorkerLock(dir), /Another Servant worker/);  // and still owns the data
  finish.resolve('First answered late');
  await running;
  ask(turns, 'cht_one', 'second');
  await worker.tickPrivate();
  assert.deepEqual(turns.latest('cht_one').map(turn => turn.status), ['completed', 'completed']);
  assert.equal(await worker.shutdown({ patienceMs: 1000 }), true);  // asked again with nothing running, it closes
  const release = acquireWorkerLock(dir); release();
});

test('production worker entrypoint starts, answers waiting messages through the configured agent, and exits gracefully', async t => {
  const dir = fixture(t);
  const agent = fakeMote(dir, { reply: 'Production worker fixture complete' });
  const store = createStateStore({ directory: dir });
  store.mutate(s => { s.users = { a: { ...people.a, role: 'member', agentTier: 3 } }; s.devices = { x: { id: 'd', userId: 'a' } };
    s.chats = { cht_one: { id: 'cht_one', userId: 'a', role: 'member', hermesSessionId: 's_cht_one', title: 'Test', createdAt: 1, updatedAt: 1 } }; });
  store.close();
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ agentAccess: 'limited' }));
  const seed = createAgentTurns({ file: path.join(dir, 'agent-turns.db'), execute: async () => assert.fail('only the worker answers') });
  ask(seed, 'cht_one', 'production fixture', 'member');
  const child = spawn(process.execPath, [new URL('./worker.mjs', import.meta.url).pathname], {
    env: { ...process.env, ...agent.env, SERVANT_DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const closed = once(child, 'close');
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await closed; seed.close(); });
  await until(() => output.includes('durable worker ready'));
  await until(() => seed.latest('cht_one')[0]?.status === 'completed');
  const media = createChatMediaStore(path.join(dir, 'chat-media.db'));
  try { assert.equal(media.last('cht_one').text, 'Production worker fixture complete'); } finally { media.close(); }
  const [sent] = agent.sent();
  assert.match(sent.text, /production fixture/);
  assert.match(sent.home, /\/agent\/member$/, 'limited access goes to the agent with no tools');
  assert.deepEqual(sent.tools, []);
  child.kill('SIGTERM');
  assert.deepEqual(await closed, [0, null], output);
  const release = acquireWorkerLock(dir); release();
});

