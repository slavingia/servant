import { useSyncExternalStore } from "react";
import { getItem, setItem } from "./storage";

// Whether this person has the wide layout's sidebar put away, remembered on this device.
const KEY = "servant.sidebarHidden";
let hidden = false;
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export function hideSidebar(next: boolean) {
  hidden = next;
  loaded = true; // what was saved before no longer counts, even if it is still on its way
  emit();
  void setItem(KEY, next ? "1" : "").catch(() => {});
}

function subscribe(l: () => void) {
  listeners.add(l);
  if (!loaded) void getItem(KEY).then(v => { if (!loaded) { loaded = true; if (v) { hidden = true; emit(); } } }).catch(() => {});
  return () => { listeners.delete(l); };
}

export function useSidebarHidden(): boolean {
  return useSyncExternalStore(subscribe, () => hidden, () => hidden);
}
