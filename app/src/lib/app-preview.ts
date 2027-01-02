// A project's app running in a frame (AppFrame.tsx, docs/live-prototyping.md). People change words and styles right on
// the screen, or right-click anything to comment. This file checks what the page reports and says where things go on
// the screen; live-preview.ts turns it into a message to the agent.

export type PreviewMode = "use" | "comment" | "edit";
export type PreviewSpot = { page: string; x: number; y: number; w: number; h: number; anchor: string; role: string };
export type PreviewEdit = { from: string; to: string; role?: string };
export type PreviewStyle = { words: string; role?: string; css: Record<string, { from: string; to: string }> };
export type PreviewChanges = { page: string; edits: PreviewEdit[]; styles: PreviewStyle[] };
export type PreviewMessage =
  | { type: "ready"; page: string }
  | { type: "page"; page: string }
  /** Esc was pressed in the app: stop commenting or editing. */
  | { type: "stop"; page: string }
  | ({ type: "at" } & PreviewSpot)
  | ({ type: "edits" } & PreviewChanges);

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** What the page sent, checked and trimmed; null for anything that isn't from the preview bridge. */
export function parsePreviewMessage(raw: unknown): PreviewMessage | null {
  let d: any = raw;
  try { d = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return null; }
  if (!d || typeof d !== "object" || d.servant !== "app-preview") return null;
  const page = text(d.page, 300) || "/";
  if (d.type === "ready" || d.type === "page" || d.type === "stop") return { type: d.type, page };
  if (d.type === "at") return { type: "at", page, x: num(d.x), y: num(d.y), w: num(d.w), h: num(d.h), anchor: text(d.anchor, 160), role: text(d.role, 30) };
  if (d.type === "edits") {
    const edits = (Array.isArray(d.edits) ? d.edits : []).slice(0, 50)
      .map((e: any) => ({ from: text(e?.from, 500), to: text(e?.to, 500), role: text(e?.role, 30) }))
      .filter((e: PreviewEdit) => e.from !== e.to);
    const styles = (Array.isArray(d.styles) ? d.styles : []).slice(0, 50).map((s: any) => ({
      words: text(s?.words, 160), role: text(s?.role, 30),
      css: Object.fromEntries(Object.entries(s?.css && typeof s.css === "object" ? s.css : {}).slice(0, 8)
        .map(([k, v]: [string, any]) => [text(k, 30), { from: text(v?.from, 40), to: text(v?.to, 40) }])
        .filter(([k, v]) => /^[a-z-]+$/.test(k as string) && (v as { to: string }).to)),
    })).filter((s: PreviewStyle) => Object.keys(s.css).length);
    return { type: "edits", page, edits, styles };
  }
  return null;
}

/** "2 changes" for the bar under the preview. */
export function changesLine(c: Pick<PreviewChanges, "edits" | "styles"> | null): string {
  const n = (c?.edits.length ?? 0) + (c?.styles.length ?? 0);
  return n === 1 ? "1 change" : `${n} changes`;
}

/** A point the app reported, in its own window, as the point on the screen when the app is drawn at `scale`. */
export const drawnAt = (spot: Pick<PreviewSpot, "x" | "y">, scale = 1) => ({ x: spot.x * scale, y: spot.y * scale });

/** Where the comment box goes: below the point (or above it near the bottom), never past the frame's edges. */
export function boxPlace(spot: Pick<PreviewSpot, "x" | "y">, frame: { width: number; height: number }, box = { width: 300, height: 200 }) {
  const gap = 24;
  const width = Math.min(box.width, frame.width - 16);
  const left = Math.max(8, Math.min(frame.width - width - 8, spot.x - width / 2));
  const below = spot.y + gap, above = spot.y - gap - box.height;
  const top = below + box.height <= frame.height - 8 ? below : above >= 8 ? above : Math.max(8, frame.height - box.height - 8);
  return { left, top, width };
}

/** A path someone typed into Go to, made safe to put after the preview's address. */
export function cleanPreviewPath(input: string): string {
  const raw = input.trim();
  if (!raw) return "/";
  let p = raw.replace(/^https?:\/\/[^/]+/i, "");
  p = p.replace(/^\/l\/[a-f0-9]{32}/i, "");
  if (!p.startsWith("/")) p = `/${p}`;
  return p.replace(/[\s<>"'`]/g, "").slice(0, 300) || "/";
}
