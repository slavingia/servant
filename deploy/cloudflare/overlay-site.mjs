#!/usr/bin/env node
// Puts an operator's own homepage, kept in another repository, in place of the one in app/public/site.
// Usage: node deploy/cloudflare/overlay-site.mjs <site checkout> <web export> [--noindex]
//
// The checkout is plain files with index.html at the top and links relative to it (shots/a.png, deck.html).
// They are copied to <web export>/site/, and each page's relative links are pointed at /site/, because the
// homepage is shown at "/" (worker.mjs) and a relative link there would miss. Every other top-level page or
// PDF also keeps a short address: /deck goes to /site/deck. --noindex asks search engines to stay away.
import fs from "node:fs";
import path from "node:path";

const SKIP = new Set([".git", ".github", "node_modules", "tools", "README.md"]);
const relative = url => !/^([a-z][a-z0-9+.-]*:|\/|#|\?)/i.test(url) && url !== "";
const point = url => relative(url) ? `/site/${url.replace(/^\.\//, "")}` : url;

/** One page's markup with its relative src, href, poster and srcset pointed at /site/. */
export function rewritePage(html, { noindex = false } = {}) {
  let out = html
    .replace(/\b(src|href|poster)=(["'])([^"']*)\2/g, (_, name, quote, url) => `${name}=${quote}${point(url)}${quote}`)
    .replace(/\bsrcset=(["'])([^"']*)\1/g, (_, quote, list) => `srcset=${quote}${list.split(",").map(item => { const [url, ...rest] = item.trim().split(/\s+/); return [point(url), ...rest].join(" "); }).join(", ")}${quote}`);
  if (noindex && !/<meta[^>]+name=["']robots["']/i.test(out)) out = out.replace(/<head([^>]*)>/i, '<head$1><meta name="robots" content="noindex,nofollow">');
  return out;
}

export function overlaySite(from, dist, { noindex = false } = {}) {
  if (!fs.existsSync(path.join(from, "index.html"))) throw new Error(`No index.html in ${from}: the homepage repository must have one at its top`);
  if (!fs.existsSync(path.join(dist, "index.html"))) throw new Error(`No index.html in ${dist}: export the web app first (npx expo export -p web --output-dir dist)`);
  const site = path.join(dist, "site");
  fs.rmSync(site, { recursive: true, force: true });
  fs.cpSync(from, site, { recursive: true, filter: source => !SKIP.has(path.basename(source)) });
  const redirects = [];
  for (const name of fs.readdirSync(site).sort()) {
    const file = path.join(site, name);
    if (name.endsWith(".html")) fs.writeFileSync(file, rewritePage(fs.readFileSync(file, "utf8"), { noindex }));
    const short = name.endsWith(".html") ? name.slice(0, -5) : name.endsWith(".pdf") ? name : "";
    // Never over something the web export already serves at that address.
    if (short && short !== "index" && !fs.existsSync(path.join(dist, short)) && !fs.existsSync(path.join(dist, `${short}.html`))) redirects.push(`/${short} /site/${short} 302`);
  }
  if (redirects.length) fs.appendFileSync(path.join(dist, "_redirects"), `${redirects.join("\n")}\n`);
  if (noindex) fs.writeFileSync(path.join(dist, "robots.txt"), "User-agent: *\nDisallow: /\n");
  return { redirects };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [from, dist, ...flags] = process.argv.slice(2);
  if (!from || !dist) { console.error("Usage: overlay-site.mjs <site checkout> <web export> [--noindex]"); process.exit(2); }
  try { const { redirects } = overlaySite(path.resolve(from), path.resolve(dist), { noindex: flags.includes("--noindex") }); console.log(`Homepage placed in ${path.join(dist, "site")}${redirects.length ? `; short addresses: ${redirects.map(line => line.split(" ")[0]).join(", ")}` : ""}`); }
  catch (error) { console.error(error.message); process.exit(1); }
}
