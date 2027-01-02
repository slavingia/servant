import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { api, type Account, type Chat } from "./server";
import { useSession } from "./session";
import { reuseEqual } from "./reuse-equal";
import { savedValue } from "./saved-copies";

// Your agent chats and the ones other people let you read, once for everything that lists them: the sidebar, the
// Chats page and the phone's list. Each used to be able to ask for itself; together they ask once.
export type ChatLists = { mine: Chat[]; others: Chat[] };
const POLL_MS = 5000;

// The list from last time, kept on the device (lib/saved-copies.ts), so the app opens with it, even offline.
export const savedChats = savedValue<ChatLists>("agent-list");
type State = { who: string; lists: ChatLists | null };
let state: State = { who: "", lists: null };
const listeners = new Set<() => void>(), inflight = new Map<string, Promise<ChatLists>>();
const whoIs = (a: Account) => `${a.serverKey ?? a.serverUrl}:${a.user.id}:${a.token}`;
const subscribe = (l: () => void) => { listeners.add(l); const saved = savedChats.subscribe(l); return () => { listeners.delete(l); saved(); }; };

/** Asks the server. Two asks at once are one request, and a list that says the same as before is the same value. */
export function loadChats(account: Account, setAccount?: (a: Account) => void): Promise<ChatLists> {
  const who = whoIs(account), asking = inflight.get(who);
  if (asking) return asking;
  const request = api.orgChats(account, setAccount).then(fresh => {
    const lists = reuseEqual(state.who === who ? state.lists : null, fresh)!;
    if (state.who !== who || state.lists !== lists) { state = { who, lists }; savedChats.set(lists); listeners.forEach(l => l()); }
    return lists;
  }).finally(() => { inflight.delete(who); });
  inflight.set(who, request);
  return request;
}

/** The lists as they are known now, read again every five seconds while something shows them. Null until the first. */
export function useChatLists(): ChatLists | null {
  const { account, setAccount } = useSession();
  useEffect(() => {
    if (!account) return;
    // A failure keeps the list there is: the bar at the top says when the server can't be reached.
    const look = () => { if (AppState.currentState !== "background") void loadChats(account, setAccount).catch(() => {}); };
    look();
    const timer = setInterval(look, POLL_MS), back = AppState.addEventListener("change", s => { if (s === "active") look(); });
    return () => { clearInterval(timer); back.remove(); };
  }, [account, setAccount]);
  const who = account ? whoIs(account) : "";
  const read = () => (who && state.who === who ? state.lists : who ? savedChats.get() : null);
  return useSyncExternalStore(subscribe, read, read);
}
