import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { LIVE_QUIET_EXTENSIONS, LIVE_SHIM, keepCookies, liveHtml, liveTarget, proxyLive, proxyLiveUpgrade } from "./live-proxy.mjs";
import { FAKE_DEV_SERVER } from "./live-fixture.mjs";

const TOKEN = "0123456789abcdef0123456789abcdef";
const freePort = () => new Promise(resolve => { const l = net.createServer(); l.listen(0, "127.0.0.1", () => { const { port } = l.address(); l.close(() => resolve(port)); }); });

// A fake development server, and in front of it a server that does what server.mjs does with a request for /l/.
async function rig(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "live-proxy-"));
  fs.writeFileSync(path.join(dir, "app.txt"), "What do you need?");
  const port = await freePort();
  const dev = spawn(process.execPath, [FAKE_DEV_SERVER, "--port", String(port)], { cwd: dir, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { if (await fetch(`http://127.0.0.1:${port}/chunk.js`).then(r => r.ok).catch(() => false)) break; await sleep(50); }
  const closers = new Set();
  const front = http.createServer((req, res) => {
    const target = liveTarget(req.url);
    if (!target || target.token !== TOKEN) { res.writeHead(404); return res.end("Not found"); }
    return proxyLive(req, res, { port: front.devPort ?? port, path: target.path, token: target.token });
  });
  front.on("upgrade", (req, socket, head) => {
    const target = liveTarget(req.url);
    if (!target || target.token !== TOKEN) return socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
    const close = proxyLiveUpgrade(req, socket, head, { port, path: target.path, onClose: () => closers.delete(close) });
    if (close) closers.add(close);
  });
  await new Promise(r => front.listen(0, "127.0.0.1", r));
  t.after(async () => { for (const close of closers) close(); front.close(); dev.kill("SIGKILL"); fs.rmSync(dir, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${front.address().port}`;
  return { origin, base: `${origin}/l/${TOKEN}`, port, front, dir, closers };
}

test("a request is ours by the token in its path, or in the query of a root path", () => {
  assert.deepEqual(liveTarget(`/l/${TOKEN}/node_modules/entry.bundle?platform=web`), { token: TOKEN, path: "/node_modules/entry.bundle?platform=web", page: false, bare: false });
  assert.deepEqual(liveTarget(`/l/${TOKEN}`), { token: TOKEN, path: "/", page: false, bare: true });
  assert.deepEqual(liveTarget(`/welcome?persona=sample&__l=${TOKEN}`), { token: TOKEN, path: "/welcome?persona=sample", page: true, bare: false });
  assert.deepEqual(liveTarget(`/?__l=${TOKEN}`), { token: TOKEN, path: "/", page: true, bare: false });
  for (const not of ["/l/short/x", `/l/${TOKEN.toUpperCase()}/x`, "/welcome", "/welcome?__l=nope", `/l/${TOKEN}x/y`, "/v1/chats"]) assert.equal(liveTarget(not), null, not);
});

test("a page gets root addresses put under the prefix, our scripts first, and the bridge last", () => {
  const html = liveHtml(`<html><head><link rel="preload" href="/node_modules/entry.bundle?a=1" as="script"><style>@font-face{src:url(/assets/f.ttf)}</style></head><body><img src='/assets/a.png'><a href="/notices">Notices</a><a href="https://example.gov/x">Out</a><script src="//cdn.example/x.js"></script><div style="background-image:url(&quot;/assets/b.png&quot;)"></div></body></html>`, TOKEN);
  assert.match(html, new RegExp(`href="/l/${TOKEN}/node_modules/entry.bundle\\?a=1"`));
  assert.match(html, new RegExp(`src='/l/${TOKEN}/assets/a.png'`));
  assert.match(html, new RegExp(`url\\(/l/${TOKEN}/assets/f.ttf\\)`));
  assert.match(html, new RegExp(`url\\(&quot;/l/${TOKEN}/assets/b.png`));
  assert.match(html, /href="https:\/\/example\.gov\/x"/, "addresses elsewhere are left alone");
  assert.match(html, /src="\/\/cdn\.example\/x\.js"/);
  const head = html.indexOf("<head>"), storage = html.indexOf("data-servant-shim"), live = html.indexOf(`data-servant-live data-prefix="/l/${TOKEN}"`), first = html.indexOf("<link"), bridge = html.indexOf("data-servant-bridge data-base"), end = html.indexOf("</body>");
  assert.ok(head < storage && storage < live && live < first, "storage, then the live script, before anything of the page's");
  assert.ok(bridge > 0 && bridge < end);
  assert.doesNotThrow(() => new Function(LIVE_SHIM), "the script parses");
  assert.match(liveHtml("just words", TOKEN), /^<script data-servant-shim>/, "a page with no head still gets them");
});

test("an error thrown by a browser extension's script never reaches the app's error screen, and the app's own do", () => {
  const heard = {};
  new Function("window", LIVE_QUIET_EXTENSIONS)({ addEventListener: (name, fn, capture) => { assert.equal(capture, true, "before the app's own listeners"); heard[name] = fn; } });
  const event = more => { const e = { stopped: false, prevented: false, stopImmediatePropagation() { e.stopped = true; }, preventDefault() { e.prevented = true; }, ...more }; return e; };
  const stack = at => `Error: Failed to connect\n    at connect (${at}:1:2)`;
  const wallet = event({ reason: { message: "Failed to connect to MetaMask", stack: stack("chrome-extension://abcdefghijklmnop/scripts/inpage.js") } });
  heard.unhandledrejection(wallet);
  assert.deepEqual([wallet.stopped, wallet.prevented], [true, true]);
  for (const scheme of ["moz-extension", "safari-web-extension"]) { const e = event({ filename: `${scheme}://abc/content.js`, error: null }); heard.error(e); assert.equal(e.stopped, true, scheme); }
  const ours = event({ reason: { message: "Couldn't load your notices", stack: stack("https://example.gov/l/0123/app/notices.bundle") } });
  heard.unhandledrejection(ours);
  const thrown = event({ filename: "https://example.gov/l/0123/index.bundle", error: { stack: stack("https://example.gov/l/0123/index.bundle") } });
  heard.error(thrown);
  assert.deepEqual([ours.stopped, ours.prevented, thrown.stopped], [false, false, false], "the app's own errors still show");
  for (const odd of [event({ reason: undefined }), event({ reason: "a string" }), event({ error: null })]) { heard.unhandledrejection(odd); heard.error(odd); assert.equal(odd.stopped, false); }
  assert.match(liveHtml("<html><head></head><body></body></html>", "a".repeat(32)), /<script data-servant-live[^>]*>[\s\S]*<\/script><script data-servant-quiet>/, "it is in the page before anything of the app's");
});

test("the page is served sandboxed, under the prefix and by its token at a root path", async t => {
  const { base, origin } = await rig(t);
  for (const address of [`${base}/`, `${base}/refund-status`, `${origin}/refund-status?__l=${TOKEN}`]) {
    const res = await fetch(address, { headers: { Cookie: "session=secret" } });
    assert.equal(res.status, 200, address);
    const text = await res.text();
    assert.match(text, /What do you need\?/);
    assert.match(text, new RegExp(`src="/l/${TOKEN}/bundle.js"`));
    assert.equal(res.headers.get("content-security-policy"), "sandbox allow-scripts allow-forms allow-popups allow-modals");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("referrer-policy"), "no-referrer");
    assert.match(res.headers.get("x-robots-tag"), /noindex/);
    assert.equal(Number(res.headers.get("content-length")), Buffer.byteLength(text));
  }
  assert.equal((await fetch(`${origin}/refund-status`)).status, 404, "no token, no page");
  assert.equal((await fetch(`${origin}/l/${"f".repeat(32)}/`)).status, 404);
  const head = await fetch(`${base}/`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
});

test("nothing that says who the person is reaches the development server, and it sets nothing here", async t => {
  const { base } = await rig(t);
  const res = await fetch(`${base}/echo?x=1`, { method: "POST", body: "{\"stack\":[]}", headers: { "Content-Type": "application/json", Cookie: "session=secret", Authorization: "Bearer device-token", Origin: "null", Referer: "https://team.example.gov/chat/1", "X-Forwarded-For": "203.0.113.9", "CF-Connecting-IP": "203.0.113.9" } });
  assert.equal(res.status, 200);
  const seen = await res.json();
  assert.equal(seen.url, "/echo?x=1");
  assert.equal(seen.body, "{\"stack\":[]}");
  for (const name of ["cookie", "authorization", "referer", "x-forwarded-for", "cf-connecting-ip"]) assert.equal(seen.headers[name], undefined, name);
  assert.match(seen.headers.host, /^localhost:\d+$/);
  assert.equal(seen.headers.origin, `http://${seen.headers.host}`, "Expo fails on a sandboxed page's null origin, so it is told its own");
  assert.equal(res.headers.get("set-cookie"), null);
  assert.equal(res.headers.get("access-control-allow-origin"), "*", "ours, not the development server's");
});

test("a sandboxed page's preflight is answered, and other methods are refused", async t => {
  const { base } = await rig(t);
  const pre = await fetch(`${base}/symbolicate`, { method: "OPTIONS", headers: { Origin: "null", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), "*");
  assert.equal(pre.headers.get("access-control-allow-headers"), "content-type");
  assert.equal((await fetch(`${base}/echo`, { method: "DELETE" })).status, 405);
});

test("a redirect to a root path stays in the preview, and an event stream arrives as it is sent", async t => {
  const { base } = await rig(t);
  const moved = await fetch(`${base}/moved`, { redirect: "manual" });
  assert.equal(moved.status, 302);
  assert.equal(moved.headers.get("location"), `/l/${TOKEN}/refund-status`);
  const stream = await fetch(`${base}/events`);
  const reader = stream.body.getReader();
  const first = new TextDecoder().decode((await reader.read()).value);
  assert.equal(first, "data: first\n\n", "the first event is here before the stream ends");
  assert.equal(new TextDecoder().decode((await reader.read()).value), "data: second\n\n");
});

test("the hot reload socket goes through, both ways, without the person's cookie", async t => {
  const { base, origin, closers } = await rig(t);
  const got = [];
  const ws = new WebSocket(`${base.replace("http", "ws")}/hot`, { headers: { Cookie: "session=secret" } });
  ws.onmessage = m => got.push(JSON.parse(m.data));
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.send("register");
  for (let i = 0; i < 100 && got.length < 2; i++) await sleep(20);
  assert.equal(got[0].type, "hello");
  assert.equal(got[0].path, "/hot", "the development server is asked for the path without the prefix");
  assert.match(got[0].origin, /^http:\/\/localhost:\d+$/);
  assert.equal(got[0].cookie, "");
  assert.deepEqual(got[1], { type: "echo", text: "register" });
  assert.equal(closers.size, 1);
  // Closing our end (the development server stopped, or the session ended) closes the browser's.
  const closed = new Promise(resolve => { ws.onclose = resolve; });
  for (const close of [...closers]) close();
  await closed;
  assert.equal(closers.size, 0);
  const refused = new WebSocket(`${origin.replace("http", "ws")}/hot`);
  await new Promise(resolve => { refused.onerror = resolve; refused.onopen = () => assert.fail("a socket with no token was let in"); });
});

test("an app that signs people in with cookies has them kept here, and the browser never gets them", async t => {
  const jars = { pat: new Map(), jo: new Map() };
  const app = http.createServer((req, res) => {
    const at = `http://localhost:${app.address().port}`, who = /session=(\w+)/.exec(req.headers.cookie || "")?.[1];
    if (req.method === "POST" && req.url === "/sign-in") { assert.equal(req.headers.origin, at); res.writeHead(302, { "Set-Cookie": ["session=pat; path=/; HttpOnly", "seen=1"], Location: `${at}/account` }); return res.end(); }
    if (req.url === "/sign-out") { res.writeHead(302, { "Set-Cookie": "session=; Max-Age=0", Location: `${at}` }); return res.end(); }
    res.writeHead(200, { "Content-Type": "text/html" }); res.end(`<html><head></head><body>${who ? `Hello ${who}` : "Sign in"}<form action="/sign-in" method="post"></form><a href="${at}/help?a=1">Help</a><a href="https://example.gov:${app.address().port}/">Out</a>${req.method}</body></html>`);
  });
  const front = http.createServer((req, res) => proxyLive(req, res, { port: app.address().port, path: liveTarget(req.url).path, token: TOKEN, cookies: jars[req.headers["x-person"]] ?? null }));
  for (const s of [app, front]) { await new Promise(r => s.listen(0, "127.0.0.1", r)); t.after(() => s.close()); }
  const ask = (person, route, options = {}) => fetch(`http://127.0.0.1:${front.address().port}/l/${TOKEN}${route}`, { redirect: "manual", ...options, headers: { "X-Person": person, Cookie: "servant=secret", ...options.headers } });
  const first = await (await ask("pat", "/")).text();
  assert.match(first, /Sign in/); assert.match(first, new RegExp(`action="/l/${TOKEN}/sign-in"`)); assert.match(first, new RegExp(`href="/l/${TOKEN}/help\\?a=1"`), "its own whole address is put under the prefix"); assert.match(first, /href="https:\/\/example\.gov:/);
  const signedIn = await ask("pat", "/sign-in", { method: "POST", body: "a=1", headers: { Origin: "null" } });
  assert.equal(signedIn.headers.get("location"), `/l/${TOKEN}/account`); assert.equal(signedIn.headers.get("set-cookie"), null);
  assert.match(await (await ask("pat", "/account")).text(), /Hello pat/);
  assert.match(await (await ask("jo", "/account")).text(), /Sign in/, "someone else with the same preview open is not signed in");
  assert.match(await (await ask("none", "/account")).text(), /Sign in/, "a project that didn't ask has no cookies kept");
  assert.equal((await ask("pat", "/account", { method: "PUT" })).status, 200); assert.equal((await ask("none", "/account", { method: "PUT" })).status, 405);
  assert.equal((await ask("pat", "/sign-out")).headers.get("location"), `/l/${TOKEN}/`);
  assert.deepEqual([...jars.pat], [["seen", "1"]]);
  keepCookies(jars.jo, ["a=b=c; Expires=Thu, 01 Jan 1970 00:00:00 GMT", "noname", "=x", "ok=b=c; Expires=Fri, 01 Jan 2100 00:00:00 GMT"]); assert.deepEqual([...jars.jo], [["ok", "b=c"]]);
  keepCookies(jars.jo, Array.from({ length: 200 }, (_, i) => `n${i}=1`)); assert.equal(jars.jo.size, 60);
});

test("a development server that is not there is a 502 in words", async t => {
  const { base, front } = await rig(t);
  front.devPort = await freePort();
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 502);
  assert.match(await res.text(), /isn't answering/);
});
