#!/usr/bin/env node
// Claude Code as the agent (docs/agent.md, "Claude Code instead of mote"). Servant speaks to its agent in mote's JSON
// lines (mote.mjs); this speaks them and runs `claude -p` for each prompt, so a server can use the Claude Code that is
// already signed in on its computer and needs no model key of its own.
//
// What Claude Code is given is only what the home allows: its own settings, memory, plugins and connectors are left
// out (--setting-sources "", --strict-mcp-config), so a teammate's reply never reads the computer owner's own setup.
// Called with --guard it is the hook Claude Code runs before each shell command: where Servant checks commands, the
// command is sent to Servant first, and anything but a yes stops it (agent-guard.mjs does the same for mote).
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

export const UNASKED = "Servant couldn't be asked whether this is allowed, so it wasn't done. Tell the person, and try again in a moment.";
export const BUILT_IN = { bash: ['Bash'], read: ['Read', 'Glob', 'Grep'], edit: ['Edit', 'Write'] };
const KINDS = { Bash: 'execute', Read: 'read', Glob: 'read', Grep: 'read', Edit: 'edit', Write: 'edit' };

/** The home's tools, cut down to the ones this reply was given. mote's names: bash, read, edit, mcp. */
export function toolsFor(config, only) {
  const home = Array.isArray(config?.tools) ? config.tools : ['bash', 'read', 'edit', 'mcp'];
  return home.filter(tool => !only || only.includes(tool));
}

/** The arguments `claude` is started with for one prompt. */
export function claudeArgs({ home, config = {}, tools, user, claudeSession, resume, self = fileURLToPath(import.meta.url), node = process.execPath }) {
  const builtIn = tools.flatMap(tool => BUILT_IN[tool] || []);
  const read = name => { try { return fs.readFileSync(path.join(home, name), 'utf8').trim(); } catch { return ''; } };
  const owner = String(config.owner || '').trim();
  const body = builtIn.length ? read('BODY.md').slice(0, Number.isFinite(config.body_in_prompt) ? config.body_in_prompt : 4000) : '';
  const person = builtIn.length && user && /^[\w.-]+$/.test(user) ? read(path.join('users', `${user}.md`)) : '';
  const system = [read('SOUL.md'), owner && `Your owner is ${owner}.`, body && `What you remember:\n${body}`, person && `What you know of the person writing:\n${person}`].filter(Boolean).join('\n\n');
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--setting-sources', '', '--strict-mcp-config', '--tools', builtIn.join(',')];
  args.push(...(resume ? ['--resume', claudeSession] : ['--session-id', claudeSession]));
  if (typeof config.model === 'string' && config.model.trim()) args.push('--model', config.model.trim());
  if (system) args.push(builtIn.length ? '--append-system-prompt' : '--system-prompt', system);
  const mcp = path.join(home, 'mcp.json');
  if (tools.includes('mcp') && fs.existsSync(mcp)) args.push('--mcp-config', mcp);
  if (builtIn.length || tools.includes('mcp')) args.push('--permission-mode', 'bypassPermissions');
  if (builtIn.includes('Bash')) {
    const quote = value => `'${String(value).replace(/'/g, `'\\''`)}'`;
    args.push('--settings', JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `${quote(node)} ${quote(self)} --guard`, timeout: 970 }] }] } }));
  }
  return args;
}

/** The environment `claude` runs in: the person's own variables over the plain names, and nothing that says this is a nested session. */
export function claudeEnv(env = process.env) {
  const next = Object.fromEntries(Object.entries(env).filter(([name]) => !/^(CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|MOTE_CMD)$/.test(name)));
  for (const [name, value] of Object.entries(env)) if (name.startsWith('SERVANT_OWN_') && name.length > 12) next[name.slice(12)] = value;
  return { ...next, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', DISABLE_AUTOUPDATER: '1' };
}

/** Before a shell command: ask Servant, when Servant checks commands. Resolves to null for yes, or the words to show. */
export async function guard(input, env = process.env) {
  if (!env.SERVANT_DOOR) return null;
  try {
    const body = new URLSearchParams({ token: env.SERVANT_TURN_TOKEN || '', cwd: String(input?.cwd || process.cwd()), command: String(input?.tool_input?.command ?? '') });
    const response = await fetch(`http://127.0.0.1:${env.SERVANT_DOOR}/use`, { method: 'POST', body, signal: AbortSignal.timeout(960000) });
    if (response.status === 200) return null;
    return (await response.text()).trim() || UNASKED;
  } catch { return UNASKED; }
}

const title = block => String(block.input?.command || block.input?.file_path || block.input?.pattern || block.input?.description || block.name || '').slice(0, 200);
const picture = url => { const m = /^data:([\w/+.-]+);base64,(.+)$/s.exec(String(url)); return m ? { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } } : null; };

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--guard')) {
    let raw = '';
    for await (const chunk of process.stdin) raw += chunk;
    let input = null;
    try { input = JSON.parse(raw); } catch { /* asked about nothing readable: Servant decides */ }
    const refused = process.env.SERVANT_DOOR && !input ? UNASKED : await guard(input);
    if (refused) { process.stderr.write(`${refused}\n`); process.exit(2); }
    process.exit(0);
  }
  if (!args.includes('--json')) { process.stderr.write('claude-code-agent speaks --json only: it is started by Servant\n'); process.exit(2); }
  const value = flag => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
  const home = process.env.MOTE_HOME || path.join(process.env.HOME || '.', '.mote');
  const sessions = path.join(home, 'sessions');
  let config = {};
  try { config = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')); } catch { /* defaults */ }
  const command = process.env.SERVANT_CLAUDE || config.claude || 'claude';
  const tools = toolsFor(config, value('--tools') === null ? null : value('--tools').split(',').filter(Boolean));
  let id = value('--session'), claudeSession, resume = false;
  if (id) {
    try { claudeSession = JSON.parse(fs.readFileSync(path.join(sessions, `${id}.jsonl`), 'utf8').split('\n')[0]).claude; } catch { /* gone */ }
    if (!claudeSession) { process.stderr.write(`no session ${id}\n`); process.exit(1); }
    resume = true;
  } else {
    id = `${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}-${crypto.randomBytes(2).toString('hex')}`;
    claudeSession = crypto.randomUUID();
  }
  const out = event => process.stdout.write(`${JSON.stringify(event)}\n`);
  const state = patch => out({ type: 'state', patch: { ...patch, at: Date.now() / 1000 } });
  let running = null, stopped = false, turns = 0;

  async function turn(prompt) {
    turns += 1; stopped = false;
    state({ state: 'running', session: id });
    const child = spawn(command, claudeArgs({ home, config, tools, user: value('--user'), claudeSession, resume }), { env: claudeEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    running = child;
    let stderr = '', said = '', thought = '', result = null, started = null;
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
    child.stdin.on('error', () => {});
    const exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', error => { started = error; resolve(null); }); });
    const content = [...(prompt.images || []).map(picture).filter(Boolean), { type: 'text', text: String(prompt.text || '') }];
    child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`);
    for await (const line of readline.createInterface({ input: child.stdout })) {
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      if (event.parent_tool_use_id) continue;
      if (event.type === 'stream_event') {
        const delta = event.event?.delta;
        if (event.event?.type === 'message_start') said = '';
        if (delta?.type === 'text_delta' && delta.text) { out({ type: 'text', text: delta.text }); said += delta.text; }
        if (delta?.type === 'thinking_delta' && delta.thinking) { thought += delta.thinking; state({ thought: { text: thought, at: Date.now() / 1000 } }); }
      } else if (event.type === 'assistant') {
        const blocks = event.message?.content || [];
        const text = blocks.filter(block => block.type === 'text').map(block => block.text).join('');
        if (text) state({ messages: { [`msg-${turns}-${event.message?.id || crypto.randomUUID()}`]: { text, at: Date.now() / 1000 } } });
        for (const block of blocks) if (block.type === 'tool_use') { thought = ''; state({ tool_calls: { [block.id]: { kind: KINDS[block.name] || 'other', title: title(block), status: 'in_progress' } } }); }
      } else if (event.type === 'user') {
        for (const block of event.message?.content || []) if (block.type === 'tool_result') state({ tool_calls: { [block.tool_use_id]: { status: block.is_error ? 'failed' : 'completed' } } });
      } else if (event.type === 'result') result = event;
    }
    await exited;
    running = null;
    const used = result?.usage || {};
    const usage = { in: used.input_tokens || 0, out: used.output_tokens || 0, read: used.cache_read_input_tokens || 0, write: used.cache_creation_input_tokens || 0 };
    if (stopped) return state({ state: 'idle', stop: 'cancelled', usage });
    if (started) { process.stderr.write(started.code === 'ENOENT' ? `Claude Code was not found (${command}). Install it, or name it as "claude" in the agent home's config.json\n` : `Claude Code could not start: ${started.message}\n`); process.exit(1); }
    if (!result || result.is_error) {
      const why = String(result?.result || stderr.trim().split('\n').pop() || 'Claude Code stopped before it answered');
      if (resume && /no conversation found/i.test(why)) { fs.rmSync(path.join(sessions, `${id}.jsonl`), { force: true }); process.stderr.write(`no session ${id}\n`); process.exit(1); }
      out({ type: 'note', text: /log ?in|api key|authenticat|oauth/i.test(why) ? `Claude Code on this computer is not signed in (${why.slice(0, 160)}). Whoever runs the server signs in by running claude there once` : why.slice(0, 300) });
      return state({ state: 'idle', stop: 'error', usage });
    }
    if (!resume) { fs.mkdirSync(sessions, { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(sessions, `${id}.jsonl`), `${JSON.stringify({ claude: claudeSession })}\n`, { mode: 0o600 }); resume = true; }
    state({ state: 'idle', stop: result.stop_reason === 'refusal' ? 'refusal' : 'end_turn', usage, context: usage.in + usage.read + usage.write });
  }

  out({ type: 'session', id, model: config.model || 'claude-code' });
  const prompts = [];
  let wake = () => {};
  readline.createInterface({ input: process.stdin }).on('line', line => {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.type === 'prompt') { prompts.push(m); wake(); }
    else if (m.type === 'stop') { if (running) { stopped = true; running.kill('SIGINT'); } }
    else if (m.type === 'message') out({ type: 'left', id: m.id });
  }).on('close', () => { if (running) { stopped = true; running.kill('SIGINT'); } prompts.push(null); wake(); });
  for (;;) {
    if (!prompts.length) await new Promise(resolve => { wake = resolve; });
    const next = prompts.shift();
    if (next === null) break;
    if (next) await turn(next);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
