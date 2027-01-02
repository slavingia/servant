#!/usr/bin/env node
// The web app offers browser notifications once, above every page (components/NotificationsPrompt.tsx).
// npm ci --prefix app && npm ci --prefix desktop
// cd desktop && npx playwright install chromium
// SERVANT_E2E_BROWSER=chrome node scripts/notifications-prompt-e2e.mjs (Chromium's headless shell refuses
// notification permission outright). HEADED=1 shows the window. SERVANT_THEME_WEB_URL
// reuses an Expo development server. No live account or server data is used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { serverIdentity } from '../server/secure-transport.mjs';
import { testFetch } from '../server/encrypted-test-client.mjs';
import { TERMS_VERSION, TERMS_ITEMS } from '../server/terms.mjs';
import { ACCOUNTS_KEY, accountId, accountStorageKey } from '../app/src/lib/accounts-store.ts';
import { FAKE_MOTE } from '../server/fake-mote-control.mjs';

const repository = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(path.join(repository, 'desktop/package.json'));
const { chromium } = require('playwright');
const run = promisify(execFile);
const scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'servant-notifications-prompt-e2e-'));
const artifacts = path.join(repository, 'desktop/dist/notifications-prompt-e2e');
fs.mkdirSync(artifacts, { recursive: true });
const data = path.join(scratch, 'data');
fs.mkdirSync(data, { mode: 0o700 });
const freePort = () => new Promise((resolve, reject) => {
  const listener = net.createServer();
  listener.on('error', reject);
  listener.listen(0, '127.0.0.1', () => { const port = listener.address().port; listener.close(() => resolve(port)); });
});
const waitUntil = async (check, label) => {
  for (let i = 0; i < 120; i++) {
    if (await check()) return;
    await delay(250);
  }
  throw new Error(`Timed out: ${label}`);
};
const waitFor = async (url, child, label) => waitUntil(async () => {
  if (child?.exitCode !== null && child?.exitCode !== undefined) throw new Error(`${label} exited with ${child.exitCode}`);
  try { return (await fetch(url, { signal: AbortSignal.timeout(1000) })).ok; } catch { return false; }
}, `${label} starts`);
const stop = async child => {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([new Promise(resolve => child.once('exit', resolve)), delay(1500)]);
  if (child.exitCode === null) child.kill('SIGKILL');
};
const rgb = hex => `rgb(${[1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16)).join(', ')})`;
const css = (locator, property) => locator.evaluate((node, key) => getComputedStyle(node)[key], property);
const checkCss = async (locator, property, expected, label) => {
  await locator.waitFor();
  await waitUntil(async () => await css(locator, property) === expected, label);
  assert.equal(await css(locator, property), expected, label);
};
let browser, apiServer, webServer, page;
let serverOutput = '';
let webOutput = '';
const pageErrors = [];
let encryptedRequests = 0;

try {
  const port = await freePort();
  const apiUrl = `http://127.0.0.1:${port}`;
  const config = {
    name: 'Prompt test server', publicUrl: apiUrl, discovery: 'off', discoveryUrl: '',
    // The app may list agent chats in its sidebar; no agent work is performed.
    agent: { command: FAKE_MOTE },
  };
  const writeConfig = () => fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify(config));
  writeConfig();
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(SERVANT_|HERMES_|API_SERVER_KEY$)/.test(key))),
    SERVANT_DATA_DIR: data, SERVANT_PORT: String(port), SERVANT_HOST: '127.0.0.1', SERVANT_PUBLIC_URL: apiUrl, SERVANT_DISCOVERY_URL: '',
  };
  const serverEntry = path.join(repository, 'server/server.mjs');
  apiServer = spawn(process.execPath, [serverEntry], { cwd: repository, env, stdio: ['ignore', 'pipe', 'pipe'] });
  apiServer.stdout.on('data', chunk => { serverOutput += chunk; });
  apiServer.stderr.on('data', chunk => { serverOutput += chunk; });
  await waitFor(`${apiUrl}/health`, apiServer, 'API server');
  const output = await run(process.execPath, [serverEntry, 'invite', '--name', 'Pat Tester', '--role', 'owner'], { env });
  const code = output.stdout.match(/Invite code:\s*(\S+)/)?.[1];
  assert.ok(code, 'fixture invite created');
  const response = await testFetch(data, `${apiUrl}/v1/pair`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, device: 'Browser E2E', terms: { version: TERMS_VERSION, items: TERMS_ITEMS } }),
  });
  assert.ok(response.ok, 'fixture account paired through the encrypted API');
  const paired = await response.json();
  const account = { token: paired.token, user: paired.user, features: paired.features, theme: paired.theme,
    serverUrl: apiUrl, serverKey: serverIdentity(data).publicKey, serverName: config.name };
  const webUrl = process.env.SERVANT_THEME_WEB_URL || `http://127.0.0.1:${process.env.SERVANT_THEME_WEB_PORT || await freePort()}`;
  if (!process.env.SERVANT_THEME_WEB_URL) {
    webServer = spawn(process.execPath, [path.join(repository, 'app/node_modules/expo/bin/cli'), 'start', '--web', '--localhost', '--port', new URL(webUrl).port], {
      cwd: path.join(repository, 'app'), env: { ...env, CI: '1', EXPO_NO_TELEMETRY: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    webServer.stdout.on('data', chunk => { webOutput += chunk; });
    webServer.stderr.on('data', chunk => { webOutput += chunk; });
  }
  await waitFor(webUrl, webServer, 'Expo web');
  browser = await chromium.launch({ headless: !process.env.HEADED, ...(process.env.SERVANT_E2E_BROWSER ? { channel: process.env.SERVANT_E2E_BROWSER } : {}) });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
  const id = accountId(account);
  const storageKey = accountStorageKey(id);
  await context.addInitScript(({ saved, key, indexKey, id }) => {
    // Seed once. Reloads must use the profile actually persisted by the app.
    if (localStorage.getItem(indexKey) !== null) return;
    localStorage.setItem(key, JSON.stringify(saved));
    localStorage.setItem(indexKey, JSON.stringify({ version: 1, ids: [id], activeId: id }));
  }, { saved: account, key: storageKey, indexKey: ACCOUNTS_KEY, id });
  page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('request', request => { if (request.url() === `${apiUrl}/v1/secure`) encryptedRequests++; });
  const shot = name => page.screenshot({ path: path.join(artifacts, `${name}.png`), animations: 'disabled' });
  const prompt = page.getByText('Get notified about new messages and agent replies in this browser', { exact: true });
  const turnOn = page.getByRole('button', { name: 'Turn on', exact: true });
  const notNow = page.getByRole('button', { name: 'Not now', exact: true });
  // Before: what a browser that already said Not now sees, which is the page as it was.
  await page.goto(`${webUrl}/`);
  await page.evaluate(() => localStorage.setItem('servant.notifications.prompt', 'no'));
  await page.reload();
  await page.getByRole('button', { name: 'Switch server, Prompt test server', exact: true }).waitFor();
  await delay(1500);
  assert.equal(await prompt.count(), 0, 'Not now holds after a reload');
  await shot('before');
  // After: a browser that hasn't answered is offered notifications above every page.
  // Headless Chromium answers "denied" until told otherwise; a real browser starts at "default".
  await context.grantPermissions(['notifications']);
  await page.evaluate(() => localStorage.removeItem('servant.notifications.prompt'));
  await page.reload();
  await prompt.waitFor();
  await shot('after');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('after-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(`${webUrl}/new-channel`);
  await prompt.waitFor();
  // Not now hides it at once.
  await notNow.click();
  await waitUntil(async () => await prompt.count() === 0, 'Not now hides the prompt');
  // Turn on: the browser grants, the browser subscribes, and the bar leaves.
  await page.evaluate(() => localStorage.removeItem('servant.notifications.prompt'));
  await page.reload();
  await prompt.waitFor();
  await turnOn.click();
  // Turn on runs the same step as Settings → Notifications → Enable notifications. A browser under automation has no
  // push service, so here it ends in that step's error, shown in the bar with Turn on to try again; in a person's
  // browser it subscribes and the bar goes away.
  const failed = page.getByText('Could not turn on notifications in this browser. Try again.', { exact: true });
  await waitUntil(async () => await failed.count() > 0 || await page.evaluate(() => localStorage.getItem('servant.notifications.browser') === 'on'), 'Turn on runs');
  await delay(500);
  await shot('after-turn-on');
  console.log(await failed.count() ? 'Turn on reached the browser, which has no push service under automation' : 'Turned on in this browser');
  assert.deepEqual(pageErrors, [], 'no uncaught browser errors');
  console.log(`notifications prompt e2e: OK. Screenshots: ${artifacts}`);
} catch (error) {
  if (page) {
    await page.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
    console.error('Page:', (await page.locator('body').innerText().catch(() => '')).slice(-3000));
  }
  console.error(error);
  if (pageErrors.length) console.error('Browser errors:', pageErrors);
  console.error('Server output:', serverOutput.slice(-2000));
  if (webOutput) console.error('Expo output:', webOutput.slice(-2000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  await stop(webServer);
  await stop(apiServer);
  fs.rmSync(scratch, { recursive: true, force: true });
}
