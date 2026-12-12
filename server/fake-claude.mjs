#!/usr/bin/env node
// A stand-in for `claude -p` in tests: the stream-json lines Claude Code writes, no model. Each start is one JSON
// line in $FAKE_CLAUDE_LOG (its arguments, the prompt, and the variables a test asks about).
import fs from 'node:fs';

const args = process.argv.slice(2);
const value = flag => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
let raw = '';
for await (const chunk of process.stdin) raw += chunk;
const content = JSON.parse(raw.split('\n')[0]).message.content;
const text = content.filter(block => block.type === 'text').map(block => block.text).join('');
if (process.env.FAKE_CLAUDE_LOG) fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify({ args, text, images: content.filter(block => block.type === 'image').length, cwd: process.cwd(),
  env: Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(GH_TOKEN|SERVANT_OWN_|CLAUDECODE$|CLAUDE_CODE_DISABLE_AUTO_MEMORY$)/.test(name))) })}\n`);
const out = event => process.stdout.write(`${JSON.stringify(event)}\n`);
const session = value('--resume') || value('--session-id');
const usage = { input_tokens: 3, output_tokens: 7, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 };
const fail = why => { out({ type: 'result', subtype: 'success', is_error: true, result: why, session_id: session, usage: {} }); process.exit(1); };
if (value('--resume') && process.env.FAKE_CLAUDE_KNOWN !== value('--resume')) fail(`No conversation found with session ID: ${session}`);
if (text.includes('[signed out]')) fail('Not logged in · Please run /login');
if (text.includes('[break]')) fail('Something broke');
out({ type: 'system', subtype: 'init', session_id: session });
const delta = (type, key, piece) => out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type, [key]: piece } }, parent_tool_use_id: null });
if (text.includes('[think]')) delta('thinking_delta', 'thinking', 'Considering it.');
if (text.includes('[run ls]')) {
  out({ type: 'assistant', message: { id: 'msg_1', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }] }, parent_tool_use_id: null });
  out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'inside a subagent' } }, parent_tool_use_id: 'toolu_1' });
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'a.txt' }] }, parent_tool_use_id: null });
}
if (text.includes('[hang]')) { setInterval(() => {}, 1000); await new Promise(() => {}); }
const answer = text.includes('[resume]') ? `Resumed ${session}` : `Echo: ${text}`;
out({ type: 'stream_event', event: { type: 'message_start' }, parent_tool_use_id: null });
for (const piece of [answer.slice(0, 5), answer.slice(5)]) delta('text_delta', 'text', piece);
out({ type: 'assistant', message: { id: 'msg_2', content: [{ type: 'text', text: answer }] }, parent_tool_use_id: null });
out({ type: 'result', subtype: 'success', is_error: false, result: answer, stop_reason: 'end_turn', session_id: session, usage });
