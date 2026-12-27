import assert from "node:assert/strict";
import fs from "node:fs";
import { afterEach, test } from "node:test";
import worker from "./worker.mjs";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

// Stands in for the Mac's tunnel: keeps what it was asked and gives one answer.
const tunnel = answer => {
  const asked = [];
  globalThis.fetch = async (url, init) => { asked.push({ url, ...init }); if (answer instanceof Error) throw answer; return answer; };
  return asked;
};
const get = (path, init) => worker.fetch(new Request(`https://example.gov${path}`, init));

test("the four route families reach the tunnel with their path and query", async () => {
  for (const path of ["/health", "/join?code=ABCDE", "/v1", "/v1/me", "/ota/manifest?platform=ios"]) {
    const asked = tunnel(new Response("from the server"));
    assert.equal(await (await get(path)).text(), "from the server");
    assert.deepEqual(asked.map(one => one.url), [`https://personal.servant.com${path}`]);
  }
});

test("nothing else reaches the tunnel", async () => {
  for (const path of ["/admin", "/admin/x", "/healthz", "/join/x", "/v10/me", "/x/v1/me", "/nope", "//v1/me"]) {
    const asked = tunnel(new Response("from the server"));
    assert.equal((await get(path)).status, 404, path);
    assert.deepEqual(asked, [], path);
  }
});

test("a request keeps its method, body and headers, and loses the admin header", async () => {
  const asked = tunnel(new Response(null, { status: 204 }));
  const response = await get("/v1/messages", { method: "POST", body: "sealed", headers: { "Content-Type": "application/x-servant-encrypted", "X-Servant-Admin": "1" } });
  assert.equal(response.status, 204);
  assert.equal(asked[0].method, "POST");
  assert.equal(await new Response(asked[0].body).text(), "sealed");
  assert.equal(asked[0].headers.get("content-type"), "application/x-servant-encrypted");
  assert.equal(asked[0].headers.has("x-servant-admin"), false);
});

test("an answer is passed on with its status, never cached, and a redirect is not followed", async () => {
  const asked = tunnel(new Response("gone", { status: 410, headers: { "Cache-Control": "public, max-age=600", "X-Kept": "yes" } }));
  const response = await get("/v1/old");
  assert.equal(response.status, 410);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-kept"), "yes");
  assert.equal(asked[0].redirect, "manual");
});

test("with the Mac offline the answer says so", async () => {
  tunnel(new Error("no route"));
  const response = await get("/health");
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: "Server unreachable" });
});

test("wrangler.jsonc sends the worker the same routes it forwards", () => {
  const config = JSON.parse(fs.readFileSync(new URL("./wrangler.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, ""));
  assert.deepEqual(config.assets.run_worker_first, ["/health", "/join", "/v1/*", "/ota/*"]);
  assert.equal(config.assets.directory, "./public");
});
