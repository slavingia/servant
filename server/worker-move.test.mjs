import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { moveWorker } from './worker-move.mjs';

// launchd, plutil and ps as moveWorker uses them: one worker, pinned by its plist, that starts the release named
// there when loaded. `starts` says which releases stay up; `busyFor` is how many waits its work takes to finish.
function mac(t, { pinned = 'old', starts = ['old', 'new'], busyFor = 1, loaded = true } = {}) {
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'servant-worker-move-'));
  t.after(() => fs.rmSync(runtimeDir, { recursive: true, force: true }));
  for (const id of ['old', 'new']) { fs.mkdirSync(path.join(runtimeDir, 'releases', id), { recursive: true }); fs.writeFileSync(path.join(runtimeDir, 'releases', id, 'worker.mjs'), ''); }
  const state = { pinned, pid: loaded ? 100 : null, runs: loaded ? pinned : null, stopping: 0, nextPid: 200, calls: [], waits: 0 };
  const given = {
    uid: () => 501,
    alive: pid => pid === state.pid,
    sleep: async () => { state.waits += 1; if (state.stopping && --state.stopping === 0) { state.pid = null; state.runs = null; } },
    run(command, args) {
      state.calls.push([command, ...args].join(' '));
      if (command === 'plutil' && args[0] === '-extract') return { ok: true, out: args[1] === 'Label' ? 'com.example.servant.worker' : state.pinned };
      if (command === 'plutil' && args[0] === '-replace') { state.pinned = args[3]; return { ok: true, out: '' }; }
      if (command === 'plutil') return { ok: true, out: 'OK' };
      if (command === 'ps') return { ok: true, out: `/opt/node ${runtimeDir}/releases/${state.runs}/worker.mjs` };
      if (args[0] === 'list') return { ok: true, out: `PID\tStatus\tLabel\n${state.pid ?? '-'}\t0\tcom.example.servant.worker\n77\t0\tcom.example.other` };
      if (args[0] === 'kill') { assert.equal(args[1], 'SIGTERM', 'the worker is only ever asked to stop'); state.stopping = busyFor; }
      if (args[0] === 'bootout') { assert.equal(state.stopping, 0, 'never unloaded while it still has work'); state.pid = null; state.runs = null; }
      if (args[0] === 'bootstrap' && starts.includes(state.pinned)) { state.pid = state.nextPid++; state.runs = state.pinned; }
      return { ok: true, out: '' };
    },
  };
  return { state, move: (more = {}) => moveWorker({ runtimeDir, release: 'new', plist: '/Users/you/Library/LaunchAgents/com.example.servant.worker.plist', stepMs: 1, settleMs: 1, waitMs: 5, ...given, ...more }) };
}

test('the worker finishes its work, then starts on the new release', async t => {
  const f = mac(t, { busyFor: 3 });
  assert.deepEqual(await f.move(), { release: 'new', previous: 'old', moved: true });
  assert.deepEqual([f.state.pinned, f.state.runs], ['new', 'new']);
  const order = f.state.calls.filter(call => /kill|bootout|-replace|bootstrap/.test(call)).map(call => call.split(' ').slice(0, 2).join(' '));
  assert.deepEqual(order, ['launchctl kill', 'launchctl bootout', 'plutil -replace', 'launchctl bootstrap']);
  assert.ok(f.state.calls.includes('launchctl kill SIGTERM gui/501/com.example.servant.worker'));
});

test('a worker already on the release is left alone', async t => {
  const f = mac(t, { pinned: 'new' });
  assert.deepEqual(await f.move(), { release: 'new', moved: false });
  assert.equal(f.state.calls.some(call => /kill|bootout|bootstrap|-replace/.test(call)), false);
});

test('a worker still busy when the wait runs out is left running where it was', async t => {
  const f = mac(t, { busyFor: 1000 });
  await assert.rejects(f.move(), /still finishing work after .* It was left running on old/);
  assert.deepEqual([f.state.pinned, f.state.runs, f.state.pid], ['old', 'old', 100]);
  assert.equal(f.state.calls.some(call => /bootout|-replace/.test(call)), false);
});

test('a release that does not stay up is taken back, and the worker runs what it ran before', async t => {
  const f = mac(t, { starts: ['old'] });
  await assert.rejects(f.move(), /did not stay up on new\. It is running old again/);
  assert.deepEqual([f.state.pinned, f.state.runs], ['old', 'old']);
});

test('when neither release starts, it says the worker is down', async t => {
  const f = mac(t, { starts: [] });
  await assert.rejects(f.move(), /The worker is down/);
});

test('a worker that was not running is started on the release', async t => {
  const f = mac(t, { loaded: false });
  assert.equal((await f.move()).moved, true);
  assert.equal(f.state.calls.some(call => call.includes('kill')), false);
  assert.equal(f.state.runs, 'new');
});

test('a release with no worker, or a name that is not a release, changes nothing', async t => {
  const f = mac(t);
  await assert.rejects(f.move({ release: 'missing' }), /has no worker\.mjs/);
  await assert.rejects(f.move({ release: '../new' }), /is not a release id/);
  assert.deepEqual(f.state.calls, []);
});
