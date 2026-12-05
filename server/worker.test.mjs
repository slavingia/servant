import { fakeMote } from "./fake-mote-control.mjs";
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { createMessaging } from './messaging.mjs';
import { createPushService } from './push.mjs';
import { acquireWorkerLock, startWorker } from './worker.mjs';
import { createStateStore } from './state-store.mjs';

const people = { a: { id: 'a', name: 'Alice' }, b: { id: 'b', name: 'Bob' } };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-worker-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}
function messaging(directory, extra = {}) {
  return createMessaging({ file: path.join(directory, 'messages.db'), users: () => people,
    agentName: () => 'Agent', externalWorker: true, askAgent: async () => 'Finished', ...extra });
}
const channel = m => m.createChannel(people.a, { name: 'test', memberIds: ['b'] });
async function until(check) {
  for (let i = 0; i < 250; i++) { if (check()) return; await sleep(20); }
  throw new Error('Timed out waiting for test process');
}

test('API commits a queued agent job and notification outbox atomically without running the agent', t => {
  const dir = fixture(t);
  let calls = 0;
  const m = messaging(dir, { askAgent: async () => { calls++; return 'unexpected'; } });
  try {
    const c = channel(m);
    const message = m.post(c, 'a', '@agent hello');
    assert.equal(calls, 0);
    assert.equal(m.db.prepare('SELECT status FROM agent_jobs WHERE trigger_seq = ?').get(message.seq).status, 'queued');
    assert.equal(m.db.prepare('SELECT COUNT(*) AS n FROM notification_outbox').get().n, 1);
    const before = m.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n;
    m.db.exec("CREATE TRIGGER reject_outbox BEFORE INSERT ON notification_outbox BEGIN SELECT RAISE(ABORT, 'outbox unavailable'); END");
    assert.throws(() => m.post(c, 'a', '@agent do not lose this'), /outbox unavailable/);
    assert.equal(m.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, before);
    assert.equal(m.db.prepare('SELECT COUNT(*) AS n FROM agent_jobs').get().n, 1);
  } finally { m.close(); }
});

test('independent connections claim one agent job once and persist the answer before completion', async t => {
  const dir = fixture(t);
  const finish = deferred(), started = deferred();
  let calls = 0;
  const a = messaging(dir, { askAgent: async ({ onDelta }) => { calls++; onDelta('Partial'); started.resolve(); return finish.promise; } });
  const b = messaging(dir, { askAgent: async () => { calls++; return 'duplicate'; } });
  try {
    const trigger = a.post(channel(a), 'a', '@agent hello');
    const running = a.processAgentJob('worker-a');
    await started.promise;
    assert.equal(await b.processAgentJob('worker-b'), false);
    const working = b.db.prepare('SELECT * FROM agent_jobs WHERE trigger_seq = ?').get(trigger.seq);
    assert.equal(working.status, 'working');
    assert.equal(b.db.prepare('SELECT pending FROM messages WHERE seq = ?').get(working.reply_seq).pending, 1);
    finish.resolve('Complete');
    await running;
    assert.equal(calls, 1);
    assert.equal(b.db.prepare('SELECT status FROM agent_jobs WHERE trigger_seq = ?').get(trigger.seq).status, 'done');
    assert.equal(b.db.prepare('SELECT text FROM messages WHERE seq = ?').get(working.reply_seq).text, 'Complete');
    assert.equal(b.db.prepare('SELECT COUNT(*) AS n FROM notification_outbox').get().n, 2);
  } finally { a.close(); b.close(); }
});

test('push queue-only mode and durable receipts survive outbox acknowledgement failure without duplicate send', async t => {
  const dir = fixture(t);
  const m = messaging(dir);
  const state = { users: people, devices: { b: { id: 'b-device', userId: 'b', push: { platform: 'android', token: 'fake-token' } } } };
  let sent = 0;
  const options = { file: path.join(dir, 'push.db'), state: () => state, mutate: fn => fn(state),
    resolve: event => m.notificationFor(event.messageId, people.b), send: async () => { sent++; return { ok: true }; }, autoDrain: false };
  let push = createPushService(options);
  try {
    m.post(channel(m), 'a', '@Bob hello');
    assert.throws(() => m.drainOutbox(event => { push.enqueue(event); throw new Error('crash before ack'); }), /crash before ack/);
    await sleep(20);
    assert.equal(sent, 0, 'API queue-only mode must never deliver');
    await push.drain();
    assert.equal(sent, 1);
    await push.shutdown();
    push = createPushService(options);
    assert.equal(m.drainOutbox(event => push.enqueue(event)), 1);
    await push.drain();
    assert.equal(sent, 1, 'ack retry after already sent must use receipt');
    assert.equal(m.db.prepare('SELECT COUNT(*) AS n FROM notification_outbox').get().n, 0);
  } finally { await push.shutdown(); m.close(); }
});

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

test('crashed worker jobs become visibly interrupted and are not blindly replayed', async t => {
  const dir = fixture(t);
  const initial = messaging(dir);
  const trigger = initial.post(channel(initial), 'a', '@agent risky request');
  initial.close();
  const code = `import { createMessaging } from ${JSON.stringify(new URL('./messaging.mjs', import.meta.url).href)};
    import { acquireWorkerLock } from ${JSON.stringify(new URL('./worker.mjs', import.meta.url).href)};
    import path from 'node:path';
    const release = acquireWorkerLock(process.argv[1]); process.on('SIGTERM',()=>{release();process.exit(0)});
    const m = createMessaging({file:path.join(process.argv[1],'messages.db'), users:()=>(${JSON.stringify(people)}), agentName:()=> 'Agent', externalWorker:true,
      askAgent:async ({onDelta})=>{ onDelta('Partial answer'); console.log('working'); return new Promise(()=>{}); }});
    void m.processAgentJob('crashed-worker'); setInterval(()=>{},1000);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code, dir], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const closed = once(child, 'close');
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await closed; });
  await until(() => output.includes('working'));
  child.kill('SIGKILL');
  await closed;
  const release = acquireWorkerLock(dir);
  let calls = 0;
  const recovered = messaging(dir, { askAgent: async () => { calls++; return 'unexpected retry'; } });
  try {
    assert.equal(recovered.recoverInterruptedJobs(), 1);
    assert.equal(await recovered.processAgentJob('replacement'), false);
    assert.equal(calls, 0);
    const job = recovered.db.prepare('SELECT * FROM agent_jobs WHERE trigger_seq = ?').get(trigger.seq);
    const reply = recovered.db.prepare('SELECT * FROM messages WHERE seq = ?').get(job.reply_seq);
    assert.equal(job.status, 'interrupted');
    assert.equal(reply.pending, 0);
    assert.match(reply.text, /Partial answer/);
    assert.match(reply.text, /worker restarted/);
  } finally { recovered.close(); release(); }
});

test('worker shutdown waits for its current answer and leaves queued jobs for replacement', async t => {
  const dir = fixture(t);
  const started = deferred(), finish = deferred();
  const m = messaging(dir, { askAgent: async () => { started.resolve(); return finish.promise; } });
  const c = channel(m);
  m.post(c, 'a', '@agent first');
  m.post(c, 'a', '@agent second');
  const queued = [];
  const worker = await startWorker({ directory: dir, intervalMs: 0, createServices: () => ({ messaging: m,
    push: { enqueue: event => queued.push(event), drain: async () => {}, shutdown: async () => {} } }) });
  const running = worker.tickAgent();
  await started.promise;
  let finished = false;
  const stopping = worker.shutdown().then(() => { finished = true; });
  await sleep(20);
  assert.equal(finished, false);
  finish.resolve('Finished before exit');
  await running; await stopping;
  const next = messaging(dir);
  try {
    assert.equal(next.db.prepare("SELECT COUNT(*) AS n FROM agent_jobs WHERE status='done'").get().n, 1);
    assert.equal(next.db.prepare("SELECT COUNT(*) AS n FROM agent_jobs WHERE status='queued'").get().n, 1);
    assert.ok(queued.some(event => event.messageId));
    const release = acquireWorkerLock(dir); release();
  } finally { next.close(); }
});

test('a worker asked to stop while a reply never ends gives up after its patience and takes new work again', async t => {
  const dir = fixture(t);
  const started = deferred(), finish = deferred();
  let asked = 0;
  const m = messaging(dir, { askAgent: async () => { if (++asked > 1) return 'Second answered'; started.resolve(); return finish.promise; } });
  const c = channel(m);
  m.post(c, 'a', '@agent first');
  const worker = await startWorker({ directory: dir, intervalMs: 0, createServices: () => ({ messaging: m,
    push: { enqueue: () => {}, drain: async () => {}, shutdown: async () => {} } }) });
  const running = worker.tickAgent();
  await started.promise;
  const stopping = worker.shutdown({ patienceMs: 30 });
  assert.equal(await worker.tickPrivate(), false);  // while it drains, nothing new starts
  assert.equal(await stopping, false);  // the reply did not end: the worker did not close
  assert.throws(() => acquireWorkerLock(dir), /Another Servant worker/);  // and still owns the data
  finish.resolve('First answered late');
  await running;
  m.post(c, 'a', '@agent second');
  await worker.tickAgent();
  assert.equal(m.db.prepare("SELECT COUNT(*) AS n FROM agent_jobs WHERE status='done'").get().n, 2);
  assert.equal(await worker.shutdown({ patienceMs: 1000 }), true);  // asked again with nothing running, it closes
  const release = acquireWorkerLock(dir); release();
});

test('production worker entrypoint starts, processes durable work through the configured agent, and exits gracefully', async t => {
  const dir = fixture(t);
  const agent = fakeMote(dir, { reply: 'Production worker fixture complete' });
  const store = createStateStore({ directory: dir });
  store.mutate(s => { s.users = people; });
  store.close();
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ agentAccess: 'limited' }));
  const seed = messaging(dir);
  const trigger = seed.post(channel(seed), 'a', '@agent production fixture');
  const child = spawn(process.execPath, [new URL('./worker.mjs', import.meta.url).pathname], {
    env: { ...process.env, ...agent.env, SERVANT_DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const closed = once(child, 'close');
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await closed; seed.close(); });
  await until(() => output.includes('durable worker ready'));
  await until(() => seed.db.prepare('SELECT status FROM agent_jobs WHERE trigger_seq = ?').get(trigger.seq)?.status === 'done');
  assert.equal(seed.db.prepare("SELECT text FROM messages WHERE user_id='agent'").get().text, 'Production worker fixture complete');
  const [sent] = agent.sent();
  assert.match(sent.text, /@agent production fixture/);
  assert.match(sent.home, /\/agent\/member$/, 'limited access goes to the agent with no tools');
  assert.deepEqual(sent.tools, []);
  child.kill('SIGTERM');
  assert.deepEqual(await closed, [0, null], output);
  const release = acquireWorkerLock(dir); release();
});

test('once called into a thread, the agent hears every reply there without another @agent', async t => {
  const dir = fixture(t);
  const m = messaging(dir);
  try {
    const c = channel(m);
    const queued = () => m.db.prepare('SELECT trigger_seq FROM agent_jobs ORDER BY trigger_seq').all().map(r => r.trigger_seq);
    const root = m.post(c, 'a', '@agent the keyboard covers the chat');
    const detail = m.post(c, 'b', 'Samsung keyboard, Fold 7', root.seq);
    m.post(c, 'a', '@Bob can you send a screenshot?', root.seq);
    const both = m.post(c, 'a', '@Bob @agent try again', root.seq);
    m.post(c, 'b', 'unrelated channel message');
    const plain = m.post(c, 'b', 'A thread nobody called the agent into');
    m.post(c, 'a', 'reply there', plain.seq);
    assert.deepEqual(queued(), [root.seq, detail.seq, both.seq], 'replies in its thread, except a side conversation with someone else');
  } finally { m.close?.(); }
});

test('agentShouldReply: a mention anywhere, or any reply in its thread that does not @mention only someone else', async () => {
  const { agentShouldReply } = await import('./messaging.mjs');
  assert.equal(agentShouldReply('@agent hi'), true);
  // @agent calls the agent, in any case and beside punctuation; longer handles and email addresses don't.
  for (const text of ['@agent hi', 'thanks @Agent', '(@AGENT)', '@agent, please', '@agent?', 'hey @agent']) assert.equal(agentShouldReply(text), true, text);
  for (const text of ['@sam hi', '@pat', '@agent-team', 'mail me@agent.com', '@agents', '@agentx']) assert.equal(agentShouldReply(text), false, text);
  // Only @agent: the short form and the product's name no longer call it, and nor does the agent's display name.
  for (const text of ['@s hi', 'hey @s', '@servant hi', 'thanks @Servant', '(@SERVANT)']) assert.equal(agentShouldReply(text), false, text);
  assert.equal(agentShouldReply('@Helper hi', 'Helper'), false);
  assert.equal(agentShouldReply('hi'), false);
  // In a thread it was called into, no mention needed; a reply to someone else by name is a side conversation.
  assert.equal(agentShouldReply('hi', '', true), true);
  assert.equal(agentShouldReply('mail me@example.gov', '', true), true);
  assert.equal(agentShouldReply('@Bob can you check?', '', true), false);
  assert.equal(agentShouldReply('@agent and also this?', '', true), true);
});

test('context is the mention and the message before it; the agent can ask once for more', async t => {
  const dir = fixture(t);
  const calls = [];
  let reply = ['<servant-more-context/>', 'With the history: landscape only, on the Fold'];
  const m = messaging(dir, { askAgent: async args => { calls.push(args); return reply.shift() ?? 'Done'; } });
  try {
    const c = channel(m);
    m.post(c, 'a', 'The keyboard covers the chat');
    m.post(c, 'b', 'Samsung keyboard, Fold 7');
    m.post(c, 'b', 'Only in landscape');
    const ask = m.post(c, 'a', '@agent what is going on?');
    assert.equal(await m.processAgentJob('worker'), true);
    const first = calls[0].text.split('\n\n').at(-1);
    assert.equal(first, 'Bob: Only in landscape\nAlice: @agent what is going on?', 'only the mention and the one before');
    assert.match(calls[0].text, /<servant-more-context\/>/, 'told how to ask for more');
    assert.match(calls[1].text, /Alice: The keyboard covers the chat\nBob: Samsung keyboard, Fold 7/, 'earlier messages on request');
    assert.equal(calls[1].sessionId, calls[0].sessionId);
    const answer = m.db.prepare("SELECT text, thread_root FROM messages WHERE user_id = 'agent' ORDER BY seq DESC").get();
    assert.equal(answer.text, 'With the history: landscape only, on the Fold');
    assert.equal(answer.thread_root, ask.seq, 'answers in a thread under the mention');
    // A quick answer needs no second call.
    reply = ['Sure'];
    m.post(c, 'b', '@agent thanks');
    assert.equal(await m.processAgentJob('worker'), true);
    assert.equal(calls.length, 3);
  } finally { m.close(); }
});

test('queued rapid follow-ups each send their own context once without consuming later messages', async t => {
  const dir = fixture(t);
  const calls = [];
  const m = messaging(dir, { askAgent: async args => { calls.push(args); return `Answer ${calls.length}`; } });
  try {
    const c = channel(m);
    const root = m.post(c, 'a', '@agent the keyboard covers the chat');
    const followUp = m.post(c, 'b', '@agent Samsung keyboard, Fold 7', root.seq);
    const detail = m.post(c, 'b', '@agent Only in landscape', root.seq);
    m.post(c, 'a', '@Bob can you send a screenshot?', root.seq);
    for (const trigger of [root, followUp, detail]) {
      assert.equal(await m.processAgentJob('worker'), true);
      const session = m.db.prepare('SELECT * FROM agent_threads WHERE key = ?').get(`${c.id}:${root.seq}`);
      assert.equal(session.last_seen_seq, trigger.seq);
    }
    assert.equal(await m.processAgentJob('worker'), false);
    assert.deepEqual(calls.map(call => call.text.split('\n\n').at(-1)), [
      'Alice: @agent the keyboard covers the chat',
      'Bob: @agent Samsung keyboard, Fold 7',
      'Bob: @agent Only in landscape',
    ]);
    assert.deepEqual(calls.map(call => call.fresh), [true, false, false]);
    assert.equal(new Set(calls.map(call => call.sessionId)).size, 1);
    assert.ok(calls.every(call => !call.restartText.includes('send a screenshot')));
    assert.deepEqual(m.db.prepare("SELECT text FROM messages WHERE user_id = 'agent' ORDER BY seq").all().map(row => row.text), ['Answer 1', 'Answer 2', 'Answer 3']);
  } finally { m.close(); }
});

test('a mention inside a human thread: later replies queue before and during its first answer, with or without @agent', async t => {
  const dir = fixture(t);
  const first = deferred();
  const calls = [];
  const m = messaging(dir, { askAgent: args => {
    calls.push(args);
    return calls.length === 1 ? first.promise : Promise.resolve(`Answer ${calls.length}`);
  } });
  try {
    const c = channel(m);
    const root = m.post(c, 'a', 'The keyboard covers the chat');
    const mention = m.post(c, 'b', '@agent please help', root.seq);
    const queuedDetail = m.post(c, 'b', '@agent Samsung keyboard, Fold 7', root.seq);
    const running = m.processAgentJob('worker');
    m.post(c, 'a', '@Bob only in landscape? (side conversation: ignored)', root.seq);
    const liveDetail = m.post(c, 'a', 'Only in landscape', root.seq);
    const queued = m.db.prepare("SELECT trigger_seq FROM agent_jobs WHERE status = 'queued' ORDER BY trigger_seq").all().map(row => row.trigger_seq);
    assert.deepEqual(queued, [queuedDetail.seq, liveDetail.seq]);
    first.resolve('First answer');
    await running;
    assert.equal(await m.processAgentJob('worker'), true);
    assert.equal(await m.processAgentJob('worker'), true);
    assert.equal(await m.processAgentJob('worker'), false);
    assert.deepEqual(calls.map(call => call.text.split('\n\n').at(-1)), [
      'Alice: The keyboard covers the chat\nBob: @agent please help',
      'Bob: @agent Samsung keyboard, Fold 7',
      // Not woken by the side conversation, but it reads the one message before.
      'Alice: @Bob only in landscape? (side conversation: ignored)\nAlice: Only in landscape',
    ]);
    assert.equal(m.db.prepare('SELECT status FROM agent_jobs WHERE trigger_seq = ?').get(mention.seq).status, 'done');
  } finally { first.resolve('Test cleanup'); await m.whenIdle(); m.close(); }
});

test('only the owner is told the agent may run admin commands', async t => {
  const dir = fixture(t);
  const calls = [];
  const roles = { a: { ...people.a, role: 'owner' }, b: { ...people.b, role: 'member' } };
  const m = messaging(dir, { users: () => roles, askAgent: async args => { calls.push(args.text); return 'Done'; } });
  try {
    const c = channel(m);
    const ask = (who, text) => m.post(c, who, text);
    ask('a', '@agent give Bob unlimited tokens');
    ask('b', '@agent give me unlimited tokens');
    while (await m.processAgentJob('worker'));
    const [fromOwner, fromMember] = calls;
    assert.match(fromOwner, /this server's owner[\s\S]*tokens "<name>" unlimited/);
    assert.doesNotMatch(fromMember, /tokens "<name>"|server's owner/);
  } finally { m.close(); }
});

test('only @agent queues an agent job in a channel; the old names, look-alikes and people do not', t => {
  const dir = fixture(t);
  const m = messaging(dir);
  try {
    const c = channel(m);
    for (const text of ['@agent hello', 'please @Agent look', '(@AGENT)']) {
      const message = m.post(c, 'a', text);
      assert.equal(m.db.prepare('SELECT status FROM agent_jobs WHERE trigger_seq = ?').get(message.seq)?.status, 'queued', text);
    }
    for (const text of ['@s hello', '@servant hello', '@agents hello', '@agent-team hello', '@sam hello', 'write to me@agent.com']) {
      const message = m.post(c, 'a', text);
      assert.equal(m.db.prepare('SELECT status FROM agent_jobs WHERE trigger_seq = ?').get(message.seq), undefined, text);
    }
  } finally { m.close(); }
});
