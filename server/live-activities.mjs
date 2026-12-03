// Live Activities: an agent reply followed on an iPhone's Lock Screen and in its Dynamic Island. The app starts one
// while it is open and hands over the activity's push token (PUT /v1/notifications/live-activities); from then on
// this keeps it current while the phone is locked, from the chat's latest reply, and ends it when the reply is done.
// The app shows the same props while it is open (app/src/lib/agent-glance.ts, activityProps): keep the two in step.
// Nothing here is a message's text: a status line, a step count, a start time, and the title the app chose to show
// (already "Agent" when the person hides previews on the Lock Screen).
import { DatabaseSync } from 'node:sqlite';

const UPDATE_EVERY_MS = 4000;
// iOS ends an activity after eight hours on its own; a registration older than that is gone.
const EXPIRE_MS = 8 * 3600 * 1000;
// An ended activity lingers on the Lock Screen a little while to say how it ended.
const LINGER_MS = 10 * 60 * 1000;
const ACTIVE = ['queued', 'running', 'stopping'];

export function turnLine(turn) {
  if (!turn) return 'Replied';
  switch (turn.status) {
    case 'queued': return 'Up next';
    case 'stopping': return 'Stopping';
    case 'running': return turn.activity || 'Thinking';
    case 'completed': case 'steered': return 'Replied';
    case 'cancelled': return 'Stopped';
    case 'interrupted': return 'Cut off before it finished';
    default: return "Couldn't finish";
  }
}

export function activityProps(turn, { chatId, title, accent }) {
  const s = turn?.status;
  const state = !turn ? 'replied' : s === 'queued' ? 'queued' : s === 'running' ? 'working' : s === 'stopping' ? 'stopping'
    : s === 'completed' || s === 'steered' ? 'replied' : s === 'cancelled' ? 'stopped' : 'failed';
  return { chatId, title: title || 'Agent', line: turnLine(turn), state, startedAt: turn?.startedAt ?? 0,
    steps: turn?.stepCount ?? turn?.steps?.length ?? 0, ...(accent ? { accent } : {}) };
}

const clip = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
export const validToken = token => typeof token === 'string' && /^[0-9a-fA-F]{32,400}$/.test(token);

// `latest(chatId)`: the chat's latest reply (agent-turns view) or null. `send(activity, { event, props, dismissAt })`:
// push-transport's liveActivity.
export function createLiveActivities({ file, latest, send, clock = Date.now, log = console.warn }) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout=5000');
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS activities (token TEXT PRIMARY KEY, chat_id TEXT NOT NULL, user_id TEXT NOT NULL, device_id TEXT,
      title TEXT NOT NULL, accent TEXT, app TEXT, environment TEXT NOT NULL, last_props TEXT, last_sent_at INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS activities_user ON activities(user_id);`);
  const drop = db.prepare('DELETE FROM activities WHERE token = ?');
  let ticking = null;

  function register({ token, chatId, userId, deviceId, title, accent, app, environment }) {
    if (!validToken(token)) throw new Error('INVALID_TOKEN');
    const row = { token: token.toLowerCase(), chatId, title: clip(title, 120) || 'Agent', accent: /^#[0-9a-fA-F]{6}$/.test(accent || '') ? accent : null };
    // What it shows now, as the app started it: the first push is the first change.
    const props = activityProps(latest(chatId), row);
    db.prepare(`INSERT INTO activities (token, chat_id, user_id, device_id, title, accent, app, environment, last_props, last_sent_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?) ON CONFLICT(token) DO UPDATE SET chat_id=excluded.chat_id, user_id=excluded.user_id,
      device_id=excluded.device_id, title=excluded.title, accent=excluded.accent, app=excluded.app, environment=excluded.environment`)
      .run(row.token, chatId, userId, deviceId || null, row.title, row.accent, clip(app, 200) || null,
        environment === 'development' ? 'development' : 'production', JSON.stringify(props), clock());
  }
  // Only the person who registered a token can take it off.
  const remove = ({ token, userId, chatId }) => token
    ? db.prepare('DELETE FROM activities WHERE token = ? AND user_id = ?').run(String(token).toLowerCase(), userId).changes
    : db.prepare('DELETE FROM activities WHERE chat_id = ? AND user_id = ?').run(chatId, userId).changes;
  // Signed out, or the account removed: nothing more goes to that person's phones.
  const removeUser = userId => db.prepare('DELETE FROM activities WHERE user_id = ?').run(userId).changes;
  const list = userId => db.prepare('SELECT token, chat_id AS chatId, title FROM activities WHERE user_id = ?').all(userId);

  async function deliver(row, message) {
    try {
      const result = await send({ token: row.token, app: row.app, environment: row.environment }, message);
      if (result?.invalid) { drop.run(row.token); return false; }
      return !!result?.ok;
    } catch (error) {
      log(`[servant] live activity update failed: ${error.message}`);
      return false;
    }
  }

  async function step() {
    const now = clock();
    for (const row of db.prepare('SELECT * FROM activities ORDER BY created_at LIMIT 500').all()) {
      if (now - row.created_at > EXPIRE_MS) { drop.run(row.token); continue; }
      let turn;
      try { turn = latest(row.chat_id); } catch { continue; }
      const props = activityProps(turn, { chatId: row.chat_id, title: row.title, accent: row.accent });
      const json = JSON.stringify(props);
      if (!turn || !ACTIVE.includes(turn.status)) {
        // Done: say how it ended, then it leaves the Lock Screen.
        await deliver(row, { event: 'end', props, dismissAt: now + LINGER_MS });
        drop.run(row.token);
        continue;
      }
      if (json === row.last_props || now - row.last_sent_at < UPDATE_EVERY_MS) continue;
      if (await deliver(row, { event: 'update', props }))
        db.prepare('UPDATE activities SET last_props = ?, last_sent_at = ? WHERE token = ?').run(json, now, row.token);
    }
  }
  // One pass at a time: a slow APNs never piles passes up.
  const tick = () => ticking ??= step().finally(() => { ticking = null; });
  return { register, remove, removeUser, list, tick, close: () => db.close() };
}
