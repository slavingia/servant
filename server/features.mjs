// Parts of Servant that were removed. What they stored stays on disk; nothing reads, changes or deletes it.

/** What an app from before then reads to decide what to show. It takes a missing answer to mean on, so each is said to be off. */
export const OLD_APP_FEATURES = { channels: false, directMessages: false, secureInbox: false };

/** By the first word of their address, and what each was called. */
export const REMOVED = { channels: "channels", conversations: "channels or direct messages", messages: "channels or direct messages", search: "message search", releases: "build notes",
  social: "social media", "file-drop": "file drop", feedback: "feedback", "code-requests": "code requests",
  inbox: "Cases", recordings: "Notetaker", todos: "the log", log: "the log", "work-log": "the log", "saved-messages": "saved messages",
  documents: "Documents", wiki: "Documents", lexicon: "abbreviations" };
export const removedMessage = name => `This server doesn't use ${REMOVED[name]}`;
