// Colors that sat outside the palette (docs/design-system.md, "Color"). Three different colors dimmed the page
// behind a dialog, a sheet and search, and the navy one lightened a dark page instead of dimming it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { darkColors, lightColors, APP_ICON_COLOR } from "./theme-colors.ts";

const root = path.join(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const sources = (fs.readdirSync(root, { recursive: true, encoding: "utf8" }) as string[])
  .filter(file => /\.tsx?$/.test(file) && !/\.test\.ts$/.test(file) && !/^lib\/theme(-colors)?\.tsx?$/.test(file)).sort();


test("one scrim dims the page behind every dialog, sheet, menu and search", () => {
  assert.equal(lightColors.scrim, "rgba(17,46,81,0.42)");
  assert.equal(darkColors.scrim, "rgba(0,0,0,0.6)", "black dims a dark page; navy would lighten it");
  const users = sources.filter(file => /backgroundColor: colors\.scrim\b/.test(read(file)));
  assert.ok(users.length >= 20, `found ${users.length} scrims`);
  // A backdrop is the scrim, not a translucent black or navy of its own. The call and the photo viewer are dark
  // surfaces of their own and are not backdrops.
  const own = sources.filter(file => /\b(?:overlay|scrim|backdrop|menuOverlay|sheetOverlay)\w*: \{[^{}]*backgroundColor: ["']rgba\(/.test(read(file)));
  assert.deepEqual(own, []);
  for (const file of sources) assert.doesNotMatch(read(file), /rgba\(17,\s*46,\s*81|rgba\(0,\s*0,\s*0,\s*0\.35\)|rgba\(20,\s*30,\s*45/, `${file} dims the page with a color of its own`);
});

test("the sidebar is a page like any other: it follows light and dark and has no colors of its own", () => {
  for (const file of ["components/Sidebar.tsx", "components/Omnibar.tsx", "components/ServerSwitcher.tsx", "components/HomeSkeleton.tsx", "components/LaunchScreen.tsx"]) {
    assert.doesNotMatch(read(file), /rgba\(|colors\.(navy|onBrand)\b/, file);
  }
  assert.match(read("components/Sidebar.tsx"), /root: \{ width: SIDEBAR_WIDTH, flexShrink: 0, backgroundColor: colors\.surface,/);
});

test("the usage page uses palette colors only", () => {
  assert.doesNotMatch(read("app/leaderboard.tsx"), /#[0-9A-Fa-f]{6}/, "no color of its own");
});

test("Welcome and sign-in open on the page itself: no logo and no band above the title", () => {
  const icon = JSON.parse(read("../app.json")).expo.android.adaptiveIcon.backgroundColor;
  assert.equal(icon.toUpperCase(), APP_ICON_COLOR);
  assert.equal(fs.existsSync(path.join(root, "components/ServantWordmark.tsx")), false);
  for (const file of ["app/welcome.tsx", "components/DesktopSignIn.tsx"]) {
    assert.doesNotMatch(read(file), /<Band\b|ServantWordmark/, `${file} has no logo header`);
    assert.match(read(file), /paddingTop: insets\.top/, `${file} still clears the status bar`);
  }
});
