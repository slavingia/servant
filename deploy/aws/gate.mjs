#!/usr/bin/env node
// The only thing the load balancer can reach. It lets a request in when the load balancer says, signed, that one of the
// team's named people sent it, serves the browser app's files, and passes the rest to Servant on localhost (docs/aws.md).
// Two addresses need no name: /healthz, and /l/<token>/, a live preview: its page runs in a sandbox that sends no
// cookies, so the load balancer can't know who it is. Servant made that token for someone signed in, and checks it.
// When the team file has "signIn", Servant asks people to sign in by itself and the load balancer doesn't. Then no
// request needs a name here, and Servant's own device keys decide. Its administration stays closed to the outside.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { doorOf } from "./settings.mjs";

const TYPES = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", json: "application/json", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", ico: "image/x-icon", webp: "image/webp", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", txt: "text/plain; charset=utf-8", wasm: "application/wasm" };
const HSTS = { "Strict-Transport-Security": "max-age=31536000" };
const PREVIEW = /^\/l\/[0-9a-f]{32}(\/|$)/;

/** Where a load balancer's public keys are (the address is another one in GovCloud). */
export const keyAddress = (region, kid) => region.startsWith("us-gov-")
  ? `https://s3-${region}.amazonaws.com/aws-elb-public-keys-prod-${region}/${kid}` : `https://public-keys.auth.elb.${region}.amazonaws.com/${kid}`;

/** who(header) => the signed-in person's email in small letters, or "" when the load balancer did not say so. */
export function createWho({ loadBalancer, region, now = Date.now, fetchImpl = fetch, keyUrl = keyAddress }) {
  const keys = new Map();
  const keyOf = kid => {
    if (!/^[A-Za-z0-9-]{8,64}$/.test(kid || "")) return Promise.reject(new Error("no key"));
    if (!keys.has(kid)) {
      if (keys.size > 20) keys.clear();
      const asked = fetchImpl(keyUrl(region, kid), { signal: AbortSignal.timeout(5000) }).then(async r => { if (!r.ok) throw new Error(`key ${r.status}`); return crypto.createPublicKey(await r.text()); });
      asked.catch(() => keys.delete(kid)); keys.set(kid, asked);
    }
    return keys.get(kid);
  };
  return async token => {
    try {
      const [head, body, signature] = String(token || "").split("."), read = part => JSON.parse(Buffer.from(part, "base64").toString("utf8"));
      const header = read(head);
      // Signed by our own load balancer: anyone can have one that signs things.
      if (header.alg !== "ES256" || header.signer !== loadBalancer || !(header.exp * 1000 > now())) return "";
      if (!crypto.verify("sha256", Buffer.from(`${head}.${body}`), { key: await keyOf(header.kid), dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64"))) return "";
      const claims = read(body);
      return typeof claims.email === "string" && [true, "true"].includes(claims.email_verified) ? claims.email.toLowerCase() : "";
    } catch { return ""; }
  };
}

/** The address the load balancer was called from: it adds it last, and anything before it is what the visitor sent. */
export const clientAddress = req => String(req.headers["x-forwarded-for"] || "").split(",").map(s => s.trim()).filter(s => net.isIP(s)).at(-1) || req.socket.remoteAddress || "";

export function createGate({ who, people, named = true, web = "", upstreamPort = 8787, tls, log = console }) {
  const headersFor = req => {
    const headers = { ...req.headers };
    for (const name of Object.keys(headers)) if (/^x-(amz|forwarded)/.test(name) || name === "x-servant-admin") delete headers[name];
    // The load balancer's own sign-in cookies are nobody else's business, least of all a prototype's.
    if (headers.cookie) { headers.cookie = headers.cookie.split(/;\s*/).filter(c => !/^AWSELB/.test(c)).join("; "); if (!headers.cookie) delete headers.cookie; }
    headers["cf-connecting-ip"] = clientAddress(req);
    return headers;
  };
  const mayPass = async req => {
    if (!named || PREVIEW.test(req.url || "")) return true;
    const email = await who(req.headers["x-amzn-oidc-data"]);
    return email && people().includes(email) ? true : email ? "stranger" : "nobody";
  };
  const file = pathname => {
    let name; try { name = decodeURIComponent(pathname); } catch { return null; }
    const at = web && path.join(web, path.normalize(`/${name}`));
    if (!at || name.includes("\0") || !at.startsWith(web + path.sep)) return null;
    for (const choice of [at, `${at}.html`, path.join(at, "index.html")]) try { if (fs.statSync(choice).isFile()) return choice; } catch { /* next */ }
    return null;
  };
  const sendFile = (req, res, at) => {
    res.writeHead(200, { ...HSTS, "Content-Type": TYPES[path.extname(at).slice(1)] || "application/octet-stream", "Cache-Control": at.includes("/_expo/static/") ? "private, max-age=31536000, immutable" : "no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(at).on("error", () => res.destroy()).pipe(res);
  };
  const handle = async (req, res) => {
    const pathname = (req.url || "/").split("?")[0], page = ["GET", "HEAD"].includes(req.method);
    if (pathname === "/healthz") {
      const up = await new Promise(resolve => http.get({ host: "127.0.0.1", port: upstreamPort, path: "/health", timeout: 2000, agent: false }, r => { r.resume(); resolve(r.statusCode === 200); }).on("error", () => resolve(false)).on("timeout", function () { this.destroy(); }));
      res.writeHead(up ? 200 : 503, { "Content-Type": "text/plain" }); return res.end(up ? "ready\n" : "starting\n");
    }
    const may = await mayPass(req);
    if (may !== true) {
      // 403, never 401: the app takes a 401 to mean this device was removed, and forgets its keys.
      const message = may === "stranger" ? "You are signed in, and not on this team's list. Ask the person who runs this server to add you." : "Your sign-in has ended. Load this page again to sign in.";
      res.writeHead(403, { ...HSTS, "Content-Type": /text\/html/.test(req.headers.accept || "") ? "text/plain; charset=utf-8" : "application/json", "Cache-Control": "no-store" });
      return res.end(/text\/html/.test(req.headers.accept || "") ? `${message}\n` : JSON.stringify({ error: { code: "sign_in_again", message } }));
    }
    if (/^\/admin(\/|$)/.test(pathname)) { res.writeHead(404); return res.end(); }
    if (page && (/^\/(_expo|assets)\//.test(pathname) || ["/sw.js", "/favicon.ico"].includes(pathname)) && !/[?&]__l=/.test(req.url)) { const at = file(pathname); if (at) return sendFile(req, res, at); }
    // The address by itself is the app. Servant's own page there is for an invite (?code=) and a live preview (?__l=).
    if (page && pathname === "/" && !/[?&](code|__l)=/.test(req.url)) { const at = file("/index.html"); if (at) return sendFile(req, res, at); }
    const upstream = http.request({ host: "127.0.0.1", port: upstreamPort, method: req.method, path: req.url, headers: headersFor(req), agent: false }, incoming => {
      // An address Servant doesn't know is a screen of the browser app, which routes it itself.
      if (incoming.statusCode === 404 && page && !/^\/(v1|api|l|p|a|ota)\//.test(pathname) && !/[?&]__l=/.test(req.url)) {
        const at = file(pathname) || file("/index.html");
        if (at) { incoming.resume(); return sendFile(req, res, at); }
      }
      res.writeHead(incoming.statusCode, { ...incoming.headers, ...HSTS });
      res.flushHeaders();
      incoming.on("error", () => res.destroy()).pipe(res);
    });
    upstream.on("error", error => {
      if (res.headersSent || res.destroyed) return res.destroy();
      log.error(`[gate] the server did not answer: ${error.code || error.message}`);
      res.writeHead(503, { "Retry-After": "5", "Content-Type": "application/json" }); res.end('{"error":{"code":"starting","message":"The server is starting. Try again in a moment"}}');
    });
    res.on("close", () => upstream.destroy());
    req.on("error", () => upstream.destroy()).pipe(upstream);
  };
  const onRequest = (req, res) => { handle(req, res).catch(error => { log.error(`[gate] ${error.message}`); res.destroy(); }); };
  const server = tls ? https.createServer(tls, onRequest) : http.createServer(onRequest);
  server.on("upgrade", async (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    if (await mayPass(req).catch(() => "nobody") !== true) return socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    const upstream = net.connect(upstreamPort, "127.0.0.1", () => {
      upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(headersFor(req)).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("close", () => upstream.destroy()); upstream.on("close", () => socket.destroy());
  });
  // Live events and agent replies stay open for as long as they run. Kept open longer than the load balancer keeps them.
  server.requestTimeout = 0; server.headersTimeout = 60_000; server.keepAliveTimeout = 130_000; // template.yaml: 120 seconds
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const FILE = "/etc/servant/settings.json", settings = JSON.parse(fs.readFileSync(FILE, "utf8"));
  const people = settings.team.people.map(email => email.toLowerCase());
  createGate({
    who: createWho({ loadBalancer: settings.loadBalancer, region: settings.region, ...(settings.test?.keys ? { keyUrl: (_, kid) => `${settings.test.keys}/${kid}` } : {}) }), people: () => people, named: doorOf(settings.team) !== "servant", web: "/opt/servant/web",
    // The load balancer doesn't check this certificate; it keeps what passes between the two from being read.
    tls: { cert: fs.readFileSync("/etc/servant/gate/cert.pem"), key: fs.readFileSync("/etc/servant/gate/key.pem") },
  }).listen(8443, () => console.log("[gate] ready"));
}
