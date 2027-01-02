// Every control answers a press the moment it lands (docs/design-system.md, "Shared components").
//
// Nearly half the app's pressable things looked the same while a finger was down on them as before: tabs, the
// choices in a menu, the buttons around the message box, the actions behind a swiped row. On a phone that is the
// difference between an app that is listening and one that might be; in a phone's browser, where the browser's own
// flash on a tap is turned off, there was nothing at all. A row fills with `colors.surface`, the Button has its own
// look, and everything else dims (`pressedDim`).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const src = path.join(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(src, file), "utf8");
const screens = fs.readdirSync(src, { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".tsx")).map(file => file.split(path.sep).join("/"));

/** Every `<Pressable ...>` opening tag in a file, with the line it starts on. */
function pressables(text: string): { tag: string; line: number }[] {
  const found: { tag: string; line: number }[] = [];
  for (let at = text.indexOf("<Pressable"); at !== -1; at = text.indexOf("<Pressable", at + 1)) {
    if (!/[\s>]/.test(text[at + "<Pressable".length] ?? "")) continue;   // a type, like PressableProps
    let depth = 0, end = at;
    for (let i = at; i < text.length; i++) {
      const c = text[i];
      if (c === "{") depth += 1; else if (c === "}") depth -= 1;
      else if (c === ">" && depth === 0 && text[i - 1] !== "=") { end = i; break; }
    }
    found.push({ tag: text.slice(at, end + 1), line: text.slice(0, at).split("\n").length });
  }
  return found;
}

// It does something: it has a press of its own, or is handed one.
const acts = (tag: string) => /onPress|onLongPress|\{\.\.\./.test(tag) && !/onPress=\{\(\) => \{\}\}/.test(tag);
// The dim layer behind a sheet closes it, and should not flash; a wrapper hands its caller's style on; what is
// inside can show it instead, and says so.
const exempt = (tag: string) => /scrim|absoluteFill|backdrop|sheetWrap|shows it pressed/i.test(tag) || /\{\.\.\.(props|rest)\}/.test(tag);
// It says so: its style is asked what it looks like pressed (or hovered, which here includes pressed).
const answers = (tag: string) => /pressed|hovered\(|state =>|press\(/.test(tag);

test("the shared look of a small control while it is pressed", () => {
  assert.match(read("lib/theme.tsx"), /\nexport const pressedDim = \{ opacity: 0\.7 \} as const;\n/);
});

test("a control that does something looks pressed while it is", () => {
  const silent: string[] = [];
  let checked = 0;
  for (const file of screens) for (const { tag, line } of pressables(read(file))) {
    if (!acts(tag) || exempt(tag)) continue;
    checked += 1;
    if (!answers(tag)) silent.push(`${file}:${line}`);
  }
  assert.ok(checked >= 60, `found ${checked}; the pattern no longer matches how they are written`);
  assert.deepEqual(silent, []);
});

test("the dim layer behind a sheet does not flash when it is pressed to close", () => {
  const sheet = read("components/ProjectSheet.tsx");
  assert.match(sheet, /<Pressable accessibilityLabel="Close" style=\{styles\.scrim\} onPress=\{onClose\}>/);
});
