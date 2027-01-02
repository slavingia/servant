// Text in a row gives way to what is beside it (docs/design-system.md, "Type").
//
// In a browser and the Mac app a text box is never narrower than its longest word unless its style says it may be
// (`minWidth: 0`). A word with nowhere to break is ordinary: an email typed as a name, a 40-character channel name,
// a link that became an agent chat's title. Without it such a word pushed the time, the unread count, a checkbox
// or the row's menu off the screen, ran under the header's links, and was cut off at the edge of the Details
// panel. With it the word wraps inside its own column, as a phone already lays it out. Before this, 52 text styles
// that flex had none.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const files = fs.readdirSync(root, { recursive: true, encoding: "utf8" }).filter(file => /\.tsx$/.test(file)).map(file => file.split(path.sep).join("/"));
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

// A text style is one that takes its type from a role; it flexes when it takes the room left over or may shrink.
const TEXT_STYLE = /(\w+): \{([^{}]*\.\.\.typography\.\w+[^{}]*)\}/g;
const FLEXES = /\b(flex: 1|flexShrink: 1)\b/;

test("a text style that flexes says it may be narrower than its longest word", () => {
  const missing: string[] = [];
  let checked = 0;
  for (const file of files) for (const [, name, body] of read(file).matchAll(TEXT_STYLE)) {
    if (!FLEXES.test(body!)) continue;
    checked += 1;
    if (!/\bminWidth: 0\b/.test(body!)) missing.push(`${file}: ${name}`);
  }
  assert.ok(checked >= 60, `found ${checked} flexing text styles; the pattern no longer matches how styles are written`);
  assert.deepEqual(missing, []);
});

test("the rows that broke with a word that cannot wrap", () => {
  const style = (file: string, name: string) => read(file).match(new RegExp(`\\b${name}: \\{([^{}]*)\\}`))?.[1] ?? "";
  for (const [file, name] of [
    ["components/Messaging.tsx", "rowTitle"],      // a conversation's name beside its time and unread count
    ["components/Messaging.tsx", "author"],        // a message's author beside its menu
    ["components/ChatList.tsx", "rowTitle"],          // an agent chat's title beside its time and menu
    ["app/new-message.tsx", "name"],               // a person beside their checkbox
    ["app/channel-info.tsx", "title"],             // the channel's name in the Details panel
  ] as const) assert.match(style(file, name), /\bminWidth: 0\b/, `${file} ${name}`);
  // What sits beside the name keeps its width, so the name is what wraps.
  assert.match(style("components/ChatList.tsx", "rowWhen"), /\bflexShrink: 0\b/);
  assert.match(style("components/Messaging.tsx", "time"), /\bflexShrink: 0\b/);
});
