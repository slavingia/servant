import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "./worker.mjs";

// Stands in for the static files: answers by path, 404 for anything it doesn't hold.
const files = held => ({ asked: [], fetch(request) {
  const { pathname } = new URL(request.url);
  this.asked.push(pathname);
  return held[pathname] === undefined ? new Response("missing", { status: 404 }) : new Response(held[pathname], { headers: { "Content-Type": "text/html", "Cache-Control": "public, max-age=0" } });
} });
const get = (path, env, init) => worker.fetch(new Request(`https://example.gov${path}`, init), env);

test("the bare address shows the homepage, not the app", async () => {
  const ASSETS = files({ "/site": "homepage", "/index.html": "app" });
  const response = await get("/", { ASSETS });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "homepage");
  assert.equal(response.headers.get("Cache-Control"), "no-cache");
});

test("a build with no homepage opens the app at the bare address", async () => {
  const response = await get("/", { ASSETS: files({ "/index.html": "app" }) });
  assert.equal(await response.text(), "app");
});

test("with the gate on, the homepage shows only to an address that carries a key", async () => {
  const ASSETS = files({ "/site": "homepage", "/index.html": "app" });
  const hidden = await get("/", { ASSETS, HOME_GATE: "key" });
  assert.equal(hidden.status, 404);
  assert.doesNotMatch(await hidden.text(), /homepage|app/);
  assert.deepEqual(ASSETS.asked, [], "nothing is read for a hidden page");
  assert.equal(await (await get("/?key=x", { ASSETS, HOME_GATE: "key" })).text(), "homepage");
  assert.equal(await (await get("/?utm=1", { ASSETS })).text(), "homepage", "no gate unless it is set");
});

test("anything but the bare address is passed to the files untouched, and the page is read-only", async () => {
  const ASSETS = files({ "/join": "join page" });
  assert.equal(await (await get("/join?code=ABCDE", { ASSETS, HOME_GATE: "key" })).text(), "join page");
  assert.equal((await get("/", { ASSETS }, { method: "POST" })).status, 405);
});
