import test from "node:test";
import assert from "node:assert/strict";
import { boxPlace, changesLine, cleanPreviewPath, drawnAt, parsePreviewMessage } from "./app-preview.ts";

test("only messages from the preview bridge are read, and they are trimmed", () => {
  assert.equal(parsePreviewMessage("not json"), null);
  assert.equal(parsePreviewMessage({ servant: "another-page", type: "at" }), null);
  assert.deepEqual(parsePreviewMessage(JSON.stringify({ servant: "app-preview", type: "page", page: "/notices?persona=a" })), { type: "page", page: "/notices?persona=a" });
  const at = parsePreviewMessage({ servant: "app-preview", type: "at", page: "/", x: 10.4, y: "x", w: 390, h: 844, anchor: "  Make   a payment ", role: "button" });
  assert.deepEqual(at, { type: "at", page: "/", x: 10.4, y: 0, w: 390, h: 844, anchor: "Make a payment", role: "button" });
});

test("edits drop no-op changes and style properties that aren't plain CSS names", () => {
  const m = parsePreviewMessage({ servant: "app-preview", type: "edits", page: "/", edits: [{ from: "Pay", to: "Pay" }, { from: "Make a payment", to: "Pay now", role: "button" }],
    styles: [{ words: "Balance", css: { "font-size": { from: "16px", to: "18px" }, "bad;prop": { from: "1", to: "2" } } }, { words: "x", css: {} }] });
  assert.ok(m && m.type === "edits");
  assert.deepEqual(m.edits, [{ from: "Make a payment", to: "Pay now", role: "button" }]);
  assert.deepEqual(m.styles, [{ words: "Balance", role: "", css: { "font-size": { from: "16px", to: "18px" } } }]);
  assert.equal(changesLine(m), "2 changes");
  assert.equal(changesLine({ edits: [{ from: "a", to: "b" }], styles: [] }), "1 change");
});

test("the comment box stays inside the frame, and typed paths stay on the preview", () => {
  assert.deepEqual(boxPlace({ x: 10, y: 10 }, { width: 390, height: 844 }), { left: 8, top: 34, width: 300 }, "below the point, clear of it");
  assert.deepEqual(boxPlace({ x: 380, y: 830 }, { width: 390, height: 844 }), { left: 82, top: 606, width: 300 }, "above it near the bottom, inside the right edge");
  assert.deepEqual(boxPlace({ x: 150, y: 100 }, { width: 280, height: 400 }), { left: 8, top: 124, width: 264 }, "narrower than the box: it fits the frame");
  assert.equal(cleanPreviewPath(""), "/");
  assert.equal(cleanPreviewPath("notices?persona=a"), "/notices?persona=a");
  assert.equal(cleanPreviewPath("https://example.gov/l/0123456789abcdef0123456789abcdef/refund-status"), "/refund-status");
  assert.equal(cleanPreviewPath('/x"><script>'), "/xscript");
});

test("the comment box lands by the point that was clicked when the app is drawn smaller", () => {
  // A 390 by 844 phone drawn at 80%: what the app calls (200, 500) is at (160, 400) on the screen.
  const spot = { x: 200, y: 500 }, frame = { width: 312, height: 675 };
  assert.deepEqual(drawnAt(spot, 0.8), { x: 160, y: 400 });
  assert.deepEqual(drawnAt(spot), spot);
  assert.deepEqual(boxPlace(drawnAt(spot, 0.8), frame), { left: 8, top: 424, width: 296 });
  // Near the bottom the box goes above the point, still inside what is drawn.
  const low = boxPlace(drawnAt({ x: 380, y: 820 }, 0.8), frame);
  assert.deepEqual(low, { left: 8, top: 432, width: 296 });
  assert.ok(low.top + 200 <= 820 * 0.8, "clear of the point");
});

test("Esc pressed in the app is heard", () => {
  assert.deepEqual(parsePreviewMessage({ servant: "app-preview", type: "stop", page: "/notices" }), { type: "stop", page: "/notices" });
});
