import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createAgentTurns } from './agent-turns.mjs';
import { createChatMediaStore } from './chat-media.mjs';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const input = (chatId = 'chat') => ({ chat: { id: chatId, role: 'owner', hermesSessionId: 'session' }, user: { id: 'owner' }, device: { id: 'phone' }, text: 'Hello', attachments: [], requestId: 'request_123' });
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-private-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'turns.db');
}

test('persisted request IDs replay one turn, reject different input and serialize each chat', async t => {
  const file = fixture(t), started = deferred(), finish = deferred();
  let calls = 0;
  const worker = createAgentTurns({ file, execute: async (_t, { emit }) => {
    calls++; emit('sent', { message: { id: 'user' } }); emit('delta', { text: 'Saved partial' }); started.resolve(); await finish.promise;
    emit('message', { id: 'answer', text: 'Complete' }); return { notification: { eventId: 'one' } };
  } });
  const api = createAgentTurns({ file });
  try {
    const turn = api.enqueue(input());
    assert.equal(api.enqueue(input()).id, turn.id);
    assert.throws(() => api.enqueue({ ...input(), text: 'Different' }), { code: 'request_conflict' });
    const running = worker.processNext(); await started.promise;
    // A second message while the first runs waits; it never starts alongside.
    const second = api.enqueue({ ...input(), requestId: 'request_456', text: 'Then this' });
    assert.equal(second.status, 'queued');
    assert.equal(await worker.processNext(), false);
    assert.equal(api.get(second.id).status, 'queued');
    assert.equal(api.get(turn.id).assistantText, 'Saved partial');
    assert.equal(api.get(turn.id).accepted, true);
    assert.equal(api.get(turn.id).userId, 'owner');
    const cursor = api.events(turn.id).at(-1).seq;
    finish.resolve(); await running;
    assert.equal(api.get(turn.id).status, 'completed');
    assert.ok(api.events(turn.id, cursor).some(e => e.event === 'done'));
    assert.equal(api.enqueue(input()).id, turn.id);
    assert.equal(calls, 1);
    finish.resolve(); await worker.processNext();
    assert.equal(api.get(second.id).status, 'completed');
    assert.equal(calls, 2);
    const notifications = []; api.drainOutbox(e => notifications.push(e)); api.drainOutbox(e => notifications.push(e));
    assert.deepEqual(notifications, [{ eventId: 'one' }, { eventId: 'one' }]);
  } finally { finish.resolve(); await worker.whenIdle(); api.close(); worker.close(); }
});

test('a reply that was running when its worker stopped is marked interrupted, keeps what it wrote, and is never run again', async t => {
  const file = fixture(t);
  const seed = createAgentTurns({ file });
  const early = seed.enqueue(input('early')), late = seed.enqueue(input('late')), stopping = seed.enqueue(input('stopping')), old = seed.enqueue(input('old'));
  const waiting = seed.enqueue(input('waiting'));
  seed.close();
  const db = new DatabaseSync(file);
  db.prepare("UPDATE private_turns SET status='running',accepted=1,assistant_text='Partial' WHERE id=?").run(early.id);
  db.prepare("UPDATE private_turns SET status='running',accepted=1,run_id='mote:123' WHERE id=?").run(late.id);
  db.prepare("UPDATE private_turns SET status='stopping',accepted=1,stop_requested=1 WHERE id=?").run(stopping.id);
  // A state only versions before mote wrote: a reply waiting for an OK on a command.
  db.prepare("UPDATE private_turns SET status='waiting_for_approval',accepted=1,run_id='run_1',approval='{\"id\":\"ap1\"}' WHERE id=?").run(old.id);
  db.close();
  const started = [];
  const replacement = createAgentTurns({ file, execute: async turn => { started.push(turn.text); return {}; } });
  try {
    assert.equal(replacement.recoverInterrupted(), 4);
    for (const turn of [early, late, stopping, old]) assert.equal(replacement.get(turn.id).status, 'interrupted');
    assert.equal(replacement.get(early.id).assistantText, 'Partial');
    assert.equal(replacement.get(early.id).canStop, false);
    // What was only waiting its turn still runs, once.
    await replacement.processNext();
    assert.deepEqual(started, [replacement.get(waiting.id).text]);
    assert.equal(await replacement.processNext(), false);
  } finally { replacement.close(); }
});

test('a long reply in one chat never holds up another chat', async t => {
  const file = fixture(t), waiting = deferred(), answer = deferred();
  const turns = createAgentTurns({ file, concurrency: 2, execute: async turn => { if (turn.chat_id === 'first') { waiting.resolve(); await answer.promise; } return {}; } });
  try {
    const first = turns.enqueue(input('first'));
    const running = turns.processNext(); await waiting.promise;
    assert.equal(turns.get(first.id).status, 'running');
    const other = turns.enqueue(input('other'));
    await turns.processNext();
    assert.equal(turns.get(other.id).status, 'completed');
    let idle = false; const drain = turns.whenIdle().then(() => { idle = true; });
    await Promise.resolve(); assert.equal(idle, false);
    answer.resolve(); await running; await drain;
    assert.equal(idle, true);
  } finally { answer.resolve(); await turns.whenIdle(); turns.close(); }
});

test('Stop cancels a waiting message without running it, and reaches a reply from the moment it starts', async t => {
  const file = fixture(t), waiting = deferred(), finish = deferred();
  let executed = 0, sawStop;
  const turns = createAgentTurns({ file, execute: async (_turn, hooks) => { executed++; waiting.resolve(); await finish.promise; sawStop = hooks.controls().stop; return { status: sawStop ? 'cancelled' : 'completed' }; } });
  try {
    const queued = turns.enqueue(input('queued'));
    assert.equal(turns.requestStop(queued.id).status, 'cancelled');
    assert.equal(await turns.processNext(), false);
    const running = turns.enqueue(input('running'));
    const task = turns.processNext(); await waiting.promise;
    // The agent has not said anything yet. Stop is still there to press, and the worker sees it.
    assert.equal(turns.get(running.id).canStop, true);
    assert.equal(turns.requestStop(running.id).status, 'stopping');
    finish.resolve(); await task;
    assert.equal(sawStop, true);
    assert.equal(turns.requestStop(running.id).status, 'cancelled');
    assert.equal(executed, 1);
  } finally { finish.resolve(); await turns.whenIdle(); turns.close(); }
});

test('stable delivery keys close the crash window between media persistence and turn journal', t => {
  const file = fixture(t);
  let cache = createChatMediaStore(file);
  const first = cache.accept('chat', 'user', 'Hello', [], 'turn_1');
  cache.close(); cache = createChatMediaStore(file);
  try {
    assert.deepEqual(cache.accept('chat', 'user', 'Hello', [], 'turn_1'), first);
    assert.equal(cache.history('chat').length, 1);
    assert.notEqual(cache.accept('chat', 'assistant', 'Reply', [], 'turn_1').id, first.id);
  } finally { cache.close(); }
});

test('queue holds at most five waiting messages per person, and what people say to each other is never held up', async t => {
  const file = fixture(t), finish = deferred(), started = deferred();
  const worker = createAgentTurns({ file, execute: async () => { started.resolve(); await finish.promise; return {}; } });
  try {
    worker.enqueue(input()); const run = worker.processNext(); await started.promise;
    for (let i = 0; i < 5; i++) worker.enqueue({ ...input(), requestId: `request_q${i}`, text: `wait ${i}` });
    assert.throws(() => worker.enqueue({ ...input(), requestId: 'request_q9', text: 'too many' }), { code: 'queue_full', message: 'Up to five of your messages can wait. Remove one, or wait for the reply' });
    assert.equal(worker.enqueue({ ...input(), requestId: 'request_q10', text: 'for Jo', said: true }).status, 'said');
    assert.equal(worker.enqueue({ ...input(), requestId: 'request_q11', text: 'mine', user: { id: 'jo' } }).status, 'queued', 'someone else has five of their own');
    finish.resolve(); await run;
  } finally { finish.resolve(); await worker.whenIdle(); worker.close(); }
});

test('steer folds a waiting message into the running turn exactly once', async t => {
  const file = fixture(t), started = deferred(), finish = deferred();
  const seen = [];
  const worker = createAgentTurns({ file, execute: async (_t, hooks) => {
    hooks.steerable(true); started.resolve();
    // The run loop polls controls; deliver each steer once, as the agent's own loop does.
    while (true) {
      const { steers } = hooks.controls();
      for (const s of steers) { if (!seen.includes(s.id)) { seen.push(s.id); hooks.steered(s.id); } }
      if (await Promise.race([finish.promise.then(() => true), new Promise(r => setTimeout(() => r(false), 5))])) break;
    }
    return {};
  } });
  try {
    const first = worker.enqueue(input()); const run = worker.processNext(); await started.promise;
    const waiting = worker.enqueue({ ...input(), requestId: 'request_s1', text: 'Actually use the blue one' });
    assert.equal(worker.requestSteer(waiting.id).steerRequested, true);
    for (let i = 0; i < 50 && worker.get(waiting.id).status !== 'steered'; i++) await new Promise(r => setTimeout(r, 5));
    assert.equal(worker.get(waiting.id).status, 'steered');
    assert.equal(worker.get(waiting.id).steeredInto, first.id);
    assert.deepEqual(seen, [waiting.id]);
    assert.throws(() => worker.requestSteer(waiting.id), { code: 'steer_unavailable' });
    finish.resolve(); await run;
    // Steered messages never run again as their own turn.
    assert.equal(await worker.processNext(), false);
  } finally { finish.resolve(); await worker.whenIdle(); worker.close(); }
});

test('a steer the agent never read runs next, and nothing to steer leaves it queued', async t => {
  const file = fixture(t), started = deferred(), finish = deferred();
  let runs = 0;
  const worker = createAgentTurns({ file, execute: async (turn, hooks) => {
    runs++;
    if (runs > 1) return { status: 'completed' };
    hooks.steerable(true); started.resolve(); await finish.promise;
    const [s] = hooks.controls().steers; hooks.steered(s.id);
    return { status: 'completed', unreadSteers: [s.id] };
  } });
  try {
    worker.enqueue(input()); const run = worker.processNext(); await started.promise;
    const waiting = worker.enqueue({ ...input(), requestId: 'request_u1', text: 'Also check the tests' });
    worker.requestSteer(waiting.id);
    finish.resolve(); await run;
    assert.equal(worker.get(waiting.id).status, 'queued');
    assert.equal(worker.get(waiting.id).steerRequested, false);
    await worker.processNext();
    assert.equal(worker.get(waiting.id).status, 'completed');
    assert.equal(runs, 2);
    const late = worker.enqueue({ ...input(), requestId: 'request_u2', text: 'Late' });
    assert.throws(() => worker.requestSteer(late.id), { code: 'nothing_to_steer' });
  } finally { finish.resolve(); await worker.whenIdle(); worker.close(); }
});

test("one person's message never joins a reply that runs as someone else", async t => {
  const file = fixture(t), ran = [], started = [deferred(), deferred()], finish = [deferred(), deferred()], offered = [];
  const worker = createAgentTurns({ file, execute: async (turn, hooks) => {
    const n = ran.push(turn.user_id) - 1;
    if (n > 1) return {};
    hooks.steerable(true); started[n].resolve(); await finish[n].promise;
    offered.push(hooks.controls().steers.map(s => s.id));
    return {};
  } });
  const from = (who, requestId, text) => worker.enqueue({ ...input(), user: { id: who }, requestId, text });
  try {
    const pats = from('pat', 'request_p1', "Pat's question"); const first = worker.processNext(); await started[0].promise;
    const jos = from('jo', 'request_j1', "Jo's question");
    assert.throws(() => worker.requestSteer(jos.id), { code: 'steer_unsupported' });
    assert.equal(worker.get(jos.id).status, 'queued');
    // Pat asks to join Pat's own reply, which ends before reading it. Jo's reply runs next and must not be handed it.
    const more = from('pat', 'request_p2', 'And one more thing'); worker.requestSteer(more.id);
    const db = new DatabaseSync(file); db.prepare("UPDATE private_turns SET status='completed' WHERE id=?").run(pats.id); db.close();
    const second = worker.processNext(); await started[1].promise;
    assert.deepEqual(ran, ['pat', 'jo']);
    assert.equal(worker.markSteered(more.id, jos.id), null, 'not even when asked to directly');
    finish[1].resolve(); await second;
    assert.deepEqual(offered[0], [], "Jo's reply is offered nothing of Pat's");
    finish[0].resolve(); await first;
    await worker.processNext();
    assert.deepEqual(ran, ['pat', 'jo', 'pat'], "it runs next, as Pat's own");
  } finally { finish.forEach(f => f.resolve()); await worker.whenIdle(); worker.close(); }
});

test('messages with files cannot steer; they wait their turn', async t => {
  const file = fixture(t), started = deferred(), finish = deferred();
  const worker = createAgentTurns({ file, execute: async (_t, hooks) => { hooks.steerable(true); started.resolve(); await finish.promise; return {}; } });
  try {
    worker.enqueue(input()); const run = worker.processNext(); await started.promise;
    const withFile = worker.enqueue({ ...input(), requestId: 'request_f1', text: 'See this', attachments: [{ name: 'a.png', mime: 'image/png', data: Buffer.from('x') }] });
    assert.throws(() => worker.requestSteer(withFile.id), { code: 'steer_files' });
    finish.resolve(); await run;
  } finally { finish.resolve(); await worker.whenIdle(); worker.close(); }
});

test('upgrading never lights up replies people already had; new replies start unread', async t => {
  const file = fixture(t);
  const worker = createAgentTurns({ file, execute: async (_t, { emit }) => { emit('message', { id: `answer_${_t.id}`, text: 'Done' }); return {}; } });
  try {
    worker.enqueue(input()); await worker.processNext();
    assert.deepEqual(worker.unread('owner', ['chat']), { chat: 1 });
  } finally { await worker.whenIdle(); worker.close(); }
  // Simulate a journal from before unread tracking existed.
  const db = new DatabaseSync(file);
  db.exec('DROP TABLE private_reply_reads; DROP TABLE private_turn_migrations;');
  db.close();
  const upgraded = createAgentTurns({ file, execute: async (_t, { emit }) => { emit('message', { id: `answer_${_t.id}`, text: 'Done' }); return {}; } });
  try {
    assert.deepEqual(upgraded.unread('owner', ['chat', 'other']), {}, 'existing replies count as read');
    upgraded.enqueue({ ...input(), requestId: 'request_after', text: 'Again' }); await upgraded.processNext();
    upgraded.enqueue({ ...input('other'), requestId: 'request_other' }); await upgraded.processNext();
    assert.deepEqual(upgraded.unread('owner', ['chat', 'other']), { chat: 1, other: 1 });
    assert.deepEqual(upgraded.unread('stranger', ['chat', 'other']), {});
    assert.equal(upgraded.markRead('stranger', ['chat']) && upgraded.unread('owner', ['chat']).chat, 1, 'someone else reading it leaves the author their own');
    assert.equal(upgraded.markRead('owner', ['chat']), 1);
    assert.deepEqual(upgraded.unread('owner', ['chat', 'other']), { other: 1 });
  } finally { await upgraded.whenIdle(); upgraded.close(); }
});

test('a reply says whether it can take a message partway, and a steer it cannot take is refused', async t => {
  const file = fixture(t), started = deferred(), asked = deferred(), finish = deferred();
  const worker = createAgentTurns({ file, execute: async (_t, hooks) => {
    started.resolve(); await asked.promise; hooks.steerable(true); await finish.promise; return {};
  } });
  try {
    const first = worker.enqueue(input()); const run = worker.processNext(); await started.promise;
    const waiting = worker.enqueue({ ...input(), requestId: 'request_c1', text: 'Use the blue one' });
    // Running, but its worker hasn't asked the agent yet (or it's a member's agent, or an older bridge).
    assert.equal(worker.get(first.id).canSteer, false);
    assert.equal(worker.get(waiting.id).canSteer, false, 'a waiting message is never the reply to steer');
    assert.throws(() => worker.requestSteer(waiting.id), { code: 'steer_unsupported' });
    assert.equal(worker.get(waiting.id).steerRequested, false);
    assert.equal(worker.get(waiting.id).status, 'queued', 'it keeps its place and runs next');
    asked.resolve(); await new Promise(r => setTimeout(r, 5));
    assert.equal(worker.get(first.id).canSteer, true);
    assert.equal(worker.latest('chat').find(t => t.id === first.id).canSteer, true);
    assert.equal(worker.events(first.id).findLast(e => e.event === 'turn').payload.turn.canSteer, true, 'viewers following the stream hear it too');
    assert.equal(worker.requestSteer(waiting.id).steerRequested, true);
    finish.resolve(); await run;
    assert.equal(worker.get(first.id).canSteer, false, 'a finished reply takes nothing');
  } finally { asked.resolve(); finish.resolve(); await worker.whenIdle(); worker.close(); }
});

test('the latest progress line rides on the turn while it runs, then clears', async t => {
  const file = fixture(t), started = deferred(), finish = deferred();
  const worker = createAgentTurns({ file, execute: async (_t, { emit }) => {
    emit('status', { text: 'Searching the web' }); started.resolve(); await finish.promise; return {};
  } });
  try {
    const turn = worker.enqueue(input()); const run = worker.processNext(); await started.promise;
    assert.equal(worker.get(turn.id).activity, 'Searching the web');
    finish.resolve(); await run;
    assert.equal(worker.get(turn.id).activity, null);
  } finally { finish.resolve(); await worker.whenIdle(); worker.close(); }
});

test('each progress step is kept on the turn while it runs; afterwards the list counts them and the turn itself has them', async t => {
  const file = fixture(t), started = deferred(), finish = deferred();
  let now = 1_000;
  const worker = createAgentTurns({ file, clock: () => now, execute: async (_t, { emit }) => {
    emit('step', { label: 'Thinking', detail: 'Check the repo first' });
    emit('step', { label: 'Running a command', detail: 'git status' });
    emit('step', { label: 'Writing' }); emit('step', { label: 'Writing' });
    started.resolve(); await finish.promise; return {};
  } });
  try {
    const turn = worker.enqueue(input()); const run = worker.processNext(); await started.promise;
    const live = worker.get(turn.id);
    assert.deepEqual(live.steps.map(s => [s.label, s.detail]), [['Thinking', 'Check the repo first'], ['Running a command', 'git status'], ['Writing', undefined]]);
    assert.equal(live.startedAt, 1_000);
    assert.equal(live.finishedAt, null, 'still working');
    assert.equal(live.stepCount, 3);
    now = 13_000;
    finish.resolve(); await run;
    // The list every device polls stays light: how long it worked and how many steps, not the steps.
    const done = worker.latest('chat')[0];
    assert.deepEqual(done.steps, []);
    assert.equal(done.stepCount, 3);
    assert.equal(done.finishedAt - done.startedAt, 12_000, 'worked for 12 seconds');
    assert.deepEqual(worker.get(turn.id).steps, []);
    // Opening "Worked for 12 seconds" asks for that one turn.
    assert.deepEqual(worker.detail(turn.id).steps.map(s => [s.label, s.detail]), [['Thinking', 'Check the repo first'], ['Running a command', 'git status'], ['Writing', undefined]]);
    assert.equal(worker.detail('turn_missing'), undefined);
    // A message that was folded into another reply is not a reply of its own.
    now = 14_000;
    const next = worker.enqueue({ ...input(), requestId: 'request_w2', text: 'Again' });
    assert.equal(worker.get(next.id).finishedAt, null, 'waiting');
  } finally { finish.resolve(); await worker.whenIdle(); worker.close(); }
});

// How long is left (docs/agent-turns.md): a reply that starts with enough history behind it carries how long
// replies like it usually work. These tests move the clock themselves: each reply works for the next number in
// `work`, and the turn as it was when it began is read back from the journal.
const MIN = 60_000;
const minutes = (...list) => list.map(m => m * MIN);
const began = (turns, id) => turns.events(id).find(e => e.event === 'turn' && e.payload.turn.status === 'running').payload.turn;
const ask = (chatId, n, extra = {}) => ({ ...input(chatId), requestId: `request_${chatId}_${n}`, ...extra });

test('a reply carries how long replies like it usually work once the history can say; before that, nothing new', async t => {
  let now = 1_000_000;
  // Quick answers come and go between the long ones.
  const work = [...minutes(4, 0.2, 6, 8, 0.5, 10, 12)];
  const started = deferred(), finish = deferred();
  const worker = createAgentTurns({ file: fixture(t), clock: () => now, execute: async () => {
    if (work.length) { now += work.shift(); return {}; }
    started.resolve(); await finish.promise; return {};
  } });
  try {
    for (let i = 0; i < 7; i++) {
      const past = worker.enqueue(ask('chat', i));
      await worker.processNext();
      assert.equal('usualMs' in began(worker, past.id), false, 'too little to go on: the turn is what it always was');
      assert.equal('pausedMs' in began(worker, past.id), false);
    }
    const turn = worker.enqueue(ask('chat', 'live'));
    const run = worker.processNext(); await started.promise;
    // Of the five that ran past a minute (4, 6, 8, 10 and 12 minutes), three in four finished within 10.
    assert.deepEqual([worker.get(turn.id).usualMs, worker.get(turn.id).pausedMs, worker.get(turn.id).pausedAt], [10 * MIN, 0, null]);
    assert.equal(worker.latest('chat')[0].usualMs, 10 * MIN, 'the list every device reads has it');
    assert.equal(began(worker, turn.id).usualMs, 10 * MIN, 'and so does the stream, from the moment it starts');
    // Made once, as the reply starts: it holds still however long this one runs.
    now += 45 * MIN;
    assert.equal(worker.get(turn.id).usualMs, 10 * MIN);
    finish.resolve(); await run;
    assert.equal('usualMs' in worker.get(turn.id), false, 'a finished reply has nothing left to estimate');
  } finally { finish.resolve(); await worker.whenIdle(); worker.close(); }
});

test("an estimate is built only from the same person's own replies on the same agent, and only from ones that completed", async t => {
  let now = 1_000_000;
  const work = [];
  const worker = createAgentTurns({ file: fixture(t), clock: () => now, execute: async turn => {
    now += work.shift() ?? 0;
    if (turn.text === 'This one fails') throw new Error('upstream went away');
    return turn.text === 'This one is stopped' ? { status: 'cancelled' } : {};
  } });
  const reply = async (request, ms) => { work.push(ms); const turn = worker.enqueue(request); await worker.processNext(); return began(worker, turn.id); };
  try {
    // Ana builds prototypes in one chat. A reply that failed after an hour and one she stopped say nothing about how long a reply takes.
    for (const [i, m] of [4, 6, 8, 10, 12].entries()) await reply(ask('prototype', i), m * MIN);
    await reply(ask('prototype', 'failed', { text: 'This one fails' }), 60 * MIN);
    await reply(ask('prototype', 'stopped', { text: 'This one is stopped' }), 90 * MIN);
    assert.equal((await reply(ask('prototype', 'next'), 5 * MIN)).usualMs, 10 * MIN);
    // Her new chat has nothing of its own yet, so it goes by her other chats (now 4, 5, 6, 8, 10 and 12 minutes).
    assert.equal((await reply(ask('fresh', 0), 2 * MIN)).usualMs, 9.5 * MIN);
    // Jo is on the member agent. Ana's replies say nothing about Jo's, so Jo's estimate waits for Jo's own five
    // (3, 3, 4, 4 and 5 minutes) and then comes from those.
    const member = (userId, chatId) => ({ user: { id: userId }, chat: { id: chatId, role: 'member', hermesSessionId: `session_${chatId}` } });
    for (const [i, m] of [3, 3, 4, 4, 5].entries()) assert.equal('usualMs' in await reply(ask('jo-chat', i, member('jo', 'jo-chat')), m * MIN), false);
    assert.equal((await reply(ask('jo-chat', 'next', member('jo', 'jo-chat')), 3 * MIN)).usualMs, 4 * MIN);
    // Cy starts a first chat on the same member agent: Jo's replies are not Cy's to be measured by.
    assert.equal('usualMs' in await reply(ask('cy-chat', 0, member('cy', 'cy-chat')), 3 * MIN), false);
    // Ana on the member agent: what the full agent takes her says nothing about this one, and neither does Jo.
    assert.equal('usualMs' in await reply(ask('restricted', 0, member('owner', 'restricted')), 3 * MIN), false);
    // Once the new chat has five long replies of its own (2, 2, 3, 3 and 3 minutes) it is judged by those alone.
    for (const [i, m] of [2, 3, 3, 3].entries()) await reply(ask('fresh', i + 1), m * MIN);
    assert.equal((await reply(ask('fresh', 'own'), MIN)).usualMs, 3 * MIN);
  } finally { await worker.whenIdle(); worker.close(); }
});

test('a journal from before replies were estimated opens unchanged, and the replies it timed count', async t => {
  const file = fixture(t);
  let now = 1_000_000;
  const work = [...minutes(4, 6, 8, 10, 12)];
  const execute = async () => { now += work.shift() ?? 0; return {}; };
  const earlier = createAgentTurns({ file, clock: () => now, execute });
  for (let i = 0; i < 5; i++) { earlier.enqueue(ask('chat', i)); await earlier.processNext(); }
  await earlier.whenIdle(); earlier.close();
  const db = new DatabaseSync(file);
  for (const column of ['usual_ms', 'waiting_since', 'waited_ms']) db.exec(`ALTER TABLE private_turns DROP COLUMN ${column}`);
  db.close();
  const upgraded = createAgentTurns({ file, clock: () => now, execute });
  try {
    assert.equal(upgraded.latest('chat').length, 5);
    const turn = upgraded.enqueue(ask('chat', 'after'));
    await upgraded.processNext();
    assert.equal(began(upgraded, turn.id).usualMs, 10 * MIN);
  } finally { await upgraded.whenIdle(); upgraded.close(); }
});

test("other people's conversations: unread per reader, from first look, until opened or all marked read", async t => {
  const clockRef = { now: 1000 };
  const worker = createAgentTurns({ file: fixture(t), clock: () => clockRef.now, execute: async (_t, { emit }) => { emit('message', { id: `answer_${_t.id}`, text: 'Done' }); return {}; } });
  try {
    worker.enqueue(input('theirs')); await worker.processNext();
    // The reader first looks later: the reply that already existed is not unread.
    clockRef.now = 5000;
    assert.deepEqual(worker.unread('reader', ['theirs']), {});
    clockRef.now = 6000;
    worker.enqueue({ ...input('theirs'), requestId: 'request_new', text: 'More' }); await worker.processNext();
    assert.deepEqual(worker.unread('reader', ['theirs']), { theirs: 1 });
    assert.deepEqual(worker.unread('other-reader', ['theirs']), {}, 'unread is per reader');
    assert.deepEqual(worker.unread('owner', ['theirs']), { theirs: 2 }, 'the person who asked has both, from the start');
    worker.enqueue({ ...input('second'), requestId: 'request_second' }); await worker.processNext();
    assert.deepEqual(worker.unread('reader', ['theirs', 'second']), { theirs: 1, second: 1 });
    assert.equal(worker.markRead('reader', ['theirs']), 2, 'opening reads every finished reply in it');
    assert.deepEqual(worker.unread('reader', ['theirs', 'second']), { second: 1 });
    worker.markRead('reader', ['theirs', 'second']);
    assert.deepEqual(worker.unread('reader', ['theirs', 'second']), {});
    // Mark all as read for an author clears their own.
    assert.deepEqual(worker.unread('owner', ['theirs', 'second']), { theirs: 2, second: 1 });
    assert.equal(worker.markRead('owner', ['theirs', 'second']), 3);
    assert.deepEqual(worker.unread('owner', ['theirs', 'second']), {});
  } finally { await worker.whenIdle(); worker.close(); }
});

// Deleting a chat used to soft-delete the chat record only: every prompt, reply and streamed delta stayed in this
// database for good. The turns of a deleted chat, and everything hanging off them, must go.
test('deleting a chat removes its prompts, replies, streamed events, outbox and read marks, and nothing of other chats', async t => {
  const file = fixture(t);
  const worker = createAgentTurns({ file, execute: async (_t, { emit }) => { emit('sent', { message: { id: 'u' } }); emit('delta', { text: 'secret reply' }); emit('message', { id: 'a', text: 'secret reply' }); return { notification: { eventId: 'n' } }; } });
  t.after(() => worker.close());
  const mine = worker.enqueue(input('chat-gone')), other = worker.enqueue({ ...input('chat-kept'), requestId: 'request_other' });
  await worker.processNext(); await worker.processNext(); await worker.whenIdle();
  worker.markRead('owner', ['chat-gone']);
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  const count = (table, where = '1=1', ...args) => db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(...args).n;
  assert.ok(count('private_turn_events', 'turn_id=?', mine.id) > 0, 'there is something to delete');
  assert.equal(count('private_turns', 'chat_id=?', 'chat-gone'), 1);

  worker.deleteChat('chat-gone');

  assert.equal(count('private_turns', 'chat_id=?', 'chat-gone'), 0, 'prompt and reply text are gone');
  assert.equal(count('private_turn_events', 'turn_id=?', mine.id), 0, 'every streamed delta is gone');
  assert.equal(count('private_reply_reads', 'turn_id=?', mine.id), 0);
  assert.equal(worker.latest('chat-gone').length, 0);
  assert.equal(worker.get(mine.id), undefined);
  // The other conversation is untouched.
  assert.equal(count('private_turns', 'chat_id=?', 'chat-kept'), 1);
  assert.ok(count('private_turn_events', 'turn_id=?', other.id) > 0);
  worker.deleteChat('never-existed'); // harmless
});

test('deleting a chat while its answer is still being written does not crash the worker or bring the text back', async t => {
  const file = fixture(t), started = deferred(), release = deferred();
  const worker = createAgentTurns({ file, execute: async (_t, { emit }) => { emit('delta', { text: 'partial secret' }); started.resolve(); await release.promise; emit('delta', { text: ' more' }); emit('message', { id: 'a', text: 'partial secret more' }); return {}; } });
  t.after(() => worker.close());
  const turn = worker.enqueue(input('chat-live'));
  const running = worker.processNext(); await started.promise;
  worker.deleteChat('chat-live');
  release.resolve();
  await running; await worker.whenIdle();
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM private_turns WHERE chat_id=?').get('chat-live').n, 0, 'nothing is written back after the delete');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM private_turn_events WHERE turn_id=?').get(turn.id).n, 0);
});

test('with records preservation on, what was attached survives the turn ending; off, it is blanked as before', async t => {
  for (const keepRecords of [true, false]) {
    const file = fixture(t);
    const worker = createAgentTurns({ file, keepRecords, execute: async (_t, { emit }) => { emit('sent', { message: { id: 'u' } }); emit('message', { id: 'a', text: 'Done' }); return {}; } });
    const api = createAgentTurns({ file, keepRecords });
    t.after(() => { worker.close(); api.close(); });
    const turn = api.enqueue({ ...input(`chat-${keepRecords}`), attachments: [{ name: 'quote.pdf', mime: 'application/pdf', data: Buffer.from('PDFDATA') }] });
    // A reply from before mote, cut short while it waited for an OK on a command: that record is kept too.
    const old = api.enqueue(input(`old-${keepRecords}`));
    const db = new DatabaseSync(file);
    db.prepare("UPDATE private_turns SET status='waiting_for_approval',accepted=1,approval=?,approval_choice='once' WHERE id=?").run(JSON.stringify({ id: 'ap1', command: 'rm -rf build/' }), old.id);
    assert.equal(worker.recoverInterrupted(), 1);
    await worker.processNext(); await worker.whenIdle();
    const events = id => db.prepare("SELECT event, payload FROM private_turn_events WHERE turn_id = ?").all(id);
    const row = db.prepare("SELECT payload, approval FROM private_turns WHERE id = ?").get(turn.id);
    assert.equal(row.payload, '{}', 'the working copy is blanked either way');
    assert.equal(db.prepare("SELECT approval FROM private_turns WHERE id = ?").get(old.id).approval, null);
    const snap = events(turn.id).find(e => e.event === 'record_snapshot'), oldSnap = events(old.id).find(e => e.event === 'record_snapshot');
    db.close();
    if (keepRecords) {
      assert.deepEqual(JSON.parse(snap.payload).attachments, [{ name: 'quote.pdf', mime: 'application/pdf', bytes: 7 }], 'what was attached is kept');
      assert.deepEqual([JSON.parse(oldSnap.payload).approval, JSON.parse(oldSnap.payload).approvalChoice], [{ id: 'ap1', command: 'rm -rf build/' }, 'once']);
    } else {
      assert.equal(snap, undefined); assert.equal(oldSnap, undefined);
    }
  }
});

// The server, not the worker, knows the agent is waiting on a manager: its line shows on the running reply.
test('a line from outside the worker shows on the reply running in that chat, and nowhere else', async t => {
  const file = fixture(t), started = deferred(), finish = deferred();
  const worker = createAgentTurns({ file, execute: async (_t, { emit }) => { emit('sent', { message: { id: 'user' } }); started.resolve(); await finish.promise; emit('message', { id: 'answer', text: 'Done' }); return {}; } });
  const api = createAgentTurns({ file });
  try {
    assert.equal(api.noteForChat('chat', 'Waiting for Ana Ruiz to allow GitHub write'), false, 'no reply is running yet');
    const turn = api.enqueue(input());
    void worker.processNext();
    await started.promise;
    assert.equal(api.noteForChat('other-chat', 'Waiting'), false);
    assert.equal(api.noteForChat(null, 'Waiting'), false);
    assert.equal(api.noteForChat('chat', 'Waiting for Ana Ruiz to allow GitHub write'), true);
    const during = api.get(turn.id);
    assert.equal(during.activity, 'Waiting for Ana Ruiz to allow GitHub write');
    assert.equal(during.steps.at(-1).label, 'Waiting for Ana Ruiz to allow GitHub write');
    assert.equal(api.noteForChat('chat', 'x'.repeat(200)), true);
    assert.equal(api.get(turn.id).activity.length, 80, 'kept to a line');
    finish.resolve();
    await worker.whenIdle();
    assert.equal(api.noteForChat('chat', 'Waiting'), false, 'a finished reply takes no more lines');
  } finally { worker.close(); api.close(); }
});

test('shared chats: the next reply is told what people said to each other, and what an agent it shares no memory with answered', async t => {
  let heard;
  const worker = createAgentTurns({ file: fixture(t), execute: async (turn, { emit, missed }) => { heard = missed(role => role === turn.role); emit('message', { id: `answer_${turn.id}`, text: `Re: ${turn.text}` }); return {}; } });
  const say = (who, text, extra = {}) => worker.enqueue({ ...input(), requestId: undefined, user: { id: who }, text, ...extra });
  try {
    say('owner', 'First'); await worker.processNext();
    assert.deepEqual(heard, []);
    say('jo', 'Looks right to me', { said: true });
    assert.equal(await worker.processNext(), false, 'nothing runs for a message to people');
    assert.equal(worker.latest('chat')[0].text, 'First', 'and it is not the chat\'s latest reply');
    say('jo', 'Ask the other agent', { role: 'researcher' }); await worker.processNext();
    say('owner', 'Go on'); await worker.processNext();
    assert.deepEqual(heard.map(m => [m.userId, m.text, m.reply]), [['jo', 'Looks right to me', ''], ['jo', 'Ask the other agent', 'Re: Ask the other agent']]);
    say('owner', 'And now'); await worker.processNext();
    assert.deepEqual(heard, [], 'told once');
  } finally { await worker.whenIdle(); worker.close(); }
});

test('shared chats: someone else can stop a reply or try it again; the message stays its writer\'s', async t => {
  const started = deferred(), finish = deferred();
  let calls = 0;
  const worker = createAgentTurns({ file: fixture(t), execute: async () => { if (calls++) return {}; started.resolve(); await finish.promise; throw new Error('went away'); } });
  try {
    const turn = worker.enqueue(input()), run = worker.processNext(); await started.promise;
    assert.equal(worker.requestStop(turn.id, 'jo').stoppedBy, 'jo');
    finish.resolve(); await run;
    worker.enqueue({ ...input(), requestId: undefined, user: { id: 'jo' }, text: 'Hm', said: true });
    const again = worker.retry(turn.id, { device: { id: 'd2' }, user: { id: 'jo' }, role: 'member' });
    assert.equal(again.userId, 'jo', 'the reply is asked for by Jo');
    assert.equal(worker.messagePosters('chat').get(worker.messageOf(turn.id)), 'owner', 'the message is still its writer\'s');
    assert.equal(worker.turnMessagePosters(again.id).get(worker.messageOf(again.id)), 'owner');
    await worker.processNext();
  } finally { finish.resolve(); await worker.whenIdle(); worker.close(); }
});

test('with records preservation on, taking back a waiting message keeps what was attached', async t => {
  const file = fixture(t), worker = createAgentTurns({ file, keepRecords: true, execute: async () => ({}) });
  try {
    const turn = worker.enqueue({ ...input(), attachments: [{ name: 'plan.pdf', mime: 'application/pdf', data: Buffer.from('1234') }] });
    worker.requestStop(turn.id, 'owner');
    const kept = worker.events(turn.id).find(e => e.event === 'record_snapshot');
    assert.deepEqual(kept.payload.attachments, [{ name: 'plan.pdf', mime: 'application/pdf', bytes: 4 }]);
  } finally { worker.close(); }
});
