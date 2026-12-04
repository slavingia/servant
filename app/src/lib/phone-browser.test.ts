// The web build in a phone's browser (docs/design-system.md, "In a phone's browser").
//
// The same page is the Mac app and the browser on a desk, so each of these is asked of the browser itself (a media
// query, a viewport word, a CSS property) and never guessed from its name or the width of its window. None of them
// can be seen in a desktop browser's phone view; they are checked here as written, and on a phone by hand.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { darkColors, lightColors } from "./theme-colors.ts";
import { isTouchBrowser, typedSize, TYPED_MIN_IN_A_TOUCH_BROWSER } from "./typed-text.ts";

const app = path.join(import.meta.dirname, "..", "..");
const src = path.join(app, "src");
const page = fs.readFileSync(path.join(app, "public/index.html"), "utf8");
const read = (file: string) => fs.readFileSync(path.join(src, file), "utf8");
const screens = fs.readdirSync(src, { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".tsx")).map(file => file.split(path.sep).join("/"));
const meta = (name: string) => [...page.matchAll(new RegExp(`<meta name="${name}"([^>]*)/>`, "g"))].map(found => found[1]!);
const touch = (page.match(/<style id="touch">([\s\S]*?)<\/style>/)?.[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "");

test("the keyboard makes the page shorter instead of covering it, and zooming is never turned off", () => {
  const [viewport] = meta("viewport");
  const words = (viewport!.match(/content="([^"]*)"/)![1]!).split(",").map(word => word.trim());
  assert.deepEqual(words, ["width=device-width", "initial-scale=1", "shrink-to-fit=no", "interactive-widget=resizes-content"]);
  assert.doesNotMatch(page, /user-scalable|maximum-scale|minimum-scale/, "someone who needs larger text pinches the page");
});

test("the browser's bars take the page color, in light and in dark", () => {
  const colors = Object.fromEntries(meta("theme-color").map(line => [line.match(/media="\(prefers-color-scheme: (\w+)\)"/)?.[1], line.match(/content="([^"]*)"/)?.[1]]));
  assert.deepEqual(colors, { light: lightColors.background, dark: darkColors.background });
  // The app follows the device's appearance and has no switch of its own, so the two lines never need changing
  // while the page is open.
  assert.match(read("lib/theme.tsx"), /const scheme = resolveColorScheme\(useColorScheme\(\)\);/);
});

test("a pull at the top of a list does not reload the page or drag it", () => {
  assert.match(touch, /html,\s*body \{\s*overscroll-behavior-y: none;\s*\}/);
  // Up and down only. Refused sideways as well, Chrome's swipe from the side would stop going back a page.
  assert.doesNotMatch(page, /overscroll-behavior(-x)?: none/);
  // Never by refusing the touch: that stops the list scrolling too, and costs frames.
  for (const file of screens) assert.doesNotMatch(read(file), /addEventListener\("touchmove"/, file);
});

test("a long press on a control does not select its words; what is read stays selectable", () => {
  const rule = touch.match(/\}\s*([^{}]+)\{\s*-webkit-user-select: none;\s*user-select: none;\s*\}/);
  assert.ok(rule, "the rule is there, with Safari's prefix");
  const who = rule![1]!.split(",").map(one => one.trim());
  assert.deepEqual(who, ["button", '[role="button"]', '[role="tab"]', '[role="switch"]', '[role="radio"]', '[role="checkbox"]', '[role="menuitem"]']);
  assert.doesNotMatch(page, /(?:^|[\s,}])(?:html|body|#root|\*)\s*\{[^}]*user-select: none/, "never on the page as a whole");
  // A message is pressed and held for its menu, but it is not a control: it has no role, and its words say so.
  assert.match(read("components/Messaging.tsx"), /<Pressable testID=\{`message-\$\{post\.id\}`\} onPress=\{tapOpensThread\} onLongPress=\{actions\} delayLongPress=\{400\} accessible=\{false\}/);
  assert.match(read("components/MessageText.tsx"), /const selectable = !inMenuBubble \|\| Platform\.OS === 'web';/);
});

test("typed text is never under 16 in a browser where the pointer is a finger", () => {
  assert.equal(TYPED_MIN_IN_A_TOUCH_BROWSER, 16, "under this, Safari on an iPhone zooms into the field");
  assert.equal(typedSize(15, true), 16);
  assert.equal(typedSize(15, false), 15, "with a mouse, and in the installed apps, the body size");
  assert.equal(typedSize(22, true), 22, "a larger field is left alone");
  const coarse = (query: string) => ({ matches: query === "(pointer: coarse)" });
  assert.equal(isTouchBrowser("web", coarse), true);
  assert.equal(isTouchBrowser("web", () => ({ matches: false })), false);
  assert.equal(isTouchBrowser("web", undefined), false);
  assert.equal(isTouchBrowser("ios", coarse), false, "the installed app does not zoom");
  const theme = read("lib/theme.tsx");
  assert.match(theme, /const TOUCH_BROWSER = isTouchBrowser\(Platform\.OS, typeof window === "undefined" \|\| !window\.matchMedia \? undefined : query => window\.matchMedia\(query\)\);/);
  assert.match(theme, /\n  typed: \{ fontFamily: APP_FONT, fontSize: typedSize\(15, TOUCH_BROWSER\), lineHeight: 22, fontWeight: "400" \},/);
  assert.match(theme, /\n  body: \{ fontFamily: APP_FONT, fontSize: 15, lineHeight: 22, fontWeight: "400" \},/, "typed text is the body, but for its size");
  assert.match(theme, /\n    input: \{\n      \.\.\.typography\.typed,/, "the shared field");
});

test("every field takes its type from the shared field, the typed size, or a larger one", () => {
  // The type tokens a field's styles name, with `styles.x` looked up in the same file.
  const TYPE = /controls\.input\b|typography\.\w+|fontSize: \d+/g;
  const LARGE = new Set(["typography.title", "typography.heading", "typography.display", "typography.workspace"]);
  const wrong: string[] = [];
  let fields = 0;
  for (const file of screens) {
    const text = read(file);
    for (let at = text.indexOf("<TextInput"); at !== -1; at = text.indexOf("<TextInput", at + 1)) {
      let depth = 0, end = at;
      for (let i = at; i < text.length; i++) {
        const c = text[i];
        if (c === "{") depth += 1; else if (c === "}") depth -= 1;
        else if (c === ">" && depth === 0 && text[i - 1] !== "=") { end = i; break; }
      }
      const tag = text.slice(at, end + 1);
      const named = [...tag.matchAll(/\bstyles\.(\w+)/g)].map(found => found[1]!);
      const written = named.map(name => text.match(new RegExp(`\\b${name}: (controls\\.input\\b|\\{[^{}]*(?:\\{[^{}]*\\}[^{}]*)*\\})`))?.[1] ?? "");
      const tokens = new Set([...(tag.match(TYPE) ?? []), ...written.flatMap(style => style.match(TYPE) ?? [])]);
      fields += 1;
      const fine = [...tokens].every(token => token === "controls.input" || token === "typography.typed" || LARGE.has(token)) && tokens.size > 0;
      if (!fine) wrong.push(`${file}:${text.slice(0, at).split("\n").length} ${[...tokens].join(" ") || "no type"}`);
    }
  }
  assert.ok(fields >= 55, `found ${fields} fields; the pattern no longer matches how they are written`);
  assert.deepEqual(wrong, []);
  // What is drawn over the message box (the highlighted words) is the size of what is typed under it.
  assert.match(read("components/Messaging.tsx"), /style=\{\[styles\.input, styles\.inputMirror\]\}/);
});

test("a sideways swipe on a row is the row's own; up and down scrolls the list", () => {
  const row = read("components/SwipeSurface.web.tsx");
  assert.match(row, /const SIDEWAYS_IS_OURS = \{ touchAction: "pan-y" \} as object;/);
  assert.match(row, /<Animated\.View \{\.\.\.pan\.panHandlers\} style=\{\[rowStyle, SIDEWAYS_IS_OURS, \{ transform: \[\{ translateX: x \}\] \}\]\}>/);
  // A picture being pinched and dragged owns every direction.
  assert.match(read("components/ZoomableImage.web.tsx"), /\{ touchAction: "none" \}/);
});
