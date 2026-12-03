import type { Projects } from "./projects-store";

// What a new agent chat is about: a project you're in (its id), prototyping (a prototype with a
// preview link), or prototyping a project's app. There is no "just the agent" choice: a project's chat
// knows its code and rules, and generic questions go to the first project on the list (on the owner's
// server, Servant itself). null is left only for someone in no project at all, and for older chats.
// The last choice sticks per person, so the Agent tab starts a chat in one tap; the new chat offers the
// change right above its message box.
export const VIBE_CHOICE = "vibe";

export type NewChatChoice = string | null;

// "Prototype the app" in a project that says how to run its app (docs/live-prototyping.md): the app runs beside the
// chat from a checkout of the chat's own. The choice carries its project: "live:<project id>".
const LIVE = "live:";
export const liveChoice = (projectId: string) => `${LIVE}${projectId}`;
export const liveProject = (choice: NewChatChoice): string | null => (choice?.startsWith(LIVE) ? choice.slice(LIVE.length) : null);
/** The projects whose app this person can prototype: it is set up, and they can write there. */
export function liveProjects(projects: Projects | null): Projects["list"] {
  return (projects?.list ?? []).filter(p => p.live === true && p.canWrite);
}

// The storage key for a person's remembered choice ("" means none: the default).
export const choiceKey = (userId: string) => `servant.project.${userId}`;

// Prototyping and the project it builds in are one thing: when prototyping is on, pickers list
// Prototyping and leave that project out, and an old remembered pick of the project means Prototyping.
const isVibeProject = (projects: Projects | null, choice: NewChatChoice) =>
  !!choice && projects?.vibe !== false && !!projects?.vibeProject && choice === projects.vibeProject;
export function pickable(projects: Projects | null): Projects["list"] {
  return (projects?.list ?? []).filter(p => !isVibeProject(projects, p.id));
}
export function canonical(projects: Projects | null, choice: NewChatChoice): NewChatChoice {
  return isVibeProject(projects, choice) ? VIBE_CHOICE : choice;
}

// A choice the server no longer offers (prototyping off, a project you left) is not used.
export function offered(projects: Projects | null, choice: NewChatChoice): boolean {
  if (!projects || !choice) return false;
  choice = canonical(projects, choice);
  const live = liveProject(choice);
  if (live) return liveProjects(projects).some(p => p.id === live);
  return choice === VIBE_CHOICE ? projects.vibe !== false : projects.list.some(p => p.id === choice);
}

// What a new chat is about when nothing usable is remembered: the first project on the list, else
// prototyping, else (in no project at all) the agent alone.
export function defaultChoice(projects: Projects | null): NewChatChoice {
  const first = pickable(projects)[0];
  return first ? first.id : projects && projects.vibe !== false && projects.vibeProject ? VIBE_CHOICE : null;
}
// The remembered choice if the server still offers it, else the default.
export function resolveChoice(projects: Projects | null, choice: NewChatChoice): NewChatChoice {
  return offered(projects, choice) ? canonical(projects, choice) : defaultChoice(projects);
}

export function choiceName(projects: Projects | null, choice: NewChatChoice): string {
  if (!offered(projects, choice)) return "No project";
  choice = canonical(projects, choice);
  const live = liveProject(choice);
  if (live) return `Prototype ${projects?.list.find(p => p.id === live)?.name ?? "the app"}`;
  return choice === VIBE_CHOICE ? "Prototyping" : projects?.list.find(p => p.id === choice)?.name ?? "No project";
}

// The POST /v1/chats body for a choice. Business owners always build prototypes, whatever they send.
export function newChatOptions(choice: NewChatChoice): { projectId?: string; mode?: "vibe" | "live" } {
  const live = liveProject(choice);
  if (live) return { projectId: live, mode: "live" };
  return choice === VIBE_CHOICE ? { mode: "vibe" } : choice ? { projectId: choice } : {};
}

// Prototyping, and prototyping an app, are fixed when a chat is made, so switching to or from either needs a
// fresh chat; moving between projects (or from an older chat with none) is a PATCH on the same chat.
const fixed = (choice: NewChatChoice) => choice === VIBE_CHOICE || !!liveProject(choice);
export function needsNewChat(current: NewChatChoice, next: NewChatChoice): boolean {
  return current !== next && (fixed(current) || fixed(next));
}

// The last choice is remembered so the Agent tab starts a chat in one tap. Prototyping an app is never remembered:
// each one makes a checkout and starts a development server, which should be asked for every time.
export const remembered = (choice: NewChatChoice): string => (liveProject(choice) ? "" : choice ?? "");

// The agent chat you were last in; the share sheet offers it as the place to send shared content.
export const lastChatKey = (userId: string) => `servant.lastChat.${userId}`;
