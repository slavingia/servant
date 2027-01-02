type InboxItem = { unread?: number; archived?: boolean };

/** Unread agent replies across your chats. A failed or odd answer throws: it must never be mistaken for nothing unread. */
export async function loadIconBadge(chats: () => Promise<InboxItem[]>) {
  const inbox = await chats();
  if (!Array.isArray(inbox)) throw new Error('Incomplete unread snapshot');
  let total = 0;
  for (const item of inbox) {
    if (item.archived) continue;
    // Older servers leave the count out; zero does not prove that every alert has been read.
    const count = item.unread ?? 0;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) throw new Error('Invalid unread count');
    total += count;
  }
  return total;
}

// Expo's Android zero setter cancels every presented notification, including
// unread agent replies whose counts older servers cannot report. Android dots
// follow cards selectively dismissed by the existing conversation/read cleanup.
// Keep automatic badge repair from using that mass-dismissal API.
export function createIconBadgeWriter(platform: string, setBadge: (count: number) => Promise<unknown>) {
  return async (count: number) => {
    if (platform === 'android' && count === 0) return;
    return setBadge(count);
  };
}

// A push can change the OS badge without changing React's unread totals. Always
// offer a fresh count on resume/receipt, including an unchanged zero; the writer
// applies platform safeguards. Serialize writes and invalidate older loads when
// another refresh or server count arrives.
export function createIconBadgeSync({ load, setBadge, active }: {
  load: (signal: AbortSignal) => Promise<number>;
  setBadge: (count: number) => Promise<unknown>;
  active: () => boolean;
}) {
  let disposed = false;
  let revision = 0;
  let queued = false;
  let supplied: number | undefined;
  let running: Promise<void> | null = null;
  const scope = new AbortController();
  const refresh = (count?: number): Promise<void> => {
    if (disposed || !active()) return Promise.resolve();
    revision++;
    queued = true;
    supplied = count;
    if (running) return running;
    running = Promise.resolve().then(async () => {
      while (queued && !disposed && active()) {
        queued = false;
        const version = revision;
        const count = supplied;
        try {
          const badge = count ?? await load(scope.signal);
          if (disposed || !active() || version !== revision) continue;
          if (Number.isSafeInteger(badge) && badge >= 0) await setBadge(badge);
        } catch { /* Preserve the badge offline; retry on resume/reconnect. */ }
      }
    }).finally(() => {
      running = null;
      if (queued && !disposed && active()) return refresh(supplied);
    });
    return running;
  };
  return { refresh, dispose: () => { disposed = true; revision++; scope.abort(); } };
}
