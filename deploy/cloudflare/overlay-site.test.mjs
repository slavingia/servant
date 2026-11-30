import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { overlaySite, rewritePage } from "./overlay-site.mjs";

test("relative links point at /site/; absolute, anchor, mail and data links are left alone", () => {
  const html = '<head><link rel="icon" href="favicon.png"></head><a href="#top">a</a><a href="https://example.gov/x">b</a><a href="/join">c</a><a href="mailto:pat@example.gov">d</a><img src="data:image/png;base64,AA"><img src="./icon.png"><source srcset="shots/a.png 1x, shots/a@2x.png 2x"><a href="deck.html">deck</a>';
  const out = rewritePage(html, { noindex: true });
  for (const kept of ['href="#top"', 'href="https://example.gov/x"', 'href="/join"', 'href="mailto:pat@example.gov"', 'src="data:image/png;base64,AA"']) assert.ok(out.includes(kept), kept);
  for (const moved of ['href="/site/favicon.png"', 'src="/site/icon.png"', 'srcset="/site/shots/a.png 1x, /site/shots/a@2x.png 2x"', 'href="/site/deck.html"']) assert.ok(out.includes(moved), moved);
  assert.match(out, /<head><meta name="robots" content="noindex,nofollow">/);
  assert.doesNotMatch(rewritePage(html), /robots/);
});

test("the homepage replaces the checked-in one, other pages keep a short address, and the app is never covered", () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "servant-overlay-"));
  const from = path.join(scratch, "home"), dist = path.join(scratch, "dist");
  for (const dir of [path.join(from, "shots"), path.join(from, "tools"), path.join(from, ".git"), path.join(dist, "site"), path.join(dist, "join")]) fs.mkdirSync(dir, { recursive: true });
  for (const [file, text] of [["index.html", '<head></head><img src="shots/a.png">'], ["deck.html", "<head></head>deck"], ["deck.pdf", "pdf"], ["join.html", "<head></head>not the join page"], ["shots/a.png", "png"], ["tools/make.mjs", "x"], [".git/config", "x"], ["README.md", "x"]]) fs.writeFileSync(path.join(from, file), text);
  fs.writeFileSync(path.join(dist, "index.html"), "app");
  fs.writeFileSync(path.join(dist, "site/index.html"), "old homepage");
  fs.writeFileSync(path.join(dist, "site/old.png"), "old");
  fs.writeFileSync(path.join(dist, "join/index.html"), "join page");
  overlaySite(from, dist, { noindex: true });
  assert.equal(fs.readFileSync(path.join(dist, "site/index.html"), "utf8"), '<head><meta name="robots" content="noindex,nofollow"></head><img src="/site/shots/a.png">');
  assert.deepEqual(fs.readdirSync(path.join(dist, "site")).sort(), ["deck.html", "deck.pdf", "index.html", "join.html", "shots"], "no tools, git data, README or files from the old homepage");
  assert.equal(fs.readFileSync(path.join(dist, "_redirects"), "utf8"), "/deck /site/deck 302\n/deck.pdf /site/deck.pdf 302\n", "/join stays the app's own page");
  assert.equal(fs.readFileSync(path.join(dist, "index.html"), "utf8"), "app");
  assert.match(fs.readFileSync(path.join(dist, "robots.txt"), "utf8"), /Disallow: \//);
  assert.throws(() => overlaySite(path.join(scratch, "nothing"), dist), /No index\.html/);
  fs.rmSync(scratch, { recursive: true, force: true });
});
