// A new agent chat opens the moment it's asked for. The phone names it (cht_…), shows the empty chat
// with its message box at once, and the server makes it behind that (POST /v1/chats with the id).
// Anything the screen asks of the server (messages, turns, sending, files) waits for that first.
import { randomUUID } from "expo-crypto";
import { router } from "expo-router";
import { accountId, api, sendMessage, ServerError, type Account, type Chat, type Upload } from "./server";
import type { WaitingMessage } from "./offline-sends";
import { keepChat } from "./chat-cache";
import { setDraft } from "./drafts";
import { offlineFiles } from "./offline-files-disk";

/** `people` are added as the chat is made, before its first message: the agent never answers it as a private chat. */
export type NewChatOptions = { projectId?: string | null; mode?: "vibe" | "live"; people?: string[] };
type Making = { options: NewChatOptions; promise: Promise<Chat> | null };
const making = new Map<string, Making>();
const key = (account: Account, id: string) => `${accountId(account)}:${account.token}:${id}`;

/** A fresh id the server accepts (server.mjs: /^cht_[A-Za-z0-9_-]{8,40}$/). */
export const newChatId = (uuid: () => string = randomUUID) => `cht_${uuid().replace(/-/g, "")}`;

function run(account: Account, id: string, entry: Making): Promise<Chat> {
  if (!entry.promise) {
    entry.promise = makeChat(account, id, entry.options);
    // Made: nothing waits any more. Failed: the next wait asks again with the same id.
    entry.promise.then(() => making.delete(key(account, id)), () => { entry.promise = null; });
  }
  return entry.promise;
}

// "Already exists" for the id this phone made means an earlier try got there and only its answer was lost.
const makeChat = (account: Account, id: string, { people, ...options }: NewChatOptions) => api.newChat(account, { ...options, id })
  .catch(e => { if (e instanceof ServerError && e.status === 409) return api.chat(account, id); throw e; })
  .then(chat => people?.length ? api.addChatMembers(account, id, people) : chat);

/** What a chat was started with, for a message that has to wait for the server (lib/offline-sends.ts). */
export const chatStartedWith = (account: Account, id: string) => making.get(key(account, id))?.options;

/**
 * Sends a message to the agent that waited while the server couldn't be reached: makes its chat first if it
 * was started then too, and lets go once the server has taken the message (the reply is the chat's to show).
 */
export async function sendWaitingToAgent(account: Account, message: WaitingMessage): Promise<null> {
  const id = message.conversationId;
  const entry = making.get(key(account, id));
  if (entry) await run(account, id, entry);
  else if (message.agent?.newChat) await makeChat(account, id, message.agent.newChat);
  const files = message.files?.length ? await offlineFiles().get(message.requestId) : [];
  if (!files) throw new Error("Its photos and files were no longer on this phone");
  const controller = new AbortController();
  let taken = false;
  try {
    await sendMessage(account, id, message.text, e => {
      if (e.type === "sent" || (e.type === "turn" && (e.turn.accepted || e.turn.status === "queued"))) { taken = true; controller.abort(); }
    }, controller.signal, undefined, files, message.requestId, message.agent?.forward?.id);
  } catch (e) {
    if (!taken) throw e;
  }
  if (!taken) throw new Error("The server didn't take it");
  return null;
}

// What someone wrote on the New chat page, with its files, until the chat it starts takes it. Kept here and not in the
// address: an address can't hold a file, and words in one would stay in the browser's history.
export type FirstMessage = { text: string; files: Upload[] };
const first = new Map<string, FirstMessage>();
/** The message this chat was started with, once: the chat sends it as it opens. */
export function takeFirstMessage(id: string): FirstMessage | undefined {
  const message = first.get(id);
  first.delete(id);
  return message;
}

/** Starts a new chat and opens it straight away. `message` is sent as soon as it is open; a `draft` waits in its box.
    `replace` puts it in the place of the page it was written on. */
export function openNewChat(account: Account, options: NewChatOptions = {}, extra: Record<string, string> = {}, draft = "", message?: FirstMessage, replace = false): string {
  const id = newChatId();
  if (message) first.set(id, message);
  // A message written for them (App preview's asks) waits in the box, ready to read, change and send.
  // Same key the chat's message box reads (components/Messaging.tsx Composer).
  if (draft) setDraft(`account:${accountId(account)}:${account.user.id}:chat:${id}`, draft);
  const entry: Making = { options, promise: null };
  making.set(key(account, id), entry);
  const at = Date.now();
  const info: Chat = { id, title: "New chat", createdAt: at, updatedAt: at, ...(options.projectId ? { projectId: options.projectId } : {}), ...(options.mode ? { mode: options.mode } : {}) };
  keepChat(account, id, { info, messages: [], turns: [] });
  void run(account, id, entry).catch(() => {});
  (replace ? router.replace : router.push)({ pathname: "/chat/[id]", params: { id, title: "New chat", mine: "1", compose: "1", ...extra } });
  return id;
}

/** Waits until this chat exists on the server (at once for any chat not being made). Retries a failed start. */
export function chatMade(account: Account, id: string): Promise<Chat | null> {
  const entry = making.get(key(account, id));
  return entry ? run(account, id, entry) : Promise.resolve(null);
}

/** Whether this chat is still being made, for things that shouldn't ask the server yet. */
export const chatBeingMade = (account: Account, id: string) => making.has(key(account, id));
