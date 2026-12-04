// Motion (docs/design-system.md, "Motion").
//
// Little moves in this app, and each thing that does has a reason. These are the rules a review of every animation
// came to; the values are written here so a change to one is a decision.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SETTLE_CURVE, SETTLE_MS } from "./swipe-row.ts";

const src = path.join(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(src, file), "utf8");
const screens = fs.readdirSync(src, { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".tsx")).map(file => file.split(path.sep).join("/"));

test("search opens at once: it is opened from the keyboard, many times a day", () => {
  const omnibar = read("components/Omnibar.tsx");
  assert.match(omnibar, /\(event\.metaKey \|\| event\.ctrlKey\) && event\.key\.toLowerCase\(\) === "k"/, "Cmd K opens it");
  assert.match(omnibar, /<Modal transparent visible=\{visible\} animationType="none"/);
});

test("a sheet or dialog fades in; none slides its dim layer up with it", () => {
  const kinds = new Map<string, number>();
  for (const file of screens) for (const tag of read(file).match(/<Modal\b[^>]*>/g) ?? []) {
    const kind = tag.match(/animationType="(\w+)"/)?.[1] ?? "unsaid";
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    assert.notEqual(kind, "slide", file);
    assert.notEqual(kind, "unsaid", `${file}: say how it appears`);
  }
  assert.ok((kinds.get("fade") ?? 0) >= 25, `found ${kinds.get("fade")} that fade; the pattern no longer matches how they are written`);
  // The two that appear at once: search, and the menu under a right click.
  assert.equal(kinds.get("none"), 2);
});

test("a row let go mid-swipe slows to rest instead of starting again from a standstill", () => {
  assert.equal(SETTLE_MS, 180);
  assert.deepEqual([...SETTLE_CURVE], [0.23, 1, 0.32, 1], "a strong ease-out");
  const phone = read("components/SwipeSurface.tsx");
  assert.match(phone, /const \[X1, Y1, X2, Y2\] = SETTLE_CURVE;/);
  assert.equal((phone.match(/withTiming\([^\n]*\{ duration: SETTLE_MS, easing: Easing\.bezier\(X1, Y1, X2, Y2\) \}\)/g) ?? []).length, 2, "when told to open or shut, and when let go");
  assert.doesNotMatch(phone, /withTiming\([^\n]*\{ duration: SETTLE_MS \}\)/);
  const web = read("components/SwipeSurface.web.tsx");
  assert.match(web, /const SETTLE = Easing\.bezier\(\.\.\.SETTLE_CURVE\);/);
  assert.equal((web.match(/Animated\.timing\(x, \{ toValue: [^\n]*, duration: settleMs\(\), easing: SETTLE, useNativeDriver: true \}\)/g) ?? []).length, 2);
  // Someone who asked for less motion gets the row in its place at once (the phone's library does this itself).
  assert.match(web, /const settleMs = \(\) => \(typeof window !== "undefined" && window\.matchMedia\?\.\("\(prefers-reduced-motion: reduce\)"\)\.matches \? 0 : SETTLE_MS\);/);
});

test("a new status line is in place within a fifth of a second, and still for someone who asked for less motion", () => {
  const status = read("components/LiveStatus.tsx");
  assert.match(status, /if \(still\) \{ shown\.setValue\(1\); return; \}\s*const anim = Animated\.timing\(shown, \{ toValue: 1, duration: 200, easing: Easing\.out\(Easing\.quad\), useNativeDriver: native \}\);/);
});

test("nothing eases in, and nothing that moves is laid out again as it does", () => {
  for (const file of screens) {
    const text = read(file);
    assert.doesNotMatch(text, /easing: Easing\.(in\(|quad\b|cubic\b|ease\b)/, `${file}: what appears or settles starts fast and slows`);
    assert.doesNotMatch(text, /LayoutAnimation\./, file);
    assert.doesNotMatch(text, /transition(Property|Duration)/, file);
  }
});
