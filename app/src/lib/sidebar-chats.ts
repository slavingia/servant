import type { Chat } from "./server";
import type { WaitingMessage } from "./offline-sends";
import { activeAgentTurn } from "./agent-turns.ts";

// The chats the wide layout's sidebar lists: your own and the ones you were added to, newest first. Chats shared with
// everyone are not in it, or a busy team's would bury yours: they are on the Chats page (app/chats.tsx).
export const SIDEBAR_CHATS = 20;

/** `open` is the chat on screen: it keeps its row however old it is, so the sidebar always says where you are. */
export function sidebarChats(mine: readonly Chat[], others: readonly Chat[], open?: string, limit = SIDEBAR_CHATS): { shown: Chat[]; more: boolean } {
  const all = [...mine.filter(chat => !chat.archived), ...others.filter(chat => chat.invited)].sort((a, b) => b.updatedAt - a.updatedAt);
  const shown = all.slice(0, limit), current = open ? all.find(chat => chat.id === open) : undefined;
  if (current && !shown.includes(current)) shown.push(current);
  return { shown, more: all.length > shown.length || others.some(chat => !chat.invited) || mine.some(chat => chat.archived) };
}

/** The one thing a chat's row says beside its name. What needs you comes before what is only new. */
export type ChatMark = "running" | "failed" | "unread" | null;
export function chatMark(chat: Chat): ChatMark {
  if (activeAgentTurn(chat.latestTurn)) return "running";
  if (chat.latestTurn?.status === "failed") return "failed";
  return chat.unread ? "unread" : null;
}
/** The mark in words, for a screen reader. */
export const markWords: Record<Exclude<ChatMark, null>, string> = { running: "the agent is working", failed: "the agent didn't finish", unread: "unread" };

/** A chat's name on one line: names are the agent's or a person's, and code marks are noise in a list. */
export const chatTitle = (chat: Pick<Chat, "title">) => chat.title.replace(/`/g, "");

/** A project's chats, newest first: yours, and other people's that were shared with it, with everyone or with you. An
    owner can open every chat on the server; a private one is not the project's, so it is not listed here. */
export const projectChats = (mine: readonly Chat[], others: readonly Chat[], projectId: string) =>
  [...mine.filter(chat => !chat.archived), ...others.filter(chat => chat.invited || chat.shared || chat.projectShared)]
    .filter(chat => chat.projectId === projectId).sort((a, b) => b.updatedAt - a.updatedAt);

/** The line under a chat's name: who said the last thing, and what; or that the agent stopped short. */
export function chatLine(chat: Chat): string {
  if (chatMark(chat) === "failed") return "The agent didn't finish";
  const last = chat.lastMessage;
  if (!last) return "";
  const said = last.text || (last.attachments ? `${last.attachments} attachment${last.attachments === 1 ? "" : "s"}` : "");
  return said && `${last.role === "user" ? last.by?.name ?? (chat.readOnly && !last.mine ? chat.author?.name ?? "Someone" : "You") : "Agent"}: ${said}`;
}

/** Chats started while the server couldn't be reached, newest first: listed until they're made and the list has them. */
export const waitingChats = (waiting: readonly WaitingMessage[], chats: readonly Chat[], projects: readonly { id: string; name: string }[]): Chat[] =>
  waiting.filter(m => !chats.some(chat => chat.id === m.conversationId)).reverse().map(m => {
    const projectId = m.agent?.newChat?.projectId ?? undefined, name = projects.find(p => p.id === projectId)?.name ?? m.agent?.projectName;
    return { id: m.conversationId, title: m.text.split("\n")[0].slice(0, 60) || "New chat", createdAt: m.createdAt, updatedAt: m.createdAt,
      ...(projectId ? { projectId, ...(name ? { project: { id: projectId, name } } : {}) } : {}), ...(m.agent?.newChat?.mode ? { mode: m.agent.newChat.mode } : {}) };
  });
