
export type PresenceStatus = { online?: boolean; lastSeenAt?: number | null };

const validTime = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 && !Number.isNaN(new Date(value).getTime());

export function presenceLabel(presence: PresenceStatus, now = Date.now(), connected = true) {
  if (presence.online && connected) return "Online";
  if (!validTime(presence.lastSeenAt)) return "";
  // Deliberately vague (never an exact time): people shouldn't be able to track each other's comings and goings.
  const age = Math.max(0, now - presence.lastSeenAt);
  if (age < 60 * 60_000) return "Last seen recently";
  if (age < 24 * 60 * 60_000) return "Last seen today";
  if (age < 7 * 24 * 60 * 60_000) return "Last seen this week";
  return "Last seen a while ago";
}

export type PresenceDotState = "online" | "off";

/** The badge on an avatar's corner. */
export function presenceDot(presence: PresenceStatus, connected = true): PresenceDotState {
  return presence.online && connected ? "online" : "off";
}
