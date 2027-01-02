import type { Chat } from "./server";
import { DESTINATIONS } from "./destinations.ts";
import { chatTitle } from "./sidebar-chats.ts";

export type Shortcut = { id: string; title: string; detail: string; icon: string; path: string; keywords: string; owner?: boolean };

// A place from the one list (destinations.ts), under the name it has everywhere.
const place = (id: string): Shortcut => {
  const found = DESTINATIONS.find(item => item.id === id)!;
  return { id: found.id, title: found.label, detail: found.detail, icon: found.icon, path: found.path, keywords: found.keywords, ...(found.owner ? { owner: true } : {}) };
};
// Search shows the first three before anything is typed, so the everyday ones lead.
const LEADING = ["agent", "members"];

// In the order they are offered: what to start, then every place, then settings. Every place is found by its name.
const shortcuts: Shortcut[] = [
  place("agent"),
  place("members"),
  ...DESTINATIONS.filter(item => !LEADING.includes(item.id)).map(item => place(item.id)),
  { id: "notifications", title: "Notifications", detail: "Manage alerts and message previews", icon: "warning", path: "/notifications", keywords: "settings preferences pause alerts" },
  { id: "you", title: "Your settings", detail: "Your profile, and everything you can set", icon: "user", path: "/you", keywords: "you profile settings account" },
];

export function matchesQuery(query: string, ...values: (string | null | undefined)[]) {
  const terms = query.normalize("NFKC").trim().toLowerCase().replace(/^[#@]/, "").split(/\s+/).filter(Boolean);
  const text = values.filter(Boolean).join(" ").normalize("NFKC").toLowerCase();
  return terms.every(term => text.includes(term));
}

export function omnibarShortcuts(query: string, owner: boolean) {
  return shortcuts.filter(item => (!item.owner || owner) && matchesQuery(query, item.title, item.detail, item.keywords));
}

type Lists = { mine: Chat[]; others: Chat[] };
const SHOWN = { recent: 6, found: 8 };
/**
 * The chats search lists, newest first: with nothing typed your latest ones, otherwise every chat you can open whose
 * name or person matches, with archived ones last. `detail` says what its name does not: whose it is, or that it is archived.
 */
export function foundChats(lists: Lists, query: string): { chat: Chat; title: string; detail: string }[] {
  const newest = (a: Chat, b: Chat) => Number(!!a.archived) - Number(!!b.archived) || b.updatedAt - a.updatedAt;
  if (!query.trim()) return lists.mine.filter(c => !c.archived).sort(newest).slice(0, SHOWN.recent).map(chat => ({ chat, title: chatTitle(chat), detail: "" }));
  return [...lists.mine, ...lists.others].filter(c => matchesQuery(query, chatTitle(c), c.author?.name)).sort(newest).slice(0, SHOWN.found)
    .map(chat => ({ chat, title: chatTitle(chat), detail: chat.archived ? "Archived" : chat.author ? `Started by ${chat.author.name}` : "" }));
}
