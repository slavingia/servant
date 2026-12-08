import { useEffect, useSyncExternalStore } from "react";
import { api, type Account, type Project } from "./server";
import { useSession } from "./session";
import { reuseEqual } from "./reuse-equal";
import { createFirstAnswers } from "./first-answers";
import { savedValue } from "./saved-copies";

// The projects you're in, shared by the sidebar, Home, the Agent tab's picker and the project
// page: one list, so a project made or renamed in one place shows up in the others right away.
// vibeCoder: you only build prototypes; vibe: vibe coding is set up on this server.
// vibeProject: the project Prototyping builds in, so pickers show it once; vibeLinks: where prototypes are served.
export type Projects = { list: Project[]; vibeCoder: boolean; vibe: boolean; vibeProject?: string; vibeLinks?: { primary: string; backup: string } };
type State = { who: string; loaded: Projects | null };
let state: State = { who: "", loaded: null };
const inflight = new Map<string, Promise<void>>();
const cache = new Map<string, Projects>();
let activeWho = "";
const listeners = new Set<() => void>();
const emit = (next: State) => { state = next; listeners.forEach(l => l()); };
// Tell the screens only when what they show is different.
const show = (who: string, loaded: Projects | null) => { if (state.who !== who || state.loaded !== loaded) emit({ who, loaded }); };
const whoIs = (a: Account) => `${a.serverKey ?? a.serverUrl}:${a.user.id}:${a.token}`;
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
// Home draws its list in one piece and the projects sit above the channels, so it waits for the first word on them
// (ChannelList.tsx). Three seconds without one and it goes ahead; the projects then arrive as they used to.
export const PROJECTS_WAIT_MS = 3000;
const firstAnswers = createFirstAnswers(PROJECTS_WAIT_MS, () => listeners.forEach(l => l()));
// The signed-in person's projects are kept on the device too (lib/saved-copies.ts), so after opening the app with
// no signal Home still lists them and a new agent chat can still be started in one.
const savedProjects = savedValue<Projects>("projects");
const keep = (who: string, loaded: Projects) => { if (activeWho === who) savedProjects.set(loaded); };
savedProjects.subscribe(saved => { if (saved && activeWho && !cache.has(activeWho)) show(activeWho, saved); });

export function refreshProjects(account: Account) {
  const who = whoIs(account);
  if (inflight.has(who)) return inflight.get(who)!;
  firstAnswers.asked(who);
  const request = api.projects(account)
    .then(r => {
      // Projects are read on every visit to Home and every few seconds on the Agent tab. The same projects
      // again are the same value, and nothing that shows them is drawn again.
      const loaded = reuseEqual<Projects | null>(cache.get(who) ?? null, { list: r.projects, vibeCoder: r.vibeCoder, vibe: r.vibe, vibeProject: r.vibeProject, vibeLinks: r.vibeLinks })!;
      cache.set(who, loaded);
      firstAnswers.settle(who);
      keep(who, loaded);
      if (activeWho === who) show(who, loaded);
    })
    .catch(() => { firstAnswers.settle(who); })
    .finally(() => { inflight.delete(who); });
  inflight.set(who, request);
  return request;
}
/** After making or changing a project: show it everywhere without waiting for the next load. */
export function rememberProject(project: Project, account: Account) {
  const who = whoIs(account);
  const loaded = cache.get(who);
  if (!loaded) return;
  const list = loaded.list.some(p => p.id === project.id) ? loaded.list.map(p => p.id === project.id ? project : p) : [...loaded.list, project];
  const next = { ...loaded, list };
  cache.set(who, next);
  keep(who, next);
  if (activeWho === who) emit({ who, loaded: next });
}
export function forgetProject(id: string, account: Account) {
  const who = whoIs(account);
  const loaded = cache.get(who);
  if (!loaded) return;
  const next = { ...loaded, list: loaded.list.filter(p => p.id !== id) };
  cache.set(who, next);
  keep(who, next);
  if (activeWho === who) emit({ who, loaded: next });
}
/** The signed-in account's projects, null until the first load. Fetched on mount; call refreshProjects to re-read. */
export function useProjects(): Projects | null {
  const { account } = useSession();
  const current = useSyncExternalStore(subscribe, () => state, () => state);
  useEffect(() => {
    activeWho = account ? whoIs(account) : "";
    show(activeWho, cache.get(activeWho) ?? savedProjects.get());
    if (account) void refreshProjects(account);
  }, [account]);
  return account ? (current.who === whoIs(account) ? current.loaded : cache.get(whoIs(account)) ?? savedProjects.get()) : null;
}
/** True once the first word on the signed-in account's projects is in: the list, a failure, or PROJECTS_WAIT_MS without either. */
export function useProjectsAnswered(): boolean {
  const { account } = useSession();
  const who = account ? whoIs(account) : "";
  // A saved copy is an answer: Home draws it at once and the fresh list replaces it.
  const read = () => !who || firstAnswers.has(who) || savedProjects.get() !== null;
  return useSyncExternalStore(subscribe, read, read);
}
