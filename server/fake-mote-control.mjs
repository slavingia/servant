// For tests: point a server at the stand-in mote (fake-mote.mjs), read what it was sent, and drive a reply from the
// test while the server runs in another process.
//
//   const agent = fakeMote(dir);                       // dir is the test's own temporary folder
//   spawn(node, [server], { env: { ...process.env, ...agent.env } })
//   agent.sent()                                       // every prompt so far: { text, session, home, tools, env, images }
//
//   const agent = fakeMote(dir, { control: true });    // each reply now waits for the test
//   const turn = await agent.next();                   // the next reply that started
//   agent.say(turn, 'partial '); agent.step(turn, { kind: 'execute', title: 'npm test' });
//   agent.finish(turn, 'the rest', { in: 1, out: 2, read: 0, write: 0 });
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { TITLE_PROMPT } from './chat-title.mjs';

export const FAKE_MOTE = fileURLToPath(new URL('./fake-mote.mjs', import.meta.url));

export function fakeMote(dir, { control = false, reply, script, home } = {}) {
  const log = path.join(dir, 'fake-mote.log'), folder = path.join(dir, 'fake-mote-control');
  const env = { SERVANT_MOTE: FAKE_MOTE, FAKE_MOTE_LOG: log, ...(home ? { SERVANT_MOTE_HOME: home } : {}) };
  if (control) { fs.mkdirSync(folder, { recursive: true }); env.FAKE_MOTE_CONTROL = folder; }
  if (reply !== undefined) env.FAKE_MOTE_REPLY = reply;
  if (script) { fs.writeFileSync(path.join(dir, 'fake-mote-script.mjs'), script); env.FAKE_MOTE_SCRIPT = path.join(dir, 'fake-mote-script.mjs'); }
  const turns = () => (fs.existsSync(folder) ? fs.readdirSync(folder).filter(name => name.endsWith('.turn.json')).sort().map(name => JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'))) : []);
  const send = (turn, command) => fs.appendFileSync(path.join(folder, `${turn.name}.commands`), `${JSON.stringify(command)}\n`);
  let taken = 0;
  return {
    env, log,
    /**
     * Every prompt the stand-in was sent, oldest first. Naming a chat is a question to the agent too and may come at
     * any moment, so those are left out unless asked for.
     */
    sent: ({ titles = false } = {}) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : [])
      .filter(turn => titles || !turn.text.startsWith(TITLE_PROMPT)),
    turns,
    /** The next reply that started and was not handed out yet. */
    async next(timeoutMs = 8000) {
      for (const until = Date.now() + timeoutMs; Date.now() < until; await sleep(10)) { const all = turns(); if (all.length > taken) return all[taken++]; }
      throw new Error('Timed out waiting for the agent to be started');
    },
    /** How a reply ended ("end_turn", "cancelled", "error"), or null while it runs. */
    ended: turn => { try { return fs.readFileSync(path.join(folder, `${turn.name}.ended`), 'utf8'); } catch { return null; } },
    send,
    say: (turn, text) => send(turn, { text }),
    step: (turn, step) => send(turn, { step }),
    take: turn => send(turn, { take: true }),
    finish: (turn, text = '', usage) => send(turn, { ...(text ? { text } : {}), ...(usage ? { usage } : {}), done: true }),
    fail: (turn, message = 'API error 529: overloaded') => send(turn, { fail: message }),
    crash: turn => send(turn, { exit: 1 }),
  };
}
