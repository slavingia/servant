// A stand-in for an app's development server, for tests and for scripts/live-prototyping-e2e.mjs: no Expo, no
// install. It behaves the way Metro does where it matters to the proxy (live-proxy.mjs): it answers only at the
// root, its page asks for root addresses, and it tells the page over a WebSocket at /hot when a file changed.
//   node live-fixture.mjs --port 8081      serves the folder it is started in; the page shows the words in app.txt
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const FAKE_DEV_SERVER = fileURLToPath(import.meta.url);
/** The `live` block for a project whose app is this stand-in. */
export const fakeLive = (extra = {}) => ({ install: ["node", "-e", "require('fs').writeFileSync('installed.txt','yes')"], command: [process.execPath, FAKE_DEV_SERVER, "--port", "{port}"], ...extra });

const frame = text => { const body = Buffer.from(text); return Buffer.concat([Buffer.from(body.length < 126 ? [0x81, body.length] : [0x81, 126, body.length >> 8, body.length & 255]), body]); };
// Text frames from a browser, unmasked. Enough for short messages.
function* frames(buffer) {
  let at = 0;
  while (buffer.length - at >= 2) {
    const op = buffer[at] & 15, masked = buffer[at + 1] & 128;
    let length = buffer[at + 1] & 127, head = 2;
    if (length === 126) { if (buffer.length - at < 4) return; length = buffer.readUInt16BE(at + 2); head = 4; }
    const total = head + (masked ? 4 : 0) + length;
    if (buffer.length - at < total) return;
    const mask = masked ? buffer.subarray(at + head, at + head + 4) : null;
    const body = Buffer.from(buffer.subarray(at + head + (masked ? 4 : 0), at + total));
    if (mask) for (let i = 0; i < body.length; i++) body[i] ^= mask[i % 4];
    at += total;
    yield { op, text: body.toString("utf8"), used: at };
  }
}

const PAGE = words => `<!doctype html><html><head><meta charset="utf-8"><title>Example app</title>
<link rel="stylesheet" href="/app.css"></head><body>
<img src="/assets/logo.svg" alt="Logo" width="48" height="48">
<h1 id="words">${words.replace(/[<&]/g, "")}</h1>
<p id="where"></p><p id="loaded"></p>
<button id="next">Refund status</button>
<script src="/bundle.js"></script></body></html>`;
// What a development build does in the page: root addresses for everything, a socket for changes, the router's pushState.
const BUNDLE = `window.__loadedAt = window.__loadedAt || Date.now();
var where = document.getElementById("where"), words = document.getElementById("words");
function show() { where.textContent = "Screen: " + location.pathname; }
show();
document.getElementById("next").addEventListener("click", function () { history.pushState({}, "", "/refund-status"); show(); });
addEventListener("popstate", show);
fetch("/chunk.js").then(function (r) { return r.text(); }).then(function (t) { document.getElementById("loaded").textContent = t; });
var socket = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/hot");
socket.onopen = function () { socket.send(JSON.stringify({ type: "register-entrypoints", entryPoints: [document.currentScript ? document.currentScript.src : location.protocol + "//" + location.host + "/bundle.js"] })); };
socket.onmessage = function (m) { var d = JSON.parse(m.data); if (d.type === "update") words.textContent = d.words; window.__hot = (window.__hot || []).concat(d); };
`;

if (process.argv[1] && path.resolve(process.argv[1]) === FAKE_DEV_SERVER) {
  const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
  const file = path.join(process.cwd(), "app.txt");
  const words = () => { try { return fs.readFileSync(file, "utf8").trim(); } catch { return "No app.txt here"; } };
  const sockets = new Set(), seen = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://dev");
    const send = (status, type, body, headers = {}) => { res.writeHead(status, { "Content-Type": type, ...headers }); res.end(req.method === "HEAD" ? undefined : body); };
    if (url.pathname === "/bundle.js") return send(200, "application/javascript", BUNDLE);
    if (url.pathname === "/chunk.js") return send(200, "application/javascript", "Split bundle loaded");
    if (url.pathname === "/app.css") return send(200, "text/css", "body{font:16px system-ui;margin:0;padding:24px;background:#f0f7ff}h1{font-size:26px}button{font:600 16px system-ui;padding:12px 16px}");
    if (url.pathname === "/assets/logo.svg") return send(200, "image/svg+xml", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#005ea2"/></svg>`);
    if (url.pathname === "/seen") return send(200, "application/json", JSON.stringify(seen));
    if (url.pathname === "/moved") return send(302, "text/plain", "", { Location: "/refund-status" });
    if (url.pathname === "/events") { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.write("data: first\n\n"); const t = setTimeout(() => res.end("data: second\n\n"), 150); res.on("close", () => clearTimeout(t)); return undefined; }
    if (url.pathname === "/echo") {
      const chunks = [];
      req.on("data", c => chunks.push(c));
      return req.on("end", () => send(200, "application/json", JSON.stringify({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() }), { "Set-Cookie": "dev=1", "Access-Control-Allow-Origin": "http://elsewhere.example" }));
    }
    if (/\.[a-z0-9]+$/i.test(url.pathname)) return send(404, "text/plain", "Not found");
    // Like a router: every other path is the app's page.
    return send(200, "text/html; charset=utf-8", PAGE(words()));
  });
  server.on("upgrade", (req, socket) => {
    const accept = crypto.createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.write(frame(JSON.stringify({ type: "hello", path: req.url, origin: req.headers.origin || "", cookie: req.headers.cookie || "" })));
    sockets.add(socket);
    let pending = Buffer.alloc(0);
    socket.on("data", chunk => {
      pending = Buffer.concat([pending, chunk]);
      let used = 0;
      for (const f of frames(pending)) { used = f.used; if (f.op === 8) return socket.end(); if (f.op === 1) { seen.push(f.text); socket.write(frame(JSON.stringify({ type: "echo", text: f.text }))); } }
      pending = pending.subarray(used);
    });
    const gone = () => sockets.delete(socket);
    socket.on("close", gone); socket.on("error", gone);
  });
  // Saving app.txt reaches every open page, the way hot reload does.
  let last = words();
  const timer = setInterval(() => { const now = words(); if (now === last) return; last = now; for (const socket of sockets) socket.write(frame(JSON.stringify({ type: "update", words: now }))); }, 100);
  const quit = () => { clearInterval(timer); for (const socket of sockets) socket.destroy(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 500).unref(); };
  process.on("SIGTERM", quit); process.on("SIGINT", quit);
  server.listen(port, "127.0.0.1", () => console.log(`Fake development server on http://localhost:${port}`));
}
