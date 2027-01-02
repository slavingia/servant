// One live connection to the server for the whole app: who is online, whether the server can be reached, and your
// chats looked at every few seconds for the widget and to have the next one ready.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type Context, type ReactNode } from "react";
import { AppState, Platform } from "react-native";
import { api, listen, relocate, type Chat, type Presence } from "./server";
import { useSession } from "./session";
import { useSessionExpiry } from "./session-expiry";
import { isSessionExpired, isSignedOut } from "./session-expiry-rules";
import { usePhotos } from "./photos";
import { reuseEqual } from "./reuse-equal";
import { warmChats } from "./chat-cache";
import { isUnreachable } from "./unreachable";
import { FIRST_WAIT_MS, nextWait, spread } from "./live-backoff";
import { clearGlance, syncGlance } from "./glance";
import { draftKeyFor, offlineSends } from "./offline-sends";
import { sendWaitingToAgent } from "./new-chat";
import { getDraft, loadDrafts, setDraft } from "./drafts";
import { backInBox } from "./send-queue";
import { scopeOf } from "./use-offline-sends";

// What a screen can ask the connection to do. It never changes while you stay signed in, so a screen that only asks
// is not re-rendered when someone's presence changes.
type LiveActions = {
  /** Look at your chats again (after reading one, or with a fresh list), which also keeps the home screen widget and Lock Screen Live Activities current (lib/glance.ios.ts). */
  refreshAgent: (chats?: Chat[]) => void;
};
type LiveConnection = { connected: boolean; unreachable: boolean };
type LivePresence = { presence: Record<string, Presence>; connected: boolean };

// One context per kind of change: each screen re-renders only for what it reads.
const ActionsCtx = createContext<LiveActions | null>(null);
const ConnectionCtx = createContext<LiveConnection | null>(null);
const PresenceCtx = createContext<LivePresence | null>(null);

export function LiveProvider({ children }: { children: ReactNode }) {
  const { account, setAccount, signOut } = useSession();
  const { epoch: sessionEpoch } = useSessionExpiry();
  const learnPhotosNow = usePhotos()?.learn;
  const learnRef = useRef(learnPhotosNow);
  useEffect(() => { learnRef.current = learnPhotosNow; }, [learnPhotosNow]);
  const [connected, setConnected] = useState(false);
  // The server could not be reached at all (components/OfflineBanner.tsx).
  // Kept per account, so switching servers never carries it over.
  const [unreachableFor, setUnreachableFor] = useState("");
  const identity = account ? JSON.stringify([account.serverKey, account.token, account.user.id]) : "";
  const unreachable = !!identity && unreachableFor === identity;
  const [presenceState, setPresenceState] = useState<{ identity: string; people: Record<string, Presence> }>({ identity: "", people: {} });
  const resume = useRef<{ identity: string; cursor?: string } | null>(null);

  // Agent replies have no live event: your chats are looked at on a timer.
  const agentVersion = useRef(0);
  const refreshAgent = useCallback((chats?: Chat[]) => {
    if (!account?.serverKey) return;
    const version = ++agentVersion.current;
    if (chats) { void syncGlance(account, chats); return; }
    api.chats(account, setAccount)
      .then(list => {
        if (version !== agentVersion.current || !Array.isArray(list)) return;
        setUnreachableFor("");
        void syncGlance(account, list);
        // The chats most likely to be opened next are loaded quietly, so opening one shows it at once.
        warmChats(account, list);
      })
      .catch(e => {
        if (version !== agentVersion.current) return;
        if (isSignedOut(e)) return void signOut();
        // A failed look changes nothing on screen; it only says so when nothing answers at all.
        if (isUnreachable(e)) setUnreachableFor(identity);
      });
  }, [account, identity, setAccount, signOut]);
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
          userId: person.id, online: person.online === true, lastSeenAt: person.lastSeenAt ?? null,
        }]));
        for (const [id, value] of updates) snapshot[id] = value;
        setPresenceState(current => reuseEqual(current, { identity, people: snapshot }));
      } catch { /* What was last known stays. */ }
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
              if (e.event === "ready") {
                setConnected(true);
                setUnreachableFor("");
                openedAt = Date.now();
                refreshAgent();
                void refreshPresence();
                return;
              }
              if (e.event === "person.updated") learnRef.current?.([e.data]);
              if (e.event === "presence.updated") {
                presenceSnapshot?.set(e.data.userId, e.data);
                setPresenceState(current => reuseEqual(current, { identity, people: {
                  ...(current.identity === identity ? current.people : {}), [e.data.userId]: e.data,
                } }));
              }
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
  }, [account, refreshAgent, signOut, setAccount, sessionEpoch]);

  // Messages written while the server couldn't be reached go out once it can (lib/offline-sends.ts): as soon as
  // the connection is back, when the app comes to the front, and every ten seconds while any are waiting.
  const flushWaiting = useCallback(() => {
    if (!account?.serverKey) return;
    void offlineSends().flush(scopeOf(account), m => sendWaitingToAgent(account, m));
  }, [account]);
  useEffect(() => {
    if (!account?.serverKey) return;
    const queue = offlineSends();
    const scope = scopeOf(account);
    void queue.load().then(flushWaiting);
    const unsubscribe = queue.subscribe(event => {
      if (event.kind !== "refused") return;
      // Refused for good (it is gone, or a warning needs an answer): its words go back in that chat's box.
      const key = draftKeyFor(event.message);
      void loadDrafts().then(() => setDraft(key, backInBox(getDraft(key), event.message.text)));
    });
    const timer = setInterval(() => { if (queue.all(scope).length && AppState.currentState === "active") flushWaiting(); }, 10000);
    const state = AppState.addEventListener("change", s => { if (s === "active") flushWaiting(); });
    return () => { unsubscribe(); clearInterval(timer); state.remove(); };
  }, [account, flushWaiting]);
  useEffect(() => { if (connected && !unreachable) flushWaiting(); }, [connected, unreachable, flushWaiting]);

  const presence = useMemo(() => presenceState.identity === identity ? presenceState.people : {}, [presenceState, identity]);
  const actions = useMemo(() => ({ refreshAgent }), [refreshAgent]);
  const connection = useMemo(() => ({ connected, unreachable }), [connected, unreachable]);
  const people = useMemo(() => ({ presence, connected }), [presence, connected]);
  return (
    <ActionsCtx.Provider value={actions}><ConnectionCtx.Provider value={connection}><PresenceCtx.Provider value={people}>
      {children}
    </PresenceCtx.Provider></ConnectionCtx.Provider></ActionsCtx.Provider>
  );
}

function useLivePart<T>(context: Context<T | null>, name: string): T {
  const value = useContext(context);
  if (!value) throw new Error(`${name} outside LiveProvider`);
  return value;
}

/** Ask for a fresh look at your chats. Never causes a re-render: use it where a screen reads nothing else from the connection. */
export const useLiveActions = () => useLivePart(ActionsCtx, "useLiveActions");
/** Whether the live connection is up, and whether the server can be reached at all. */
export const useLiveConnection = () => useLivePart(ConnectionCtx, "useLiveConnection");
/** Who is online. */
export const useLivePresence = () => useLivePart(PresenceCtx, "useLivePresence");
