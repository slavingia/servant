import type { Projects } from "./projects-store";

// What a new agent chat is about: a project you're in (its id), or a project's app running
// beside the chat ("Prototype the app"). There is no "just the agent" choice: a project's chat
// knows its code and rules, and generic questions go to the first project on the list (on the owner's
// server, Servant itself). null is left only for someone in no project at all, and for older chats.
// The last choice sticks per person, so the Agent tab starts a chat in one tap; the new chat offers the
// change right above its message box.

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

// A choice the server no longer offers (a project you left, one whose app no longer runs) is not used.
export function offered(projects: Projects | null, choice: NewChatChoice): boolean {
  if (!projects || !choice) return false;
  const live = liveProject(choice);
  if (live) return liveProjects(projects).some(p => p.id === live);
  return projects.list.some(p => p.id === choice);
}

// What a new chat is about when nothing usable is remembered: the first project on the list, else
// (in no project at all) the agent alone.
export function defaultChoice(projects: Projects | null): NewChatChoice {
  return projects?.list[0]?.id ?? null;
}
// The remembered choice if the server still offers it, else the default.
export function resolveChoice(projects: Projects | null, choice: NewChatChoice): NewChatChoice {
  return offered(projects, choice) ? choice : defaultChoice(projects);
}

export function choiceName(projects: Projects | null, choice: NewChatChoice): string {
  if (!offered(projects, choice)) return "No project";
  const live = liveProject(choice);
  if (live) return `Prototype ${projects?.list.find(p => p.id === live)?.name ?? "the app"}`;
  return projects?.list.find(p => p.id === choice)?.name ?? "No project";
}

// The POST /v1/chats body for a choice.
export function newChatOptions(choice: NewChatChoice): { projectId?: string; mode?: "live" } {
  const live = liveProject(choice);
  if (live) return { projectId: live, mode: "live" };
  return choice ? { projectId: choice } : {};
}

// Prototyping an app is fixed when a chat is made, so switching to or from it needs a fresh chat; moving between projects (or from an older chat with none) is a PATCH on the same chat.
export function needsNewChat(current: NewChatChoice, next: NewChatChoice): boolean {
  return current !== next && (!!liveProject(current) || !!liveProject(next));
}

// The last choice is remembered so the Agent tab starts a chat in one tap. Prototyping an app is never remembered:
// each one makes a checkout and starts a development server, which should be asked for every time.
export const remembered = (choice: NewChatChoice): string => (liveProject(choice) ? "" : choice ?? "");

// The agent chat you were last in; the share sheet offers it as the place to send shared content.
export const lastChatKey = (userId: string) => `servant.lastChat.${userId}`;
