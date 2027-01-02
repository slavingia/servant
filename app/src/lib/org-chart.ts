// Who reports to whom, and so who decides whose entitlement requests (docs/entitlements.md).
// Each person carries `managerId`; owners have none and sit at the top.

type Node = { id: string; name: string; managerId?: string | null; owner?: boolean };

const byName = (a: Node, b: Node) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }) || a.id.localeCompare(b.id);

/** The people who report straight to this person, A to Z. */
export function reportsOf<T extends Node>(people: readonly T[], id: string): T[] {
  return people.filter(p => p.managerId === id && p.id !== id).sort(byName);
}

/** Everyone under this person, at any depth. */
export function everyoneUnder<T extends Node>(people: readonly T[], id: string): Set<string> {
  const under = new Set<string>();
  const walk = (at: string) => { for (const r of reportsOf(people, at)) if (!under.has(r.id) && r.id !== id) { under.add(r.id); walk(r.id); } };
  walk(id);
  return under;
}

/** Who could be this person's manager: anyone but themselves and the people under them (that would make a loop). */
export function managerChoices<T extends Node>(people: readonly T[], id: string): T[] {
  const under = everyoneUnder(people, id);
  return people.filter(p => p.id !== id && !under.has(p.id)).sort(byName);
}

/** May the viewer change this person's manager? An owner for anyone but owners; otherwise only their current manager. */
export function canChangeManager(person: Node, viewer: { id: string; owner: boolean }): boolean {
  if (person.owner) return false;
  return viewer.owner || (!!person.managerId && person.managerId === viewer.id && person.id !== viewer.id);
}
