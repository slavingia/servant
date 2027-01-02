import type { Chat, Project } from "./server";
import { hasMention, mentionText } from "./mentions.ts";

// Who is in an agent chat and what each may do there. Everyone a chat is shared with writes in it and sees the agent
// work; its name, who can open it, archiving and deleting are the person's who started it (docs/features.md).

/** `since`: 0 when they see all of it. Someone added to only part of it (an earlier version asked) reads from there. */
export type ChatMember = { id: string; name: string; since: number; invitedAt: number };
type Who = { id: string; name: string };
type Sharing = Pick<Chat, "shared" | "projectShared" | "projectId" | "author" | "readOnly" | "canWrite" | "together" | "members">;

/** Who can open it: one of three, which the two switches the server keeps add up to. */
export type ChatAudience = "people" | "project" | "team";
export const audienceOf = (chat: Pick<Chat, "shared" | "projectShared">): ChatAudience => chat.shared === true ? "team" : chat.projectShared ? "project" : "people";

/** Whether other people are in it at all: then the agent may be told to stay out of a message. */
export const openToOthers = (chat: Pick<Sharing, "shared" | "projectShared" | "members" | "readOnly">) => audienceOf(chat) !== "people" || !!chat.members?.length || !!chat.readOnly;

/** Whether this person writes here. A server from before people could write in each other's chats says nothing: then
 *  only its starter does, and an owner in a chat shared with everyone. */
export const mayWrite = (chat: Sharing, me: { role: string }) => !chat.readOnly || (chat.canWrite ?? (me.role === "owner" && chat.shared === true));

/** Why there is no message box. */
export function whyReadOnly(chat: Sharing, me: { id: string }): string {
  const starter = chat.author?.name || "The person who started it";
  if (chat.members?.some(m => m.id === me.id && m.since > 0)) return `You can read this chat from when you were added. ${starter} can let you see all of it, and then you can write here.`;
  if (audienceOf(chat) !== "people" || chat.members?.some(m => m.id === me.id)) return `You can read this chat. ${starter} can let people write from Share.`;
  return `${starter} hasn't shared this chat. You can read it because you own the server.`;
}

/** Everyone who can be named with @ in it, without you. */
export function peopleHere(chat: Sharing, everyone: readonly Who[], project: Pick<Project, "people"> | undefined, me: string): Who[] {
  const named: Who[] = [...(chat.author ? [chat.author] : []), ...(chat.members ?? [])];
  const inProject = new Set(audienceOf(chat) === "project" ? project?.people.map(p => p.id) ?? [] : []);
  const open = everyone.filter(p => audienceOf(chat) === "team" || inProject.has(p.id));
  return [...new Map([...named, ...open].filter(p => p.id !== me).map(p => [p.id, { id: p.id, name: p.name }])).values()];
}

const names = (text: string, name: string) => hasMention(text, new Set([name.startsWith("@") ? name : mentionText(name).toLowerCase()]));
export const mentionedPeople = (text: string, people: readonly Who[]) => people.filter(p => names(text, p.name)).map(p => p.id);

/** Whether the agent answers what is in the box. It does, unless the message names only other people or the person
 *  switched it off here. Naming it always reaches it, and `chosen` (the chip pressed for this message) always wins. */
export function agentAnswers({ text, people, off, chosen }: { text: string; people: readonly Who[]; off: boolean; chosen: boolean | null }): boolean {
  if (chosen !== null) return chosen;
  if (names(text, "@agent")) return true;
  return !off && !mentionedPeople(text, people).length;
}
