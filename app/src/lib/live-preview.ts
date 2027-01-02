// Live prototyping (docs/live-prototyping.md): a "Prototype the app" chat shows the project's app, running from its
// development server, beside the conversation. This file holds what the panel says and sends: the line for where
// the development server is at, the size the app is shown at, and the message a comment or an edit on the screen
// becomes in this chat. These never carry the preview's address:
// it holds a token that is one person's own.
import type { PreviewChanges, PreviewMode, PreviewSpot } from "./app-preview";
import type { LiveState } from "./server";

export const LIVE_PHONE = { width: 390, height: 844 } as const;
/** The panel beside the chat, and what the chat keeps of the window: less than LIVE_CHAT and the panel gives way first. */
export const LIVE_PANE = 480;
export const LIVE_CHAT = 380;
/** The narrowest the panel is drawn beside a chat. */
export const LIVE_PANE_MIN = 320;
/** Whether the chat and the preview take turns, in `room` points of page: a phone, and any window too narrow for both. */
export const liveStacked = (room: number) => room < LIVE_CHAT + LIVE_PANE_MIN;
/** What the chat is given beside an app at full width: the app has all the rest. */
export const LIVE_CHAT_BESIDE_FULL = 420;

/**
 * How often the panel asks the server where the development server is at: quickly while it starts, slowly once it
 * runs. While nothing has changed yet it looks a little oftener, so the button that lands the work wakes up soon after the agent saves.
 */
export const livePollMs = (state: LiveState["state"] | undefined, changed?: boolean) => (state === "running" ? (changed === false ? 5_000 : 15_000) : state === "merged" || state === "discarded" ? 0 : 2_000);

/** The words for where the development server is at, and whether a button to start it again belongs under them. */
export function liveStatus(live: LiveState | null, error?: string | null, { main = false, shut = false }: { main?: boolean; /** The server says this person may not see it. */ shut?: boolean } = {}): { line: string; detail?: string; again?: boolean; busy?: boolean; /** The agent may be able to put it right. */ fix?: boolean } {
  if (shut) return { line: "You can't see this app", detail: "Its project isn't open to you. Ask one of the project's owners to add you. You can still read the chat." };
  if (error && !live) return { line: "Couldn't reach the preview", detail: error, again: true };
  if (!live) return { line: "Opening the preview", busy: true };
  switch (live.state) {
    // Copying the code, installing and starting are one wait to the person waiting.
    case "preparing": case "installing": case "starting": return { line: "Starting the app", detail: `The first start takes a few minutes.${main ? "" : " You can keep writing."}`, busy: true };
    case "running": return live.path ? { line: "Running" } : { line: "Opening the preview", busy: true };
    case "waiting": return { line: "Waiting for room", detail: live.error || "Other live previews are running. This one starts when one of them is closed" };
    case "failed": return { line: "The app didn't start", detail: live.error, again: true, ...(main ? {} : { fix: true }) };
    case "merging": return { line: live.workflow === "pr" ? "Opening a pull request" : "Merging", detail: `${live.step ? `${live.step}. ` : ""}The result is posted in the chat`, busy: true };
    case "merged": return { line: "Merged" };
    case "discarded": return { line: "Discarded" };
    default: return {
      line: live.stoppedFor === "idle" ? `Stopped after ${live.idleMinutes ? `${live.idleMinutes} minutes` : "a while"} without use` : live.stoppedFor === "room" ? "Stopped to make room for another preview" : "The preview is stopped",
      ...(main ? {} : { detail: "Your changes are kept." }), again: true,
    };
  }
}

/** The preview frame's address: the server's own address for it, or this server's address and the path. */
export function liveSrc(serverUrl: string, live: Pick<LiveState, "path" | "url">, page = "/"): string | null {
  if (!live.path) return null;
  const base = (live.url && /^https?:\/\//.test(live.url) ? live.url : `${serverUrl.replace(/\/+$/, "")}${live.path}`).replace(/\/+$/, "");
  return `${base}${page.startsWith("/") ? page : `/${page}`}`;
}

export type LiveSize = "phone" | "desktop";
/** The size the preview is shown at: what the person picked, else what the project says its app is made for, else a phone. */
export const liveSize = (picked: LiveSize | null, live: Pick<LiveState, "frame"> | null): LiveSize => picked ?? (live?.frame === "desktop" ? "desktop" : "phone");
/** The button that switches size says where it goes: a responsive app is worth seeing both ways. */
export const liveSizeSwitch = (size: LiveSize): { to: LiveSize; label: string } => (size === "desktop" ? { to: "phone", label: "Phone size" } : { to: "desktop", label: "Full width" });

/** The widest a "desktop" app is shown: past this a website is only more margin. */
export const LIVE_DESKTOP_MAX = 1440;

export type LiveFrame = {
  /** What it takes on the screen. */
  width: number; height: number;
  /** The window the app itself has, and how much smaller that is drawn. */
  page: { width: number; height: number }; scale: number;
  /** It fills the panel edge to edge, with no outline. */
  fill: boolean;
};
/** Never drawn smaller than this: the words in the app stay readable. Past it the phone is made shorter instead. */
export const LIVE_MIN_SCALE = 0.8;
/** The space around a phone's outline. */
export const LIVE_MARGIN = 12;

/**
 * The size the app is shown at, in a panel of `room`. A phone is a true 390 by 844, drawn smaller to fit and then
 * made shorter. On a phone (`stacked`) the panel is the phone, and a "desktop" app (a website) fills the panel too.
 */
export function liveFrame(room: { width: number; height: number }, size: LiveSize = "phone", { stacked = false }: { stacked?: boolean } = {}): LiveFrame {
  const whole = (width: number) => { const page = { width: Math.round(width), height: Math.round(room.height) }; return { ...page, page, scale: 1, fill: true }; };
  if (size === "desktop") return whole(Math.min(LIVE_DESKTOP_MAX, room.width));
  if (stacked && room.width < LIVE_PANE) return whole(room.width);
  const inside = { width: Math.max(1, room.width - LIVE_MARGIN * 2), height: Math.max(1, room.height - LIVE_MARGIN * 2) };
  const scale = Math.max(LIVE_MIN_SCALE, Math.min(1, inside.width / LIVE_PHONE.width, inside.height / LIVE_PHONE.height));
  // A panel narrower than the smallest phone drawn: the app's own window is narrower too, so nothing is cut off.
  const page = { width: Math.round(Math.min(LIVE_PHONE.width, inside.width / scale)), height: Math.round(Math.min(LIVE_PHONE.height, inside.height / scale)) };
  return { width: Math.round(page.width * scale), height: Math.round(page.height * scale), page, scale, fill: false };
}

/** The line over the app that says what clicking does, shown for a moment when that changes. Nothing while the app is simply used. */
export function liveHint(mode: PreviewMode, { touch = false }: { touch?: boolean } = {}): string | null {
  if (mode === "comment") return touch ? "Tap anything to comment on it" : "Click anything to comment on it. Esc to stop";
  if (mode === "edit") return touch ? "Tap words to change them" : "Click words to change them. Esc to stop";
  return null;
}

const quote = (s: string) => `"${s.replace(/"/g, "'")}"`;
const PROP: Record<string, string> = { "font-size": "text size", "margin-top": "space above", "margin-bottom": "space below", color: "color" };
const screen = (page: string) => (page === "/" ? "the first screen" : `the screen ${page}`);

/** Where on the screen, in words: what was pointed at has no words of its own. */
function whereabouts({ x, y, w, h }: PreviewSpot): string {
  const third = (at: number, of: number) => (of > 0 ? Math.min(2, Math.max(0, Math.floor((at / of) * 3))) : 1);
  const down = ["top", "middle", "bottom"][third(y, h)], across = ["left", "", "right"][third(x, w)];
  return across ? `the ${down} ${across}` : down === "middle" ? "the middle" : `the ${down}`;
}

/** A comment made on the live preview, as a message in its own chat. Everyone in the chat reads it, so it is in words. */
export function liveCommentAsk({ spot, comment }: { spot: PreviewSpot; comment: string }): string {
  const at = spot.anchor ? `On ${spot.role ? `the ${spot.role} ` : ""}${quote(spot.anchor)}` : `Near ${whereabouts(spot)}`;
  return [comment.trim(), "", `${at}, on ${screen(spot.page)} of the live preview.`].join("\n");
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

/** "Ask the agent to fix it", when the app would not start: what it printed, as a message in this chat. */
export function liveFixAsk(error?: string): string {
  const said = error?.trim().replace(/`{3}/g, "'''");
  return said ? `The app didn't start. Find out why and fix it. This is what it said:\n\n\`\`\`\n${said}\n\`\`\`` : "The app didn't start. Find out why and fix it.";
}

/** What the Merge button is called: it pushes to main, or it opens a pull request. `short` is for a panel with no room for three words. */
export const liveMergeLabel = (live: Pick<LiveState, "workflow"> | null, { short = false }: { short?: boolean } = {}) => (live?.workflow === "pr" ? (short ? "Pull request" : "Open pull request") : "Merge");

/** What Merge asks before it starts. It says what will happen in this project, and that the preview closes. */
export function liveMergeConfirm(live: Pick<LiveState, "workflow">, projectName?: string): { title: string; description: string; confirmLabel: string } {
  const project = projectName || "the project";
  return live.workflow === "pr"
    ? { title: "Open a pull request?", description: `Everything changed in this chat becomes one commit on a branch of ${project}, and a pull request is opened for it. Nothing is merged. The preview closes.`, confirmLabel: "Open pull request" }
    : { title: "Merge to main?", description: `${project}'s checks run first. If they pass, everything changed in this chat is pushed to main as one commit and the preview closes. If one fails, nothing is merged and the chat says why.`, confirmLabel: "Merge" };
}
export const LIVE_DISCARD_CONFIRM = { title: "Discard this prototype?", description: "The changes made in this chat are thrown away and the preview closes. The conversation stays.", confirmLabel: "Discard" } as const;

/**
 * Why the button that lands the work can't be pressed, or null when it can. The button stays where it is and says
 * this when it is pressed or pointed at. An older server doesn't say whether anything changed: then it can be pressed,
 * and Merge itself answers.
 */
export function liveMergeOff(live: LiveState | null): string | null {
  if (!live) return "The app isn't ready yet";
  if (!live.canMerge) return live.workflow === "pr" ? "Opening a pull request needs write access to the project" : "Merging to main needs merge access to the project";
  return live.changed === false ? "Nothing has changed yet" : null;
}
