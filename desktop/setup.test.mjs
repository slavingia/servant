import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkAnswers, checkAnthropicKey, checkGoogle, createSetup, detectGoogle, friendlyError, needsSetup, parseInvite, parsePeople, PINS, shareText, STEPS } from './setup.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'servant-setup-'));

test('setup shows only when there is nothing to sign in to', () => {
  const userData = tmp(), runtime = tmp();
  assert.equal(needsSetup({ workspace: undefined, userData, runtime }), true);
  assert.equal(needsSetup({ workspace: { server: 'https://x.example' }, userData, runtime }), false);
  fs.writeFileSync(path.join(userData, 'accounts.enc'), 'x');
  assert.equal(needsSetup({ userData, runtime }), false);
  fs.rmSync(path.join(userData, 'accounts.enc'));
  fs.writeFileSync(path.join(runtime, 'servant.env'), '');
  assert.equal(needsSetup({ userData, runtime }), false);
});

test('answers are checked in words for the screen', () => {
  assert.deepEqual(checkAnswers({ team: '  Front Desk ', name: 'Pat  Tester', reach: 'x' }), { team: 'Front Desk', name: 'Pat Tester', reach: 'anywhere', key: '' });
  assert.match(checkAnswers({ team: '', name: 'Pat' }).error, /name/);
  assert.match(checkAnswers({ team: 'Front Desk', name: '' }).error, /your name/);
  assert.match(checkAnswers({ team: 'a$(rm -rf)', name: 'Pat' }).error, /letters/);
  assert.match(checkAnswers({ team: 'x'.repeat(41), name: 'Pat' }).error, /40/);
  assert.match(checkAnswers({ team: 'Front Desk', name: 'Pat', key: 'nope' }).error, /sk-ant-/);
  assert.equal(checkAnswers({ team: 'Front Desk', name: 'Pat', key: 'sk-ant-api03-' + 'a'.repeat(40), reach: 'local' }).reach, 'local');
});

test('invite and people output are read the way server.mjs prints them', () => {
  const out = 'Invite code: abc\nLink:        servant://pair?code=abc&hub=https%3A%2F%2Fx.trycloudflare.com\nWeb link:    https://x.trycloudflare.com/join/abc   (join in your browser or open the Servant app)\nAnyone with it can join. Expires Thu Dec 10 2026.\n';
  assert.deepEqual(parseInvite(out), { code: 'abc', link: 'servant://pair?code=abc&hub=https%3A%2F%2Fx.trycloudflare.com', web: 'https://x.trycloudflare.com/join/abc', local: false });
  assert.equal(parseInvite('Link: servant://pair?code=z\nWorks only on this computer.').local, true);
  assert.deepEqual(parsePeople('usr_1  owner  Pat Tester\nusr_2  member  Ana Ruiz\nusr_3  member  Jo Park  (removed)\n'), [{ id: 'usr_1', role: 'owner', name: 'Pat Tester' }, { id: 'usr_2', role: 'member', name: 'Ana Ruiz' }]);
  assert.match(shareText({ team: 'Front Desk', invite: { link: 'servant://pair?code=a', web: 'https://h/join/a' } }), /Join Front Desk on Servant[\s\S]*https:\/\/h\/join\/a/);
});

test('errors name the step and what to do', () => {
  assert.match(friendlyError('agent', new Error('fetch failed')), /step 1 of 5.*internet/);
  assert.match(friendlyError('server', new Error('port 8787 is already in use')), /port/);
  assert.match(friendlyError('check', new Error('401 invalid x-api-key')), /Console/);
  assert.equal(STEPS.length, 5);
});

test('every pinned download names an https url and a sha256', () => {
  for (const pin of [PINS.uv.arm64, PINS.uv.x64, PINS.cloudflared.arm64, PINS.cloudflared.x64, PINS.mote]) {
    assert.match(pin.url, /^https:\/\/github\.com\//);
    assert.match(pin.sha256, /^[0-9a-f]{64}$/);
  }
});

test('a download that does not match its checksum is refused and not kept', async () => {
  const runtime = tmp();
  const fetchImpl = async () => new Response('not uv');
  const setup = createSetup({ resources: tmp(), execPath: process.execPath, runtime, fetchImpl });
  const progress = [];
  const result = await setup.start({ team: 'Front Desk', name: 'Pat Tester', reach: 'local' }, p => progress.push(p));
  assert.equal(result.failed, 'agent');
  assert.match(progress.at(-1).message, /didn't match/);
  assert.equal(fs.existsSync(path.join(runtime, 'tools', 'downloads', path.basename(PINS.uv.arm64.url))), false);
  // The node wrapper runs this app's binary as Node; the key is never in it.
  assert.match(fs.readFileSync(path.join(runtime, 'bin', 'node'), 'utf8'), /ELECTRON_RUN_AS_NODE=1 exec/);
});

test('steps already done are not run again', async () => {
  const runtime = tmp();
  fs.writeFileSync(path.join(runtime, 'setup.json'), JSON.stringify({ done: { agent: true, server: true, check: 'skipped', address: 'local' } }));
  const setup = createSetup({ resources: tmp(), execPath: process.execPath, runtime, fetchImpl: async () => { throw new Error('no network in this test'); } });
  const progress = [];
  const result = await setup.start({ team: 'Front Desk', name: 'Pat Tester', reach: 'local' }, p => progress.push(p));
  // Only signing in runs (and fails here: there is no server in this test).
  assert.equal(result.failed, 'signin');
  assert.deepEqual(progress.filter(p => p.status === 'running').map(p => p.step), ['signin']);
});

test('an Anthropic key is checked without spending anything', async () => {
  let seen;
  const ok = await checkAnthropicKey('sk-ant-x', async (url, init) => { seen = { url, init }; return new Response('{}', { status: 200 }); });
  assert.equal(ok.ok, true);
  assert.match(seen.url, /\/v1\/models/);
  assert.equal(seen.init.headers['x-api-key'], 'sk-ant-x');
  assert.match((await checkAnthropicKey('k', async () => new Response('', { status: 401 }))).error, /didn't accept/);
});

test('finds Claude through Google Cloud: the sign-in, a real project and the region; skips an unexpanded variable', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-google-'));
  assert.deepEqual(detectGoogle({ home, gcloudPaths: [] }), { signedIn: false, project: '', region: 'global', gcloud: '' });
  fs.mkdirSync(path.join(home, '.config/gcloud/configurations'), { recursive: true });
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.config/gcloud/application_default_credentials.json'), JSON.stringify({ type: 'authorized_user', quota_project_id: 'quota-project-1' }));
  fs.writeFileSync(path.join(home, '.config/gcloud/active_config'), 'work\n');
  fs.writeFileSync(path.join(home, '.config/gcloud/configurations/config_work'), '[core]\naccount = pat@example.gov\nproject = example-app-42\n');
  fs.writeFileSync(path.join(home, '.claude/settings.json'), JSON.stringify({ env: { ANTHROPIC_VERTEX_PROJECT_ID: '$GOOGLE_CLOUD_QUOTA_PROJECT', CLOUD_ML_REGION: 'us' } }));
  assert.deepEqual(detectGoogle({ home, gcloudPaths: [] }), { signedIn: true, project: 'example-app-42', region: 'us', gcloud: '' });
  fs.writeFileSync(path.join(home, '.claude/settings.json'), JSON.stringify({ env: { ANTHROPIC_VERTEX_PROJECT_ID: 'claude-project-7' } }));
  assert.equal(detectGoogle({ home, gcloudPaths: [] }).project, 'claude-project-7');
  fs.rmSync(home, { recursive: true, force: true });
});

test('Google answers need a project ID; the key is dropped', () => {
  const base = { team: 'Front Desk', name: 'Pat Tester', key: 'sk-ant-api03-' + 'a'.repeat(40) };
  assert.match(checkAnswers({ ...base, google: { project: 'No Spaces' } }).error, /project ID/);
  assert.deepEqual(checkAnswers({ ...base, google: { project: 'example-app-42' } }).google, { project: 'example-app-42', region: 'global' });
  assert.equal(checkAnswers({ ...base, google: { project: 'example-app-42', region: 'us' } }).key, '');
});

test('checking Google: an expired sign-in and a project without Claude say what to do', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-google-'));
  assert.match((await checkGoogle({ project: 'example-app-42', home })).error, /Sign in with Google/);
  fs.mkdirSync(path.join(home, '.config/gcloud'), { recursive: true });
  fs.writeFileSync(path.join(home, '.config/gcloud/application_default_credentials.json'), JSON.stringify({ type: 'authorized_user', client_id: 'c', client_secret: 's', refresh_token: 'r' }));
  const calls = [];
  const fake = statuses => async (url, init) => { calls.push(url); const status = statuses.shift(); return { ok: status < 300, status, json: async () => ({ access_token: 't' }) }; };
  assert.equal((await checkGoogle({ project: 'example-app-42', home }, fake([400]))).expired, true);
  assert.match((await checkGoogle({ project: 'example-app-42', region: 'us', home }, fake([200, 404]))).error, /can't use Claude in us/);
  assert.match(calls.at(-1), /^https:\/\/aiplatform\.us\.rep\.googleapis\.com\/v1\/projects\/example-app-42\/locations\/us\/.*count-tokens:rawPredict$/);
  assert.equal((await checkGoogle({ project: 'example-app-42', home }, fake([200, 200]))).ok, true);
  fs.rmSync(home, { recursive: true, force: true });
});
