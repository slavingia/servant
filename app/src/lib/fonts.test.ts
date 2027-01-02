// The app is set in the system's own typeface. Every type role, a screen's header and React Navigation's own text name
// it in one place, and no font file is bundled, embedded or waited for.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const app = path.join(import.meta.dirname, "..", "..");
const read = (file: string) => fs.readFileSync(path.join(app, file), "utf8");

test("every type role, header title and navigation font is the system's", () => {
  const theme = read("src/lib/theme.tsx"), fonts = read("src/lib/fonts.ts");
  assert.match(fonts, /ios: "System",\n\s+android: "sans-serif",\n\s+default: 'system-ui, .*sans-serif',/, "a browser with no system-ui falls back to a sans, never its default serif");
  const roles = theme.match(/export const typography = \{([\s\S]*?)\} satisfies/)![1].trim().split("\n");
  assert.ok(roles.length >= 10);
  for (const role of roles) assert.match(role, /^ *\w+: \{ fontFamily: APP_FONT, /, role);
  assert.match(theme, /return \{ fontFamily: role\.fontFamily, fontSize: role\.fontSize, fontWeight: role\.fontWeight \};/);
  for (const weight of ["400", "500", "600", "700"]) assert.match(theme, new RegExp(`\\{ fontFamily: APP_FONT, fontWeight: "${weight}" \\}`));
  assert.match(read("src/app/_layout.tsx"), /fonts: navigationFonts,/);
});

test("no typeface of our own is bundled, embedded or loaded", () => {
  assert.deepEqual((fs.readdirSync(path.join(app, "assets"), { recursive: true, encoding: "utf8" }) as string[]).filter(file => /\.(otf|ttf|woff2?)$/.test(file)), []);
  assert.doesNotMatch(read("app.json"), /expo-font|"fonts"/);
  assert.doesNotMatch(read("public/index.html"), /@font-face/);
  assert.doesNotMatch(read("src/app/_layout.tsx"), /useFonts|useAppFonts/);
});
