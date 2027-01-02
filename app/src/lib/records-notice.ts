// When the server keeps records (server/records-preserve.mjs), "delete" hides content from view but does not destroy it. The app
// must not say "permanently deletes" or "can't be undone" in that case: it would be untrue, and for a records setting that matters.
export const deleteDescription = (recordsKept: boolean) => recordsKept
  ? "This removes your conversation with the agent from view. Your organization keeps a record of messages for its records policy, so they are not erased."
  : "This permanently deletes your conversation with the agent and everything in it. This can't be undone.";
