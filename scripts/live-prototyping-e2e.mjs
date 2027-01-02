#!/usr/bin/env node
// Live prototyping, end to end (docs/live-prototyping.md): real Expo UI -> pinned encrypted API -> a "Prototype the
// app" chat -> a git worktree and a development server started by the server -> the app in a sandboxed frame at
// /l/<token>/ -> the agent saves a file and the frame changes without loading again -> a comment on the screen
// becomes a message in the same chat -> Merge runs the check and pushes one commit to main; a failing check stops
// it; Discard throws a chat's work away.
//   npm ci --prefix app && npm ci --prefix desktop && (cd desktop && npx playwright install chromium)
//   node scripts/live-prototyping-e2e.mjs
// The app is the stand-in from server/live-fixture.mjs (no Expo, no install) and the agent is the stand-in mote, so
// this runs in a minute. SERVANT_E2E_PLAYWRIGHT names another Playwright install; SERVANT_E2E_SHOTS another folder
// for the screenshots (desktop/dist/live-prototyping-e2e unless set).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { testFetch } from '../server/encrypted-test-client.mjs';
import { serverIdentity } from '../server/secure-transport.mjs';
import { TERMS_VERSION, TERMS_ITEMS } from '../server/terms.mjs';
import { FAKE_MOTE } from '../server/fake-mote-control.mjs';
import { fakeLive } from '../server/live-fixture.mjs';

const repository = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(process.env.SERVANT_E2E_PLAYWRIGHT ? path.join(process.env.SERVANT_E2E_PLAYWRIGHT, 'package.json') : path.join(repository, 'desktop/package.json'));
const { chromium } = require(process.env.SERVANT_E2E_PLAYWRIGHT ? process.env.SERVANT_E2E_PLAYWRIGHT : 'playwright');
const run = promisify(execFile);
const scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'servant-live-e2e-'));
const artifacts = process.env.SERVANT_E2E_SHOTS || path.join(repository, 'desktop/dist/live-prototyping-e2e');
fs.mkdirSync(artifacts, { recursive: true });
const data = path.join(scratch, 'data'), runtime = path.join(scratch, 'runtime'), worktrees = path.join(scratch, 'wt');
for (const directory of [data, runtime]) fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
const PROJECT = 'example-app';
const freePort = () => new Promise((resolve, reject) => {
  const listener = net.createServer();
  listener.on('error', reject);
  listener.listen(0, '127.0.0.1', () => { const port = listener.address().port; listener.close(() => resolve(port)); });
});
const waitFor = async (url, child, label) => {
  for (let attempt = 0; attempt < 480; attempt++) {
    if (child?.exitCode !== null && child?.exitCode !== undefined) throw new Error(`${label} exited with ${child.exitCode}`);
    if (await fetch(url, { signal: AbortSignal.timeout(1000) }).then(r => r.ok).catch(() => false)) return;
    await delay(250);
  }
  throw new Error(`${label} did not become ready`);
};
const stop = async child => {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([new Promise(resolve => child.once('exit', resolve)), delay(3000)]);
  if (child.exitCode === null) child.kill('SIGKILL');
};
const sh = (cwd, ...args) => execFileSync(args[0], args.slice(1), { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// The project: a checkout with an origin, whose "app" is one line of words in app.txt. It has one check, so Merge
// has something to run.
const origin = path.join(scratch, 'origin.git'), checkout = path.join(scratch, PROJECT);
sh(scratch, 'git', 'init', '--quiet', '--bare', '--initial-branch=main', origin);
sh(scratch, 'git', 'clone', '--quiet', origin, checkout);
fs.writeFileSync(path.join(checkout, 'app.txt'), 'What do you need?\n');
fs.writeFileSync(path.join(checkout, '.gitignore'), 'installed.txt\n');
for (const [k, v] of [['user.name', 'Pat Tester'], ['user.email', 'pat@example.gov'], ['commit.gpgsign', 'false']]) sh(checkout, 'git', 'config', k, v);
sh(checkout, 'git', 'add', '-A'); sh(checkout, 'git', 'commit', '--quiet', '-m', 'Start'); sh(checkout, 'git', 'push', '--quiet', 'origin', 'HEAD:main'); sh(checkout, 'git', 'remote', 'set-head', 'origin', 'main');

let browser, apiServer, webServer;
let serverOutput = '', webOutput = '';
const pageErrors = [];
try {
  const port = await freePort();
  const apiUrl = `http://127.0.0.1:${port}`;
  const pushConfig = path.join(scratch, 'push-disabled.json');
  fs.writeFileSync(pushConfig, '{}\n', { mode: 0o600 });
  // The stand-in agent: asked for "Pay now", it changes the words where it was started (the chat's worktree).
  const script = path.join(scratch, 'agent.mjs');
  fs.writeFileSync(script, `import fs from "node:fs";
export default ({ text }) => { if (/pay now/i.test(text)) { fs.writeFileSync("app.txt", "Pay now\\n"); return "The heading says Pay now. Look at the first screen."; } if (/take the heading away/i.test(text)) { fs.writeFileSync("app.txt", "\\n"); return "The heading is gone."; } return "Tell me what to change."; };`);
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({
    host: '127.0.0.1', port, name: 'Live prototyping test', publicUrl: apiUrl, discovery: 'off', discoveryUrl: '', defaultAgentTier: 3,
    agent: { command: FAKE_MOTE }, livePrototypes: { root: worktrees, max: 2 },
  }), { mode: 0o600 });
  fs.writeFileSync(path.join(data, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'Example app', description: 'The team\'s phone app', repo: 'example-org/example-app', path: checkout, workflow: 'main', rules: [], owners: [], access: {}, files: [], stages: [], releases: [],
    live: fakeLive({ checks: [{ name: 'Words', command: ['node', '-e', 'if (!require("fs").readFileSync("app.txt", "utf8").trim()) process.exit(1)'] }] }) }] }));
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(SERVANT_|HERMES_|API_SERVER_KEY$)/.test(k))),
    SERVANT_DATA_DIR: data, SERVANT_RUNTIME_DIR: runtime, SERVANT_HOST: '127.0.0.1', SERVANT_PORT: String(port), SERVANT_PUBLIC_URL: apiUrl,
    SERVANT_DISCOVERY_URL: '', SERVANT_PUSH_CONFIG: pushConfig, SERVANT_WORKER_MODE: 'internal', SERVANT_SHUTDOWN_TIMEOUT_MS: '1000', FAKE_MOTE_SCRIPT: script,
  };
  const serverEntry = path.join(repository, 'server/server.mjs');
  apiServer = spawn(process.execPath, [serverEntry], { cwd: repository, env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const s of [apiServer.stdout, apiServer.stderr]) s.on('data', c => { serverOutput = (serverOutput + c).slice(-6000); });
  await waitFor(`${apiUrl}/health`, apiServer, 'API server');
  const api = async (method, route, body, token) => {
    const r = await testFetch(data, apiUrl + route, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10000) });
    const j = await r.json(); assert.ok(r.ok, `${method} ${route}: ${r.status} ${JSON.stringify(j)}`); return j;
  };
  const out = await run(process.execPath, [serverEntry, 'invite', '--name', 'Pat Tester', '--role', 'owner'], { env });
  const code = out.stdout.match(/Invite code:\s*(\S+)/)?.[1];
  const paired = await api('POST', '/v1/pair', { code, device: 'Browser E2E', terms: { version: TERMS_VERSION, items: TERMS_ITEMS } });
  const owner = { ...paired, serverUrl: apiUrl, serverKey: serverIdentity(data).publicKey, serverName: 'Live prototyping test' };
  assert.equal((await api('GET', `/v1/projects/${PROJECT}`, undefined, owner.token)).project.live, true, 'the project says its app can be prototyped');

  const webUrl = `http://127.0.0.1:${await freePort()}`;
  webServer = spawn(process.execPath, [path.join(repository, 'app/node_modules/expo/bin/cli'), 'start', '--web', '--localhost', '--port', new URL(webUrl).port], {
    cwd: path.join(repository, 'app'), env: { ...env, CI: '1', EXPO_NO_TELEMETRY: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const s of [webServer.stdout, webServer.stderr]) s.on('data', c => { webOutput = (webOutput + c).slice(-6000); });
  await waitFor(webUrl, webServer, 'Expo web');
  browser = await chromium.launch({ ...(process.env.SERVANT_E2E_BROWSER ? { channel: process.env.SERVANT_E2E_BROWSER } : {}) });
  const signedIn = async viewport => {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
    await context.addInitScript(saved => { try { if (window.top === window && !localStorage.getItem('servant.accounts')) localStorage.setItem('servant.account', JSON.stringify(saved)); } catch { /* the sandboxed preview has no storage */ } }, owner);
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    page.on('pageerror', e => pageErrors.push(e.message));
    return page;
  };
  const page = await signedIn({ width: 1280, height: 800 });
  const shot = (name, target = page) => target.screenshot({ path: path.join(artifacts, `${name}.png`) });
  const go = async (target, url) => { await target.goto(url); };

  // 1. The project page offers it.
  // Turned on beside the box that starts a chat; the first message makes the chat and its copy of the app.
  const begin = async words => {
    await go(page, `${webUrl}/project?id=${PROJECT}`);
    const on = page.getByRole('button', { name: 'Prototype the app', exact: true });
    await on.waitFor();
    await on.click();
    assert.equal(await on.getAttribute('aria-pressed'), 'true');
    const box = page.locator('textarea:visible').last();
    await box.fill(words);
    return () => box.press('Enter');
  };
  const start = await begin('What is on the first screen?');
  await shot('1-project-wide');

  // 2. The chat opens with the panel beside it; the panel says how far the app is, then shows it.
  await start();
  await page.waitForURL(/\/chat\//);
  const chatId = page.url().match(/\/chat\/(cht_[A-Za-z0-9_-]+)/)[1];
  await go(page, `${webUrl}/chat/${chatId}`); // on its own: the project page behind it has a preview too
  const panel = page.locator('[data-testid="live-preview"]:visible');
  await panel.waitFor();
  await shot('2-starting-wide');
  const frame = page.frameLocator('iframe[title="Live preview"]');
  await frame.getByText('What do you need?', { exact: true }).waitFor({ timeout: 90000 });
  await frame.getByText('Split bundle loaded', { exact: true }).waitFor();
  await frame.getByText('Screen: /', { exact: true }).waitFor();
  const live = await api('GET', `/v1/chats/${chatId}/live`, undefined, owner.token);
  assert.equal(live.live.state, 'running');
  const address = await page.locator('iframe[title="Live preview"]').getAttribute('src');
  assert.match(address, new RegExp(`^${apiUrl}/l/[a-f0-9]{32}/$`), 'the frame is at a token address on the server');
  assert.equal(await page.locator('iframe[title="Live preview"]').getAttribute('sandbox'), 'allow-scripts allow-forms allow-popups allow-modals');
  await delay(800);
  // Nothing has changed yet: the button that lands the work is there, and says so when it is pressed.
  const menu = async (target, label) => { await target.locator('[data-testid="live-menu"]:visible').click(); await target.getByRole('menuitem', { name: label, exact: true }).click(); };
  await page.getByRole('button', { name: 'Merge. Nothing has changed yet', exact: true }).click();
  await page.locator('[data-testid="live-hint"]:visible').getByText('Nothing has changed yet', { exact: true }).waitFor();
  assert.equal(await page.getByText('Merge to main?', { exact: true }).count(), 0);
  await shot('3-live-wide');

  // 3. Ask the agent for a change. It saves a file in the chat's worktree; the frame changes and does not load again.
  const inner = page.frames().find(f => /\/l\/[a-f0-9]{32}\//.test(f.url()) || /__l=/.test(f.url()));
  const loadedAt = await inner.evaluate(() => window.__loadedAt);
  await page.locator('iframe[title="Live preview"]').screenshot({ path: path.join(artifacts, 'before.png') });
  const composer = page.locator('textarea:visible').last();
  await composer.fill('Make the heading say Pay now');
  await composer.press('Enter');
  await frame.getByText('Pay now', { exact: true }).waitFor({ timeout: 30000 });
  assert.equal(await inner.evaluate(() => window.__loadedAt), loadedAt, 'the page was changed in place, not loaded again');
  assert.equal(fs.readFileSync(path.join(checkout, 'app.txt'), 'utf8'), 'What do you need?\n', 'the project\'s own checkout is untouched');
  await page.getByText('The heading says Pay now. Look at the first screen.').first().waitFor();
  await delay(500);
  await page.locator('iframe[title="Live preview"]').screenshot({ path: path.join(artifacts, 'after.png') });
  await shot('4-after-change-wide');

  // 4. Comment mode: click something in the app; what is written goes into this chat as a message.
  await page.locator('[data-testid="preview-mode-comment"]:visible').click();
  await delay(300);
  await frame.getByText('Refund status', { exact: true }).click();
  const box = page.locator('[data-testid="preview-comment"]:visible');
  await box.waitFor();
  // The app is drawn smaller than life here, and the box is still by what was clicked, inside the app's outline.
  const [at, where, outline] = await Promise.all([frame.getByText('Refund status', { exact: true }).boundingBox(), box.boundingBox(), page.locator('[data-testid="app-preview-frame"]:visible').boundingBox()]);
  const away = Math.min(Math.abs(where.y - (at.y + at.height / 2)), Math.abs(where.y + where.height - (at.y + at.height / 2)));
  assert.ok(outline.width < 389 && away < 60, `the box is ${away} from the click, with the app ${outline.width} wide`);
  assert.ok(where.x >= outline.x && where.x + where.width <= outline.x + outline.width + 1 && where.y >= outline.y && where.y + where.height <= outline.y + outline.height + 1);
  assert.match(await box.innerText(), /About "Refund status"/);
  await page.locator('[data-testid="preview-comment-text"]:visible').fill('Make this button blue');
  await shot('5-comment-wide');
  await page.locator('[data-testid="preview-comment-send"]:visible').click();
  await page.getByText(/This is about the first screen in the live preview\. I pointed at the button "Refund status"/).first().waitFor();
  assert.match(page.url(), new RegExp(chatId), 'the comment stayed in this chat');
  // Esc stops commenting, pressed here or in the app.
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[data-testid="preview-mode-comment"]:visible').getAttribute('aria-pressed'), 'false');

  // 5. Go to another screen: the app's own router moves there, inside the same address.
  await menu(page, 'Go to a screen');
  await page.locator('[data-testid="live-go"]:visible').fill('/refund-status');
  await page.locator('[data-testid="live-go"]:visible').press('Enter');
  await frame.getByText('Screen: /refund-status', { exact: true }).waitFor({ timeout: 30000 });
  await delay(1200); // the reply to the comment has arrived
  await shot('6-go-to-wide');

  // 6. A phone: the chat and the app are two tabs.
  const phone = await signedIn({ width: 390, height: 844 });
  await go(phone, `${webUrl}/chat/${chatId}`);
  await phone.locator('[data-testid="live-tab-preview"]:visible').waitFor();
  await phone.getByText('The heading says Pay now. Look at the first screen.').first().waitFor();
  await delay(800);
  await shot('7-chat-narrow', phone);
  await phone.locator('[data-testid="live-tab-preview"]:visible').click();
  await phone.frameLocator('iframe[title="Live preview"]').getByText('Pay now', { exact: true }).waitFor({ timeout: 60000 });
  await delay(800);
  await shot('8-preview-narrow', phone);
  await phone.context().close();

  // 7. Merge: asked about first, then the check runs, one commit is pushed to main, and the chat says so.
  const idle = async id => { for (let i = 0; i < 200; i++) { if (!(await api('GET', `/v1/chats/${id}/turns`, undefined, owner.token)).turns.some(t => t.canStop)) return; await delay(100); } };
  await idle(chatId);
  await page.locator('[data-testid="live-merge"]:visible').click();
  await page.getByText('Merge to main?', { exact: true }).waitFor();
  await delay(400);
  await shot('9-merge-confirm-wide');
  await page.getByRole('button', { name: 'Merge', exact: true }).last().click();
  await page.getByText(/Pat Tester merged this to main as/).first().waitFor({ timeout: 60000 });
  await page.locator('[data-testid="live-preview"]:visible').waitFor({ state: 'detached' }).catch(() => page.locator('[data-testid="live-preview"]:visible').waitFor({ state: 'hidden' }));
  assert.equal(sh(scratch, 'git', '-C', origin, 'show', 'main:app.txt'), 'Pay now');
  assert.match(sh(scratch, 'git', '-C', origin, 'log', '--format=%s|%an', 'main').split('\n')[0], /Pay now.*\|Pat Tester$/, 'one commit, named for the chat, by the person who pressed Merge');
  assert.deepEqual(fs.readdirSync(worktrees).filter(name => name.startsWith('live-')), [], 'the worktree is gone');
  await delay(500);
  await shot('10-merged-wide');

  // 8. A check that fails: nothing is merged, the chat says why, and the app is still there.
  await (await begin('What is on it now?'))();
  await page.waitForURL(url => /\/chat\/cht_/.test(url.pathname) && !url.pathname.includes(chatId));
  const second = page.url().match(/\/chat\/(cht_[A-Za-z0-9_-]+)/)[1];
  await go(page, `${webUrl}/chat/${second}`);
  await frame.getByText('Pay now', { exact: true }).waitFor({ timeout: 90000 });
  const composer2 = page.locator('textarea:visible').last();
  await composer2.fill('Take the heading away');
  await composer2.press('Enter');
  await page.getByText('The heading is gone.').first().waitFor();
  await idle(second);
  await page.locator('[data-testid="live-merge"]:visible').click();
  await page.getByText('Merge to main?', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Merge', exact: true }).last().click();
  await page.getByText(/Merge did not finish\. Words did not pass/).first().waitFor({ timeout: 60000 });
  await page.locator('[data-testid="live-hint"]:visible').getByText('Merge did not finish. The chat says why').waitFor();
  await frame.getByText('Split bundle loaded', { exact: true }).waitFor({ timeout: 60000 });
  assert.equal(sh(scratch, 'git', '-C', origin, 'show', 'main:app.txt'), 'Pay now', 'main is as it was');
  await delay(500);
  await shot('11-merge-failed-wide');

  // 9. Discard, on a phone: asked about first, then the preview closes and the chat says so.
  const phone2 = await signedIn({ width: 390, height: 844 });
  await go(phone2, `${webUrl}/chat/${second}`);
  await phone2.locator('[data-testid="live-tab-preview"]:visible').click();
  await menu(phone2, 'Discard changes');
  await phone2.getByText('Discard this prototype?', { exact: true }).waitFor();
  await delay(400);
  await shot('12-discard-confirm-narrow', phone2);
  await phone2.getByRole('button', { name: 'Discard', exact: true }).last().click();
  await phone2.getByText(/Pat Tester discarded this prototype/).first().waitFor({ timeout: 30000 });
  await delay(500);
  await shot('13-discarded-narrow', phone2);
  assert.deepEqual(fs.readdirSync(worktrees).filter(name => name.startsWith('live-')), []);
  assert.equal(sh(checkout, 'git', 'branch', '--format=%(refname:short)').split('\n').filter(b => b.startsWith('live/')).length, 0, 'both branches are gone');
  await phone2.context().close();

  assert.deepEqual(pageErrors.filter(e => !/localStorage|sessionStorage/.test(e)), [], 'no page errors');
  console.log(`live-prototyping-e2e: OK (${artifacts})`);
} catch (error) {
  console.error(error);
  for (const p of browser?.contexts().flatMap(c => c.pages()) ?? []) {
    await p.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
    console.error('URL at failure: ' + p.url());
    for (const f of p.frames().slice(1)) console.error('FRAME ' + f.url() + ' :: ' + (await f.evaluate(() => document.body.innerText.slice(0, 300)).catch(e => 'ERR ' + e.message)).replace(/\n/g, ' | '));
  }
  console.error('--- server ---\n' + serverOutput + '\n--- web ---\n' + webOutput.slice(-2000) + '\n--- page errors ---\n' + pageErrors.join('\n'));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  await stop(webServer); await stop(apiServer);
  fs.rmSync(scratch, { recursive: true, force: true });
}
