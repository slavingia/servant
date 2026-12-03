// First-run setup: the Mac app installs and starts a Servant server on this Mac,
// gives it Agent and an address, signs the owner in and hands back invite links.
// It drives deploy/mac/install.sh, the same installer a terminal install uses, so
// upgrades, the `servant` command and the launch agents are identical.
// The server's private transport key is made in its data folder and never passes through here.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

// Downloads are pinned and checked, so setup never runs something it did not expect.
export const PINS = {
  uv: {
    version: '0.11.25',
    arm64: { url: 'https://github.com/astral-sh/uv/releases/download/0.11.25/uv-aarch64-apple-darwin.tar.gz', sha256: '5fc334bb25d19806262efd1f6e7d380155c7e817d89bf426df4ba7ae873c9471', member: 'uv-aarch64-apple-darwin/uv' },
    x64: { url: 'https://github.com/astral-sh/uv/releases/download/0.11.25/uv-x86_64-apple-darwin.tar.gz', sha256: '65ff85b33212f75d34d7c0f0724aba9a742c74f62559f67dc0d6c543dc2fc52f', member: 'uv-x86_64-apple-darwin/uv' },
  },
  cloudflared: {
    version: '2026.12.0',
    arm64: { url: 'https://github.com/cloudflare/cloudflared/releases/download/2026.12.0/cloudflared-darwin-arm64.tgz', sha256: '898c3fbb9660b56c1badc03e9cb978e9c503c206dc9ce611126da681de726d60', member: 'cloudflared' },
    x64: { url: 'https://github.com/cloudflare/cloudflared/releases/download/2026.12.0/cloudflared-darwin-amd64.tgz', sha256: '09d1bf18ac1659e14d008e4111be2e312b0227173ace39f96219c8e1fa3bf5a7', member: 'cloudflared' },
  },
  // mote, the agent, from a fixed commit; uv brings its own Python, so the Mac needs none.
  mote: { commit: '02a69cbda1ecbd6fccc59fea192900579a7a88aa', url: 'https://github.com/slavingia/mote/archive/02a69cbda1ecbd6fccc59fea192900579a7a88aa.tar.gz', sha256: '316dac6d365622aa51ff287e0ef5807438faca5c458780d549a755dfcba87794' },
};

export const STEPS = [
  { id: 'agent', label: 'Install Agent' },
  { id: 'server', label: 'Start the server' },
  { id: 'check', label: 'Check Agent answers' },
  { id: 'address', label: 'Get an address' },
  { id: 'signin', label: 'Sign you in' },
];

export const DEFAULT_RUNTIME = path.join(os.homedir(), '.local/share/servant');

// Shown on first launch only: nothing bundled, nobody signed in, no server here yet.
export function needsSetup({ workspace, userData, runtime = DEFAULT_RUNTIME }) {
  if (workspace) return false;
  if (['account.enc', 'accounts.enc'].some(name => fs.existsSync(path.join(userData, name)))) return false;
  return !fs.existsSync(path.join(runtime, 'servant.env'));
}

export function hostsServer(runtime = DEFAULT_RUNTIME) {
  return fs.existsSync(path.join(runtime, 'servant.env'));
}

const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();

// What the person typed on the name screen, or what is wrong with it, in words for the screen.
export function checkAnswers(input) {
  const team = clean(input?.team), name = clean(input?.name);
  const reach = input?.reach === 'local' ? 'local' : 'anywhere';
  const key = String(input?.key ?? '').trim();
  if (!team) return { error: 'Give your team a name' };
  if (team.length > 40) return { error: 'Keep the team name to 40 characters or fewer' };
  if (/[\u0000-\u001f<>"'`$\\]/.test(team)) return { error: 'Use letters, numbers, spaces and simple punctuation in the team name' };
  if (!name) return { error: 'Add your name, so your team knows who invited them' };
  if (name.length > 40 || /[\u0000-\u001f<>"'`$\\]/.test(name)) return { error: 'Use letters, spaces and simple punctuation in your name, 40 characters or fewer' };
  if (key && !/^sk-ant-[A-Za-z0-9_-]{20,200}$/.test(key)) return { error: "That doesn't look like an Anthropic API key. It starts with sk-ant-" };
  if (input?.google) {
    const project = String(input.google.project ?? '').trim(), region = String(input.google.region || 'global').trim();
    if (!GOOGLE_PROJECT.test(project)) return { error: 'Enter the Google Cloud project ID, such as my-project-123' };
    if (!/^[a-z][a-z0-9-]{1,30}$/.test(region)) return { error: 'Enter a Google Cloud region, such as global or us-east5' };
    return { team, name, reach, key: '', google: { project, region } };
  }
  return { team, name, reach, key };
}

// One line of `server.mjs invite` output.
export function parseInvite(text) {
  const line = label => (String(text).match(new RegExp(`^${label}:\\s*(\\S+)`, 'm')) || [])[1] || '';
  return { code: line('Invite code'), link: line('Link'), web: line('Web link'), local: /Works only on this computer/.test(text) };
}

// `server.mjs people`: "<id>  <role>  <name>[  (removed)]"
export function parsePeople(text) {
  return String(text).split('\n').map(row => row.match(/^(\S+)\s{2}(\S+)\s{2}(.+?)(\s{2}\(removed\))?$/)).filter(Boolean)
    .filter(match => !match[4]).map(match => ({ id: match[1], role: match[2], name: match[3] }));
}

// The message people get: what to install, then the link. The web link opens in any browser.
export function shareText({ team, invite, appLink = 'https://slavingia.github.io/servant/' }) {
  const link = invite.web || invite.link;
  return `Join ${team} on Servant\n\n1. Get the app: ${appLink}\n2. Open this link: ${link}`;
}

export function friendlyError(step, error) {
  const n = STEPS.findIndex(s => s.id === step) + 1, of = `step ${n} of ${STEPS.length}`;
  const detail = String(error?.message || error);
  if (/ENOTFOUND|EAI_AGAIN|fetch failed|ECONNRESET|ETIMEDOUT/.test(detail)) return `Couldn't download what Servant needs (${of}). Check your internet connection, then try again.`;
  if (/checksum/.test(detail)) return `A download didn't match what Servant expected (${of}), so it wasn't used. Try again; if it happens twice, download the latest Servant.`;
  if (/already in use/.test(detail)) return `Another program is using the server's port (${of}). Quit it, or restart your Mac, then try again.`;
  if (step === 'check' && /Google|gcloud|vertex/i.test(detail)) return `Agent couldn't use your Google Cloud sign-in (${of}). Try again; if it keeps failing, continue and set Agent up later.`;
  if (step === 'check') return `Agent didn't answer (${of}). ${/401|authentication|invalid x-api-key/i.test(detail) ? 'Anthropic turned the key down. Copy it again from the Console.' : 'Try again, or continue and set Agent up later.'}`;
  if (step === 'address') return `This Mac didn't get a public address (${of}). Try again, or continue with an address that works only on this Mac.`;
  const what = { agent: "Couldn't install Agent", server: "Couldn't start the server", signin: "Couldn't sign you in" }[step] || 'Setup stopped';
  return `${what} (${of}). Try again; Show details has the log.`;
}

// The first free port from `from`: a fresh install can't share one with another program.
export async function freePort(from, tries = 20) {
  const free = port => new Promise(resolve => {
    const server = net.createServer().once('error', () => resolve(false)).once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '127.0.0.1');
  });
  for (let port = from; port < from + tries; port++) if (await free(port)) return port;
  throw new Error(`port ${from} is already in use, and so are the next ${tries - 1}`);
}

const run = (command, args, { env, log, input, timeoutMs = 600000 } = {}) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  const take = chunk => { const text = chunk.toString(); out += text; log?.(text); };
  child.stdout.on('data', take); child.stderr.on('data', take);
  const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
  child.on('error', error => { clearTimeout(timer); reject(error); });
  child.on('close', code => { clearTimeout(timer); code === 0 ? resolve(out) : reject(Object.assign(new Error(out.trim().split('\n').slice(-3).join('\n') || `${path.basename(command)} exited ${code}`), { output: out })); });
  child.stdin.end(input ?? '');
});

export function createSetup({ resources, execPath, runtime = DEFAULT_RUNTIME, label, port: firstPort = 8787, arch = process.arch, fetchImpl = fetch, log = () => {} }) {
  const tools = path.join(runtime, 'tools');
  const bin = path.join(runtime, 'bin');
  const stateFile = path.join(runtime, 'setup.json');
  const nodeWrapper = path.join(bin, 'node');
  const agentWrapper = path.join(bin, 'agent');
  const agentEnv = path.join(runtime, 'agent.env');
  const data = path.join(runtime, 'data');
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ELECTRON_|SERVANT_|NODE_OPTIONS$)/.test(k))),
    PATH: `${bin}:${tools}/bin:/usr/bin:/bin:/usr/sbin:/sbin`,
    HOME: os.homedir(),
  };
  // The port setup chose is kept, so a later step or a relaunch talks to the same server.
  const port = () => readState().port || firstPort;
  const pin = name => PINS[name][arch === 'arm64' ? 'arm64' : 'x64'];

  const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return { done: {} }; } };
  const writeState = state => { fs.mkdirSync(runtime, { recursive: true, mode: 0o700 }); fs.writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 }); };
  const mark = (id, value = true) => { const state = readState(); state.done[id] = value; writeState(state); };

  async function download({ url, sha256 }, file) {
    if (fs.existsSync(file) && createHash('sha256').update(fs.readFileSync(file)).digest('hex') === sha256) return file;
    log(`Downloading ${url}\n`);
    const response = await fetchImpl(url, { redirect: 'follow' });
    if (!response.ok) throw new Error(`fetch failed: ${url} answered ${response.status}`);
    const body = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(body).digest('hex') !== sha256) throw new Error(`checksum mismatch for ${url}`);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, body, { mode: 0o600 });
    return file;
  }

  async function binary(name) {
    const target = path.join(tools, 'bin', name);
    if (fs.existsSync(target)) return target;
    const p = pin(name);
    const archive = await download(p, path.join(tools, 'downloads', path.basename(p.url)));
    const scratch = fs.mkdtempSync(path.join(tools, 'x-'));
    try {
      await run('/usr/bin/tar', ['-xzf', archive, '-C', scratch, p.member], { env, log });
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.copyFileSync(path.join(scratch, p.member), target);
      fs.chmodSync(target, 0o755);
    } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
    return target;
  }

  const writeExecutable = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); fs.writeFileSync(file + '.tmp', text, { mode: 0o755 }); fs.renameSync(file + '.tmp', file); };
  const sh = value => `'${String(value).replace(/'/g, `'\\''`)}'`;

  // Servant's server runs on the Node inside this app: no separate install.
  const writeWrappers = () => {
    writeExecutable(nodeWrapper, `#!/bin/sh\n# Written by Servant setup: the server runs on the Node built into the Servant app.\nELECTRON_RUN_AS_NODE=1 exec ${sh(execPath)} "$@"\n`);
    // Agent's key lives in agent.env (0600), read only when Agent starts; never in config.json or a log.
    writeExecutable(agentWrapper, `#!/bin/sh\n# Written by Servant setup.\nif [ -f ${sh(agentEnv)} ]; then set -a; . ${sh(agentEnv)}; set +a; fi\nexec ${sh(path.join(tools, 'bin', 'mote'))} "$@"\n`);
  };

  // `servant <command>` against this install, without depending on where the installer put the command.
  async function servant(args) {
    const active = JSON.parse(fs.readFileSync(path.join(runtime, 'deployment.json'), 'utf8')).activeRelease;
    const release = path.join(runtime, 'releases', active);
    return run(nodeWrapper, [path.join(release, 'server.mjs'), ...args], { env: { ...env, SERVANT_RUNTIME_DIR: runtime, SERVANT_DATA_DIR: data, SERVANT_PORT: String(port()) }, log, timeoutMs: 60000 });
  }

  const configFile = () => path.join(data, 'config.json');
  const readConfig = () => { try { return JSON.parse(fs.readFileSync(configFile(), 'utf8')); } catch { return {}; } };

  const steps = {
    async agent() {
      writeWrappers();
      const uv = await binary('uv');
      const archive = await download(PINS.mote, path.join(tools, 'downloads', `mote-${PINS.mote.commit.slice(0, 12)}.tar.gz`));
      await run(uv, ['tool', 'install', '--force', '--python', '3.12', archive], {
        env: { ...env, UV_TOOL_DIR: path.join(tools, 'uv-tools'), UV_TOOL_BIN_DIR: path.join(tools, 'bin'), UV_PYTHON_INSTALL_DIR: path.join(tools, 'python'), UV_CACHE_DIR: path.join(tools, 'cache'), UV_NO_MODIFY_PATH: '1' }, log,
      });
    },
    async server(answers) {
      writeWrappers();
      if (answers.reach === 'anywhere') await binary('cloudflared');
      if (!fs.existsSync(path.join(runtime, 'deployment.json'))) { const state = readState(); state.port = await freePort(firstPort); writeState(state); }
      const args = [path.join(resources, 'deploy/mac/install.sh'), '--node', nodeWrapper, '--name', answers.team, '--mote', agentWrapper, '--runtime', runtime, '--port', String(port()), '--no-open'];
      if (label) args.push('--label', label);
      if (answers.reach === 'anywhere') args.push('--tunnel');
      await run('/bin/bash', args, { env: { ...env, SERVANT_REVISION: `app-${answers.version || 'dev'}` }, log });
    },
    async check(answers) {
      if (answers.key) fs.writeFileSync(agentEnv, `ANTHROPIC_API_KEY=${sh(answers.key)}\n`, { mode: 0o600 });
      const home = path.join(data, 'agent', 'home');
      const childEnv = { ...env, MOTE_HOME: home, MOTE_OWNER: `${answers.name} (${answers.team})` };
      // The first start makes Agent's home with its owner, even before there is a key.
      await run(agentWrapper, ['--help'], { env: childEnv, log, timeoutMs: 60000 }).catch(() => {});
      // Claude through Google Cloud: mote reads the Google sign-in file itself, so only the project goes in its config.
      if (answers.google) {
        const file = path.join(home, 'config.json');
        const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
        Object.assign(cfg, { provider: 'vertex', vertex_project: answers.google.project, vertex_region: answers.google.region });
        fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
      }
      if (!answers.key && !answers.google && !fs.existsSync(agentEnv)) return 'skipped';
      const reply = await run(agentWrapper, ['Reply with exactly one word: ready'], { env: childEnv, log, timeoutMs: 120000 });
      if (!/ready/i.test(reply)) throw new Error(`Agent answered something unexpected: ${reply.slice(0, 200)}`);
    },
    async address(answers) {
      if (answers.reach !== 'anywhere') return 'local';
      for (let i = 0; i < 180; i++) {
        const url = readConfig().publicUrl;
        if (url) return url;
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      throw new Error('No address after 3 minutes (see the tunnel log)');
    },
    async signin(answers) {
      return parseInvite(await servant(['invite', '--owner', '--name', answers.name, '--local'])).link;
    },
  };

  return {
    state: readState,
    // Runs every step not yet done, in order. Each one can be run again safely.
    async start(answers, onProgress = () => {}) {
      const state = readState();
      state.answers = { team: answers.team, name: answers.name, reach: answers.reach };
      writeState(state);
      const results = {};
      for (const step of STEPS) {
        if (step.id !== 'signin' && readState().done[step.id]) { onProgress({ step: step.id, status: 'done' }); continue; }
        onProgress({ step: step.id, status: 'running' });
        try { results[step.id] = await steps[step.id](answers); }
        catch (error) {
          log(`\n${step.id} failed: ${error.output || error.message}\n`);
          onProgress({ step: step.id, status: 'failed', message: friendlyError(step.id, error) });
          return { failed: step.id };
        }
        if (step.id !== 'signin') mark(step.id, results[step.id] ?? true);
        onProgress({ step: step.id, status: 'done', result: step.id === 'signin' ? undefined : results[step.id] });
      }
      return { ownerLink: results.signin };
    },
    // Skip a step that failed and is optional: Agent (set up later) or the public address (this Mac only).
    skip(step) { if (step === 'check') mark('check', 'skipped'); else if (step === 'address') mark('address', 'local'); },
    async invite({ name } = {}) {
      return parseInvite(await servant(name ? ['invite', '--name', clean(name).slice(0, 40)] : ['invite']));
    },
    async people() { return parsePeople(await servant(['people'])); },
    team: () => readConfig().name || readState().answers?.team || 'your team',
    publicUrl: () => readConfig().publicUrl || '',
  };
}

// A key is checked with Anthropic before setup goes on. Listing models costs nothing.
export async function checkAnthropicKey(key, fetchImpl = fetch) {
  const response = await fetchImpl('https://api.anthropic.com/v1/models?limit=1', { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } });
  if (response.ok) return { ok: true };
  if (response.status === 401 || response.status === 403) return { ok: false, error: "Anthropic didn't accept this key. Copy it again from the Console" };
  return { ok: false, error: `Anthropic answered ${response.status}. Try again in a minute` };
}

// ---------- Claude through Google Cloud ----------
// Many teams reach Claude through Google Cloud (Vertex AI). mote talks to it with the sign-in file that
// `gcloud auth application-default login` writes, so setup only has to find that file and the project.
const GOOGLE_PROJECT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
export const GCLOUD_PATHS = ['/opt/homebrew/bin/gcloud', '/usr/local/bin/gcloud', path.join(os.homedir(), 'google-cloud-sdk/bin/gcloud'), '/opt/homebrew/share/google-cloud-sdk/bin/gcloud'];
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

// What this Mac already has: the Google sign-in, a project from Claude Code, gcloud or the sign-in file, and gcloud itself.
export function detectGoogle({ home = os.homedir(), gcloudPaths = GCLOUD_PATHS } = {}) {
  const gc = path.join(home, '.config', 'gcloud');
  const adc = readJson(path.join(gc, 'application_default_credentials.json'));
  const claude = readJson(path.join(home, '.claude', 'settings.json'))?.env || {};
  const fromGcloud = () => {
    const active = (() => { try { return fs.readFileSync(path.join(gc, 'active_config'), 'utf8').trim(); } catch { return 'default'; } })();
    try { return /^\s*project\s*=\s*(\S+)/m.exec(fs.readFileSync(path.join(gc, 'configurations', `config_${active}`), 'utf8'))?.[1]; } catch { return undefined; }
  };
  // A value such as "$GOOGLE_CLOUD_QUOTA_PROJECT" is a shell variable Claude Code expands; it is not a project.
  const project = [claude.ANTHROPIC_VERTEX_PROJECT_ID, fromGcloud(), adc?.quota_project_id].find(p => GOOGLE_PROJECT.test(String(p ?? ''))) || '';
  const region = /^[a-z][a-z0-9-]{1,30}$/.test(String(claude.CLOUD_ML_REGION ?? '')) ? claude.CLOUD_ML_REGION : 'global';
  return { signedIn: adc?.type === 'authorized_user', project, region, gcloud: gcloudPaths.find(p => fs.existsSync(p)) || '' };
}

const VERTEX_HOSTS = { global: 'aiplatform.googleapis.com', us: 'aiplatform.us.rep.googleapis.com', eu: 'aiplatform.eu.rep.googleapis.com' };

// One free call (counting tokens) proves the sign-in works and the project can use Claude.
export async function checkGoogle({ project, region = 'global', model = 'claude-opus-5-5', home = os.homedir() }, fetchImpl = fetch) {
  const adc = readJson(path.join(home, '.config', 'gcloud', 'application_default_credentials.json'));
  if (adc?.type !== 'authorized_user') return { ok: false, error: 'This Mac isn\u2019t signed in to Google Cloud yet. Choose Sign in with Google' };
  const tokenResponse = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id: adc.client_id, client_secret: adc.client_secret, refresh_token: adc.refresh_token }).toString(),
  });
  if (!tokenResponse.ok) return { ok: false, expired: true, error: 'Your Google sign-in has expired. Sign in with Google again to continue' };
  const { access_token: token } = await tokenResponse.json();
  const host = VERTEX_HOSTS[region] || `${region}-aiplatform.googleapis.com`;
  const url = `https://${host}/v1/projects/${project}/locations/${region}/publishers/anthropic/models/count-tokens:rawPredict`;
  const response = await fetchImpl(url, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ anthropic_version: 'vertex-2023-10-16', model, messages: [{ role: 'user', content: 'ready' }] }),
  });
  if (response.ok) return { ok: true };
  if (response.status === 403 || response.status === 404) return { ok: false, error: `Signed in, but project ${project} can't use Claude in ${region}. Check the project ID, or ask your Google Cloud admin to turn on Claude for it` };
  if (response.status === 429) return { ok: true }; // busy is still allowed
  return { ok: false, error: `Google Cloud answered ${response.status}. Try again in a minute` };
}

// The Google sign-in, in the browser, through gcloud. Resolves when it finishes; `cancel` stops it.
export function googleSignIn(gcloud, { log = () => {} } = {}) {
  let child;
  const done = new Promise((resolve, reject) => {
    child = spawn(gcloud, ['auth', 'application-default', 'login', '--quiet'], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', c => log(c.toString())); child.stderr.on('data', c => log(c.toString()));
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() : reject(new Error('Google sign-in didn\u2019t finish. Nothing was changed')));
  });
  return { done, cancel: () => child?.kill() };
}
