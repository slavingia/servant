// Live prototyping (docs/live-prototyping.md): a "Prototype the app" chat shows the project's app, running from its
// development server, beside the conversation. This file holds what the panel says and sends: the line for where
// the development server is at, the size the app is shown at, and the message a comment or an edit on the screen
// becomes in this chat. Unlike an App preview's asks (app-preview.ts), these never carry the preview's address:
// it holds a token that is one person's own.
import type { PreviewChanges, PreviewSpot } from "./app-preview";
import type { LiveState } from "./server";

export const LIVE_PHONE = { width: 390, height: 844 } as const;

/** How often the panel asks the server where the development server is at: quickly while it starts, slowly once it runs. */
export const livePollMs = (state: LiveState["state"] | undefined) => (state === "running" ? 15_000 : state === "merged" || state === "discarded" ? 0 : 2_000);

/** The words for where the development server is at, and whether a button to start it again belongs under them. */
export function liveStatus(live: LiveState | null, error?: string | null): { line: string; detail?: string; again?: boolean; busy?: boolean } {
  if (error && !live) return { line: "Couldn't reach the preview", detail: error, again: true };
  if (!live) return { line: "Opening the preview", busy: true };
  switch (live.state) {
    case "preparing": return { line: "Making a copy of the app for this chat", busy: true };
    case "installing": return { line: "Installing what the app needs", detail: "This takes a few minutes the first time", busy: true };
    case "starting": return { line: "Starting the app", detail: "The first start can take a minute", busy: true };
    case "running": return live.path ? { line: "Running" } : { line: "Opening the preview", busy: true };
    case "waiting": return { line: "Waiting for room", detail: live.error || "Other live previews are running. This one starts when one of them is closed" };
    case "failed": return { line: "The app didn't start", detail: live.error, again: true };
    case "merging": return { line: "Merging", detail: "Running the checks. The result is posted in the chat", busy: true };
    case "merged": return { line: "Merged" };
    case "discarded": return { line: "Discarded" };
    default: return {
      line: live.stoppedFor === "idle" ? "Stopped after 30 minutes without use" : live.stoppedFor === "room" ? "Stopped to make room for another preview" : "The preview is stopped",
      detail: "Your changes are kept", again: true,
    };
  }
}

/** The preview frame's address: the server's own address for it, or this server's address and the path. */
export function liveSrc(serverUrl: string, live: Pick<LiveState, "path" | "url">, page = "/"): string | null {
  if (!live.path) return null;
  const base = (live.url && /^https?:\/\//.test(live.url) ? live.url : `${serverUrl.replace(/\/+$/, "")}${live.path}`).replace(/\/+$/, "");
  return `${base}${page.startsWith("/") ? page : `/${page}`}`;
}

/** The size the app is shown at: a phone, made smaller only when the panel is. */
export function liveFrame(room: { width: number; height: number }) {
  return { width: Math.round(Math.max(240, Math.min(LIVE_PHONE.width, room.width))), height: Math.round(Math.max(320, Math.min(LIVE_PHONE.height, room.height))) };
}

const quote = (s: string) => `"${s.replace(/"/g, "'")}"`;
const PROP: Record<string, string> = { "font-size": "text size", "margin-top": "space above", "margin-bottom": "space below", color: "color" };
const screen = (page: string) => (page === "/" ? "the first screen" : `the screen ${page}`);

/** A comment made on the live preview, as a message in its own chat. */
export function liveCommentAsk({ spot, comment }: { spot: PreviewSpot; comment: string }): string {
  const at = `(${Math.round(spot.x)}, ${Math.round(spot.y)} in a ${Math.round(spot.w)}×${Math.round(spot.h)} window)`;
  return [
    comment.trim(),
    "",
    `This is about ${screen(spot.page)} in the live preview. ${spot.anchor ? `I pointed at ${spot.role ? `the ${spot.role} ` : ""}${quote(spot.anchor)} ${at}.` : `I pointed at ${at}.`}`,
  ].join("\n");
}

/** Words and styles changed on the live preview in Edit mode, as a message in its own chat. */
export function liveEditsAsk({ changes, note }: { changes: PreviewChanges; note?: string }): string {
  const lines: string[] = [];
  if (note?.trim()) lines.push(note.trim(), "");
  lines.push(`I changed these on ${screen(changes.page)} in the live preview. Make the same changes in the code:`);
  for (const e of changes.edits) lines.push(`- Words${e.role ? ` (${e.role})` : ""}: ${quote(e.from)} → ${quote(e.to)}`);
  for (const s of changes.styles) {
    const parts = Object.entries(s.css).map(([k, v]) => `${PROP[k] ?? k} ${v.from} → ${v.to}`);
    lines.push(`- ${s.words ? quote(s.words) : "One element"}${s.role ? ` (${s.role})` : ""}: ${parts.join(", ")}`);
  }
  lines.push("", "Words usually live in the translation files: change every place the same words appear on this screen, and say if a translated version needs updating too. For sizes, spacing and colors, use the nearest value the app's design system already has rather than the exact number.");
  return lines.join("\n");
}
