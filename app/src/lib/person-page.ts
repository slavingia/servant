// A person's page (app/person/[id].tsx): what People opens when you tap someone. These pick what it shows from what
// the app already loads: the directory and your chats.
import { reportsOf } from "./org-chart.ts";

type Node = { id: string; name: string; managerId?: string | null; owner?: boolean };

/** Who this person reports to, top first: the owner (or whoever has no manager), down to their own manager. Stops at a loop. */
export function managerChain<T extends Node>(people: readonly T[], id: string): T[] {
  const byId = new Map(people.map(p => [p.id, p]));
  const chain: T[] = [];
  const seen = new Set([id]);
  let at = byId.get(id)?.managerId;
  while (at && !seen.has(at) && byId.has(at)) {
    seen.add(at);
    const manager = byId.get(at)!;
    chain.unshift(manager);
    at = manager.managerId;
  }
  return chain;
}

/** The chart around one person: who they report to, top first, and who reports straight to them, A to Z. */
export function orgAround<T extends Node>(people: readonly T[], id: string): { above: T[]; reports: T[] } {
  return { above: managerChain(people, id), reports: reportsOf(people, id) };
}

type Chat = { id: string; updatedAt: number; archived?: boolean; author?: { id: string }; members?: { id: string }[] };

/** The chats you have with them, newest first: ones either of you added the other to, or that they started and you can open. Archived ones are left out. */
export function sharedChats<T extends Chat>(lists: { mine: readonly T[]; others: readonly T[] }, personId: string): T[] {
  return [...lists.mine, ...lists.others]
    .filter(c => !c.archived && (c.author?.id === personId || c.members?.some(m => m.id === personId)))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
