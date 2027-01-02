// A message written while the server can't be reached is not handed back: it stays in the conversation as
// "Waiting to send" and goes out by itself once the server answers again, in the order it was written,
// even if the app was closed in between (it is kept on the device with the drafts, and removed on sign-out).
//
// Each one carries a request id made on this device. If a send reached the server but its answer was lost,
// sending it again with the same id is answered with the message already made, so a retry never sends it twice.
//
// The chat's id is `conversationId`. A chat started while offline carries what it was started with
// (`agent.newChat`: its project and kind), so it is made first, even after a restart, with the id the phone gave
// it (lib/new-chat.ts).
//
// Photos and files wait too, on phones (`files` names them; lib/offline-files.ts keeps them).
//
// A message the server refuses for good (it is gone, or a warning needs an answer) is not retried: its words go
// back into that conversation's draft and the screen says why.
import type { Person } from "./server";
import { isUnreachable } from "./unreachable.ts";

export type WaitingMessage = {
  requestId: string;
  /** Whose it is: the server and person, as drafts are scoped (`${accountId}:${userId}`). */
  scope: string;
  conversationId: string;
  text: string;
  createdAt: number;
  user: Person;
  /** Photos and files kept with it on this phone (lib/offline-files.ts), as the message will show them. */
  files?: WaitingFile[];
  /** `newChat` when the chat itself still has to be made, and `projectName` so a list can name
   *  its project before the projects have loaded. */
  agent: { newChat?: { projectId?: string | null; mode?: "live"; people?: string[] }; projectName?: string };
};
export type WaitingFile = { name: string; mime: string; size: number; width?: number; height?: number };
export type OfflineEvent =
  | { kind: "changed" }
  | { kind: "sent"; scope: string; requestId: string; conversationId: string }
  | { kind: "refused"; scope: string; message: WaitingMessage; reason: string };

/** Sends one; the chat then reads its own history. */
export type Sender = (message: WaitingMessage) => Promise<unknown>;
export type Store = { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void>; remove(key: string): Promise<void> };

const KEY = "servant.outgoing";
const MAX = 50;

/** The draft key a chat's message box uses (components/Messaging.tsx), so refused words land in it. */
export const draftKeyFor = (message: Pick<WaitingMessage, "scope" | "conversationId">) => `account:${message.scope}:chat:${message.conversationId}`;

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
    return !!m && typeof m.requestId === "string" && typeof m.scope === "string" && typeof m.conversationId === "string" && typeof m.text === "string" && typeof m.createdAt === "number" && !!m.user && !!m.agent;
  };

  const api = {
    load(): Promise<void> {
      const mine = generation;
      loading ??= store.get(KEY).then(raw => {
        if (!raw || mine !== generation) return;
        const read = JSON.parse(raw) as unknown[], saved = read.filter(valid);
        // Anything added since launch stays after what was saved, so the order written is kept.
        const ids = new Set(items.map(m => m.requestId));
        items = [...saved.filter(m => !ids.has(m.requestId)), ...items];
        // One written to a channel or a person, before chats were all there is, has nowhere to go: it leaves the device.
        if (saved.length < read.length) {
          for (const old of read as { requestId?: unknown }[]) if (!valid(old) && typeof old?.requestId === "string") dropped(old.requestId);
          void save();
        }
        emit({ kind: "changed" });
      }).catch(() => {});
      return loading;
    },
    subscribe(listener: (event: OfflineEvent) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    all: (scope: string) => items.filter(m => m.scope === scope),
    /** Messages still waiting for one chat, oldest first. */
    agent: (scope: string, chatId: string) => items.filter(m => m.scope === scope && m.conversationId === chatId),
    /** Agent chats that were started offline and haven't been made yet: the first message of each, oldest first. */
    newChats: (scope: string) => items.filter(m => m.scope === scope && !!m.agent.newChat),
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
            await send(next);
            if (mine !== generation) return;
            items = items.filter(m => m.requestId !== next.requestId);
            dropped(next.requestId);
            void save();
            emit({ kind: "sent", scope, requestId: next.requestId, conversationId: next.conversationId });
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
