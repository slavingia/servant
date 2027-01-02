import { createContext, useContext } from "react";

// Which parts of the app this server uses (server/features.mjs, docs/features.md "Features an instance
// doesn't use"). Every flag is on unless the server said exactly `false`; a server from before
// the flag existed says nothing and gets everything. Screens ask `useFeature("channels")` and
// hide their entry points; the server refuses the routes as well, so an old build just sees errors.
// `home` (the Home tab) is not a server flag: it follows channels.
export type FeatureName = "channels" | "directMessages" | "home";
export type Features = Record<FeatureName, boolean>;
export const FEATURE_NAMES: FeatureName[] = ["channels", "directMessages", "home"];
/** The flags the server sends and an account stores; `home` follows channels. */
export type ServerFeatures = Omit<Record<FeatureName, boolean>, "home">;
const SERVER_FEATURE_NAMES = FEATURE_NAMES.filter((name): name is Exclude<FeatureName, "home"> => name !== "home");
export const ALL_FEATURES: Features = { channels: true, directMessages: true, home: true };

export function normalizeFeatures(raw: unknown): Features {
  const given = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return { channels: given.channels !== false, directMessages: given.directMessages !== false, home: given.channels !== false };
}

export const sameFeatures = (a: ServerFeatures, b: ServerFeatures) => SERVER_FEATURE_NAMES.every(name => a[name] === b[name]);

/** Where the app lands after sign-in, on a notification with nowhere to go, and when Back has no history. */
export const landingHref = (_features?: Features): "/agent" => "/agent";

/** Channels or direct messages: anything that needs a place to talk to people (archive, forwarding, "new message"). */
export const anyTalk = (features: Features) => features.channels || features.directMessages;

/** A conversation the app must not open here: a channel (ch_…) with channels off, a DM (dm_…) with DMs off. */
export function conversationHidden(id: string | undefined, features: Features): boolean {
  if (typeof id !== "string") return false;
  return (id.startsWith("ch_") && !features.channels) || (id.startsWith("dm_") && !features.directMessages);
}

export const FeaturesContext = createContext<Features>(ALL_FEATURES);
/** The signed-in server's flags (everything on while signed out or on an older server). */
export const useFeatures = (): Features => useContext(FeaturesContext);
export const useFeature = (name: FeatureName): boolean => useFeatures()[name];
