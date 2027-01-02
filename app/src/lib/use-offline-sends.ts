// The messages still waiting to go out for one chat (lib/offline-sends.ts), drawn under the ones the server has.
import { useEffect, useMemo, useState } from "react";
import { accountId, type Account, type Upload } from "./server";
import { offlineSends, type WaitingMessage } from "./offline-sends";
import { offlineFiles } from "./offline-files-disk";
import { uploadMediaMime } from "./media";

export const scopeOf = (account: Account) => `${accountId(account)}:${account.user.id}`;

/** Messages still waiting to go out for one chat; `onSent` when one of them reaches the server. */
export function useWaitingForAgent(account: Account, chatId: string, onSent: () => void): WaitingMessage[] {
  const queue = offlineSends();
  const scope = scopeOf(account);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    void queue.load();
    return queue.subscribe(event => {
      if (event.kind === "changed") setVersion(v => v + 1);
      else if (event.kind === "sent" && event.scope === scope && event.conversationId === chatId) onSent();
    });
  }, [queue, scope, chatId, onSent]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- version is the queue's change count
  return useMemo(() => queue.agent(scope, chatId), [queue, scope, chatId, version]);
}

/** Agent chats started offline that are still waiting to be made, so the chat list can show them meanwhile. */
export function useWaitingNewChats(account: Account | null): WaitingMessage[] {
  const queue = offlineSends();
  const scope = account ? scopeOf(account) : "";
  const [version, setVersion] = useState(0);
  useEffect(() => {
    void queue.load();
    return queue.subscribe(event => { if (event.kind === "changed") setVersion(v => v + 1); });
  }, [queue]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- version is the queue's change count
  return useMemo(() => (scope ? queue.newChats(scope) : []), [queue, scope, version]);
}

/**
 * Puts a message on the queue, its photos and files kept on the phone first (lib/offline-files.ts). False when
 * they can't be kept (not a phone, a document still to be sent in pieces, or no room): it then fails as before.
 */
export async function waitWithFiles(message: Omit<WaitingMessage, "createdAt" | "files">, attachments: readonly Upload[] = []): Promise<boolean> {
  if (attachments.length) {
    const files = offlineFiles();
    if (!(await files.canKeep(attachments)) || !(await files.keep(message.requestId, attachments))) return false;
  }
  offlineSends().add(attachments.length ? { ...message, files: attachments.map(a => ({
    name: a.name, mime: uploadMediaMime(a.data) ?? "application/octet-stream", size: Math.floor(a.data.length * 3 / 4),
    ...(a.width && a.height ? { width: a.width, height: a.height } : {}),
  })) } : message);
  return true;
}
