// How often one device may open the live connection (/v1/events).
//
// An app opens it once and keeps it. When the connection keeps being cut (a tunnel dropping, a server that is too
// busy), every open app reconnects, and each reconnect is followed by a round of refetching. Enough devices doing
// that at once keep the server too busy to hold a connection, which cuts them again: a loop that feeds itself.
// So a device that has opened the connection too many times in a minute is refused before any work is done for
// it, and told when to come back. Apps wait longer after each refusal, which lets the server catch up.
//
// Every tab of a browser is the same device, and a reload opens the connection again, so the count is for each open
// page (the app names it at random), with a higher one for the device as a whole.
export const LIVE_OPENS_PER_MINUTE = 6;
export const LIVE_OPENS_PER_DEVICE = 30;
const WINDOW_MS = 60_000;

/**
 * take(deviceId, page) answers { ok: true } and counts the open, or { ok: false, retryAfter } (whole seconds until the
 * oldest counted open leaves the window). Memory only; a restart forgets it, which is the generous direction.
 */
export function createLiveOpens({ perMinute = LIVE_OPENS_PER_MINUTE, perDevice = LIVE_OPENS_PER_DEVICE, clock = Date.now } = {}) {
  const opens = new Map();
  let swept = clock();
  const recent = (list, at) => list.filter(time => at - time < WINDOW_MS);
  return {
    take(deviceId, page) {
      const at = clock();
      // Forget devices that have been quiet, so the map stays the size of what is active.
      if (at - swept >= WINDOW_MS) { swept = at; for (const [id, list] of opens) if (!recent(list, at).length) opens.delete(id); }
      const device = String(deviceId || ""), name = /^[a-z0-9]{1,32}$/i.test(page || "") ? page : "";
      const counted = [[`${device} ${name}`, perMinute], [device, perDevice]].map(([key, most]) => ({ key, most, list: recent(opens.get(key) || [], at) }));
      const full = counted.filter(one => one.list.length >= one.most);
      if (full.length) return { ok: false, retryAfter: Math.max(1, ...full.map(one => Math.ceil((WINDOW_MS - (at - one.list[0])) / 1000))) };
      for (const one of counted) { one.list.push(at); opens.set(one.key, one.list); }
      return { ok: true };
    },
    size: () => opens.size,
  };
}
