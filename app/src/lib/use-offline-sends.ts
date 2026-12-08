// The messages still waiting to go out for one conversation or thread (lib/offline-sends.ts), drawn under the
// ones the server has, and the server's copy of each one as it is sent.
import { useEffect, useMemo, useState } from "react";
import { accountId, type Account, type Post } from "./server";
import { offlineSends } from "./offline-sends";

export const scopeOf = (account: Account) => `${accountId(account)}:${account.user.id}`;

export function useWaitingPosts(account: Account, conversationId: string, threadRoot: string | null, shown: readonly Post[] | null, onSent: (post: Post) => void) {
  const queue = offlineSends();
  const scope = scopeOf(account);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    void queue.load();
    return queue.subscribe(event => {
      if (event.kind === "changed") setVersion(v => v + 1);
      else if (event.kind === "sent" && event.scope === scope && event.post.conversationId === conversationId) onSent(event.post);
    });
  }, [queue, scope, conversationId, onSent]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- version is the queue's change count
  return useMemo(() => queue.posts(scope, conversationId, threadRoot, shown ?? []), [queue, scope, conversationId, threadRoot, shown, version]);
}
