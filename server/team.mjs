// The people on this server, live: who is here, their photos, and the connection that tells every open app when
// something changed. It also holds the records archive (records-preserve.mjs).
//
// Storage is messages.db (node:sqlite, so the server has no npm dependencies). Channels, direct messages and threads
// lived in that file too, and were removed. What they saved is still there; nothing here reads, changes or deletes it.
// People themselves are in state.db: this only stores their ids.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { agentTierOf, TIER_TOKEN_LIMITS } from "./usage.mjs";
import { createLiveOpens } from "./live-opens.mjs";
import { jobRoleOf } from "./job-roles.mjs";
import { rasterMime } from "./media.mjs";
import { ensureRecordsSchema, preserve } from "./records-preserve.mjs";

const AGENT_ID = "agent";
// The app sends a 512px square JPEG (well under this).
const MAX_PHOTO_BYTES = 1024 * 1024;
const MAX_PHOTO_BODY = Math.ceil(MAX_PHOTO_BYTES / 3) * 4 + 1024;
const PRESENCE_LEASE_MS = 60000;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS people_presence (
  user_id TEXT PRIMARY KEY,
  last_seen_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS profile_photos (
  user_id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS presence_sessions (
  user_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, session_id)
);
CREATE INDEX IF NOT EXISTS presence_expiry ON presence_sessions(expires_at);
CREATE TABLE IF NOT EXISTS live_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id TEXT NOT NULL,
  event TEXT NOT NULL,
  payload TEXT NOT NULL,
  recipients TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`;

const now = () => Date.now();

/**
 * @param {object} o
 * @param {string} o.file          sqlite file
 * @param {() => Record<string, {id:string,name:string,role:string}>} o.users  current people
 * @param {() => string} o.agentName
 */
export function createTeam({ file, users, agentName, managerOf = () => null, emailChecks = () => false, recordsPreservation = () => false, tierCosts = () => null }) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON');
  // Serializing the schema avoids two starting versions racing each other.
  db.exec('BEGIN IMMEDIATE');
  try { db.exec(SCHEMA); db.exec('COMMIT'); } catch (error) { db.exec('ROLLBACK'); db.close(); throw error; }

  let inTransaction = false;
  function transaction(fn) {
    if (inTransaction) return fn();
    db.exec('BEGIN IMMEDIATE');
    inTransaction = true;
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
    finally { inTransaction = false; }
  }
  // Records preservation (records-preserve.mjs). Off by default; when on, content is copied into an append-only table in this same
  // transaction BEFORE it is edited or deleted, so the copy and the change succeed or fail together. The schema is created only
  // when it is first needed, so a server that never turns this on is byte-for-byte unchanged.
  let recordsReady = false;
  const keeping = () => { if (!recordsPreservation()) return false; if (!recordsReady) { ensureRecordsSchema(db); recordsReady = true; } return true; };
  /** Copies authored content (an agent chat and its files) into the archive as ONE transaction: all of it is saved or none is, so a
   * failure part-way leaves nothing behind and a retry cannot archive the same content twice. `entries` is [[entry, files], ...].
   * Throws if it cannot, so the caller must not delete anything afterwards. Does nothing when preservation is off. */
  function keepAll(entries) {
    if (!keeping()) return null;
    return transaction(() => entries.map(([entry, files = []]) => preserve(db, entry, files)));
  }
  const q = (sql) => db.prepare(sql);
  const st = {
    lastSeen: q("SELECT last_seen_at FROM people_presence WHERE user_id = ?"),
    photoVersion: q("SELECT updated_at FROM profile_photos WHERE user_id = ?"),
    photo: q("SELECT mime, data, updated_at FROM profile_photos WHERE user_id = ?"),
    setPhoto: q("INSERT INTO profile_photos VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at"),
    removePhoto: q("DELETE FROM profile_photos WHERE user_id = ?"),
    activePresence: q("SELECT 1 FROM presence_sessions WHERE user_id = ? AND expires_at > ? LIMIT 1"),
    touchPresence: q("INSERT INTO people_presence VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET last_seen_at = MAX(last_seen_at, excluded.last_seen_at)"),
    touchSession: q("INSERT INTO presence_sessions VALUES (?, ?, ?) ON CONFLICT(user_id, session_id) DO UPDATE SET expires_at = excluded.expires_at"),
    endSession: q("DELETE FROM presence_sessions WHERE user_id = ? AND session_id = ?"),
    expiredSessions: q("SELECT DISTINCT user_id FROM presence_sessions WHERE expires_at <= ?"),
    expireSessions: q("DELETE FROM presence_sessions WHERE expires_at <= ?"),
  };

  const eventInsert = q("INSERT INTO live_events (conversation_id, event, payload, recipients, created_at) VALUES (?, ?, ?, ?, ?)");
  const eventPage = q("SELECT * FROM live_events WHERE id > ? AND id <= ? ORDER BY id LIMIT 250");
  const eventHead = () => Number(q("SELECT seq FROM sqlite_sequence WHERE name = 'live_events'").get()?.seq || 0);
  const eventFloor = () => Number(q("SELECT MIN(id) AS id FROM live_events").get().id || eventHead() + 1);
  const EVENT_HISTORY = 10000;
  const MAX_REPLAY = 2000;

  // ----- live events -----
  const eventStreams = new Set();
  let closingEvents = false;
  const liveOpens = createLiveOpens();
  const closeEvents = () => {
    closingEvents = true;
    for (const end of eventStreams) end();
  };
  function resolveEvent(row, userId) {
    if (!users()[userId] || !JSON.parse(row.recipients).includes(userId)) return null;
    const { userId: subject } = JSON.parse(row.payload);
    if (!users()[subject]) return null;
    // Anything else is left from a channel or direct message, before those were removed.
    return row.event === 'presence.updated' ? presence(subject) : row.event === 'person.updated' ? person(subject) : null;
  }
  /** Tells every open app that something about this person changed. Only their id is stored: the rest is read as it is sent. */
  function publish(event, userId) {
    transaction(() => {
      const id = Number(eventInsert.run('', event, JSON.stringify({ userId }), JSON.stringify(Object.keys(users())), now()).lastInsertRowid);
      db.prepare('DELETE FROM live_events WHERE id <= ?').run(id - EVENT_HISTORY);
    });
  }
  const personChanged = userId => publish('person.updated', userId);

  // ----- views -----
  function presence(userId) {
    return { userId, lastSeenAt: st.lastSeen.get(userId)?.last_seen_at ?? null, online: !!st.activePresence.get(userId, now()) };
  }
  const publishPresence = userId => publish('presence.updated', userId);
  // Expiration is serialized in the shared database: two API processes cannot
  // emit duplicate offline transitions, and a crash cannot leave someone online.
  function expirePresence() {
    const at = now();
    if (!st.expiredSessions.all(at).length) return;
    transaction(() => {
      const expired = st.expiredSessions.all(at);
      st.expireSessions.run(at);
      for (const { user_id: id } of expired) if (users()[id] && !st.activePresence.get(id, at)) publishPresence(id);
    });
  }
  const person = (uid) => {
    if (uid === AGENT_ID) return { id: AGENT_ID, name: agentName(), agent: true };
    const u = users()[uid];
    const { lastSeenAt, online } = presence(uid);
    // photo is a version; the app fetches the image once per version.
    const photo = u && st.photoVersion.get(uid)?.updated_at;
    return u ? { id: u.id, name: u.name, lastSeenAt, online, ...(photo ? { photo: String(photo) } : {}), ...(jobRoleOf(u) ? { jobRole: jobRoleOf(u) } : {}) } : { id: uid, name: "Former member" };
  };

  // ----- HTTP -----
  async function handle(req, res, { user, device, method, parts, url, send, fail, readBody, cors, isAuthorized = () => true }) {
    const r = parts[1];
    if (!["people", "events", "presence"].includes(r)) return false;

    if (r === "presence" && method === "POST" && parts.length === 2) {
      const body = await readBody(req);
      if (typeof body.active !== "boolean" || typeof body.sessionId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(body.sessionId)) {
        return fail(res, 400, "invalid_presence", "Invalid presence session"), true;
      }
      const value = transaction(() => {
        if (!isAuthorized() || !users()[user.id]) throw httpError(401, "unauthorized", "This device is no longer paired");
        expirePresence();
        const at = now();
        if (body.active) {
          st.touchPresence.run(user.id, at);
          st.touchSession.run(user.id, body.sessionId, at + PRESENCE_LEASE_MS);
          publishPresence(user.id);
        } else if (st.endSession.run(user.id, body.sessionId).changes) {
          st.touchPresence.run(user.id, at);
          publishPresence(user.id);
        }
        return presence(user.id);
      });
      send(res, 200, value);
      return true;
    }

    // Profile photos: everyone on the server sees them; only you change yours.
    if (r === "people" && parts[3] === "photo" && parts.length === 4) {
      if (!isAuthorized() || !users()[user.id]) return fail(res, 401, "unauthorized", "This device is no longer paired"), true;
      if (parts[2] === "me" && (method === "PUT" || method === "DELETE")) {
        let version = null;
        if (method === "PUT") {
          const body = await readBody(req, MAX_PHOTO_BODY);
          const data = typeof body.data === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(body.data) ? Buffer.from(body.data, "base64") : null;
          const mime = data && rasterMime(data);
          if (!data || !["image/jpeg", "image/png", "image/webp"].includes(mime)) return fail(res, 400, "bad_photo", "Choose a JPEG or PNG photo"), true;
          if (data.length > MAX_PHOTO_BYTES) return fail(res, 413, "photo_too_large", "That photo is too large"), true;
          version = Math.max(now(), (st.photoVersion.get(user.id)?.updated_at ?? 0) + 1);
          st.setPhoto.run(user.id, mime, data, version);
        } else st.removePhoto.run(user.id);
        personChanged(user.id);
        send(res, 200, { person: person(user.id) });
        return true;
      }
      if (method === "GET") {
        const row = users()[parts[2]] && st.photo.get(parts[2]);
        if (!row) return fail(res, 404, "not_found", "No photo"), true;
        res.setHeader("Cache-Control", "no-store");
        send(res, 200, { mime: row.mime, data: Buffer.from(row.data).toString("base64"), version: String(row.updated_at) });
        return true;
      }
    }

    if (method === "GET" && r === "people" && parts.length === 2) {
      expirePresence();
      const list = Object.values(users())
        // managerId: who decides this person's entitlement requests (docs/entitlements.md); the People list draws the chart from it.
        .map((u) => ({ ...person(u.id), owner: u.role === "owner", agentTier: agentTierOf(u), ...(managerOf(u) ? { managerId: managerOf(u) } : {}), ...(u.tokenLimit ? { tokenLimit: u.tokenLimit } : {}), ...(u.unlimitedTokens ? { unlimitedTokens: true } : {}),
          // Work email and whether it was proven by a code: owners only, and only when this server checks email at all.
          ...(user.role === "owner" && emailChecks() ? { email: u.email || null, emailVerified: !!(u.email && u.emailVerifiedAt) } : {}) }))
        .sort((a, b) => a.name.localeCompare(b.name));
      // Roughly what each role's tokens cost (usage-cost.mjs), so the owner's sheet can put dollars beside a limit.
      const costs = user.role === "owner" ? tierCosts() : null;
      send(res, 200, { people: list, agent: person(AGENT_ID), me: user.id, ...(user.role === "owner" && emailChecks() ? { emailChecks: true } : {}),
        // Each role's own daily limit, so the owner's sheet can say what "Role default" means for this person.
        ...(user.role === "owner" ? { tierTokenLimits: TIER_TOKEN_LIMITS, ...(costs ? { tierCosts: costs } : {}) } : {}) });
      return true;
    }

    // POST as well as GET: Cloudflare's quick tunnel buffers streamed GET responses
    // until they end, but passes POST streams straight through. The app uses POST.
    if ((method === "GET" || method === "POST") && r === "events") {
      // A request accepted before drain may only reach this route later (for
      // example, after reading/decrypting its envelope). Never open a new stream.
      if (closingEvents) return fail(res, 503, "draining", "Server restarting. Try again shortly"), true;
      const rawAfter = url.searchParams.get('after');
      if (rawAfter !== null && (!/^(0|[1-9][0-9]*)$/.test(rawAfter) || !Number.isSafeInteger(Number(rawAfter)))) {
        return fail(res, 400, 'invalid_cursor', 'Invalid event cursor'), true;
      }
      if (!isAuthorized()) return fail(res, 401, 'unauthorized', 'This device is no longer paired'), true;
      // A device that keeps reopening the connection is refused before any work is done for it (live-opens.mjs).
      // The app waits longer after each refusal, so a server that fell behind gets room to catch up.
      const opening = liveOpens.take(device?.id, url.searchParams.get("page"));
      if (!opening.ok) {
        res.setHeader("Retry-After", String(opening.retryAfter));
        return fail(res, 429, "reconnecting_too_often", `This device reconnected too many times in a minute. It will try again in ${opening.retryAfter} seconds`), true;
      }
      res.writeHead(200, {
        ...cors,
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
        Connection: "keep-alive",
      });
      let cursor = rawAfter === null ? null : Number(rawAfter);
      let ended = false;
      let timer;
      let keepalive;
      const cleanup = () => {
        ended = true;
        eventStreams.delete(end);
        clearInterval(timer);
        clearInterval(keepalive);
      };
      const end = () => { cleanup(); res.end(); };
      const emit = (event, data, id) => {
        if (ended) return false;
        const writable = res.write(`id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        // A slow client reconnects with its last received cursor; never buffer
        // an unbounded event history in this API process.
        if (writable === false) end();
        return !ended;
      };
      const poll = (initial = false) => {
        if (ended) return;
        try {
          if (!isAuthorized() || !users()[user.id]) return end();
          expirePresence();
          const head = eventHead();
          const reset = cursor === null || cursor > head || cursor < eventFloor() - 1 || head - cursor > MAX_REPLAY;
          if (reset) {
            cursor = head;
            emit('ready', { cursor: String(cursor), reset: true }, cursor);
            return;
          }
          const before = cursor;
          // Initial catch-up is bounded by MAX_REPLAY. Subsequent polls process
          // one page so a busy conversation cannot monopolize the event loop.
          do {
            const rows = eventPage.all(cursor, head);
            if (!rows.length) { cursor = head; break; }
            for (const row of rows) {
              cursor = row.id;
              const value = resolveEvent(row, user.id);
              if (value && !emit(row.event, value, row.id)) return;
            }
          } while (initial && cursor < head);
          if (initial) emit('ready', { cursor: String(cursor), reset: false }, cursor);
          else if (cursor > before) emit('checkpoint', { cursor: String(cursor) }, cursor);
        } catch { end(); }
      };
      eventStreams.add(end);
      res.on('close', cleanup);
      poll(true);
      if (!ended) {
        timer = setInterval(() => poll(), 250);
        keepalive = setInterval(() => { if (!ended && res.write(': keepalive\n\n') === false) end(); }, 15000);
        timer.unref?.(); keepalive.unref?.();
      }
      return true;
    }

    fail(res, 404, "not_found", "Not found");
    return true;
  }

  return { db, handle, personChanged, closeEvents, keepAll, close: () => { closeEvents(); db.close(); } };
}

function httpError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}
