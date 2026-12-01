import type { Conversation } from "./server";

/** How many names a group chat shows in the sidebar before the rest become "+N". */
export const SHOWN_NAMES = 2;

/**
 * A group chat's name for a compact list: the first two people, then "+N" for everyone else,
 * so a chat with a crowd in it stays one short line. Channels, one-to-one chats and small groups keep their full title.
 */
export function shortChatName(c: Pick<Conversation, "kind" | "title" | "members" | "agentDm">, me: string | undefined): string {
  if (c.kind !== "dm" || c.agentDm || !c.members) return c.title;
  const others = c.members.filter(p => p.id !== me).map(p => p.name);
  if (others.length <= SHOWN_NAMES + 1) return c.title;
  return `${others.slice(0, SHOWN_NAMES).join(", ")} +${others.length - SHOWN_NAMES}`;
}
