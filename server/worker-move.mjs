// Moves the worker to a release, on a Mac where launchd runs it (run-worker.sh, pinned by SERVANT_WORKER_RELEASE in
// its plist). An API deploy does not move the worker, and agent replies run in the worker, so a deploy that changes
// how replies run is not live until this has run:
//
//   node server/deploy.mjs worker --runtime <runtime> --release <id> --plist ~/Library/LaunchAgents/<label>.plist
//
// The worker is asked to stop, which lets it finish the replies it is running; messages sent meanwhile wait in the
// queue. Then it is started on the new release. If it is not running on it a moment later, the release it had is
// put back. Nothing is killed: a worker still busy after `waitMs` stays as it is and this fails. The worker itself
// gives up a little sooner (SERVANT_WORKER_DRAIN_MS, 300 s) and takes new work again, so one reply that never ends
// holds the others for five minutes and not for good.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const system = {
  // { ok, out }: never throws, so each step can say in plain words what failed.
  run(command, args) {
    try { return { ok: true, out: execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() }; }
    catch (error) { return { ok: false, out: `${error.stdout || ''}${error.stderr || ''}`.trim() || error.message }; }
  },
  alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } },
  sleep: delay,
  uid: () => process.getuid(),
};

export async function moveWorker({ runtimeDir, release, plist, waitMs = 320000, settleMs = 10000, stepMs = 2000, log = () => {}, ...given } = {}) {
  const { run, alive, sleep, uid } = { ...system, ...given };
  if (!runtimeDir || !release || !plist) throw new Error('Moving the worker needs --runtime, --release and --plist');
  if (!/^[A-Za-z0-9._-]+$/.test(release)) throw new Error(`"${release}" is not a release id`);
  if (!fs.existsSync(path.join(runtimeDir, 'releases', release, 'worker.mjs'))) throw new Error(`Release ${release} has no worker.mjs in ${runtimeDir}`);
  const read = key => { const found = run('plutil', ['-extract', key, 'raw', plist]); if (!found.ok) throw new Error(`Couldn't read ${key} from ${plist}: ${found.out}`); return found.out; };
  const label = read('Label'), was = read('EnvironmentVariables.SERVANT_WORKER_RELEASE');
  if (was === release) return { release, moved: false };
  const domain = `gui/${uid()}`, service = `${domain}/${label}`;
  const pid = () => {
    const line = run('launchctl', ['list']).out.split('\n').map(row => row.split('\t')).find(row => row[2] === label);
    return line && /^\d+$/.test(line[0]) ? Number(line[0]) : null;
  };
  const running = pid();
  if (running) {
    log(`asking the worker (on ${was}) to finish its work and stop`);
    run('launchctl', ['kill', 'SIGTERM', service]);
    for (let waited = 0; alive(running) && waited < waitMs; waited += stepMs) await sleep(stepMs);
    if (alive(running)) throw new Error(`The worker is still finishing work after ${Math.round(waitMs / 1000)} seconds. It was left running on ${was} and takes new replies again; try again later`);
  }
  // true when the worker is running that release a moment after it is started.
  const start = async id => {
    run('launchctl', ['bootout', service]);
    const set = run('plutil', ['-replace', 'EnvironmentVariables.SERVANT_WORKER_RELEASE', '-string', id, plist]);
    if (!set.ok || !run('plutil', ['-lint', plist]).ok) return false;
    run('launchctl', ['bootstrap', domain, plist]);
    await sleep(settleMs);
    const now = pid();
    return !!now && run('ps', ['-o', 'command=', '-p', String(now)]).out.includes(`/releases/${id}/worker.mjs`);
  };
  if (await start(release)) { log(`the worker is running ${release}`); return { release, previous: was, moved: true }; }
  log(`the worker did not stay up on ${release}; putting ${was} back`);
  if (await start(was)) throw new Error(`The worker did not stay up on ${release}. It is running ${was} again; its log says why`);
  throw new Error(`The worker did not stay up on ${release}, and ${was} did not start either. The worker is down: agent replies and notifications wait until it is started`);
}
