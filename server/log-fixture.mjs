// A log store on a temporary file, with three made-up people: Pat writes to the project "example-app", Jo reads it,
// Ana is outside it. Pat and Jo are in the channel c1.
import { after } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTodos } from './todos.mjs';

export const pat = { id: 'pat', name: 'Pat Tester', role: 'member' };
export const jo = { id: 'jo', name: 'Jo Park', role: 'member' };
export const ana = { id: 'ana', name: 'Ana Ruiz', role: 'member' };
const people = { pat, jo, ana };
const cleanup = [];
after(() => { for (const close of cleanup) close(); });
export function setup(over = {}, file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'servant-log-')), 'log.db')) {
  const posts = [];
  let clock = 1_800_000_000_000;
  const todos = createTodos({
    file, log: { error() {} }, now: () => clock,
    users: () => people,
    project: (user, pid, rid) => pid === 'example-app' && ['pat', 'jo'].includes(user.id) && (!rid || rid === 'r1')
      ? { projectName: 'Example app', releaseName: rid ? 'Spring release' : '', releaseDate: rid ? '2027-03-01' : '', canWrite: user.id === 'pat' } : null,
    channel: (userId, cid) => cid === 'c1' && ['pat', 'jo'].includes(userId) ? { name: 'example-team' } : null,
    announce: (channelId, userId, text) => posts.push({ channelId, userId, text }),
    canReadChat: () => true,
    startWork: async o => { const chat = { id: 'cht_1' }; o.beforeEnqueue(chat); return chat; },
    ...over,
  });
  cleanup.push(() => { try { todos.close(); } catch {} });
  return { todos, file, posts, tick: ms => { clock += ms; } };
}
