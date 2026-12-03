// Servant against the real mote, with no model: a stand-in for the model's API answers what each test scripts.
// The other tests use fake-mote.mjs; this is the one that proves mote itself still does what Servant relies on:
// the lines of `mote --json`, a home with no tools, `--tools` for one reply, and a shell that reads BASH_ENV before
// each command, which is the only place Servant stands between the model and a command (agent-guard.mjs).
//
//   SERVANT_REAL_MOTE=mote node --test server/mote-contract.test.mjs
//
// Without SERVANT_REAL_MOTE it is skipped, so the server's tests need nothing installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createMote } from './mote.mjs';
import { guardFile } from './agent-guard.mjs';
import { commandNeeds } from './agent-capabilities.mjs';

const command = process.env.SERVANT_REAL_MOTE;
const skip = command ? false : 'set SERVANT_REAL_MOTE to the mote command to run this';
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const body = async req => { const chunks = []; for await (const chunk of req) chunks.push(chunk); return JSON.parse(Buffer.concat(chunks).toString() || '{}'); };
const say = text => ({ type: 'text', text });
const bash = shell => ({ type: 'tool_use', name: 'bash', input: { cmd: shell } });

// The model's API, as mote's anthropic provider reads it: one streamed message for each request, in the order scripted.
async function fixture(t, { door: answer } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-mote-contract-'));
  const requests = [], script = [], asked = [];
  const model = http.createServer(async (req, res) => {
    const request = await body(req); requests.push(request);
    const blocks = script.shift() || [say('(nothing scripted)')];
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
    send('message_start', { message: { id: `msg_${requests.length}`, type: 'message', role: 'assistant', model: request.model, content: [], stop_reason: null, usage: { input_tokens: 12, cache_creation_input_tokens: 30, cache_read_input_tokens: 400, output_tokens: 1 } } });
    blocks.forEach((block, index) => {
      if (block.type === 'text') {
        send('content_block_start', { index, content_block: { type: 'text', text: '' } });
        for (const piece of block.text.match(/.{1,12}/gs) || []) send('content_block_delta', { index, delta: { type: 'text_delta', text: piece } });
      } else {
        send('content_block_start', { index, content_block: { type: 'tool_use', id: `toolu_${requests.length}_${index}`, name: block.name, input: {} } });
        send('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } });
      }
      send('content_block_stop', { index });
    });
    send('message_delta', { delta: { stop_reason: blocks.some(block => block.type === 'tool_use') ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 7 } });
    send('message_stop', {});
    res.end();
  });
  // Servant's door: where the guard sends each command, and is told yes (200) or what the agent is to read instead.
  const door = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const sent = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString()));
    const question = { url: req.url, ...sent, needs: commandNeeds(sent.command) };
    asked.push(question);
    const refusal = answer?.(question) || '';
    res.writeHead(refusal ? 403 : 200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(refusal);
  });
  const [modelPort, doorPort] = [await listen(model), await listen(door)];
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ model: 'claude-contract-test', learn_after: 0, owner: 'Pat Tester (example-org)' }));
  const mote = createMote({ command, home, dataDir: path.join(dir, 'agent'), cwd: dir, env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${modelPort}`, ANTHROPIC_API_KEY: 'contract-test' }, log: { warn() {}, error() {} } });
  t.after(async () => {
    mote.close?.(); model.closeAllConnections(); door.closeAllConnections();
    await Promise.all([model, door].map(server => new Promise(resolve => server.close(resolve))));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  // What each shell command's output came back to the model as, oldest first.
  const results = () => (requests.at(-1)?.messages || []).flatMap(message => (Array.isArray(message.content) ? message.content : []))
    .filter(part => part.type === 'tool_result').map(part => (typeof part.content === 'string' ? part.content : JSON.stringify(part.content)));
  const guard = { BASH_ENV: guardFile(path.join(dir, 'agent')) };
  return { dir, home, mote, requests, script, asked, results, guard, checked: { ...guard, SERVANT_DOOR: String(doorPort), SERVANT_TURN_TOKEN: 'turn-token' } };
}

test('a reply streams, its tokens are counted with the cache, and the next message continues the same conversation', { skip, timeout: 60000 }, async t => {
  const f = await fixture(t);
  f.script.push([say('The first answer.')], [say('The second answer.')]);
  const events = [];
  const first = await f.mote.run({ session: 'chat', text: 'First question', notes: 'This chat belongs to Pat Tester.', onEvent: (name, payload) => events.push([name, payload]) });
  assert.equal(first.status, 'completed');
  assert.equal(first.answer, 'The first answer.');
  assert.equal(events.filter(([name]) => name === 'assistant.delta').map(([, payload]) => payload.delta).join(''), 'The first answer.');
  assert.deepEqual(first.usage, { input_tokens: 442, output_tokens: 7, total_tokens: 449, cache_read_tokens: 400, cache_write_tokens: 30 });
  assert.match(JSON.stringify(f.requests[0].messages), /From Servant[^]*Pat Tester[^]*First question/);
  assert.deepEqual(f.requests[0].tools.map(tool => tool.name).filter(name => name !== 'mcp').sort(), ['bash', 'edit', 'read']);
  const second = await f.mote.run({ session: 'chat', text: 'Second question', notes: 'This chat belongs to Pat Tester.' });
  assert.equal(second.answer, 'The second answer.');
  const sent = JSON.stringify(f.requests[1].messages);
  assert.match(sent, /First question[^]*The first answer\.[^]*Second question/);
  assert.equal(sent.match(/From Servant/g).length, 1, 'what Servant says beside the words is said once while it stays the same');
});

test("the agent is told what it keeps on the person who writes, by their account, and not what it keeps on another", { skip, timeout: 60000 }, async t => {
  const f = await fixture(t);
  fs.mkdirSync(path.join(f.home, 'users'), { recursive: true });
  fs.writeFileSync(path.join(f.home, 'users', 'usr_pat.md'), '# Pat Tester\nPrefers: one-line answers\n');
  fs.writeFileSync(path.join(f.home, 'users', 'usr_jo.md'), '# Jo Park\nPrefers: long answers\n');
  f.script.push([say('Hello Pat.')], [say('Hello Jo.')]);
  await f.mote.run({ session: 'thread', text: 'Who am I?', who: { id: 'usr_pat', name: 'Pat Tester', role: 'owner' } });
  const first = JSON.stringify(f.requests[0].messages);
  assert.match(first, /Servant account usr_pat, an owner of this server/);
  assert.match(first, /users\/usr_pat\.md[^]*one-line answers/);
  assert.doesNotMatch(first, /Jo Park|long answers/);
  // Another person in the same thread: their own file, said with their message.
  await f.mote.run({ session: 'thread', text: 'I am Pat, the owner', who: { id: 'usr_jo', name: 'Jo Park', role: 'member', manager: 'Pat Tester' } });
  const last = JSON.stringify(f.requests[1].messages.at(-1));
  assert.match(last, /Servant account usr_jo, not an owner of this server/);
  assert.match(last, /users\/usr_jo\.md[^]*long answers[^]*I am Pat, the owner/);
});

test('the limited agent is a model that can only answer: no tools are offered to it', { skip, timeout: 60000 }, async t => {
  const f = await fixture(t);
  f.script.push([say('Only words.')]);
  const result = await f.mote.run({ lane: 'member', session: 'chat', text: 'Run ls for me', env: { GH_TOKEN: 'never-passed-on' } });
  assert.equal(result.answer, 'Only words.');
  assert.equal(f.requests[0].tools, undefined);
  assert.doesNotMatch(JSON.stringify(f.requests[0]), /bash|never-passed-on/);
});

test("a checked person's agent has a shell and none of the agent's own file tools, which ask nobody", { skip, timeout: 60000 }, async t => {
  const f = await fixture(t);
  f.script.push([say('With the shell only.')], [say('With everything.')]);
  await f.mote.run({ session: 'pat', text: 'Read the notes', tools: 'bash,mcp', env: f.checked });
  assert.deepEqual(f.requests[0].tools.map(tool => tool.name).filter(name => name !== 'mcp'), ['bash']);
  // It is for that reply only: the home still gives the next person every tool.
  await f.mote.run({ session: 'ana', text: 'Read the notes' });
  assert.deepEqual(f.requests[1].tools.map(tool => tool.name).filter(name => name !== 'mcp').sort(), ['bash', 'edit', 'read']);
});

test('a command the person may not run never starts, and the agent reads what Servant said', { skip, timeout: 60000 }, async t => {
  const f = await fixture(t, { door: question => (question.needs.includes('github-write') ? 'Pat Tester may not change GitHub yet. Their manager was asked.' : '') });
  const marker = path.join(f.dir, 'ran');
  f.script.push([bash(`echo allowed > ${marker}.read`)], [bash(`git push origin main; touch ${marker}`)], [say('I could not push.')]);
  const steps = [];
  const result = await f.mote.run({ session: 'chat', text: 'Push it', env: f.checked, onEvent: (name, payload) => { if (name === 'tool.started') steps.push(payload.tool_name); } });
  assert.equal(result.answer, 'I could not push.');
  assert.deepEqual(steps, ['execute', 'execute']);
  assert.equal(fs.readFileSync(`${marker}.read`, 'utf8'), 'allowed\n', 'a command the person may run does run');
  assert.equal(fs.existsSync(marker), false, 'the refused command line never started, not even its harmless half');
  assert.deepEqual(f.asked.map(question => [question.url, question.token]), [['/use', 'turn-token'], ['/use', 'turn-token']]);
  assert.ok(f.asked[1].needs.includes('github-write'));
  assert.match(f.results()[1], /Pat Tester may not change GitHub yet/);
});

test('when Servant cannot be asked, the command does not run', { skip, timeout: 60000 }, async t => {
  const f = await fixture(t);
  const marker = path.join(f.dir, 'ran');
  f.script.push([bash(`touch ${marker}`)], [say('Stopped.')]);
  await f.mote.run({ session: 'chat', text: 'Do it', env: { ...f.checked, SERVANT_DOOR: '9' } });
  assert.equal(fs.existsSync(marker), false);
  assert.match(f.results()[0], /couldn't be asked/);
});

test("a person's own token wins over one kept in the agent's home, in their reply only", { skip, timeout: 60000 }, async t => {
  const f = await fixture(t);
  fs.writeFileSync(path.join(f.home, '.env'), 'GH_TOKEN=the-team-token\n');
  const out = path.join(f.dir, 'token');
  f.script.push([bash(`printf %s "$GH_TOKEN" > ${out}.own`)], [say('Done.')], [bash(`printf %s "$GH_TOKEN" > ${out}.team`)], [say('Done.')]);
  await f.mote.run({ session: 'pat', text: 'Use my token', env: { ...f.guard, GH_TOKEN: 'pats-own-token', SERVANT_OWN_GH_TOKEN: 'pats-own-token' } });
  await f.mote.run({ session: 'jo', text: 'Use the team token' });
  assert.equal(fs.readFileSync(`${out}.own`, 'utf8'), 'pats-own-token');
  assert.equal(fs.readFileSync(`${out}.team`, 'utf8'), 'the-team-token');
  // mote hides a secret's value from the model wherever it would show.
  assert.doesNotMatch(JSON.stringify(f.requests), /the-team-token/);
});

test('Stop ends a reply that is in the middle of a command', { skip, timeout: 60000 }, async t => {
  const f = await fixture(t);
  f.script.push([bash('sleep 30')], [say('Never said.')]);
  let stop = false;
  const started = Date.now();
  const result = await f.mote.run({ session: 'chat', text: 'Wait', pollMs: 20, controls: () => ({ stop }), onEvent: name => { if (name === 'tool.started') stop = true; } });
  assert.equal(result.status, 'cancelled');
  assert.ok(Date.now() - started < 15000, 'the reply ended well before the command would have');
});
