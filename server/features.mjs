// Per-instance feature flags (docs/features.md "Features"). An instance that only wants the agent
// turns channels and direct messages off in config.json:
//   "features": { "channels": false, "directMessages": false }
// Every flag is on unless its value is exactly `false`, so a config.json that never
// mentions `features` behaves as before. Nothing is deleted when a flag is off; its
// routes answer 404 feature_off and its conversations drop out of lists and
// notifications until the flag is on again.
export const FEATURES = ["channels", "directMessages"];

export function normalizeFeatures(raw) {
  const given = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  // Cases was removed, and an app from before that takes a missing flag to mean on.
  return { ...Object.fromEntries(FEATURES.map(name => [name, given[name] !== false])), secureInbox: false };
}

/** The flag that governs a conversation kind ("channel" or "dm"), or null for anything else. */
export const featureForKind = kind => kind === "channel" ? "channels" : kind === "dm" ? "directMessages" : null;

const LABELS = { channels: "channels", directMessages: "direct messages" };
/** Parts that were removed, by the first word of their address, and what each was called. What they stored stays on disk. */
export const REMOVED = { social: "social media", "file-drop": "file drop", feedback: "feedback", "code-requests": "code requests",
  inbox: "Cases", recordings: "Notetaker", todos: "the log", log: "the log", "work-log": "the log", "saved-messages": "saved messages",
  documents: "Documents", wiki: "Documents", lexicon: "abbreviations" };
export const featureOffMessage = name => `This server doesn't use ${LABELS[name] || name}`;
