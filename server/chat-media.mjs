import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import { mediaCaption } from "./media.mjs";
import { pictureSize, withPictureSize } from "./image-size.mjs";

const uid = prefix => `${prefix}_${crypto.randomBytes(12).toString("base64url")}`;
// Documents keep their bytes on disk; their stored path identifies them.
const contentHash = a => crypto.createHash("sha256").update(a.file ? `file:${a.file}` : a.data).digest("hex");
const signature = (role, text, attachments) => mediaCaption(text) + (role === "user"
  ? `:${[...new Set(attachments.map(contentHash))].join(",")}` : "");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
function sourceKey(content, attachments) {
  const serialized = typeof content === "string" ? content : JSON.stringify(content ?? "");
  const paths = serialized.match(/MEDIA:\s*[^\n]+/gi);
  if (paths?.length) return `media:${hash(paths.join("\n"))}`;
  return attachments.length ? `image:${[...new Set(attachments.map(contentHash))].join(",")}` : "";
}
// What people and the agent said in an agent chat, with the media: the record of the conversation. Only visible
// messages are kept, never tool calls, secrets or reasoning. Each is saved as it is sent or as it arrives.
export function createChatMediaStore(file) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS chat_messages (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      chat_id TEXT NOT NULL, upstream_id TEXT, role TEXT NOT NULL,
      text TEXT NOT NULL, at INTEGER NOT NULL, signature TEXT NOT NULL, source_key TEXT NOT NULL DEFAULT '',
      UNIQUE(chat_id, upstream_id)
    );
    CREATE INDEX IF NOT EXISTS chat_messages_chat ON chat_messages(chat_id,seq);
    CREATE TABLE IF NOT EXISTS chat_attachments (
      id TEXT PRIMARY KEY, message_id TEXT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
      name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_attachments_message ON chat_attachments(message_id);
    CREATE TABLE IF NOT EXISTS chat_reactions (
      message_id TEXT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL, emoji TEXT NOT NULL, at INTEGER NOT NULL,
      PRIMARY KEY(message_id, user_id, emoji)
    );
    CREATE TABLE IF NOT EXISTS chat_history_sync (
      chat_id TEXT PRIMARY KEY, generation INTEGER NOT NULL
    );`);
  if (!db.prepare("PRAGMA table_info(chat_messages)").all().some(c => c.name === "source_key")) {
    db.exec("ALTER TABLE chat_messages ADD COLUMN source_key TEXT NOT NULL DEFAULT ''");
  }
  if (!db.prepare("PRAGMA table_info(chat_attachments)").all().some(c => c.name === "file")) {
    db.exec("ALTER TABLE chat_attachments ADD COLUMN file TEXT");
  }
  // A picture's width and height, read from its header when it is stored (image-size.mjs). Older rows have none.
  for (const column of ["width", "height"]) {
    if (!db.prepare("PRAGMA table_info(chat_attachments)").all().some(c => c.name === column)) db.exec(`ALTER TABLE chat_attachments ADD COLUMN ${column} INTEGER`);
  }
  const files = db.prepare("SELECT id,name,mime,size,width,height FROM chat_attachments WHERE message_id=? ORDER BY rowid");
  const reactionRows = db.prepare("SELECT emoji,user_id FROM chat_reactions WHERE message_id=? ORDER BY at,rowid");
  // Grouped by emoji in the order each was first used, the same shape channel messages have.
  const reactionsOf = id => {
    const groups = new Map();
    for (const r of reactionRows.all(id)) groups.set(r.emoji, [...(groups.get(r.emoji) || []), r.user_id]);
    return [...groups].map(([emoji, userIds]) => ({ emoji, userIds }));
  };
  const view = row => {
    const reactions = reactionsOf(row.id);
    return { id: row.id, role: row.role, text: row.text, at: row.at, attachments: files.all(row.id).map(withPictureSize), ...(reactions.length ? { reactions } : {}) };
  };
  /** Adds or takes back one person's reaction to a stored message. Null when the chat has no such message. */
  function react(chatId, messageId, userId, emoji, active) {
    const row = db.prepare("SELECT id FROM chat_messages WHERE chat_id=? AND id=?").get(chatId, String(messageId || ""));
    if (!row) return null;
    if (active) db.prepare("INSERT OR IGNORE INTO chat_reactions(message_id,user_id,emoji,at) VALUES (?,?,?,?)").run(row.id, userId, emoji, Date.now());
    else db.prepare("DELETE FROM chat_reactions WHERE message_id=? AND user_id=? AND emoji=?").run(row.id, userId, emoji);
    return reactionsOf(row.id);
  }
  function transaction(fn) {
    db.exec("BEGIN IMMEDIATE");
    try { const result = fn(); db.exec("COMMIT"); return result; }
    catch (e) { db.exec("ROLLBACK"); throw e; }
  }
  function insert(chatId, role, text, attachments, at = Date.now(), upstreamId = null, key = sourceKey(text, attachments), stableId) {
    const id = stableId || uid("msg");
    db.prepare("INSERT INTO chat_messages(id,chat_id,upstream_id,role,text,at,signature,source_key) VALUES (?,?,?,?,?,?,?,?)")
      .run(id, chatId, upstreamId, role, text, at, signature(role, text, attachments), key);
    for (const a of attachments) {
      // A document's bytes are on disk and it is never drawn as a picture: only what is stored here is measured.
      const size = a.file ? null : pictureSize(a);
      db.prepare("INSERT INTO chat_attachments(id,message_id,name,mime,size,data,file,width,height) VALUES (?,?,?,?,?,?,?,?,?)")
        .run(uid("chatfile"), id, a.name, a.mime, a.file ? a.size : a.data.length, a.file ? Buffer.alloc(0) : a.data, a.file || null, size?.width ?? null, size?.height ?? null);
    }
    return view(db.prepare("SELECT * FROM chat_messages WHERE id=?").get(id));
  }
  function accept(chatId, role, text, attachments = [], deliveryKey) {
    return transaction(() => {
      const stableId = deliveryKey ? `msg_${hash(`${chatId}:${role}:${deliveryKey}`).slice(0, 32)}` : undefined;
      const existing = stableId && db.prepare("SELECT * FROM chat_messages WHERE id=?").get(stableId);
      return existing ? view(existing) : insert(chatId, role, text, attachments, Date.now(), null, sourceKey(text, attachments), stableId);
    });
  }
  function media(chatId, sender, agentName = "Agent") {
    return db.prepare(`SELECT a.id,a.name,a.mime,a.size,a.width,a.height,m.id AS messageId,m.role,m.at AS createdAt,m.text
      FROM chat_attachments a JOIN chat_messages m ON m.id=a.message_id
      WHERE m.chat_id=? ORDER BY m.at,m.seq,a.rowid`).all(chatId).map(({ role, ...item }) => ({ ...withPictureSize(item), sender: role === "assistant" ? { id: "agent", name: agentName, agent: true } : sender }));
  }
  return {
    accept, media, react,
    history: chatId => db.prepare("SELECT * FROM chat_messages WHERE chat_id=? ORDER BY at,seq").all(chatId).map(view),
    last: chatId => { const row = db.prepare("SELECT * FROM chat_messages WHERE chat_id=? ORDER BY at DESC,seq DESC LIMIT 1").get(chatId); return row ? view(row) : null; },
    // One message with its files, for forwarding into a channel or DM. Documents
    // live on disk with the chat, so they come back without data and are named instead.
    forwardable: (chatId, id) => {
      const row = db.prepare("SELECT * FROM chat_messages WHERE chat_id=? AND id=?").get(chatId, String(id || ""));
      if (!row) return null;
      const files = db.prepare("SELECT name,mime,data,file FROM chat_attachments WHERE message_id=? ORDER BY rowid").all(row.id)
        .map(f => f.file ? { name: f.name, mime: "application/octet-stream", data: Buffer.alloc(0) } : { name: f.name, mime: f.mime, data: Buffer.from(f.data) });
      return { role: row.role, text: row.text, at: row.at, files };
    },
    // A stored message's files as they were sent, to ask the agent about it again.
    resendable: id => db.prepare("SELECT name,mime,size,data,file,width,height FROM chat_attachments WHERE message_id=? ORDER BY rowid").all(String(id || ""))
      .map(({ data, file, ...a }) => withPictureSize({ ...a, data: Buffer.from(data), ...(file ? { file } : {}) })),
    attachment: id => db.prepare("SELECT a.*,m.chat_id,m.at FROM chat_attachments a JOIN chat_messages m ON m.id=a.message_id WHERE a.id=?").get(id),
    preservableOne: rowId => {
      const row = db.prepare("SELECT * FROM chat_messages WHERE id=?").get(String(rowId));
      if (!row) return null;
      return { id: row.id, role: row.role, text: row.text, at: row.at, files: db.prepare("SELECT name,mime,data,file FROM chat_attachments WHERE message_id=? ORDER BY rowid").all(row.id)
        .map(f => ({ name: f.name, mime: f.mime, data: f.file ? Buffer.alloc(0) : Buffer.from(f.data), onDisk: !!f.file })) };
    },
    /** Everything held for a chat, with attachment bytes, for records preservation before the chat is deleted. */
    preservable: chatId => db.prepare("SELECT * FROM chat_messages WHERE chat_id=? ORDER BY at,seq").all(chatId).map(row => ({
      id: row.id, role: row.role, text: row.text, at: row.at,
      files: db.prepare("SELECT name,mime,data,file FROM chat_attachments WHERE message_id=? ORDER BY rowid").all(row.id)
        .map(f => ({ name: f.name, mime: f.mime, data: f.file ? Buffer.alloc(0) : Buffer.from(f.data), onDisk: !!f.file })),
    })),
    deleteChat: chatId => db.prepare("DELETE FROM chat_messages WHERE chat_id=?").run(chatId),
    close: () => db.close(),
  };
}
