// Files the full agent sends with a reply. It names one on a line of its own, `MEDIA: /path/to/plan.docx`, the way it
// names a picture; pictures and videos are put inline (mote.mjs), and every other kind a chat can carry (documents.mjs)
// is copied into the chat's store and arrives as an attachment the person can open or save. Only a real file outside
// the folders that hold credentials, never a hidden one, and only for the full agent: restricted agents never name paths.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { documentMime } from "./documents.mjs";
import { PRIVATE_DIRS, agentMayName } from "./mote.mjs";

const LINE = /(^|\n)[ \t]*MEDIA:[ \t]*([^\n]+)/gi;
const MEDIA_KIND = /\.(?:png|jpe?g|gif|webp|mp4|mov|webm)$/i;

// What the agent wrote after `MEDIA:`, as a path: quotes, backticks and angle brackets around it come off.
export function namedPath(raw, home = os.homedir()) {
  let named = String(raw).trim().replace(/^[`"'<]+|[`"'>]+$/g, "").trim();
  if (named.startsWith("file://")) { try { named = decodeURIComponent(new URL(named).pathname); } catch { return ""; } }
  if (named.startsWith("~/")) named = path.join(home, named.slice(2));
  return path.isAbsolute(named) ? path.resolve(named) : "";
}

/**
 * Takes the `MEDIA:` lines that name documents out of `text` and returns what to attach. `adopt(source)` copies one
 * into the chat's store and returns the attachment, or null when it can't be carried (too big, empty).
 */
export function agentDocuments(text, { adopt, home = os.homedir(), person }) {
  if (typeof text !== "string" || !/MEDIA:/i.test(text)) return { text, attachments: [] };
  const attachments = [];
  const seen = new Set();
  const out = text.replace(LINE, (whole, lead, raw) => {
    const file = namedPath(raw, home);
    if (!file || MEDIA_KIND.test(file) || documentMime(file) === "application/octet-stream") return whole;
    try {
      const real = fs.realpathSync(file);
      if (PRIVATE_DIRS.test(real) || !agentMayName(real, person) || path.basename(real).startsWith(".") || !fs.statSync(real).isFile()) return whole;
      if (seen.has(real)) return lead;
      const attachment = adopt(real);
      if (!attachment) return whole;
      seen.add(real);
      attachments.push(attachment);
      return lead;
    } catch { return whole; }
  });
  return { text: attachments.length ? out.replace(/\n{3,}/g, "\n\n").trim() : text, attachments };
}
