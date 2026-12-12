import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createMote } from './mote.mjs';
import { claudeArgs, claudeEnv, guard, toolsFor, UNASKED } from './claude-code-agent.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const AGENT = path.join(HERE, 'claude-code-agent.mjs'), FAKE = path.join(HERE, 'fake-claude.mjs');

function setup(t, config = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-claude-'));
  const home = path.join(dir, 'home'), log = path.join(dir, 'claude.log');
  fs.mkdirSync(path.join(home, 'users'), { recursive: true });
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ owner: 'Pat Tester (Example team)', claude: FAKE, ...config }));
  fs.writeFileSync(path.join(home, 'SOUL.md'), 'Be brief.\n');
  const mote = createMote({ command: process.execPath, args: [AGENT], home, dataDir: path.join(dir, 'agent'), cwd: dir, env: { FAKE_CLAUDE_LOG: log }, log: { error() {} } });
  t.after(() => { mote.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const starts = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : []);
  const flag = (start, name) => start.args[start.args.indexOf(name) + 1];
  return { dir, home, mote, starts, flag };
}

test('a reply through Claude Code streams its words, reports its steps and counts its tokens', async t => {
  const { mote, starts, flag } = setup(t);
  const events = [];
  const result = await mote.run({ session: 'chat-1', text: '[think] then [run ls]', onEvent: (name, data) => events.push([name, data]) });
  assert.equal(result.status, 'completed');
  assert.equal(result.answer, 'Echo: [think] then [run ls]');
  assert.deepEqual(result.usage, { input_tokens: 123, output_tokens: 7, total_tokens: 130, cache_read_tokens: 100, cache_write_tokens: 20 });
  assert.equal(events.filter(([name]) => name === 'assistant.delta').map(([, data]) => data.delta).join(''), 'Echo: [think] then [run ls]');
  assert.deepEqual(events.find(([name]) => name === 'tool.started')[1], { tool_name: 'execute', preview: 'ls' });
  assert.ok(events.some(([name]) => name === 'tool.completed'));
  assert.deepEqual(events.find(([name]) => name === 'reasoning.available')[1], { text: 'Considering it.' });
  const [start] = starts();
  assert.equal(flag(start, '--tools'), 'Bash,Read,Glob,Grep,Edit,Write');
  assert.equal(flag(start, '--setting-sources'), '');
  assert.ok(start.args.includes('--strict-mcp-config'));
  assert.match(flag(start, '--append-system-prompt'), /Be brief\.\n\nYour owner is Pat Tester/);
  assert.equal(start.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, '1');
});

test('a member gets Claude Code with no tools, no permissions to skip and no hook, and a researcher connectors only', async t => {
  const { mote, starts, flag } = setup(t);
  fs.mkdirSync(mote.home('researcher'), { recursive: true });
  fs.writeFileSync(path.join(mote.home('researcher'), 'mcp.json'), '{"mcpServers":{}}');
  assert.equal((await mote.ask({ lane: 'member', user: 'name this chat' })).content, 'Echo: name this chat');
  await mote.run({ lane: 'researcher', session: 'r', text: 'look it up' });
  const [member, researcher] = starts();
  assert.equal(flag(member, '--tools'), '');
  assert.ok(!member.args.includes('--permission-mode') && !member.args.includes('--settings') && !member.args.includes('--mcp-config'));
  assert.equal(flag(member, '--system-prompt').includes('You have no tools in this chat'), true);
  assert.equal(flag(researcher, '--tools'), '');
  assert.equal(flag(researcher, '--mcp-config'), path.join(mote.home('researcher'), 'mcp.json'));
});

test('a checked reply is given a shell only, and every command goes through the guard hook', async t => {
  const { mote, starts, flag } = setup(t);
  await mote.run({ session: 'c', text: 'hello', tools: 'bash,mcp', who: { id: 'usr_pat', name: 'Pat Tester', role: 'member' }, env: { GH_TOKEN: 'theirs', SERVANT_OWN_GH_TOKEN: 'theirs' } });
  const [start] = starts();
  assert.equal(flag(start, '--tools'), 'Bash');
  const hook = JSON.parse(flag(start, '--settings')).hooks.PreToolUse[0];
  assert.equal(hook.matcher, 'Bash');
  assert.match(hook.hooks[0].command, /claude-code-agent\.mjs' --guard$/);
  assert.equal(start.env.GH_TOKEN, 'theirs');
});

test('a conversation continues in the same Claude Code session, and one Claude Code lost starts again', async t => {
  const { home, mote, starts, flag } = setup(t);
  await mote.run({ session: 'chat-2', text: 'first' });
  const first = flag(starts()[0], '--session-id');
  assert.match(first, /^[0-9a-f-]{36}$/);
  const again = await mote.run({ session: 'chat-2', text: '[resume]' }).catch(error => error);
  assert.match(again.message, /no session/);
  assert.equal(mote.has('chat-2'), false);
  assert.equal(fs.readdirSync(path.join(home, 'sessions')).length, 0);
});

test('a conversation Claude Code still has is resumed by its id', async t => {
  const { home, mote, starts, flag } = setup(t);
  await mote.run({ session: 'chat-3', text: 'first' });
  const id = flag(starts()[0], '--session-id');
  const kept = createMote({ command: process.execPath, args: [AGENT], home, dataDir: path.join(path.dirname(home), 'agent'), env: { FAKE_CLAUDE_KNOWN: id, FAKE_CLAUDE_LOG: path.join(path.dirname(home), 'claude.log') }, log: { error() {} } });
  t.after(() => kept.close());
  assert.equal((await kept.run({ session: 'chat-3', text: '[resume]' })).answer, `Resumed ${id}`);
  assert.equal(flag(starts()[1], '--resume'), id);
});

test('a Claude Code that is signed out, broken or missing says so', async t => {
  const { home, mote } = setup(t);
  await assert.rejects(mote.run({ session: 'a', text: '[signed out]' }), /not signed in .*running claude there once/);
  await assert.rejects(mote.run({ session: 'b', text: '[break]' }), /Something broke/);
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ owner: 'Pat Tester', claude: path.join(home, 'no-claude') }));
  await assert.rejects(mote.run({ session: 'c', text: 'hello' }), /Claude Code was not found/);
});

test('Stop ends a reply that is running', async t => {
  const { mote } = setup(t);
  let stop = false;
  setTimeout(() => { stop = true; }, 300);
  const result = await mote.run({ session: 's', text: '[hang]', controls: () => ({ stop }), pollMs: 20 });
  assert.equal(result.status, 'cancelled');
});

test('the guard asks Servant before a command and fails closed', async t => {
  const asked = [];
  let answer = [200, ''];
  const door = http.createServer((req, res) => { let body = ''; req.on('data', chunk => { body += chunk; }); req.on('end', () => { asked.push(Object.fromEntries(new URLSearchParams(body))); res.writeHead(answer[0]); res.end(answer[1]); }); });
  await new Promise(resolve => door.listen(0, '127.0.0.1', resolve));
  t.after(() => door.close());
  const env = { SERVANT_DOOR: String(door.address().port), SERVANT_TURN_TOKEN: 'turn-token' };
  const input = { tool_name: 'Bash', tool_input: { command: 'gh pr merge 7' }, cwd: '/work' };
  assert.equal(await guard(input, {}), null);
  assert.equal(await guard(input, env), null);
  assert.deepEqual(asked[0], { token: 'turn-token', cwd: '/work', command: 'gh pr merge 7' });
  answer = [403, 'Pat Tester may not merge here.'];
  assert.equal(await guard(input, env), 'Pat Tester may not merge here.');
  answer = [500, ''];
  assert.equal(await guard(input, env), UNASKED);
  assert.equal(await guard(input, { SERVANT_DOOR: '1' }), UNASKED);
  const run = (stdin, extra) => spawnSync(process.execPath, [AGENT, '--guard'], { input: stdin, env: { ...process.env, ...extra }, encoding: 'utf8' });
  assert.equal(run('not json', { SERVANT_DOOR: '1' }).status, 2);
  assert.equal(run(JSON.stringify(input), { SERVANT_DOOR: '' }).status, 0);
  const refused = run(JSON.stringify(input), { SERVANT_DOOR: '1' });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /couldn't be asked/);
});

test('the pieces: tools, arguments and the environment', () => {
  assert.deepEqual(toolsFor({}, null), ['bash', 'read', 'edit', 'mcp']);
  assert.deepEqual(toolsFor({ tools: [] }, null), []);
  assert.deepEqual(toolsFor({ tools: ['mcp'] }, ['bash', 'mcp']), ['mcp']);
  const args = claudeArgs({ home: os.tmpdir(), config: { model: 'claude-sonnet-5-5' }, tools: [], claudeSession: 'abc', resume: true });
  assert.deepEqual(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 4), ['--resume', 'abc', '--model', 'claude-sonnet-5-5']);
  const env = claudeEnv({ CLAUDECODE: '1', MOTE_CMD: 'x', PATH: '/bin', SERVANT_OWN_JIRA_TOKEN: 'mine', JIRA_TOKEN: 'team' });
  assert.equal(env.CLAUDECODE, undefined);
  assert.equal(env.MOTE_CMD, undefined);
  assert.equal(env.JIRA_TOKEN, 'mine');
  assert.equal(env.PATH, '/bin');
});

test('"harness": "claude-code" in config.json starts the server with this as its agent', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-harness-'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ agent: { harness: 'claude-code' } }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(SERVANT_|NODE_TEST)/.test(name)));
  const server = spawn(process.execPath, [path.join(HERE, 'server.mjs')], { env: { ...env, SERVANT_DATA_DIR: dir, SERVANT_PORT: String(20000 + Math.floor(Math.random() * 20000)) }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { server.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });
  const line = await new Promise((resolve, reject) => {
    let seen = '';
    const timer = setTimeout(() => reject(new Error(`no agent line in: ${seen}`)), 20000);
    server.stdout.on('data', chunk => { seen += chunk; const found = /\[servant\] agent: (.*)/.exec(seen); if (found) { clearTimeout(timer); resolve(found[1]); } });
  });
  assert.ok(line.startsWith(`${process.execPath} ${AGENT} with its home at `), line);
});
