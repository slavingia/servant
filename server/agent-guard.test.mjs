// The guard the agent's shell reads before each command (agent-guard.mjs), run by a real bash the way mote runs
// one: `bash -c <command>` with MOTE_CMD set and nothing on standard input. A stand-in answers as Servant's listener.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { GUARD_SHELL, UNASKED, guardFile } from './agent-guard.mjs';

async function fixture(t, answer = () => [200, '']) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-guard-'));
  const asked = [];
  const door = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const sent = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString()));
    asked.push({ url: req.url, type: req.headers['content-type'], ...sent });
    const [status, words] = answer(sent);
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(words);
  });
  await new Promise(resolve => door.listen(0, '127.0.0.1', resolve));
  t.after(async () => { door.closeAllConnections(); await new Promise(resolve => door.close(resolve)); fs.rmSync(dir, { recursive: true, force: true }); });
  const guard = guardFile(path.join(dir, 'agent'));
  // What mote does for one command. `mote: false` is a script that command went on to run: no MOTE_CMD.
  const shell = (command, env = {}, { mote = true } = {}) => new Promise(resolve => {
    const child = spawn('/bin/bash', ['-c', command], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, HOME: dir, BASH_ENV: guard, ...(mote ? { MOTE_CMD: command } : {}), ...env } });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; }); child.stderr.on('data', chunk => { out += chunk; });
    child.on('close', code => resolve({ code, out: out.trim() }));
  });
  return { dir, asked, shell, guard, checked: { SERVANT_DOOR: String(door.address().port), SERVANT_TURN_TOKEN: 'turn-token' } };
}

test("the guard can be read by the agent's own user, whatever the server's umask, and written only by the server", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-guard-')), before = process.umask(0o077);
  t.after(() => { process.umask(before); fs.rmSync(dir, { recursive: true, force: true }); });
  assert.equal(fs.statSync(guardFile(dir)).mode & 0o777, 0o644);
});

test('Servant is sent the command, where it runs and whose turn it is, and a yes lets it run', async t => {
  const f = await fixture(t);
  const command = `printf '%s' "it's 100% & \\"quoted\\"\nline two" > out.txt`;
  assert.deepEqual(await f.shell(command, f.checked), { code: 0, out: '' });
  assert.equal(fs.readFileSync(path.join(f.dir, 'out.txt'), 'utf8'), 'it\'s 100% & "quoted"\nline two');
  assert.deepEqual(f.asked, [{ url: '/use', type: 'application/x-www-form-urlencoded', token: 'turn-token', cwd: fs.realpathSync(f.dir), command }], 'the command arrives exactly as written');
});

test("anything but a yes stops the command before it starts, with Servant's words as what the agent reads", async t => {
  const f = await fixture(t, sent => (sent.command.includes('push') ? [403, 'Jo Park has been asked to allow GitHub write for Pat Tester.\nTry again once it is allowed.'] : [200, '']));
  const refused = await f.shell('git push origin main; touch ran', f.checked);
  assert.deepEqual(refused, { code: 126, out: 'Jo Park has been asked to allow GitHub write for Pat Tester.\nTry again once it is allowed.' });
  assert.equal(fs.existsSync(path.join(f.dir, 'ran')), false, 'no part of the line ran');
  assert.equal((await f.shell('touch ran', f.checked)).code, 0);
  assert.equal(fs.existsSync(path.join(f.dir, 'ran')), true);
});

test('a question that cannot be asked or answered is a no', async t => {
  const f = await fixture(t, sent => (sent.command.startsWith('echo broken') ? [500, ''] : [200, 'yes, but with words nobody expected']));
  assert.deepEqual(await f.shell('echo broken', f.checked), { code: 126, out: UNASKED }, 'the listener failed');
  assert.deepEqual(await f.shell('echo hi', { ...f.checked, SERVANT_DOOR: '9' }), { code: 126, out: UNASKED }, 'nobody answers at that port');
  assert.deepEqual(await f.shell('echo hi', { ...f.checked, PATH: '/nonexistent' }), { code: 126, out: UNASKED }, 'there is no curl to ask with');
  assert.deepEqual(await f.shell('echo hi', { ...f.checked, HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9', ALL_PROXY: 'http://127.0.0.1:9' }), { code: 0, out: 'hi' }, 'the question never goes through a proxy');
});

test('a very long command is still asked about', async t => {
  const f = await fixture(t);
  // Linux gives one variable 128 KB at most, and mote hands the command over in one (MOTE_CMD).
  const command = `: ${'x'.repeat(100000)}`;
  assert.equal((await f.shell(command, f.checked)).code, 0);
  assert.equal(f.asked[0].command, command);
});

test("a person's own variables are put back over the ones the agent's home set, checks or no checks", async t => {
  const f = await fixture(t);
  // mote has already put its home's token over the person's by the time the shell starts.
  const env = { GH_TOKEN: 'the-team-token', SERVANT_OWN_GH_TOKEN: 'pats-own-token', SERVANT_OWN_JIRA_URL: 'https://jira.example.gov/a b' };
  assert.deepEqual(await f.shell('echo "$GH_TOKEN $JIRA_URL"', env), { code: 0, out: 'pats-own-token https://jira.example.gov/a b' });
  assert.deepEqual(f.asked, [], 'with no listener named, nothing is asked');
  assert.deepEqual(await f.shell('echo "$GH_TOKEN"', { GH_TOKEN: 'the-team-token' }), { code: 0, out: 'the-team-token' }, 'someone with no token of their own gets the home\'s');
});

test('only a command mote started is asked about: a script it runs reads the guard and does nothing', async t => {
  const f = await fixture(t, () => [403, 'no']);
  assert.deepEqual(await f.shell('echo from a script', f.checked, { mote: false }), { code: 0, out: 'from a script' });
  assert.deepEqual(f.asked, []);
});

test('the guard file is exactly what Servant wrote, and is put back if it was changed', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-guard-file-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = guardFile(dir);
  assert.equal(fs.readFileSync(file, 'utf8'), GUARD_SHELL);
  assert.equal(fs.statSync(file).mode & 0o777, 0o644);
  fs.writeFileSync(file, '# nothing stands here now\n');
  assert.equal(guardFile(dir), file);
  assert.equal(fs.readFileSync(file, 'utf8'), GUARD_SHELL);
});
