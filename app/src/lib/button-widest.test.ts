// A button whose words change keeps room for its longest words (docs/design-system.md, "Buttons").
//
// "Copy" became "Copied" and "Open on X" beside it moved to the right; "Complete" became "Reopen" and the button
// moved out from under the finger that pressed it. `widest` names the longest words the button says: they are laid
// out with no height, unseen and never read out, so the button is as wide as they are whichever words it shows.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const screens = fs.readdirSync(root, { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".tsx")).map(file => file.split(path.sep).join("/"));
const button = read("components/Button.tsx");

test("the longest words hold the button's width without being seen or read out", () => {
  assert.match(button, /\{widest && widest !== label \? <Text \{\.\.\.unread\} style=\{\[styles\.label, styles\.room\]\}>\{widest\}<\/Text> : null\}/);
  assert.match(button, /\n  room: \{ height: 0, opacity: 0, userSelect: "none" \},/, "width only: no height, nothing to see or select");
  assert.match(button, /const unread = Platform\.OS === "web" \? \{ "aria-hidden": true \} as const : \{ accessible: false, accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" \} as const;/);
});

// The words a button changes between, when it is written as `label={x ? "One" : "Other"}`.
const TAGS = /<Button\b[\s\S]*?\/>/g;
const CHANGING = /\blabel=\{[^}"]*\? "([^"]+)" : "([^"]+)"\}/;

test("the buttons whose words change beside another button", () => {
  for (const [file, words, widest] of [
    ["components/SocialSchedule.tsx", ["Copied", "Copy"], "Copied"],                // beside "Open on X"
    ["components/CaseTasks.tsx", ["Reopen", "Complete"], "Complete"],               // beside "Edit"
    ["app/inbox.tsx", ["Link copied", "Copy public link"], "Copy public link"],     // beside "New case"
  ] as const) {
    const tag = (read(file).match(TAGS) ?? []).find(tag => { const said = tag.match(CHANGING); return !!said && said[1] === words[0] && said[2] === words[1]; });
    assert.ok(tag, `${file}: ${words.join(" / ")}`);
    assert.match(tag!, new RegExp(`\\bwidest="${widest}"`), file);
  }
});

test("an outlined or filled button that says it copied keeps its width", () => {
  // A link is words alone: nothing is drawn around them, so there is no box to change size.
  const missing: string[] = [];
  let checked = 0;
  for (const file of screens) for (const tag of read(file).match(TAGS) ?? []) {
    const said = tag.match(CHANGING);
    if (!said || !/opied/.test(said[1]! + said[2]!) || /kind="link"/.test(tag) || !/\bcompact\b/.test(tag)) continue;
    checked += 1;
    if (!/\bwidest=/.test(tag)) missing.push(`${file}: ${said[1]} / ${said[2]}`);
  }
  assert.ok(checked >= 2, `found ${checked}; the pattern no longer matches how these buttons are written`);
  assert.deepEqual(missing, []);
});

test("widest is one of the words the button says", () => {
  const wrong: string[] = [];
  for (const file of screens) for (const tag of read(file).match(TAGS) ?? []) {
    const widest = tag.match(/\bwidest="([^"]+)"/)?.[1];
    if (!widest) continue;
    const said = tag.match(CHANGING);
    if (!said || (said[1] !== widest && said[2] !== widest)) wrong.push(`${file}: widest="${widest}"`);
  }
  assert.deepEqual(wrong, []);
});
