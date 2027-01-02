import type { Person, Project, ProjectLevel, ProjectPerson } from "./server";

// What a project's chats share: its instructions, files and people (components/ProjectDetails.tsx).

/** The server keeps up to this many characters (MAX_NOTES in server/projects.mjs). */
export const INSTRUCTIONS_MAX = 8000;
/** Files go up in one request; the server takes up to this much (MAX_PROJECT_FILE in server/projects.mjs). */
export const PROJECT_FILE_MAX = 20 * 1024 * 1024;

/** What each level means to the person who has it, in the order they grow. */
export const ACCESS_LEVELS: Record<ProjectLevel, { label: string; detail: string }> = {
  read: { label: "Can read", detail: "Opens the project and chats in it. The agent won't push code for them" },
  write: { label: "Can write", detail: "Also changes its instructions and files. The agent pushes code for them, and won't merge" },
  merge: { label: "Can merge", detail: "The agent also merges for them" },
};
export const accessWords = (person: ProjectPerson) => person.owner ? "Owner" : ACCESS_LEVELS[person.level].label;

/** People on the server with these letters in their name who aren't in the project yet. Nothing until something is typed. */
export function peopleToAdd(people: readonly Person[], project: Pick<Project, "people">, search: string, limit = 6): Person[] {
  const words = search.trim().toLowerCase();
  if (!words) return [];
  const here = new Set(project.people.map(p => p.id));
  return people.filter(p => !p.agent && !here.has(p.id) && p.name.toLowerCase().includes(words)).slice(0, limit);
}

/** Did someone else save while this person was writing? `from` is what was there when they started. */
export const instructionsChanged = (from: string, now: string) => from.trim() !== now.trim();

/** "2 files, 3 people", under the button that opens these on a phone. */
export function detailsSummary(project: Pick<Project, "files" | "people" | "everyone">, serverName: string): string {
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return [...(project.files.length ? [count(project.files.length, "file", "files")] : []),
    project.everyone ? `everyone on ${serverName}` : count(project.people.length, "person", "people")].join(", ");
}
