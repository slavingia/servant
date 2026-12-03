#!/usr/bin/env node
// Independent durable channel-agent and push worker. API deployments leave this
// process running; a worker upgrade waits for its current turn before exiting.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

// Keep ownership alive even if a caller does not retain its release callback.
// Otherwise native connection finalization could silently relinquish the lock.
const heldWorkerLocks = new Set();

export function acquireWorkerLock(directory) {
  const previous = process.umask(0o077);
  let db;
  try {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    db = new DatabaseSync(path.join(directory, 'worker-lock.db'));
    db.exec('PRAGMA busy_timeout=0; CREATE TABLE IF NOT EXISTS worker_lock (id INTEGER PRIMARY KEY)');
    // This dedicated database is not used by API requests. A reserved SQLite
    // lock is held for the worker's lifetime, and released by the OS on death.
    // No expiry or PID reuse can let two live workers own external side effects.
    db.exec('BEGIN IMMEDIATE');
    heldWorkerLocks.add(db);
  } catch (error) {
    db?.close();
    throw new Error('Another Servant worker owns this data directory, or its worker lock is unavailable', { cause: error });
  } finally { process.umask(previous); }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    try { db.exec('ROLLBACK'); }
    finally { try { db.close(); } finally { heldWorkerLocks.delete(db); } }
  };
}

export async function startWorker({ directory, createServices, intervalMs = 250, log = console }) {
  const release = acquireWorkerLock(directory);
  const owner = crypto.randomUUID();
  let services;
  try {
    services = await createServices();
    const interrupted = services.messaging.recoverInterruptedJobs();
    if (interrupted) log.warn(`[servant] ${interrupted} interrupted agent job(s) require a new request; none were replayed`);
    const privateTurns = services.agentTurns?.recoverInterrupted();
    if (privateTurns) log.warn(`[servant] ${privateTurns} agent repl${privateTurns === 1 ? 'y was' : 'ies were'} cut short by the restart; what they had written is kept and marked interrupted`);
  } catch (error) {
    try { services?.push.close?.(); }
    finally {
      try { services?.agentTurns?.close(); services?.messaging.close(); }
      finally { try { services?.closeState?.(); } finally { release(); } }
    }
    throw error;
  }
  const { messaging, push, agentTurns, liveActivities, closeState = () => {} } = services;
  let stopping = false;
  let agentTask = null;
  let notificationTask = null;
  const privateTasks = new Set();
  let shutdownPromise;
  const tickAgent = () => {
    if (stopping || agentTask) return agentTask || Promise.resolve(false);
    agentTask = messaging.processAgentJob(owner).catch(error => {
      log.error('[servant] channel agent job interrupted:', error.message);
      return false;
    }).finally(() => { agentTask = null; });
    return agentTask;
  };
  const tickNotifications = () => {
    if (stopping || notificationTask) return notificationTask || Promise.resolve();
    notificationTask = Promise.resolve().then(async () => {
      messaging.drainOutbox(event => push.enqueue(event));
      agentTurns?.drainOutbox(event => push.enqueue(event));
      await Promise.all([push.drain(), liveActivities?.tick()]);
    }).catch(error => log.error('[servant] notification worker retrying:', error.message))
      .finally(() => { notificationTask = null; });
    return notificationTask;
  };
  const tickPrivate = () => {
    if (stopping || !agentTurns) return Promise.resolve(false);
    const task = agentTurns.processNext().catch(error => {
      log.error('[servant] private agent turn interrupted:', error.message);
      return false;
    }).finally(() => { privateTasks.delete(task); });
    privateTasks.add(task);
    return task;
  };
  const agentTimer = intervalMs > 0 ? setInterval(tickAgent, intervalMs) : null;
  const privateTimer = intervalMs > 0 ? setInterval(tickPrivate, intervalMs) : null;
  const pushTimer = intervalMs > 0 ? setInterval(tickNotifications, Math.max(intervalMs, 1000)) : null;
  if (intervalMs > 0) { void tickAgent(); void tickPrivate(); void tickNotifications(); }
  // Stop taking work, finish what runs, close. Resolves true when it closed. With `patienceMs`, a worker whose work
  // is not done by then takes new work again and this resolves false: nothing can say whether a reply will ever end
  // (one waited 1.5 hours for a server it had started), so a drain that never finishes must not hold every chat.
  const shutdown = ({ patienceMs } = {}) => shutdownPromise ??= (async () => {
    stopping = true;
    if (patienceMs != null) {
      let timer;
      const idle = (async () => { await Promise.all([agentTask, notificationTask, ...privateTasks]); await agentTurns?.whenIdle(); await messaging.whenIdle(); return true; })();
      const done = await Promise.race([idle, new Promise(resolve => { timer = setTimeout(resolve, patienceMs, false); })]);
      clearTimeout(timer);
      if (!done) { idle.catch(() => {}); stopping = false; shutdownPromise = undefined; return false; }
    }
    clearInterval(agentTimer);
    clearInterval(privateTimer);
    clearInterval(pushTimer);
    try {
      await Promise.all([agentTask, notificationTask, ...privateTasks]);
      await agentTurns?.whenIdle();
      await messaging.whenIdle();
      messaging.drainOutbox(event => push.enqueue(event));
      agentTurns?.drainOutbox(event => push.enqueue(event));
      await push.shutdown();
      return true;
    } finally {
      try { push.close?.(); }
      finally {
        try { agentTurns?.close(); liveActivities?.close(); messaging.close(); }
        finally { try { closeState(); } finally { release(); } }
      }
    }
  })();
  return { owner, tickAgent, tickPrivate, tickNotifications, shutdown };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = process.env.SERVANT_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
  process.umask(0o077);
  try {
    const { createWorkerServices } = await import('./server.mjs');
    const worker = await startWorker({ directory, createServices: createWorkerServices });
    console.log('[servant] durable worker ready');
    // Shorter than the wait of `deploy.mjs worker` (320 s), so the move has given up or is about to when work resumes.
    const patienceMs = Number(process.env.SERVANT_WORKER_DRAIN_MS) || 300000;
    let stopping = false;
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      console.log('[servant] worker finishing current work');
      worker.shutdown({ patienceMs }).then(closed => {
        if (closed) process.exit(0);
        stopping = false;
        console.log(`[servant] worker still has a reply running after ${Math.round(patienceMs / 1000)} seconds; not stopping, taking new work again`);
      }, error => {
        console.error('[servant] worker shutdown failed:', error.message);
        process.exit(1);
      });
    });
  } catch (error) {
    console.error('[servant] worker could not start:', error.message);
    process.exitCode = 1;
  }
}
