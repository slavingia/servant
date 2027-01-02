// A message written while the server can't be reached is not handed back: it stays in the conversation as
// "Waiting to send" and goes out by itself once the server answers again, in the order it was written,
// even if the app was closed in between (it is kept on the device with the drafts, and removed on sign-out).
//
// Each one carries a request id made on this device. If a send reached the server but its answer was lost,
// sending it again with the same id is answered with the message already made (server/messaging.mjs), so a
// retry never posts it twice.
//
// A message to the agent waits the same way (`agent`): the chat id is `conversationId`. A chat started while
// offline carries what it was started with (`newChat`: its project and kind), so it is made first, even after a
// restart, with the id the phone gave it (lib/new-chat.ts).
//
// Photos and files wait too, on phones (`files` names them; lib/offline-files.ts keeps them), and so does a change
// to a message already sent (`edit`: its id; `text` is the new wording) and a message forwarded to the agent
// (`agent.forward`). The server answers a repeated change with the same message, so retrying it is safe.
//
// A message the server refuses for good (it is gone, or a warning needs an answer) is not retried: its words go
// back into that conversation's draft and the screen says why.
import type { Person, Post } from "./server";
import type { SourceDevice } from "./message-device";
import { isUnreachable } from "./unreachable.ts";
import { waitingFileId } from "./offline-files.ts";

export type WaitingMessage = {
  requestId: string;
  /** Whose it is: the server and person, as drafts are scoped (`${accountId}:${userId}`). */
  scope: string;
  conversationId: string;
  threadRoot: string | null;
  alsoInChannel?: boolean;
  text: string;
  createdAt: number;
  user: Person;
  sourceDevice?: SourceDevice;
  /** Photos and files kept with it on this phone (lib/offline-files.ts), as the message will show them. */
  files?: WaitingFile[];
  /** A change to a message already in the conversation: its id. `text` is the new wording. */
  edit?: string;
  /** A message to the agent; `newChat` when the chat itself still has to be made, and `projectName` so a list can name
   *  its project before the projects have loaded. */
  agent?: { newChat?: { projectId?: string | null; mode?: "vibe" | "live"; people?: string[] }; projectName?: string; forward?: WaitingForward };
};
export type WaitingFile = { name: string; mime: string; size: number; width?: number; height?: number };
/** A message forwarded to the agent: its id, and what the card above the words shows. */
export type WaitingForward = { id: string; author: string; where: string; text: string; files?: number };

export type OfflineEvent =
  | { kind: "changed" }
  | { kind: "sent"; scope: string; requestId: string; conversationId: string; post: Post | null }
  | { kind: "refused"; scope: string; message: WaitingMessage; reason: string };

/** Answers with the post made (null for a message to the agent, whose chat reads its own history). */
export type Sender = (message: WaitingMessage) => Promise<Post | null>;
export type Store = { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void>; remove(key: string): Promise<void> };

const KEY = "servant.outgoing";
const MAX = 50;

/** The draft key a conversation's composer uses (components/Messaging.tsx), so refused words land in its box. */
export const draftKeyFor = (message: Pick<WaitingMessage, "scope" | "conversationId" | "threadRoot" | "agent">) =>
  message.agent ? `account:${message.scope}:chat:${message.conversationId}` : `account:${message.scope}:${message.threadRoot ? `thread:${message.conversationId}:${message.threadRoot}` : `c:${message.conversationId}`}`;

export function newRequestId(random: () => number = Math.random): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(random() * 16).toString(16)).join("");
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${"89ab"[Math.floor(random() * 4)]}${hex(3)}-${hex(12)}`;
}

/** `dropped` hears of every message that leaves the queue (sent, refused, pushed out, signed out), to delete its files. */
export function createOfflineSends(store: Store, isUnreachable: (e: unknown) => boolean, now: () => number = Date.now, dropped: (requestId: string) => void = () => {}) {
  let items: WaitingMessage[] = [];
  let loading: Promise<void> | null = null;
  let generation = 0;
  let flushing: Promise<void> | null = null;
  const listeners = new Set<(event: OfflineEvent) => void>();
  const emit = (event: OfflineEvent) => { for (const listener of listeners) listener(event); };
  const save = async () => {
    const mine = generation;
    try { if (mine === generation) await (items.length ? store.set(KEY, JSON.stringify(items)) : store.remove(KEY)); } catch { /* kept in memory */ }
  };
  const valid = (value: unknown): value is WaitingMessage => {
    const m = value as WaitingMessage;
    return !!m && typeof m.requestId === "string" && typeof m.scope === "string" && typeof m.conversationId === "string" && typeof m.text === "string" && typeof m.createdAt === "number" && !!m.user;
  };

  const api = {
    load(): Promise<void> {
      const mine = generation;
      loading ??= store.get(KEY).then(raw => {
        if (!raw || mine !== generation) return;
        const saved = (JSON.parse(raw) as unknown[]).filter(valid);
        // Anything added since launch stays after what was saved, so the order written is kept.
        const ids = new Set(items.map(m => m.requestId));
        items = [...saved.filter(m => !ids.has(m.requestId)), ...items];
        emit({ kind: "changed" });
      }).catch(() => {});
      return loading;
    },
    subscribe(listener: (event: OfflineEvent) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    all: (scope: string) => items.filter(m => m.scope === scope),
    /** Waiting messages for one conversation (or one thread), as rows to draw under what the server has. */
    posts(scope: string, conversationId: string, threadRoot: string | null, shown: readonly Post[] = []): Post[] {
      // A send whose answer was lost may already be on screen from the live connection: draw it once.
      const mine = shown.filter(p => p.user.id && !p.sending);
      return items
        .filter(m => m.scope === scope && m.conversationId === conversationId && m.threadRoot === threadRoot && !m.agent && !m.edit)
        .filter(m => !mine.some(p => p.user.id === m.user.id && p.text === m.text && Math.abs(p.createdAt - m.createdAt) < 30 * 60_000))
        .map(m => ({
          id: `waiting-${m.requestId}`, conversationId: m.conversationId, user: m.user, threadRoot: m.threadRoot, text: m.text,
          deleted: false, pending: false, sending: true, waiting: true, replyCount: 0, lastReplyAt: null, editedAt: null, createdAt: m.createdAt,
          ...(m.sourceDevice ? { sourceDevice: m.sourceDevice } : {}),
          ...(m.files?.length ? { attachments: m.files.map((f, i) => ({ id: waitingFileId(m.requestId, i), ...f })) } : {}),
        }));
    },
    /** Changes to sent messages still waiting in one conversation: the new wording by message id, the newest last. */
    edits(scope: string, conversationId: string): Map<string, string> {
      return new Map(items.filter(m => m.scope === scope && m.conversationId === conversationId && m.edit).map(m => [m.edit!, m.text]));
    },
    /** Messages to the agent still waiting for one chat, oldest first. */
    agent: (scope: string, chatId: string) => items.filter(m => m.scope === scope && m.conversationId === chatId && !!m.agent),
    /** Agent chats that were started offline and haven't been made yet: the first message of each, oldest first. */
    newChats: (scope: string) => items.filter(m => m.scope === scope && !!m.agent?.newChat),
    /** True while a message for this conversation is still waiting: a new one must go after it, not before. */
    has: (scope: string, conversationId: string, threadRoot?: string | null) =>
      items.some(m => m.scope === scope && m.conversationId === conversationId && (threadRoot === undefined || m.threadRoot === threadRoot)),
    add(message: Omit<WaitingMessage, "createdAt"> & { createdAt?: number }) {
      if (items.some(m => m.requestId === message.requestId)) return;
      const all = [...items, { ...message, createdAt: message.createdAt ?? now() }];
      for (const old of all.slice(0, Math.max(0, all.length - MAX))) dropped(old.requestId);
      items = all.slice(-MAX);
      emit({ kind: "changed" });
      void save();
    },
    /**
     * Sends what is waiting for `scope`, one at a time, oldest first. Stops at the first send that can't reach the
     * server (the rest wait for the next try). Calls made while one is running share it.
     */
    flush(scope: string, send: Sender): Promise<void> {
      if (flushing) return flushing;
      const mine = generation;
      flushing = (async () => {
        await api.load();
        for (;;) {
          const next = items.find(m => m.scope === scope);
          if (!next || mine !== generation) return;
          try {
            const post = await send(next);
            if (mine !== generation) return;
            items = items.filter(m => m.requestId !== next.requestId);
            dropped(next.requestId);
            void save();
            emit({ kind: "sent", scope, requestId: next.requestId, conversationId: next.conversationId, post });
            emit({ kind: "changed" });
          } catch (e) {
            if (mine !== generation || isUnreachable(e)) return;
            items = items.filter(m => m.requestId !== next.requestId);
            dropped(next.requestId);
            void save();
            emit({ kind: "refused", scope, message: next, reason: e instanceof Error && e.message ? e.message : "The server didn't take it" });
            emit({ kind: "changed" });
          }
        }
      })().finally(() => { flushing = null; });
      return flushing;
    },
    /** Sign-out: what this person had waiting is theirs; drop it from memory and from the device. */
    async clear(scope?: string) {
      await api.load();
      generation++;
      for (const m of items) if (!scope || m.scope === scope) dropped(m.requestId);
      items = scope ? items.filter(m => m.scope !== scope) : [];
      loading = null;
      await save();
      emit({ kind: "changed" });
    },
  };
  return api;
}
export type OfflineSends = ReturnType<typeof createOfflineSends>;

/** The app's one queue, kept with the drafts (lib/storage.ts, loaded only when first used). */
let shared: OfflineSends | null = null;
export function offlineSends(): OfflineSends {
  shared ??= createOfflineSends({
    get: key => import("./storage").then(m => m.getItem(key)),
    set: (key, value) => import("./storage").then(m => m.setItem(key, value)),
    remove: key => import("./storage").then(m => m.removeItem(key)),
  }, isUnreachable, Date.now, requestId => { void import("./offline-files-disk").then(m => m.offlineFiles().drop(requestId)); });
  return shared;
}
