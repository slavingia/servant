// Commands typed in a chat's message box: "/rename Refund form", "/stop".
// The list shows while you type a "/" at the very start; Send runs the command instead of posting it.

export type SlashCommand = { name: string; args: string; hint: string; description: string };

export const SLASH_COMMANDS: Omit<SlashCommand, "args">[] = [
  { name: "archive", hint: "", description: "Archive this chat. Find it again under All chats" },
  { name: "new", hint: "", description: "Start a new chat" },
  { name: "people", hint: "", description: "See everyone on the server" },
  { name: "stop", hint: "", description: "Stop the agent's current reply" },
  { name: "rename", hint: "new name", description: "Rename this chat. The agent stops naming it for you" },
  // A message sent while the agent replies joins that reply. This one waits for it to finish instead.
  { name: "queue", hint: "message", description: "Send it after the current reply, not into it" },
  { name: "help", hint: "", description: "Show what these commands do" },
];

/** The commands that match what's typed so far ("/" alone lists them all), or null when not typing one. */
export function slashMatches(text: string) {
  const m = /^\/([a-z]*)$/i.exec(text);
  return m ? SLASH_COMMANDS.filter(c => c.name.startsWith(m[1]!.toLowerCase())) : null;
}

/** A full command ready to run, or null for ordinary text (including "/path/like/this" and "//"). */
export function parseSlash(text: string): SlashCommand | null {
  const m = /^\/([a-z]+)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  const def = m && SLASH_COMMANDS.find(c => c.name === m[1]!.toLowerCase());
  return def ? { ...def, args: (m[2] ?? "").trim() } : null;
}

/** "/queue fix the title" is a message, not something to run: the text to send once the current reply is done.
 *  "" when nothing follows the command, null when the text isn't that command at all. */
export function queuedMessage(text: string): string | null {
  const m = /^\/queue(?:\s+([\s\S]*))?$/i.exec(text.trim());
  return m ? (m[1] ?? "").trim() : null;
}

/** The /help answer: one line per command. */
export const helpText = () => SLASH_COMMANDS.map(c => `/${c.name}${c.hint ? " " + c.hint : ""} — ${c.description}`).join("\n");
