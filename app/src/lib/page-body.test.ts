// The page is the size it will be before the app's script runs.
//
// A browser gives `body` an 8px margin. The app's styles take it away, but they arrive with the script: on a slow
// connection that is ten seconds or more after the page, and the whole body then moved by 8px (a layout shift on
// every route, measured at 0.0095 on a phone-width page). public/index.html takes the margin away itself.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("the page's own styles give the body no margin", () => {
  const page = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "public/index.html"), "utf8");
  const reset = page.match(/<style id="expo-reset">([\s\S]*?)<\/style>/)![1]!;
  const body = [...reset.matchAll(/(?:^|\n)\s*(?:html,\s*)?body \{([^}]*)\}/g)].map(rule => rule[1]).join("\n");
  assert.match(body, /\bmargin: 0;/);
  assert.match(body, /\bheight: 100%;/);
  assert.match(body, /\boverflow: hidden;/);
});
