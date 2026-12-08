// One live connection to the server for the whole app. Screens subscribe to the
// events they care about; the conversation list and unread badges live here.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type Context, type ReactNode } from "react";
import { AppState, Platform } from "react-native";
import { api, listen, relocate, ServerError, type Account, type Chat, type Conversation, type LiveEvent, type Post, type Presence } from "./server";
import { useSession } from "./session";
import { useSessionExpiry } from "./session-expiry";
import { isSessionExpired, isSignedOut } from "./session-expiry-rules";
import { usePhotos } from "./photos";
import { agentUnreadTotal } from "./agent-unread";
import { reuseEqual } from "./reuse-equal";
import { setRowChange, withRowChanges, type RowChange, type RowChanges } from "./row-changes";
import { createSharedRequest } from "./shared-request";
import { countLiveEvent } from "./live-counts";
import { followLive, warmConversations } from "./conversation-cache";
import { warmChats } from "./chat-cache";
import { applyReadNotes, noteRead, readNotes } from "./read-cache";
import { isUnreachable } from "./unreachable";
import { FIRST_WAIT_MS, nextWait, spread } from "./live-backoff";
import { clearGlance, syncGlance } from "./glance";
import { draftKeyFor, offlineSends } from "./offline-sends";
import { sendWaitingToAgent } from "./new-chat";
import { getDraft, loadDrafts, setDraft } from "./drafts";
import { backInBox } from "./send-queue";
import { scopeOf } from "./use-offline-sends";
import { savedValue } from "./saved-copies";
import { offlineFiles } from "./offline-files-disk";
import type { WaitingMessage } from "./offline-sends";

/** One message that waited for the server: a change to a sent one, one to the agent, or one with its kept files. */
async function sendWaiting(account: Account, m: WaitingMessage): Promise<Post | null> {
  if (m.agent) return sendWaitingToAgent(account, m);
  if (m.edit) return api.editPost(account, m.edit, m.text);
  const files = m.files?.length ? await offlineFiles().get(m.requestId) : [];
  if (!files) throw new Error("Its photos and files were no longer on this phone");
  return api.post(account, m.conversationId, m.text, m.threadRoot ?? undefined, files, false, m.alsoInChannel === true, m.requestId);
}

// What a screen can ask the connection to do. These never change while you stay signed in, so a
// screen that only listens or refreshes (an open conversation, a thread) is not re-rendered when
// the list, the badges or someone's presence change.
type LiveActions = {
  refresh: () => Promise<void>;
  subscribe: (fn: (e: LiveEvent) => void) => () => void;
  // Called by an open conversation so its unread count stays at zero.
  setOpen: (id: string | null) => void;
  // Re-count unread agent replies (after reading a chat, or with a fresh list).
  // Also keeps the home screen widget and Lock Screen Live Activities current (lib/glance.ios.ts).
  refreshAgent: (chats?: Chat[]) => void;
  // A conversation as the list has it right now, read once without following the list: an opening
  // conversation shows its title at once instead of waiting for its own copy.
  peek: (id: string) => Conversation | undefined;
  // Archive, restore or delete a conversation's row at once, before the server has answered; null takes the
  // change off again (when the server has answered, or refused). See lib/row-changes.ts.
  change: (id: string, change: RowChange | null) => void;
};
/** `stale`: the list is last time's copy from the device (lib/saved-copies.ts) and a fresh one is on its way (not while the server can't be reached or the refresh failed). */
type LiveList = { conversations: Conversation[] | null; error: string | null; connected: boolean; unreachable: boolean; stale: boolean };
// The conversation list as last shown, kept on the device so the app opened with no signal still has it.
const savedList = savedValue<Conversation[]>("conversation-list");
type LivePresence = { presence: Record<string, Presence>; connected: boolean };
type LiveUnread = { channels: number; messages: number; agent: number };

// One context per kind of change: each screen re-renders only for what it reads.
const ActionsCtx = createContext<LiveActions | null>(null);
const ListCtx = createContext<LiveList | null>(null);
const PresenceCtx = createContext<LivePresence | null>(null);
const UnreadCtx = createContext<LiveUnread | null>(null);


export function LiveProvider({ children }: { children: ReactNode }) {
  const { account, setAccount, signOut, learnDeepWork } = useSession();
  const { epoch: sessionEpoch } = useSessionExpiry();
  const learnPhotosNow = usePhotos()?.learn;
  const learnRef = useRef(learnPhotosNow);
  useEffect(() => { learnRef.current = learnPhotosNow; }, [learnPhotosNow]);
  const [conversations, setConversations] = useState<Conversation[] | null>(() => savedList.get());
  const [stale, setStale] = useState(() => savedList.get() !== null);
  const fresh = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  // The server could not be reached at all (components/OfflineBanner.tsx).
  // Kept per account, so switching servers never carries it over.
  const [unreachableFor, setUnreachableFor] = useState("");
  const identity = account ? JSON.stringify([account.serverKey, account.token, account.user.id]) : "";
  // Another person or server: show their list from last time until theirs arrives, and take it if it is read later.
  useEffect(() => {
    fresh.current = false;
    const take = (saved: Conversation[] | null) => { if (saved && !fresh.current) { setConversations(saved); setStale(true); } };
    take(savedList.get());
    return savedList.subscribe(take);
  }, [identity]);
  const unreachable = !!identity && unreachableFor === identity;
  const [presenceState, setPresenceState] = useState<{ identity: string; people: Record<string, Presence> }>({ identity: "", people: {} });
  const subs = useRef(new Set<(e: LiveEvent) => void>());
  const open = useRef<string | null>(null);
  // What was read belongs to one person on one server; never carry it over to the next.
  const noteOwner = useRef("");
  const latest = useRef<Conversation[] | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshVersion = useRef(0);
  const resume = useRef<{ identity: string; cursor?: string } | null>(null);

  // Agent replies have no live event; poll your chats for their unread count.
  const [agentUnread, setAgentUnread] = useState({ identity: "", count: 0 });
  const agentVersion = useRef(0);
  const refreshAgent = useCallback((chats?: Chat[]) => {
    if (!account?.serverKey) return;
    const version = ++agentVersion.current;
    const id = JSON.stringify([account.serverKey, account.token, account.user.id]);
    // The count is polled; the same count again changes nothing and re-renders nothing.
    const count = (total: number) => setAgentUnread(current => current.identity === id && current.count === total ? current : { identity: id, count: total });
    if (chats) { count(agentUnreadTotal(chats)); void syncGlance(account, chats); return; }
    api.chats(account, setAccount)
      .then(list => {
        if (version !== agentVersion.current || !Array.isArray(list)) return;
        count(agentUnreadTotal(list));
        void syncGlance(account, list);
        // The chats most likely to be opened next are loaded quietly, so opening one shows it at once.
        warmChats(account, list);
      })
      .catch(() => { /* Keep the last count; a failed refresh never clears it. */ });
  }, [account, setAccount]);
  useEffect(() => {
    if (!account?.serverKey) return;
    const version = agentVersion;
    const first = setTimeout(() => refreshAgent(), 0);
    const timer = setInterval(() => { if (AppState.currentState === "active") refreshAgent(); }, 15000);
    const state = AppState.addEventListener("change", s => { if (s === "active") refreshAgent(); });
    return () => { clearTimeout(first); clearInterval(timer); state.remove(); version.current++; };
  }, [account, refreshAgent]);
  // Signed out or switched to another server or person: the widget and Live Activities stop showing these chats.
  const glanceOwner = account?.serverKey ? JSON.stringify([account.serverKey, account.user.id]) : "";
  useEffect(() => { if (!glanceOwner) return; return () => void clearGlance(); }, [glanceOwner]);

  const fetchList = useCallback(async () => {
    if (!account?.serverKey) return;
    if (noteOwner.current !== identity) { readNotes.clear(); noteOwner.current = identity; }
    const version = ++refreshVersion.current;
    try {
      const answered = await api.conversations(account, setAccount);
      if (version !== refreshVersion.current) return;
      // The list is refetched after every message and on every visit. Keep what did not change, so
      // only the rows that did are drawn again (and nothing is when the list says the same thing).
      const list = applyReadNotes(answered, readNotes, Date.now());
      if (open.current && AppState.currentState === "active") noteRead(readNotes, open.current, list.find(c => c.id === open.current)?.lastMessage?.id, Date.now());
      setConversations(current => reuseEqual(current, list.map((c) => (c.id === open.current && AppState.currentState === "active" ? { ...c, unread: 0 } : c))));
      fresh.current = true;
      setStale(false);
      savedList.set(list);
      setUnreachableFor("");
      setError(null);
      // The conversations most likely to be opened next (unread first) are loaded quietly, one at a time, so
      // opening one shows its messages at once instead of a spinner (lib/conversation-cache.ts). Asked on every
      // read of the list: after the live stream starts over, what was kept is gone and is loaded again.
      warmConversations(account, list);
    } catch (e) {
      if (version !== refreshVersion.current) return;
      if (isSignedOut(e)) return void signOut();
      if (isSessionExpired(e)) return; // the confirm screen is up; keep what's on screen
      // Keep what's on screen; only say the refresh failed.
      setError(e instanceof ServerError ? e.message : "Couldn't load conversations");
      setUnreachableFor(isUnreachable(e) ? identity : "");
    }
  }, [account, identity, setAccount, signOut]);
  // Leaving a conversation asks for the list, and Home coming back into view asks in the same moment: calls
  // that land together share one request (lib/shared-request.ts).
  const sharing = useRef<{ start: () => Promise<void>; shared: ReturnType<typeof createSharedRequest> } | null>(null);
  const refresh = useCallback(() => {
    if (sharing.current?.start !== fetchList) sharing.current = { start: fetchList, shared: createSharedRequest(fetchList) };
    return sharing.current.shared.request();
  }, [fetchList]);
  useEffect(() => () => {
    // A request that has not left yet belonged to the account that was signed in.
    sharing.current?.shared.cancel();
    sharing.current = null;
  }, [fetchList]);

  useEffect(() => () => {
    refreshVersion.current++;
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = null;
  }, [account]);

  // Many events can arrive at once (an agent reply streams); refetch the list at most every 400 ms.
  const softRefresh = useCallback(() => {
    if (refreshTimer.current) return;
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null;
      refresh();
    }, 400);
  }, [refresh]);

  // Presence follows foreground use, independently of the stream (which may
  // remain connected while a phone is locked). Each app instance owns a lease.
  useEffect(() => {
    if (!account?.serverKey) return;
    const sessionId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    let active = AppState.currentState === "active";
    let blurred = false;
    let stopped = false;
    let sending = false;
    let pending = false;
    const pulse = async () => {
      pending = true;
      if (sending) return;
      sending = true;
      while (pending) {
        pending = false;
        const ctrl = new AbortController();
        const timeout = setTimeout(() => ctrl.abort(), 10000);
        try { await api.presence(account, sessionId, !stopped && active && !blurred, ctrl.signal); }
        catch { /* The lease expires if the device cannot reach the server. */ }
        finally { clearTimeout(timeout); }
      }
      sending = false;
    };
    void pulse();
    const timer = setInterval(() => { if (active && !blurred) void pulse(); }, 25000);
    const state = AppState.addEventListener("change", value => { active = value === "active"; void pulse(); });
    const blur = Platform.OS === "android" ? AppState.addEventListener("blur", () => { blurred = true; void pulse(); }) : null;
    const focus = Platform.OS === "android" ? AppState.addEventListener("focus", () => { blurred = false; void pulse(); }) : null;
    return () => {
      stopped = true;
      clearInterval(timer);
      state.remove(); blur?.remove(); focus?.remove();
      void pulse();
    };
  }, [account]);

  useEffect(() => {
    if (!account?.serverKey) { resume.current = null; return; }
    // A tunnel URL can change without changing the server/account. A cursor is
    // only valid for this pinned server identity and authenticated device.
    const identity = JSON.stringify([account.serverKey, account.token, account.user.id]);
    if (resume.current?.identity !== identity) resume.current = { identity };
    const connection = resume.current;
    let stopped = false;
    let ctrl: AbortController | null = null;
    // The wait before reconnecting (live-backoff.ts): it grows while connections fail or are cut short, and goes
    // back to the start only after one has lasted.
    let delay = FIRST_WAIT_MS;
    let openedAt = 0;
    let resumed = false;
    const disconnected = () => {
      setConnected(false);
      setPresenceState(current => current.identity !== identity ? current : reuseEqual(current, {
        ...current, people: Object.fromEntries(Object.entries(current.people).map(([id, person]) => [id, { ...person, online: false }])),
      }));
    };
    let presenceSnapshot: Map<string, Presence> | null = null;
    const refreshPresence = async () => {
      const updates = new Map<string, Presence>();
      presenceSnapshot = updates;
      try {
        const { people } = await api.people(account);
        learnRef.current?.(people);
        if (stopped || presenceSnapshot !== updates) return;
        const snapshot = Object.fromEntries(people.map(person => [person.id, {
          userId: person.id, online: person.online === true, lastSeenAt: person.lastSeenAt ?? null, ...(person.deepWork === true ? { deepWork: true } : {}),
        }]));
        for (const [id, value] of updates) snapshot[id] = value;
        setPresenceState(current => reuseEqual(current, { identity, people: snapshot }));
      } catch { /* Member/conversation snapshots remain available offline. */ }
      finally { if (presenceSnapshot === updates) presenceSnapshot = null; }
    };
    const run = async () => {
      while (!stopped) {
        ctrl = new AbortController();
        openedAt = 0;
        try {
          await listen(
            account,
            (e) => {
              if (stopped) return;
              if (e.event === "checkpoint") return;
              countLiveEvent(e);
              // A conversation kept in memory takes in the messages that arrive for it, so it is current when it is opened.
              followLive(account, e);
              if (e.event === "ready") {
                setConnected(true);
                setUnreachableFor("");
                openedAt = Date.now();
                refresh();
                refreshAgent();
                void refreshPresence();
                for (const fn of subs.current) fn(e);
                return;
              }
              if (e.event === "person.updated") learnRef.current?.([e.data]);
              if (e.event === "presence.updated") {
                // Your own presence carries your deep work switch: a flip on another device lands here (deep-work.ts).
                if (e.data.userId === account.user.id) learnDeepWork(e.data.deepWork === true);
                presenceSnapshot?.set(e.data.userId, e.data);
                setPresenceState(current => reuseEqual(current, { identity, people: {
                  ...(current.identity === identity ? current.people : {}), [e.data.userId]: e.data,
                } }));
              }
              for (const fn of subs.current) fn(e);
              if (e.event === "message.created" || e.event === "conversation.updated" || e.event === "conversation.read" || e.event === "messages.read") softRefresh();
            },
            ctrl.signal,
            { cursor: connection.cursor, onCursor: cursor => { if (!stopped) connection.cursor = cursor; } },
          );
          if (!stopped) disconnected();
        } catch (e) {
          if (stopped) return;
          disconnected();
          // Coming back to the app aborts the stream on purpose; that is not the server going away.
          if (isUnreachable(e) && !ctrl?.signal.aborted) setUnreachableFor(identity);
          if (isSignedOut(e)) {
            stopped = true;
            signOut();
            return;
          }
          // Session ended: stop here. This effect runs again (sessionEpoch) once the code is accepted.
          if (isSessionExpired(e)) {
            stopped = true;
            return;
          }
          // Server restarted on a new tunnel address: switch to it (this effect restarts).
          const moved = await relocate(account);
          if (moved && !stopped) {
            stopped = true;
            setAccount(moved);
            return;
          }
        }
        if (stopped) return;
        // Coming back to the app reconnects at once, once; that is a person's pace, not a retry loop.
        if (resumed) { resumed = false; openedAt = 0; await new Promise((r) => setTimeout(r, 250)); continue; }
        delay = nextWait(delay, openedAt ? Date.now() - openedAt : 0);
        openedAt = 0;
        await new Promise((r) => setTimeout(r, spread(delay)));
      }
    };
    run();
    // Phones drop long connections in the background; reconnect when the app comes back.
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") {
        resumed = true;
        ctrl?.abort();
      }
    });
    return () => {
      stopped = true;
      disconnected();
      ctrl?.abort();
      sub.remove();
    };
  }, [account, refresh, refreshAgent, softRefresh, signOut, setAccount, learnDeepWork, sessionEpoch]);

  const subscribe = useCallback((fn: (e: LiveEvent) => void) => {
    subs.current.add(fn);
    return () => void subs.current.delete(fn);
  }, []);

  const setOpen = useCallback((id: string | null) => {
    // Opening or leaving: what you have seen here stays read, whatever an older list answer says.
    const seen = id ?? open.current;
    if (seen) noteRead(readNotes, seen, latest.current?.find(c => c.id === seen)?.lastMessage?.id, Date.now());
    open.current = id;
    if (id) setConversations((list) => list && list.some(c => c.id === id && c.unread) ? list.map((c) => (c.id === id ? { ...c, unread: 0 } : c)) : list);
  }, []);

  const [changes, setChanges] = useState<RowChanges>(() => new Map());
  const change = useCallback((id: string, next: RowChange | null) => setChanges(waiting => setRowChange(waiting, id, next)), []);
  // After sign-out, never show the previous person's conversations.
  const shown = useMemo(() => account && conversations ? withRowChanges(conversations, changes) : null, [account, conversations, changes]);
  useEffect(() => { latest.current = shown; }, [shown]);
  const peek = useCallback((id: string) => latest.current?.find(c => c.id === id), []);
  const presence = useMemo(() => presenceState.identity === identity ? presenceState.people : {}, [presenceState, identity]);
  const counted = useMemo(() => {
    const u = { channels: 0, messages: 0 };
    for (const c of shown ?? []) {
      if (!c.archived && !c.muted) u[c.kind === "channel" ? "channels" : "messages"] += c.unread;
    }
    return u;
  }, [shown]);
  const agent = agentUnread.identity === identity ? agentUnread.count : 0;
  // The badges are numbers: the same numbers from a new list are the same badges.
  const unread = useMemo(() => ({ channels: counted.channels, messages: counted.messages, agent }), [counted.channels, counted.messages, agent]);

  // Messages written while the server couldn't be reached go out once it can (lib/offline-sends.ts): as soon as
  // the connection is back, when the app comes to the front, and every ten seconds while any are waiting.
  const flushWaiting = useCallback(() => {
    if (!account?.serverKey) return;
    void offlineSends().flush(scopeOf(account), m => sendWaiting(account, m));
  }, [account]);
  useEffect(() => {
    if (!account?.serverKey) return;
    const queue = offlineSends();
    const scope = scopeOf(account);
    void queue.load().then(flushWaiting);
    const unsubscribe = queue.subscribe(event => {
      if (event.kind !== "refused") return;
      // Refused for good (it is gone, or a warning needs an answer): its words go back in that conversation's box.
      const key = draftKeyFor(event.message);
      void loadDrafts().then(() => setDraft(key, backInBox(getDraft(key), event.message.text)));
      setError(`A message written while the server was unreachable wasn't sent: ${event.reason}. It's back in that conversation's message box`);
    });
    const timer = setInterval(() => { if (queue.all(scope).length && AppState.currentState === "active") flushWaiting(); }, 10000);
    const state = AppState.addEventListener("change", s => { if (s === "active") flushWaiting(); });
    return () => { unsubscribe(); clearInterval(timer); state.remove(); };
  }, [account, flushWaiting]);
  useEffect(() => { if (connected && !unreachable) flushWaiting(); }, [connected, unreachable, flushWaiting]);

  const actions = useMemo(() => ({ refresh, subscribe, setOpen, refreshAgent, peek, change }), [refresh, subscribe, setOpen, refreshAgent, peek, change]);
  const list = useMemo(() => ({ conversations: shown, error, connected, unreachable, stale: stale && shown !== null && !unreachable && !error }), [shown, error, connected, unreachable, stale]);
  const people = useMemo(() => ({ presence, connected }), [presence, connected]);
  return (
    <ActionsCtx.Provider value={actions}><ListCtx.Provider value={list}><PresenceCtx.Provider value={people}><UnreadCtx.Provider value={unread}>
      {children}
    </UnreadCtx.Provider></PresenceCtx.Provider></ListCtx.Provider></ActionsCtx.Provider>
  );
}

function useLivePart<T>(context: Context<T | null>, name: string): T {
  const value = useContext(context);
  if (!value) throw new Error(`${name} outside LiveProvider`);
  return value;
}

/** Refresh, listen and mark open. Never causes a re-render: use it where a screen reads nothing else from the connection. */
export const useLiveActions = () => useLivePart(ActionsCtx, "useLiveActions");
/** The conversation list, its error and whether the connection is up. */
export const useLiveList = () => useLivePart(ListCtx, "useLiveList");
/** Who is online or in deep work. */
export const useLivePresence = () => useLivePart(PresenceCtx, "useLivePresence");
/** The unread badges. */
export const useLiveUnread = () => useLivePart(UnreadCtx, "useLiveUnread");

