import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// The installer needs root and systemd, so this runs its own lines for the environment files and nothing else.
const source = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'deploy', 'linux', 'install.sh'), 'utf8');
const between = (from, to) => { const a = source.indexOf(from), b = source.indexOf(to, a); assert.ok(a >= 0 && b > a, `install.sh has ${from}`); return source.slice(a, b); };
const section = `${between('write_env() {', '\nwrite_env $ETC/servant.env')}\n${between('\n[[ -f $ETC/supervisor.env ]]', '\n# ---------- systemd units')}`;

function upgrade(etc, release) {
  const bin = path.join(etc, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  // `install` without the owner flags, which need root.
  fs.writeFileSync(path.join(bin, 'install'), '#!/bin/sh\nshift 6\ncp "$1" "$2"\n', { mode: 0o755 });
  const result = spawnSync('bash', ['-euo', 'pipefail', '-c', section], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, ETC: etc, RELEASE: release } });
  assert.equal(result.status, 0, result.stderr);
  return fs.readFileSync(path.join(etc, 'worker.env'), 'utf8');
}

test('an upgrade moves the worker to the new release and keeps the model key beside it', t => {
  const etc = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-linux-'));
  t.after(() => fs.rmSync(etc, { recursive: true, force: true }));
  assert.equal(upgrade(etc, 'one'), 'SERVANT_WORKER_RELEASE=one\n');
  fs.appendFileSync(path.join(etc, 'worker.env'), 'ANTHROPIC_API_KEY=example-key\n# a note\n');
  const kept = 'SERVANT_WORKER_RELEASE=two\nANTHROPIC_API_KEY=example-key\n# a note\n';
  assert.equal(upgrade(etc, 'two'), kept);
  assert.equal(upgrade(etc, 'two'), kept, 'running it again changes nothing');
});
