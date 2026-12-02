import { router } from "expo-router";
import { setDraft } from "./drafts";
import { accountId, api, type Account } from "./server";

// "Change with Agent": the log is read in the app and changed by telling the agent. This opens a new private agent
// chat with the first words already written ("About EA-42 … in the log: "), so the person only says what should
// change. Nothing is sent until they send it.
export async function changeWithAgent(account: Account, draft: string, projectId?: string | null) {
  const chat = await api.newChat(account, projectId ? { projectId } : {});
  // The same key the chat's composer reads its unsent words from (Messaging.tsx).
  setDraft(`account:${accountId(account)}:${account.user.id}:chat:${chat.id}`, draft);
  router.push({ pathname: "/chat/[id]", params: { id: chat.id, title: chat.title, compose: "1" } });
}
