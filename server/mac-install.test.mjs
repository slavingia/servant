import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const INSTALLER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'deploy', 'mac', 'install.sh');
const script = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return file; };
const fakeNode = (file, version, ok) => script(file, `case "$1" in
  -e) case "$2" in *process.exit*) exit ${ok ? 0 : 1} ;; esac ;;
  -p) echo ${version}; exit 0 ;;
  -v) echo v${version}; exit 0 ;;
esac
exec "${process.execPath}" "$@"`);
const systemNode = ['/opt/homebrew/bin/node', '/usr/local/bin/node'].some(file => {
  if (!fs.existsSync(file)) return false;
  return spawnSync(file, ['-e', 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)']).status === 0;
});

function sandbox(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-install-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const bin = path.join(home, 'stubs');
  script(path.join(bin, 'uname'), 'echo Darwin');
  script(path.join(bin, 'launchctl'), 'exit 1');
  script(path.join(bin, 'lsof'), 'for a in "$@"; do case " $BUSY_PORTS " in *" ${a#-iTCP:} "*) exit 0 ;; esac; done; exit 1');
  const run = (args, { busy = '', node = true } = {}) => {
    const result = spawnSync('bash', [INSTALLER, '--config-only', '--runtime', path.join(home, 'runtime'), ...(node ? ['--node', process.execPath] : []), ...args],
      { encoding: 'utf8', env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, BUSY_PORTS: busy } });
    return { status: result.status, out: result.stdout + result.stderr };
  };
  const data = name => JSON.parse(fs.readFileSync(path.join(home, 'runtime', 'data', name), 'utf8'));
  return { home, bin, run, data };
}

test('an old node on the PATH gives way to the newest one a version manager has', { skip: systemNode && 'this machine has a current node in a system folder' }, t => {
  const { home, bin, run } = sandbox(t);
  fakeNode(path.join(bin, 'node'), '20.15.1', false);
  fakeNode(path.join(home, '.nvm/versions/node/v22.14.0/bin/node'), '22.14.0', true);
  fakeNode(path.join(home, '.nvm/versions/node/v22.100.0/bin/node'), '22.100.0', true);
  fakeNode(path.join(home, '.nvm/versions/node/v20.17.0/bin/node'), '20.17.0', false);
  const { status, out } = run([], { node: false });
  assert.equal(status, 0, out);
  assert.match(out, /Node v22\.100\.0 at .*\.nvm\/versions\/node\/v22\.100\.0\/bin\/node/);
});

test('with no current node anywhere, the error says where it looked', { skip: systemNode && 'this machine has a current node in a system folder' }, t => {
  const { bin, run } = sandbox(t);
  fakeNode(path.join(bin, 'node'), '20.15.1', false);
  const { status, out } = run([], { node: false });
  assert.equal(status, 1);
  assert.match(out, /needs Node 22\.13 or later.*nvm.*--node PATH/);
});

test('a busy port names the next free one', t => {
  const { run } = sandbox(t);
  const { status, out } = run(['--port', '8787'], { busy: '8787 8788' });
  assert.equal(status, 1);
  assert.match(out, /port 8787 is already in use by another program\. Port 8789 is free: run this again with --port 8789/);
});

test('--public-url is written as the public and join address of a first install', t => {
  const { run, data } = sandbox(t);
  const { status, out } = run(['--name', 'Example team', '--public-url', 'https://servant.example.gov/']);
  assert.equal(status, 0, out);
  const config = data('config.json');
  assert.deepEqual([config.name, config.publicUrl, config.joinUrl, config.discovery], ['Example team', 'https://servant.example.gov', 'https://servant.example.gov', 'off']);
  const again = run(['--public-url', 'https://other.example.gov']);
  assert.match(again.out, /Keeping .*config\.json as it is/);
  assert.equal(data('config.json').publicUrl, 'https://servant.example.gov');
});

test('--public-url must be https, and does not go with --tunnel', t => {
  const { run } = sandbox(t);
  assert.match(run(['--public-url', 'http://servant.example.gov']).out, /--public-url must look like https:\/\/servant\.example\.gov/);
  assert.match(run(['--public-url', 'https://servant.example.gov/join']).out, /--public-url must look like/);
  assert.match(run(['--public-url', 'https://servant.example.gov', '--tunnel']).out, /do not go together/);
});

test('without --public-url the config has no join address', t => {
  const { run, data } = sandbox(t);
  assert.equal(run([]).status, 0);
  const config = data('config.json');
  assert.equal(config.publicUrl, '');
  assert.equal('joinUrl' in config, false);
});

test('a mote that lacks a flag Servant uses is named, with how to upgrade it', t => {
  const { home, run, data } = sandbox(t);
  const old = script(path.join(home, 'old-mote'), 'echo "usage: mote [-h] [-c] [--json] [--session SESSION]"');
  const { status, out } = run(['--mote', old]);
  assert.equal(status, 0, out);
  assert.match(out, /old-mote is too old for Servant \(no --tools\)\. Upgrade it with: uv tool install --force git\+https:\/\/github\.com\/slavingia\/mote/);
  assert.equal(data('config.json').agent.command, old);
});

test('a current mote is taken without a word, and a missing one is said', t => {
  const current = sandbox(t);
  const mote = script(path.join(current.home, 'mote'), 'echo "usage: mote [-h] [--json] [--session SESSION] [--user USER] [--tools TOOLS]"');
  assert.doesNotMatch(current.run(['--mote', mote]).out, /too old|No mote found/);
  const none = sandbox(t);
  const { out } = none.run([]);
  assert.match(out, /No mote found/);
  assert.equal('agent' in none.data('config.json'), false);
});

test('--project-repo starts the server with one project', t => {
  const { run, data } = sandbox(t);
  const { status, out } = run(['--project-repo', 'example-org/example-app', '--project-name', 'Example App!', '--project-path', '~/example-app']);
  assert.equal(status, 0, out);
  const { people, projects } = data('projects.json');
  assert.deepEqual(people, {});
  assert.equal(projects.length, 1);
  assert.deepEqual(projects[0], { id: 'example-app', name: 'Example App!', description: '', notes: '', repo: 'example-org/example-app', path: '~/example-app', pages: '', workflow: 'pr', rules: [], owners: [], access: { merge: [], write: [], read: [] } });
});

test('--project-repo names the project after the repository, and leaves existing projects alone', t => {
  const { home, run, data } = sandbox(t);
  assert.equal(run(['--project-repo', 'example-org/Example.App']).status, 0);
  assert.deepEqual([data('projects.json').projects[0].id, data('projects.json').projects[0].name], ['example-app', 'Example.App']);
  const file = path.join(home, 'runtime', 'data', 'projects.json');
  fs.writeFileSync(file, '{"people":{},"projects":[]}\n');
  assert.match(run(['--project-repo', 'example-org/other']).out, /Keeping the projects this server has/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"people":{},"projects":[]}\n');
});

test('--project-repo must be owner/name, and the other project options need it', t => {
  const { run } = sandbox(t);
  assert.match(run(['--project-repo', 'example-app']).out, /--project-repo must look like owner\/name/);
  assert.match(run(['--project-name', 'Example']).out, /need --project-repo/);
});
