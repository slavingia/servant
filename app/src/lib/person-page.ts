// A person's page (app/person/[id].tsx): what People opens when you tap someone. These pick what it shows from what
// the app already loads: the directory and your conversations.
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

type Chat = { id: string; kind: "channel" | "dm"; title: string; archived?: boolean; agentDm?: boolean; members?: { id: string }[]; updatedAt: number };

/**
 * The conversations you share with them: your direct message first, then group messages and channels with them in it,
 * most recent first. Your own agent chat and archived ones are left out. A channel too big to list its members
 * (the server sends members for 50 or fewer) can't be checked, so it isn't claimed.
 */
export function sharedChats<T extends Chat>(chats: readonly T[], personId: string, meId: string): T[] {
  if (personId === meId) return [];
  const withThem = chats.filter(c => !c.archived && !c.agentDm && c.members?.some(m => m.id === personId));
  const direct = (c: T) => c.kind === "dm" && c.members?.length === 2;
  return [...withThem].sort((a, b) => Number(direct(b)) - Number(direct(a)) || b.updatedAt - a.updatedAt);
}
