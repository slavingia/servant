// The app's typeface is Allo. Every type role, a screen's header and React Navigation's own text name it; a phone
// build embeds the same faces the browser loads, so a weight or an oblique is never missing on one platform.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const app = path.join(import.meta.dirname, "..", "..");
const read = (file: string) => fs.readFileSync(path.join(app, file), "utf8");
const faces = ["Regular", "Oblique", "Medium", "MediumOblique", "SemiBold", "SemiBoldOblique", "Bold", "BoldOblique"];

test("every type role, header title and navigation font is Allo", () => {
  const theme = read("src/lib/theme.tsx");
  assert.match(read("src/lib/fonts.ts"), /export const APP_FONT_FAMILY = "Allo";/);
  assert.match(read("src/lib/fonts.ts"), /export const APP_FONT = Platform\.OS === "web" \? `\$\{APP_FONT_FAMILY\}, "Allo fallback", system-ui, sans-serif` : APP_FONT_FAMILY;/, "a phone names the family alone; a browser names what to draw until it arrives");
  const roles = theme.match(/export const typography = \{([\s\S]*?)\} satisfies/)![1].trim().split("\n");
  assert.ok(roles.length >= 10);
  for (const role of roles) assert.match(role, /^ *\w+: \{ fontFamily: APP_FONT, /, role);
  assert.match(theme, /return \{ fontFamily: role\.fontFamily, fontSize: role\.fontSize, fontWeight: role\.fontWeight \};/);
  for (const weight of ["400", "500", "600", "700"]) assert.match(theme, new RegExp(`\\{ fontFamily: APP_FONT, fontWeight: "${weight}" \\}`));
  assert.match(read("src/app/_layout.tsx"), /fonts: navigationFonts,/);
  assert.match(read("src/app/_layout.tsx"), /useAppFonts\(\);/);
});

test("a phone build embeds the faces the browser loads, and the license ships with them", () => {
  const plugin = JSON.parse(read("app.json")).expo.plugins.find((entry: unknown) => Array.isArray(entry) && entry[0] === "expo-font")[1];
  const files = faces.map(face => `./assets/fonts/Allo-${face}.otf`);
  assert.deepEqual(plugin.ios.fonts, files);
  const [android] = plugin.android.fonts;
  assert.equal(android.fontFamily, "Allo");
  assert.deepEqual(android.fontDefinitions.map((face: { path: string }) => face.path), files);
  assert.deepEqual(android.fontDefinitions.map((face: { weight: number; style?: string }) => `${face.weight}${face.style ?? ""}`), ["400", "400italic", "500", "500italic", "600", "600italic", "700", "700italic"]);
  const web = read("src/lib/fonts.ts");
  for (const face of faces) {
    assert.ok(fs.statSync(path.join(app, `assets/fonts/Allo-${face}.otf`)).size > 10_000, face);
    assert.match(web, new RegExp(`require\\("\\.\\./\\.\\./assets/fonts/Allo-${face}\\.otf"\\)`), face);
  }
  assert.match(read("assets/fonts/OFL.txt"), /SIL Open Font License, Version 1\.1/);
});

// What a fallback @font-face is fitted from, read from the font file itself: the size of the em, the ascent and
// descent, and the average width of a letter in English prose (the method Capsize and next/font use).
const FREQUENCY: Record<string, number> = { " ": 182, e: 103, t: 75, a: 65, o: 62, n: 57, i: 57, s: 53, r: 50, h: 50, l: 33, d: 33, u: 23, c: 22, m: 20, f: 20, w: 17, g: 16, p: 15, y: 14, b: 12, v: 8, k: 6, x: 1, j: 1, q: 1, z: 1 };
function fontMetrics(file: string) {
  const b = fs.readFileSync(path.join(app, file));
  const tables: Record<string, number> = {};
  for (let i = 0, n = b.readUInt16BE(4); i < n; i++) { const at = 12 + i * 16; tables[b.toString("latin1", at, at + 4)] = b.readUInt32BE(at + 8); }
  const { head, hhea, hmtx, cmap } = tables as { head: number; hhea: number; hmtx: number; cmap: number };
  // The Unicode character map (format 4), then each letter's glyph and that glyph's advance.
  let sub = 0;
  for (let i = 0, n = b.readUInt16BE(cmap + 2); i < n; i++) {
    const at = cmap + 4 + i * 8, platform = b.readUInt16BE(at), encoding = b.readUInt16BE(at + 2), offset = cmap + b.readUInt32BE(at + 4);
    if (b.readUInt16BE(offset) === 4 && (platform === 0 || (platform === 3 && encoding === 1))) sub = offset;
  }
  assert.ok(sub, `${file} has a Unicode character map`);
  const segments = b.readUInt16BE(sub + 6) / 2, ends = sub + 14, starts = ends + segments * 2 + 2, deltas = starts + segments * 2, ranges = deltas + segments * 2;
  const glyph = (code: number) => {
    for (let s = 0; s < segments; s++) {
      if (code > b.readUInt16BE(ends + s * 2)) continue;
      const start = b.readUInt16BE(starts + s * 2), range = b.readUInt16BE(ranges + s * 2), delta = b.readInt16BE(deltas + s * 2);
      if (code < start) return 0;
      if (!range) return (code + delta) & 0xffff;
      const found = b.readUInt16BE(ranges + s * 2 + range + (code - start) * 2);
      return found ? (found + delta) & 0xffff : 0;
    }
    return 0;
  };
  const widths = b.readUInt16BE(hhea + 34);
  let total = 0, weight = 0;
  for (const [letter, per] of Object.entries(FREQUENCY)) { total += b.readUInt16BE(hmtx + Math.min(glyph(letter.codePointAt(0)!), widths - 1) * 4) * per; weight += per; }
  return { unitsPerEm: b.readUInt16BE(head + 18), ascent: b.readInt16BE(hhea + 4), descent: b.readInt16BE(hhea + 6), lineGap: b.readInt16BE(hhea + 8), average: total / weight };
}

test("text drawn before Allo arrives takes the room Allo will take", () => {
  // Arial is the system's, not ours: the size of its em and its average letter width, read from its own files
  // (Arial.ttf and Arial Bold.ttf) with the same letter frequencies.
  const ARIAL = { regular: { unitsPerEm: 2048, average: 900.345 }, bold: { unitsPerEm: 2048, average: 973.75 } };
  const page = read("public/index.html");
  const rules = [...page.match(/<style id="font-fallback">([\s\S]*?)<\/style>/)![1]!.matchAll(/@font-face \{([^}]*)\}/g)].map(rule => Object.fromEntries(rule[1]!.split(";").map(part => part.trim()).filter(Boolean).map(part => [part.slice(0, part.indexOf(":")), part.slice(part.indexOf(":") + 1).trim()])));
  assert.deepEqual(rules.map(rule => rule["font-weight"]), ["400", "500", "600", "700"], "one fallback face for each weight text is drawn in");
  const pct = (n: number) => `${(n * 100).toFixed(2)}%`;
  for (const [i, [face, fallback, src]] of ([
    ["Regular", ARIAL.regular, 'local("Arial"), local("ArialMT")'],
    ["Medium", ARIAL.regular, 'local("Arial"), local("ArialMT")'],
    ["SemiBold", ARIAL.bold, 'local("Arial Bold"), local("Arial-BoldMT")'],
    ["Bold", ARIAL.bold, 'local("Arial Bold"), local("Arial-BoldMT")'],
  ] as const).entries()) {
    const allo = fontMetrics(`assets/fonts/Allo-${face}.otf`);
    const size = (allo.average / allo.unitsPerEm) / (fallback.average / fallback.unitsPerEm);
    assert.deepEqual(rules[i], {
      "font-family": '"Allo fallback"',
      "font-weight": rules[i]!["font-weight"],
      src,
      "size-adjust": pct(size),
      "ascent-override": pct(allo.ascent / (allo.unitsPerEm * size)),
      "descent-override": pct(Math.abs(allo.descent) / (allo.unitsPerEm * size)),
      "line-gap-override": pct(allo.lineGap / (allo.unitsPerEm * size)),
    }, `the fallback for Allo ${face}`);
  }
  // The real faces go by the family's own name, and take over from the fallback as each arrives.
  assert.match(read("src/lib/use-app-fonts.web.ts"), /useFonts\(\[\{ fontFamily: APP_FONT_FAMILY, fontDefinitions: APP_FONT_FACES\.map\(face => \(\{ \.\.\.face, display: FontDisplay\.SWAP \}\)\) \}\]\);/);
});
