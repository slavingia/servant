// Private conversations use the same independent worker as channels. The API
// only commits requests and reads this journal; losing a phone/API connection
// never cancels the reply the worker is running.
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { sourceDeviceKind } from './source-device.mjs';
import { usualWork, LONG_REPLY_MS, SAMPLE } from './turn-estimate.mjs';

export const MAX_QUEUED = 5;
// 'waiting_for_approval' is written by nothing now: a reply an older version left in it is cut short at the next start (recoverInterrupted).
const activeStates = ['queued', 'running', 'waiting_for_approval', 'stopping'];
const MAX_STEPS = 40;
const active = status => activeStates.includes(status);
const steerable = status => status === 'running';
// Copy spells out one to nine.
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const fault = (status, code, message) => Object.assign(new Error(message), { status, code });
export const terminalTurn = turn => !active(turn.status);

export function createAgentTurns({ file, execute, clock = Date.now, concurrency = 4, keepRecords = false }) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) throw new Error('Invalid private turn concurrency');
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS private_turns (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      chat_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL,
      device_id TEXT NOT NULL, session_id TEXT NOT NULL, text TEXT NOT NULL,
      payload TEXT NOT NULL, status TEXT NOT NULL, accepted INTEGER NOT NULL DEFAULT 0,
      assistant_text TEXT NOT NULL DEFAULT '', run_id TEXT, approval TEXT,
      stop_requested INTEGER NOT NULL DEFAULT 0, approval_choice TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      request_id TEXT, request_hash TEXT, message_id TEXT, UNIQUE(chat_id,request_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS private_turn_running ON private_turns(chat_id)
      WHERE status IN ('running','waiting_for_approval','stopping');
    CREATE TABLE IF NOT EXISTS private_turn_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, turn_id TEXT NOT NULL REFERENCES private_turns(id) ON DELETE CASCADE,
      event TEXT NOT NULL, payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS private_turn_event_cursor ON private_turn_events(turn_id,seq);
    CREATE TABLE IF NOT EXISTS private_turn_outbox (
      turn_id TEXT PRIMARY KEY REFERENCES private_turns(id) ON DELETE CASCADE, payload TEXT NOT NULL
    );`);
  // Compatible with an earlier development build of the journal during a
  // rolling API replacement. Existing rows retain their original delivery IDs.
  db.exec('BEGIN IMMEDIATE');
  try {
    const columns = new Set(db.prepare('PRAGMA table_info(private_turns)').all().map(c => c.name));
    for (const column of ['request_id', 'request_hash', 'message_id', 'source_device_kind']) {
      if (!columns.has(column)) db.exec(`ALTER TABLE private_turns ADD COLUMN ${column} TEXT`);
    }
    // Steering: a queued message can be folded into the running turn.
    if (!columns.has('steer_requested')) db.exec('ALTER TABLE private_turns ADD COLUMN steer_requested INTEGER NOT NULL DEFAULT 0');
    if (!columns.has('steered_into')) db.exec('ALTER TABLE private_turns ADD COLUMN steered_into TEXT');
    // The agent's latest progress line ("Searching the web"), for viewers that
    // aren't following the live stream.
    if (!columns.has('activity')) db.exec('ALTER TABLE private_turns ADD COLUMN activity TEXT');
    // Every progress step so far ([{ label, detail?, at }]), for the expanded view.
    if (!columns.has('steps')) db.exec("ALTER TABLE private_turns ADD COLUMN steps TEXT NOT NULL DEFAULT '[]'");
    if (!columns.has('started_at')) db.exec('ALTER TABLE private_turns ADD COLUMN started_at INTEGER');
    // When the reply ended, so the app can say how long the agent worked.
    if (!columns.has('finished_at')) db.exec('ALTER TABLE private_turns ADD COLUMN finished_at INTEGER');
    // Set by the worker running the reply: its agent can take a message mid-task.
    if (!columns.has('can_steer')) db.exec('ALTER TABLE private_turns ADD COLUMN can_steer INTEGER NOT NULL DEFAULT 0');
    // How long replies like this one usually work, fixed when it starts (turn-estimate.mjs); null when the history can't say.
    if (!columns.has('usual_ms')) db.exec('ALTER TABLE private_turns ADD COLUMN usual_ms INTEGER');
    // Waiting for the person's OK is not work: since when it has been waiting, and how long it has waited in all.
    if (!columns.has('waiting_since')) db.exec('ALTER TABLE private_turns ADD COLUMN waiting_since INTEGER');
    // Where the message came from (issue #100): 'access-token' for /api/v1, else null (the app). With it, the
    // token's own name and what the sender says it is, so the agent can be told.
    // The sender asked for typed results (issue #99, turn-result.mjs).
    if (!columns.has('structured')) db.exec('ALTER TABLE private_turns ADD COLUMN structured INTEGER NOT NULL DEFAULT 0');
    for (const column of ['via', 'via_token', 'via_client']) if (!columns.has(column)) db.exec(`ALTER TABLE private_turns ADD COLUMN ${column} TEXT`);
    // Why a reply failed, in words written for the person; and, for a reply asked for again, the turn whose message it answers.
    for (const column of ['problem', 'retry_of']) if (!columns.has(column)) db.exec(`ALTER TABLE private_turns ADD COLUMN ${column} TEXT`);
    // Who stopped it, when it was not the person it answered: everyone in a shared chat can.
    if (!columns.has('stopped_by')) db.exec('ALTER TABLE private_turns ADD COLUMN stopped_by TEXT');
    if (!columns.has('waited_ms')) db.exec('ALTER TABLE private_turns ADD COLUMN waited_ms INTEGER NOT NULL DEFAULT 0');
    // Unused since conversations stopped closing themselves; kept so older journals open unchanged.
    for (const column of ['closed_by', 'closed_reason']) if (!columns.has(column)) db.exec(`ALTER TABLE private_turns ADD COLUMN ${column} TEXT`);
    for (const column of ['closed_at', 'closer_checked_at']) if (!columns.has(column)) db.exec(`ALTER TABLE private_turns ADD COLUMN ${column} INTEGER`);
    // Earlier journals allowed one queued-or-running turn per chat. Messages now
    // queue behind a running turn, so only running turns stay unique per chat.
    db.exec('DROP INDEX IF EXISTS private_turn_active');
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); db.close(); throw error; }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS private_turn_request ON private_turns(chat_id,request_id)');
  // Unread agent replies, per conversation owner (not per phone). The first run
  // marks every reply that already exists as read so an upgrade doesn't light
  // up old conversations; replies finished after that start unread.
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS private_reply_reads (
      turn_id TEXT PRIMARY KEY REFERENCES private_turns(id) ON DELETE CASCADE,
      read_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS private_turn_migrations (name TEXT PRIMARY KEY);
    CREATE INDEX IF NOT EXISTS private_reply_owner ON private_turns(user_id,chat_id,status);`);
    if (db.prepare("INSERT OR IGNORE INTO private_turn_migrations VALUES ('reply_reads_v1')").run().changes) {
      db.prepare("INSERT OR IGNORE INTO private_reply_reads SELECT id, ? FROM private_turns WHERE status='completed'").run(clock());
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); db.close(); throw error; }
  // Replies in other people's conversations (shared ones, or any, for the owner), per reader.
  // Each reader starts from the moment they first ask, so nothing old lights up; after that a
  // finished reply is unread until they open that conversation or mark everything read.
  db.exec(`CREATE TABLE IF NOT EXISTS private_reply_views (
    turn_id TEXT NOT NULL REFERENCES private_turns(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL, read_at INTEGER NOT NULL, PRIMARY KEY (turn_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS private_reader_since (user_id TEXT PRIMARY KEY, since INTEGER NOT NULL);`);
  const readerSince = userId => {
    db.prepare('INSERT OR IGNORE INTO private_reader_since VALUES (?, ?)').run(userId, clock());
    return db.prepare('SELECT since FROM private_reader_since WHERE user_id=?').get(userId).since;
  };
  // What someone hasn't seen in these chats, whoever's they are: replies to them, replies to other people there, and
  // what people said to each other (from the moment they first asked, so nothing old lights up).
  const places = chatIds => chatIds.map(() => '?').join(',');
  const unread = (userId, chatIds) => {
    const since = readerSince(userId), counts = {};
    if (!chatIds.length) return counts;
    for (const x of db.prepare(`SELECT t.chat_id AS chat, COUNT(*) AS n FROM private_turns t
      LEFT JOIN private_reply_reads r ON r.turn_id=t.id LEFT JOIN private_reply_views v ON v.turn_id=t.id AND v.user_id=?
      WHERE t.chat_id IN (${places(chatIds)}) AND CASE WHEN t.user_id=? THEN t.status='completed' AND t.message_id IS NOT NULL AND r.turn_id IS NULL
        ELSE (t.status='said' OR (t.status='completed' AND t.message_id IS NOT NULL)) AND t.updated_at>? AND v.turn_id IS NULL END
      GROUP BY t.chat_id`).all(userId, ...chatIds, userId, since)) counts[x.chat] = x.n;
    return counts;
  };
  // Opening a chat reads everything finished in it, for that person only.
  const markRead = (userId, chatIds) => {
    readerSince(userId);
    if (!chatIds.length) return 0;
    return db.prepare(`INSERT OR IGNORE INTO private_reply_reads SELECT t.id, ? FROM private_turns t
        WHERE t.chat_id IN (${places(chatIds)}) AND t.user_id=? AND t.status='completed'`).run(clock(), ...chatIds, userId).changes
      + db.prepare(`INSERT OR IGNORE INTO private_reply_views SELECT t.id, ?, ? FROM private_turns t
        WHERE t.chat_id IN (${places(chatIds)}) AND t.user_id!=? AND t.status IN ('completed','said')`).run(userId, clock(), ...chatIds, userId).changes;
  };
  const row = id => db.prepare('SELECT * FROM private_turns WHERE id=?').get(id);
  const view = t => t && ({ id: t.id, chatId: t.chat_id, userId: t.user_id, ...(t.stopped_by ? { stoppedBy: t.stopped_by } : {}), status: t.status,
    accepted: !!t.accepted, text: t.text, assistantText: t.assistant_text, messageId: t.message_id,
    canStop: active(t.status),
    // A message sent now can join this reply. False until the worker has asked its agent.
    canSteer: steerable(t.status) && !!t.can_steer,
    steerRequested: !!t.steer_requested, steeredInto: t.steered_into || null, activity: active(t.status) ? t.activity || null : null,
    // The steps ride along while the reply runs. Afterwards the list only counts them; detail() has them.
    steps: active(t.status) ? JSON.parse(t.steps || '[]') : [], stepCount: JSON.parse(t.steps || '[]').length,
    startedAt: t.started_at ?? null, finishedAt: active(t.status) || t.status === 'steered' ? null : t.finished_at ?? t.updated_at,
    // While it runs, and only when the history could say: how long replies like it usually work, and the time
    // this one has spent waiting for an OK (pausedAt while it waits now), which the app leaves out of the count.
    ...(active(t.status) && t.usual_ms ? { usualMs: t.usual_ms, pausedMs: t.waited_ms || 0, pausedAt: t.waiting_since ?? null } : {}),
    via: t.via || 'app',
    structured: !!t.structured,
    ...(t.status === 'failed' && t.problem ? { problem: t.problem } : {}),
    createdAt: t.created_at, updatedAt: t.updated_at });
  // How long this person's finished replies worked, newest first: ones that ran past the first minute, less the
  // time they waited for an OK. Only their own replies are read, and only the times.
  const worked = (where, ...args) => db.prepare(`SELECT finished_at - started_at - waited_ms AS ms FROM private_turns
    WHERE ${where} AND status='completed' AND finished_at - started_at - waited_ms >= ? ORDER BY seq DESC LIMIT ?`).all(...args, LONG_REPLY_MS, SAMPLE).map(found => found.ms);
  // This chat's replies, and the same person's on the same agent for a chat that has too few of its own.
  const usualFor = t => usualWork({ here: worked('chat_id=? AND user_id=?', t.chat_id, t.user_id), mine: worked('user_id=? AND role=?', t.user_id, t.role) });
  // One turn with every step it took, for "Worked for 12 seconds" opened after the reply.
  const detail = t => t && ({ ...view(t), steps: JSON.parse(t.steps || '[]') });
  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const value = fn(); db.exec('COMMIT'); return value; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  function event(id, name, payload) {
    db.prepare('INSERT INTO private_turn_events(turn_id,event,payload) VALUES (?,?,?)').run(id, name, JSON.stringify(payload));
  }
  function emit(id, name, payload) {
    tx(() => {
      const t = row(id);
      if (!t || !active(t.status)) return;
      if (name === 'delta') db.prepare('UPDATE private_turns SET assistant_text=assistant_text||?,updated_at=? WHERE id=?').run(payload.text || '', clock(), id);
      if (name === 'status') db.prepare('UPDATE private_turns SET activity=?,updated_at=? WHERE id=?').run(String(payload.text || '').slice(0, 80), clock(), id);
      if (name === 'step') {
        // A repeat of the last step (same line, no new detail) only refreshes it.
        const steps = JSON.parse(t.steps || '[]'), last = steps.at(-1);
        const step = { label: String(payload.label || '').slice(0, 80), ...(payload.detail ? { detail: String(payload.detail).slice(0, 200) } : {}), at: clock() };
        if (last && last.label === step.label && !step.detail) return;
        steps.push(step);
        db.prepare('UPDATE private_turns SET steps=?,updated_at=? WHERE id=?').run(JSON.stringify(steps.slice(-MAX_STEPS)), clock(), id);
      }
      if (name === 'sent') db.prepare('UPDATE private_turns SET accepted=1,updated_at=? WHERE id=?').run(clock(), id);
      if (name === 'message') db.prepare('UPDATE private_turns SET assistant_text=?,message_id=?,updated_at=? WHERE id=?').run(payload.text || '', payload.id, clock(), id);
      event(id, name, payload);
    });
  }
  // What was attached to a message, for the record of it: the payload itself is blanked when the turn ends.
  const sentFiles = t => t.payload && t.payload !== '{}' ? (JSON.parse(t.payload).attachments || []).map(a => ({ name: a.name, mime: a.mime, bytes: a.data ? Buffer.from(a.data, 'base64').length : undefined })) : [];
  function finish(id, status, message, notification) {
    tx(() => {
      const t = row(id);
      if (!t || !active(t.status)) return;
      // Records preservation: before the payload and approval are blanked, keep WHAT was attached (name, type, size; the bytes are in chat-media.db
      // once the turn was accepted) and the full approval record (what the agent asked to run and what the person decided).
      if (keepRecords) {
        event(id, 'record_snapshot', { attachments: sentFiles(t), approval: t.approval ? JSON.parse(t.approval) : null, approvalChoice: t.approval_choice ?? null });
      }
      // A reply that ends while it waits (stopped, or cut off) closes that wait too.
      db.prepare('UPDATE private_turns SET status=?,payload=\'{}\',approval=NULL,approval_choice=NULL,waited_ms=waited_ms+COALESCE(?-waiting_since,0),waiting_since=NULL,finished_at=?,updated_at=? WHERE id=?').run(status, clock(), clock(), clock(), id);
      if (message) { db.prepare('UPDATE private_turns SET problem=? WHERE id=?').run(message, id); event(id, 'error', { message }); }
      event(id, 'turn', { turn: view(row(id)) });
      event(id, 'done', { status });
      if (notification) db.prepare('INSERT OR IGNORE INTO private_turn_outbox VALUES (?,?)').run(id, JSON.stringify(notification));
    });
  }
  function requestFingerprint(text, attachments, requestId) {
    if (requestId !== undefined && (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(requestId))) {
      throw fault(400, 'invalid_request_id', 'Invalid message request ID');
    }
    const payload = JSON.stringify({ attachments: attachments.map(a => ({ ...a, data: Buffer.from(a.data).toString('base64') })) });
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify([text, payload])).digest('hex');
    return { payload, fingerprint };
  }
  function replay({ chat, text, attachments, requestId }) {
    const { fingerprint } = requestFingerprint(text, attachments, requestId);
    if (!requestId) return null;
    const prior = db.prepare('SELECT * FROM private_turns WHERE chat_id=? AND request_id=?').get(chat.id, requestId);
    if (!prior) return null;
    if (prior.request_hash !== fingerprint) throw fault(409, 'request_conflict', 'This request ID was already used for a different message');
    return view(prior);
  }
  // `said`: written to the people in the chat, so no reply is started. The next one is told of it (missed).
  function enqueue({ chat, user, device, text, attachments, requestId, via, said = false, role = chat.role }) {
    const { payload, fingerprint } = requestFingerprint(text, attachments, requestId);
    return tx(() => {
      if (requestId) {
        const prior = db.prepare('SELECT * FROM private_turns WHERE chat_id=? AND request_id=?').get(chat.id, requestId);
        if (prior) {
          if (prior.request_hash !== fingerprint) throw fault(409, 'request_conflict', 'This request ID was already used for a different message');
          return view(prior);
        }
      }
      if (db.prepare("SELECT COUNT(*) AS n FROM private_turns WHERE chat_id=? AND user_id=? AND status='queued'").get(chat.id, user.id).n >= MAX_QUEUED && !said) {
        throw fault(409, 'queue_full', `Up to ${WORDS[MAX_QUEUED] ?? MAX_QUEUED} of your messages can wait. Remove one, or wait for the reply`);
      }
      const id = `turn_${crypto.randomBytes(12).toString('base64url')}`;
      db.prepare(`INSERT INTO private_turns(id,chat_id,user_id,role,device_id,session_id,text,payload,status,created_at,updated_at,request_id,request_hash,source_device_kind,via,via_token,via_client,structured)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, chat.id, user.id, role, device.id, chat.hermesSessionId, text, said ? '{}' : payload, said ? 'said' : 'queued', clock(), clock(), requestId || null, fingerprint, sourceDeviceKind(device),
        via?.kind || null, via?.token || null, via?.client || null, via?.structured ? 1 : 0);
      const turn = view(row(id));
      event(id, 'turn', { turn });
      if (said) event(id, 'done', { status: 'said' });
      return turn;
    });
  }
  /**
   * What the agent hasn't heard in this chat before the turn `id`, oldest first: what people said to each other, and
   * replies by an agent that doesn't share its memory (`same` says whether a turn's role does). Back to its own last reply.
   */
  function missed(id, same) {
    const t = row(id), found = [];
    if (!t) return found;
    for (const before of db.prepare("SELECT * FROM private_turns WHERE chat_id=? AND seq<? AND status IN ('said','completed') ORDER BY seq DESC LIMIT 200").iterate(t.chat_id, t.seq)) {
      if (before.status === 'completed' && same(before.role)) break;
      found.unshift({ userId: before.user_id, messageId: messageKey(before), text: before.text, reply: before.status === 'said' ? '' : before.assistant_text });
    }
    return found;
  }
  /**
   * Ask again for a reply that failed or was cut off. The message is already in the chat, so it is answered as it is and
   * not sent a second time. Only while the agent has been asked nothing since: after that it would answer out of order.
   * Someone else in the chat can ask: the message stays its writer's, and the reply uses the access of whoever asked.
   */
  function retry(id, { device, user, role, attachments = [] }) {
    return tx(() => {
      const t = row(id);
      if (!t) throw fault(404, 'not_found', 'No such turn');
      if (!['failed', 'interrupted'].includes(t.status) || db.prepare('SELECT 1 FROM private_turns WHERE chat_id=? AND seq>? AND status<>\'said\'').get(t.chat_id, t.seq)) throw fault(409, 'retry_unavailable', 'The chat has moved on. Send your message again');
      const next = `turn_${crypto.randomBytes(12).toString('base64url')}`, { payload, fingerprint } = requestFingerprint(t.text, attachments);
      db.prepare(`INSERT INTO private_turns(id,chat_id,user_id,role,device_id,session_id,text,payload,status,created_at,updated_at,request_hash,source_device_kind,via,via_token,via_client,structured,retry_of)
        VALUES (?,?,?,?,?,?,?,?,'queued',?,?,?,?,?,?,?,?,?)`).run(next, t.chat_id, user?.id || t.user_id, role || t.role, device.id, t.session_id, t.text, payload, clock(), clock(), fingerprint, t.source_device_kind, t.via, t.via_token, t.via_client, t.structured, t.retry_of || t.id);
      const turn = view(row(next));
      event(next, 'turn', { turn });
      return turn;
    });
  }
  function requestStop(id, by) {
    return tx(() => {
      const t = row(id);
      if (!t) throw fault(404, 'not_found', 'No such turn');
      if (!active(t.status)) return view(t);
      if (t.status === 'queued' && !t.run_id) {
        if (keepRecords) event(id, 'record_snapshot', { attachments: sentFiles(t), approval: null, approvalChoice: null });
        db.prepare("UPDATE private_turns SET status='cancelled',payload='{}',updated_at=? WHERE id=?").run(clock(), id);
        event(id, 'turn', { turn: view(row(id)) }); event(id, 'done', { status: 'cancelled' });
        return view(row(id));
      }
      db.prepare("UPDATE private_turns SET stop_requested=1,status='stopping',stopped_by=?,updated_at=? WHERE id=?").run(by && by !== t.user_id ? by : null, clock(), id);
      event(id, 'turn', { turn: view(row(id)) });
      return view(row(id));
    });
  }
  // One tap: fold a waiting message into the reply that's running now. The
  // worker running that reply delivers it; if the reply finishes first, the
  // message simply runs next as its own turn, so nothing is lost.
  function requestSteer(id) {
    return tx(() => {
      const t = row(id);
      if (!t) throw fault(404, 'not_found', 'No such turn');
      if (t.status !== 'queued' || t.run_id) throw fault(409, 'steer_unavailable', 'That message is no longer waiting');
      if ((JSON.parse(t.payload).attachments || []).length || !t.text.trim()) throw fault(409, 'steer_files', 'Messages with files run next, after this reply');
      const running = db.prepare("SELECT can_steer,user_id FROM private_turns WHERE chat_id=? AND status='running'").get(t.chat_id);
      if (!running) throw fault(409, 'nothing_to_steer', 'The agent already finished. Your message will run next');
      // A reply runs with its own person's access and connections, so nobody else's words may join it.
      if (running.user_id !== t.user_id) throw fault(409, 'steer_unsupported', 'The agent is answering someone else. Your message will run next');
      // Its worker never said the agent takes messages mid-task (a limited agent, or a reply that has only just
      // started), so nothing would deliver this. The message keeps its place and runs next.
      if (!running.can_steer) throw fault(409, 'steer_unsupported', "This reply can't take a message partway. Yours will run next");
      db.prepare('UPDATE private_turns SET steer_requested=1,updated_at=? WHERE id=?').run(clock(), id);
      event(id, 'turn', { turn: view(row(id)) });
      return view(row(id));
    });
  }
  function pendingSteers(activeId) {
    const a = row(activeId);
    if (!a) return [];
    return db.prepare("SELECT id,text,payload FROM private_turns WHERE chat_id=? AND user_id=? AND status='queued' AND steer_requested=1 AND run_id IS NULL ORDER BY seq")
      .all(a.chat_id, a.user_id).map(t => ({ id: t.id, text: t.text, hasAttachments: (JSON.parse(t.payload).attachments || []).length > 0 }));
  }
  function markSteered(id, activeId) {
    return tx(() => {
      const t = row(id);
      if (!t || t.status !== 'queued' || !t.steer_requested || t.user_id !== row(activeId)?.user_id) return null;
      db.prepare("UPDATE private_turns SET status='steered',accepted=1,steered_into=?,payload='{}',updated_at=? WHERE id=?").run(activeId, clock(), id);
      event(id, 'turn', { turn: view(row(id)) }); event(id, 'done', { status: 'steered' });
      event(activeId, 'turn', { turn: view(row(activeId)) });
      return view(row(id));
    });
  }
  // The agent finished before reading a steer: run that message next, keeping
  // its place at the front of the queue. Its chat message already exists.
  function requeueSteer(id) {
    return tx(() => {
      const t = row(id);
      if (!t || t.status !== 'steered') return null;
      db.prepare("UPDATE private_turns SET status='queued',steer_requested=0,steered_into=NULL,updated_at=? WHERE id=?").run(clock(), id);
      event(id, 'turn', { turn: view(row(id)) });
      return view(row(id));
    });
  }
  const tasks = new Set();
  function processNext() {
    if (tasks.size >= concurrency) return Promise.resolve(false);
    const t = tx(() => {
      // Oldest waiting message in a chat that isn't already running a turn.
      const next = db.prepare(`SELECT * FROM private_turns q WHERE q.status='queued' AND NOT EXISTS (
        SELECT 1 FROM private_turns r WHERE r.chat_id=q.chat_id AND r.status IN ('running','stopping'))
        ORDER BY q.seq LIMIT 1`).get();
      if (!next) return;
      // The estimate is made once, as the reply starts, so it holds still while the reply runs. One picked up
      // again after a restart keeps the start and the estimate it had.
      const usual = next.started_at ? next.usual_ms : usualFor(next);
      db.prepare('UPDATE private_turns SET status=?,started_at=COALESCE(started_at,?),usual_ms=?,updated_at=? WHERE id=?').run(next.stop_requested ? 'stopping' : 'running', clock(), usual ?? null, clock(), next.id);
      event(next.id, 'turn', { turn: view(row(next.id)) });
      return row(next.id);
    });
    if (!t) return Promise.resolve(false);
    const payload = JSON.parse(t.payload);
    const task = Promise.resolve().then(async () => {
      const result = await execute({ ...t, attachments: (payload.attachments || []).map(a => ({ ...a, data: Buffer.from(a.data, 'base64') })) }, {
        emit: (name, payload) => emit(t.id, name, payload),
        checkpoint: runId => tx(() => {
          if (!row(t.id)) return; // the chat was deleted while this answer was running
          db.prepare('UPDATE private_turns SET run_id=?,updated_at=? WHERE id=?').run(runId, clock(), t.id);
          event(t.id, 'turn', { turn: view(row(t.id)) });
        }),
        controls: () => { const current = row(t.id); if (!current) return { stop: true }; return { stop: !!current.stop_requested, steers: current.stop_requested ? [] : pendingSteers(t.id) }; },
        steered: id => markSteered(id, t.id),
        // The worker has asked its agent: messages sent from now on can (or can't) join this reply.
        steerable: on => tx(() => {
          if (!row(t.id)) return;
          db.prepare('UPDATE private_turns SET can_steer=?,updated_at=? WHERE id=?').run(on ? 1 : 0, clock(), t.id);
          event(t.id, 'turn', { turn: view(row(t.id)) });
        }),
        missed: same => missed(t.id, same),
        posters: () => posterMap(db.prepare('SELECT id,chat_id,user_id,retry_of FROM private_turns WHERE chat_id=? ORDER BY seq').all(t.chat_id)),
        controlError: message => emit(t.id, 'error', { message }),
      });
      for (const id of result?.unreadSteers || []) requeueSteer(id);
      finish(t.id, result?.status || 'completed', undefined, result?.notification);
      return true;
    }).catch(error => {
      // An error with a status was written for the person (requestError). Anything else may hold what the agent printed,
      // so only its kind is logged.
      const written = Number.isInteger(error?.status) && error.message;
      if (!written) console.error(`[servant] a reply failed (${t.id}): ${error?.code || error?.name || 'unknown'}`);
      finish(t.id, 'failed', written ? error.message : error?.code === 'agent_error' ? "The agent didn't answer. Try again" : 'The agent connection ended before the answer finished');
      return false;
    }).finally(() => { tasks.delete(task); });
    tasks.add(task);
    return task;
  }
  // A reply runs in a process of the worker, so one that was running when the worker stopped went with it. What it
  // had written stays, marked as cut short.
  function recoverInterrupted() {
    const interrupted = db.prepare("SELECT id FROM private_turns WHERE status IN ('running','waiting_for_approval','stopping')").all();
    for (const t of interrupted) finish(t.id, 'interrupted', 'The worker restarted before this answer finished. Review the partial reply before trying again');
    return interrupted.length;
  }
  function drainOutbox(enqueue) {
    for (const item of db.prepare('SELECT * FROM private_turn_outbox').all()) {
      enqueue(JSON.parse(item.payload));
      db.prepare('DELETE FROM private_turn_outbox WHERE turn_id=?').run(item.turn_id);
    }
  }
  // The accepted user message ID is already stable in every compatible worker
  // (chat-media.accept uses chatId:user:turnId). Project this API-owned snapshot
  // without requiring the independent worker to rewrite cached messages/events.
  const messageKey = t => `msg_${crypto.createHash('sha256').update(`${t.chat_id}:user:${t.retry_of || t.id}`).digest('hex').slice(0, 32)}`;
  const sourceMap = rows => new Map(rows.map(t => [messageKey(t), t.source_device_kind]));
  // Who really posted each message (turn.user_id is the person who sent it, even in someone else's chat).
  // Asked again by someone else, a message is still its writer's: the first turn for it says who that was.
  const posterMap = rows => new Map([...rows].sort((a, b) => !!a.retry_of - !!b.retry_of).reverse().map(t => [messageKey(t), t.user_id]));
return { unread, markRead, missed, enqueue, replay, retry, processNext, recoverInterrupted, requestStop, requestSteer, markSteered, requeueSteer, drainOutbox,
    messageOf: id => { const t = row(id); return t ? messageKey(t) : null; },
    messageSources: chatId => sourceMap(db.prepare('SELECT id,chat_id,source_device_kind,retry_of FROM private_turns WHERE chat_id=?').all(chatId)),
    messagePosters: chatId => posterMap(db.prepare('SELECT id,chat_id,user_id,retry_of FROM private_turns WHERE chat_id=?').all(chatId)),
    turnMessagePosters: id => posterMap(db.prepare('SELECT id,chat_id,user_id,retry_of FROM private_turns WHERE id=? OR id=(SELECT retry_of FROM private_turns WHERE id=?)').all(id, id)),
    turnMessageSources: id => sourceMap(db.prepare('SELECT id,chat_id,source_device_kind,retry_of FROM private_turns WHERE id=?').all(id)),
    get: id => view(row(id)),
    /**
     * Something outside the worker has a line for the reply that is running in this chat (the server is waiting on a
     * manager to allow what the agent was about to do). It shows as the reply's progress line and as a step, like the
     * agent's own. Nothing happens when no reply is running there.
     */
    noteForChat(chatId, text) {
      const running = db.prepare("SELECT id FROM private_turns WHERE chat_id=? AND status='running'").get(String(chatId ?? ''));
      if (!running) return false;
      const line = String(text || '').slice(0, 80);
      emit(running.id, 'step', { label: line });
      emit(running.id, 'status', { text: line });
      return true;
    },
    /** Whose agent is working right now (the outbound gate judges unattributed traffic for all of them). */
    workingFor: () => db.prepare("SELECT DISTINCT user_id FROM private_turns WHERE status IN ('running','stopping')").all().map(r => r.user_id),
    detail: id => detail(row(id)),
    // The turns the agent was asked for. What people only said to each other is a message, and no turn of its.
    latest: chatId => db.prepare('SELECT * FROM private_turns WHERE chat_id=? AND status<>\'said\' ORDER BY seq DESC LIMIT 20').all(chatId).map(view),
    drafts: chatId => db.prepare("SELECT * FROM private_turns WHERE chat_id=? AND accepted=1 AND assistant_text<>'' AND message_id IS NULL ORDER BY seq").all(chatId).map(view),
    events: (id, after = 0) => db.prepare('SELECT seq,event,payload FROM private_turn_events WHERE turn_id=? AND seq>? ORDER BY seq LIMIT 250').all(id, after).map(e => ({ ...e, payload: JSON.parse(e.payload) })),
    /** The chat was deleted: its prompts, replies, every streamed event, outbox entry and read mark go with it
     * (the events, outbox and read marks cascade from the turn). A turn still running for it is told to stop and
     * finds nothing to write to. */
    /** Every turn (prompt, reply, status, times) for a chat, for records preservation before the chat is deleted. */
    preservable: chatId => db.prepare('SELECT id,user_id,role,text,assistant_text,status,created_at,updated_at,message_id FROM private_turns WHERE chat_id=? ORDER BY seq').all(String(chatId)),
    deleteChat: chatId => tx(() => { db.prepare('DELETE FROM private_turns WHERE chat_id=?').run(String(chatId)); }),
    whenIdle: async () => { while (tasks.size) await Promise.allSettled([...tasks]); },
    close: () => db.close(),
  };
}
