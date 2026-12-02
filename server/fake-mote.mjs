#!/usr/bin/env node
// A stand-in for `mote --json` in tests: the same lines in and out, no model. What it answers comes from a module
// named in FAKE_MOTE_SCRIPT, whose default export gets the prompt and returns the reply:
//
//   export default ({ text, images, session, home, tools, env, turn, history }) => 'the answer'
//   …or { text, pieces, steps: [{ kind, title }], thought, usage, delayMs, stop, fail, hang }
//
// Without one it answers "Echo: <prompt>". Sessions are kept as files in $MOTE_HOME/sessions, as mote keeps them, so
// a test can see that a conversation continued and that a deleted one is gone.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const home = process.env.MOTE_HOME || path.join(process.env.HOME || '.', '.mote');
const sessions = path.join(home, 'sessions');
const out = event => process.stdout.write(`${JSON.stringify(event)}\n`);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
if (!args.includes('--json')) { process.stderr.write('fake mote speaks --json only\n'); process.exit(2); }
let id = args[args.indexOf('--session') + 1];
if (args.includes('--session')) {
  if (!fs.existsSync(path.join(sessions, `${id}.jsonl`))) { process.stderr.write(`no session ${id}\n`); process.exit(1); }
} else id = `${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}-${Math.random().toString(16).slice(2, 6)}`;
const file = path.join(sessions, `${id}.jsonl`);
let config = {};
try { config = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')); } catch { /* defaults */ }
const tools = Array.isArray(config.tools) ? config.tools : ['bash', 'read', 'edit', 'mcp'];
const script = process.env.FAKE_MOTE_SCRIPT ? (await import(pathToFileURL(process.env.FAKE_MOTE_SCRIPT).href)).default : null;
const history = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : []);
const keep = line => { fs.mkdirSync(sessions, { recursive: true }); fs.appendFileSync(file, `${JSON.stringify(line)}\n`); };

let stopped = false, running = false, turns = 0;
const waiting = [];
const state = patch => out({ type: 'state', patch: { ...patch, at: Date.now() / 1000 } });
// Sleeps in short steps so a stop is seen at once.
const pause = async ms => { for (let spent = 0; spent < ms && !stopped; spent += 10) await wait(Math.min(10, ms - spent)); };
const inbox = kind => { for (const message of waiting.splice(0)) { out({ type: kind, id: message.id }); if (kind === 'taken') keep({ role: 'user', content: message.text, heard: true }); } };

async function turn(prompt) {
  running = true; stopped = false; turns += 1;
  const before = history();
  keep({ role: 'user', content: prompt.text, ...(prompt.images?.length ? { images: prompt.images.length } : {}) });
  state({ state: 'running', session: id });
  let reply;
  try { reply = script ? await script({ text: prompt.text, images: prompt.images || [], session: id, home, tools, env: process.env, turn: turns, history: before }) : `Echo: ${prompt.text}`; }
  catch (error) { reply = { fail: error.message }; }
  if (typeof reply === 'string') reply = { text: reply };
  const used = reply.usage || { in: 10, out: 5, read: 100, write: 20 };
  let stop = reply.stop || 'end_turn', said = '';
  if (reply.thought) state({ thought: { text: reply.thought, at: Date.now() / 1000 } });
  for (const [index, step] of (reply.steps || []).entries()) {
    if (stopped) break;
    state({ tool_calls: { [`call-${turns}-${index}`]: { kind: step.kind || 'execute', title: step.title || '', status: 'in_progress' } } });
    await pause(step.ms ?? 5);
    state({ tool_calls: { [`call-${turns}-${index}`]: { status: stopped ? 'cancelled' : 'completed' } } });
    if (!stopped) inbox('taken');
  }
  if (reply.hang) while (!stopped) await wait(10);
  if (!stopped && reply.delayMs) await pause(reply.delayMs);
  if (stopped) stop = 'cancelled';
  else if (reply.fail) { out({ type: 'note', text: reply.fail }); stop = 'error'; }
  else {
    for (const piece of reply.pieces || [reply.text || '']) { if (stopped) break; out({ type: 'text', text: piece }); said += piece; if (reply.pieceMs) await pause(reply.pieceMs); }
    if (stopped) stop = 'cancelled';
    if (said) { keep({ role: 'assistant', content: said }); state({ messages: { [`msg-${turns}`]: { text: said, at: Date.now() / 1000 } } }); }
  }
  inbox('left');
  running = false;
  state({ state: 'idle', stop, usage: used, context: used.in + used.read + used.write });
}

out({ type: 'session', id, model: config.model || 'fake-model' });
const prompts = [];
let wake = () => {};
readline.createInterface({ input: process.stdin }).on('line', line => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.type === 'prompt') { prompts.push(m); wake(); }
  else if (m.type === 'stop') { if (running) stopped = true; }
  else if (m.type === 'message') { if (running) waiting.push(m); else out({ type: 'left', id: m.id }); }
}).on('close', () => { prompts.push(null); wake(); });
for (;;) {
  if (!prompts.length) await new Promise(resolve => { wake = resolve; });
  const next = prompts.shift();
  if (next === null) break;
  if (next) await turn(next);
}
