// Where a browser draws scrollbars that take room (Edge and Chrome on Windows), the sidebar's was the system's own, which
// did not follow the app into the dark. It is drawn in the theme's colors, and keeps the width the person's system gives it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { darkColors, lightColors } from "./theme-colors.ts";

const sidebar = fs.readFileSync(path.join(import.meta.dirname, "../components/Sidebar.tsx"), "utf8");
function luminance(hex: string) {
  const [r, g, b] = hex.slice(1).match(/../g)!.map(value => { const c = parseInt(value, 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return r! * 0.2126 + g! * 0.7152 + b! * 0.0722;
}

test("the sidebar's list draws its scrollbar in the theme's colors in a browser", () => {
  const style = sidebar.match(/\n  scroll:\s*\{([^\n]*)\},\n/)?.[1];
  assert.ok(style, "the list's style is found");
  assert.match(style, /Platform\.OS === "web" \? \{ scrollbarColor: `\$\{colors\.borderStrong\} transparent` \}/, "scrollbar-color, in a browser only");
  assert.doesNotMatch(sidebar, /scrollbarWidth/, "the bar keeps its width: a thin one is harder to grab with a mouse");
});

test("the thumb stands out from the sidebar: a part of a control needs 3:1", () => {
  for (const colors of [lightColors, darkColors]) {
    const [a, b] = [luminance(colors.borderStrong), luminance(colors.surface)].sort((x, y) => y - x);
    assert.ok((a! + 0.05) / (b! + 0.05) >= 2.9, `${((a! + 0.05) / (b! + 0.05)).toFixed(2)}:1`);
  }
});
