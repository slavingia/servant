// Live prototyping, the proxy (docs/live-prototyping.md): an app's development server (Expo's Metro), listening on
// 127.0.0.1, reached through this server by path. A server has one public address, so there is no hostname to give
// a development server; and a development server answers only at the root and builds root addresses in the page.
// So:
//   /l/<token>/<path>        everything a page asks for: scripts, split bundles, images, the hot reload sockets
//   /<path>?__l=<token>      the page itself, after its script has put the address back to the plain path the
//                            app's router expects. A reload asks for this, and is still ours by its token.
// The token is the whole permission (live-prototypes.mjs makes and checks them): nothing here reads a cookie or a
// header to decide who is asking. Pages are served sandboxed, with no origin, like prototypes and app previews.
import http from "node:http";
import net from "node:net";
import { BRIDGE, SHIM as STORAGE } from "./app-preview.mjs";

export const LIVE_TOKEN = /^[a-f0-9]{32}$/;
const PAGE_LIMIT = 20 * 1024 * 1024;

// Runs first in the page. PRE is "/l/<token>".
//   - the address becomes the plain path with the token as a query, and stays that way through pushState/replaceState
//   - every root address the page asks for gets PRE: fetch, XHR, WebSocket, EventSource, sendBeacon, src/href, url(…)
//   - what the hot reload client tells Metro about where its bundle came from loses PRE again: Metro resolves that
//     address as a file, and stops when it cannot
// Anything set in a way not covered here is put right by the observer at the end, once it is in the page.
export const LIVE_SHIM = String.raw`(function(){if(window.__servantLive)return;window.__servantLive=1;
var me=document.currentScript,PRE=me.getAttribute("data-prefix"),TOK=PRE.slice(3),HOST=location.host,HTTP=location.protocol+"//"+HOST,WSO=(location.protocol==="https:"?"wss://":"ws://")+HOST;
function inside(p){return p===PRE||p.indexOf(PRE+"/")===0||p.indexOf(PRE+"?")===0}
function fix(u){if(u&&typeof u==="object"&&typeof u.href==="string")u=u.href;if(typeof u!=="string")return u;
if(u.charAt(0)==="/"&&u.charAt(1)!=="/")return inside(u)?u:PRE+u;
var o=u.indexOf(HTTP+"/")===0?HTTP:u.indexOf(WSO+"/")===0?WSO:"";if(!o)return u;var p=u.slice(o.length);return inside(p)?u:o+PRE+p}
function css(t){return typeof t==="string"&&t.indexOf("url(")>=0?t.replace(/url\(\s*(["']?)(\/(?!\/)[^)"']*)\1\s*\)/g,function(m,q,u){return "url("+q+fix(u)+q+")"}):t}
function up(d){return typeof d==="string"?d.split("//"+HOST+PRE+"/").join("//"+HOST+"/"):d}
function tag(u){try{var x=new URL(u,HTTP+location.pathname+location.search);if(x.host!==HOST)return u;if(inside(x.pathname))x.pathname=x.pathname.slice(PRE.length)||"/";x.searchParams.set("__l",TOK);return x.pathname+x.search+x.hash}catch(e){return u}}
try{history.replaceState(history.state,"",tag(location.href))}catch(e){}
["pushState","replaceState"].forEach(function(k){var h=history[k];history[k]=function(s,t,u){return u==null?h.call(this,s,t):h.call(this,s,t,tag(String(u)))}});
var f=window.fetch;if(f)window.fetch=function(i,o){try{if(typeof i==="string"||i instanceof URL)i=fix(i);else if(i&&i.url){var n=fix(i.url);if(n!==i.url)i=new Request(n,i)}}catch(x){}return f.call(this,i,o)};
var xo=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(){var a=[].slice.call(arguments);a[1]=fix(a[1]);return xo.apply(this,a)};
function wrap(name,sends){var N=window[name];if(!N)return;function C(u,p){var s=arguments.length>1?new N(fix(u),p):new N(fix(u));if(sends){var send=s.send;s.send=function(d){return send.call(s,up(d))}}return s}
C.prototype=N.prototype;["CONNECTING","OPEN","CLOSING","CLOSED"].forEach(function(k){C[k]=N[k]});window[name]=C}
wrap("WebSocket",true);wrap("EventSource",false);
if(navigator.sendBeacon){var sb=navigator.sendBeacon;navigator.sendBeacon=function(u,d){return sb.call(navigator,fix(u),d)}}
function prop(P,k,g){var d=P&&Object.getOwnPropertyDescriptor(P.prototype,k);if(d&&d.set)Object.defineProperty(P.prototype,k,{configurable:true,enumerable:d.enumerable,get:d.get,set:function(v){d.set.call(this,g(v))}})}
[window.HTMLImageElement,window.HTMLScriptElement,window.HTMLSourceElement,window.HTMLMediaElement,window.HTMLIFrameElement,window.HTMLEmbedElement].forEach(function(P){prop(P,"src",fix)});
prop(window.HTMLLinkElement,"href",fix);prop(window.HTMLVideoElement,"poster",fix);
var sa=Element.prototype.setAttribute;Element.prototype.setAttribute=function(k,v){var n=String(k).toLowerCase();if(n==="style")v=css(String(v));else if((n==="src"||n==="poster"||(n==="href"&&this.tagName==="LINK"))&&this.tagName!=="A")v=fix(String(v));return sa.call(this,k,v)};
var sp=CSSStyleDeclaration.prototype.setProperty;CSSStyleDeclaration.prototype.setProperty=function(k,v,p){return sp.call(this,k,css(v),p)};
["backgroundImage","background","cssText","borderImage","borderImageSource","listStyleImage","maskImage","webkitMaskImage","content","src"].forEach(function(k){prop(window.CSSStyleDeclaration,k,css)});
var ir=CSSStyleSheet.prototype.insertRule;CSSStyleSheet.prototype.insertRule=function(r,i){return arguments.length>1?ir.call(this,css(r),i):ir.call(this,css(r))};
function mend(n){if(!n||n.nodeType!==1)return;var t=n.tagName;
if(t==="STYLE"){var c=n.textContent,d=css(c);if(d!==c)n.textContent=d;return}
if(t!=="A"){["src","poster"].concat(t==="LINK"?["href"]:[]).forEach(function(k){var v=n.getAttribute(k);if(v&&fix(v)!==v)sa.call(n,k,fix(v))})}
var s=n.getAttribute("style");if(s&&css(s)!==s)sa.call(n,"style",css(s))}
function form(n,b){try{var at=b&&b.getAttribute("formaction"),t=at!=null?b:n,k=at!=null?"formaction":"action",v=at!=null?at:n.getAttribute("action");
if(!v){var x=new URL(location.href);x.searchParams.delete("__l");v=x.pathname+x.search}var to=fix(v);if(to!==t.getAttribute(k))sa.call(t,k,to)}catch(e){}}
document.addEventListener("submit",function(e){form(e.target,e.submitter)},true);
if(window.HTMLFormElement){var fs=HTMLFormElement.prototype.submit;HTMLFormElement.prototype.submit=function(){form(this);return fs.call(this)}}
new MutationObserver(function(l){l.forEach(function(m){if(m.type==="attributes")mend(m.target);else if(m.type==="characterData")mend(m.target.parentNode);else [].forEach.call(m.addedNodes,function(n){if(n.nodeType===3)return mend(n.parentNode);mend(n);if(n.querySelectorAll)[].forEach.call(n.querySelectorAll("[src],[style],link[href],style"),mend)})})}).observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:["src","href","style","poster"]});
})()`;

// Also first in the page. A development server shows every uncaught error over the app (Expo's red screen), and a
// browser extension that puts its own script into every frame (a wallet, a password manager) can fail in ours, which
// has no origin: "Failed to connect to MetaMask" covered the app for anyone with that extension. An error is the
// extension's when the file it was thrown from, or a line of its stack, is at an extension address; those stop here,
// before the app's own listeners hear of them. The app's errors are untouched.
export const LIVE_QUIET_EXTENSIONS = String.raw`(function(){var EXT=/(?:chrome|moz|safari-web|ms-browser)-extension:\/\//;
function theirs(e){try{var r=e&&("reason" in e?e.reason:e.error);return EXT.test(String(e&&e.filename||""))||EXT.test(String(r&&r.stack||""))}catch(x){return false}}
function quiet(e){if(theirs(e)){e.stopImmediatePropagation();e.preventDefault()}}
window.addEventListener("error",quiet,true);window.addEventListener("unhandledrejection",quiet,true)})()`;

/** Which preview a request is for, and the path to ask its development server for. Null when it carries no token. */
export function liveTarget(rawUrl) {
  const raw = String(rawUrl || "");
  const under = /^\/l\/([a-f0-9]{32})(\/[^#]*)?$/.exec(raw);
  if (under) return { token: under[1], path: under[2] || "/", page: false, bare: !under[2] };
  if (!raw.includes("__l=")) return null;
  let url;
  try { url = new URL(raw, "http://server"); } catch { return null; }
  const token = url.searchParams.get("__l") || "";
  if (!LIVE_TOKEN.test(token)) return null;
  url.searchParams.delete("__l");
  return { token, path: url.pathname + url.search, page: true, bare: false };
}

// An app that answers with whole pages, such as a Rails one, signs people in with cookies, and a sandboxed page sends
// none. For a project that says so (`cookies` in its live block) they are kept here, in memory, for each person and
// preview: the app's own cookies go to the app and nowhere else, and the page never has them (docs/live-prototyping.md).
const COOKIES_MAX = 60, COOKIE_MAX = 8192;
export function keepCookies(jar, lines, now = Date.now()) {
  for (const line of [lines || []].flat()) {
    const [pair, ...rest] = String(line).split(";"), at = pair.indexOf("="), name = pair.slice(0, at).trim();
    if (at < 1 || pair.length > COOKIE_MAX || /[\x00-\x1f\x7f]/.test(pair)) continue;
    const said = key => rest.map(r => r.trim()).find(r => r.toLowerCase().startsWith(`${key}=`))?.slice(key.length + 1);
    const age = said("max-age"), until = said("expires");
    jar.delete(name);
    if (age !== undefined ? !(Number(age) > 0) : until && Date.parse(until) <= now) continue;
    jar.set(name, pair.slice(at + 1).trim());
    if (jar.size > COOKIES_MAX) jar.delete(jar.keys().next().value);
  }
}

/** An address of the development server's own, as a path; anything else as it is. */
const ownPath = (address, port) => { const own = new RegExp(`^https?://(?:localhost|127\\.0\\.0\\.1):${Number(port)}(?=[/?#]|$)`, "i"); return own.test(address) ? address.replace(own, "").replace(/^(?!\/)/, "/") : address; };

/** A page from the development server, made to work under /l/<token>/: root addresses in its tags, then our scripts first. */
export function liveHtml(text, token, port = 0) {
  const prefix = `/l/${token}`;
  const fixed = String(text)
    .replace(/(\s(?:src|href|action|formaction)=["'])(https?:\/\/[^"'\s>]+)/gi, (whole, start, address) => port ? start + ownPath(address, port) : whole)
    .replace(/(\s(?:src|href|poster|action|formaction)=["'])\/(?!\/)/gi, (whole, start) => `${start}${prefix}/`)
    .replace(/url\((["']?|&quot;|&#x27;)\/(?!\/)/g, (whole, quote) => `url(${quote}${prefix}/`);
  const first = `${STORAGE}<script data-servant-live data-prefix="${prefix}">${LIVE_SHIM}</script><script data-servant-quiet>${LIVE_QUIET_EXTENSIONS}</script>`;
  const bridge = BRIDGE.replace("<script data-servant-bridge>", `<script data-servant-bridge data-base="">`);
  const headed = /<head[^>]*>/i.test(fixed) ? fixed.replace(/<head[^>]*>/i, m => m + first) : first + fixed;
  return /<\/body>/i.test(headed) ? headed.replace(/<\/body>(?![\s\S]*<\/body>)/i, () => `${bridge}</body>`) : headed + bridge;
}

const HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"]);
// Nothing that says who the person is to Servant, or where they came from, reaches a development server.
const NOT_SENT = name => HOP.has(name) || name === "cookie" || name === "authorization" || name === "referer" || name === "host" || name === "origin"
  || name === "forwarded" || name.startsWith("x-forwarded-") || name.startsWith("cf-") || name.startsWith("x-servant-");
// A development server sets nothing on Servant's address and decides nothing about who may read its answers.
const NOT_KEPT = name => HOP.has(name) || name === "set-cookie" || name === "content-security-policy" || name === "content-security-policy-report-only"
  || name.startsWith("access-control-") || name === "x-frame-options" || name === "referrer-policy" || name === "x-robots-tag";
function upstreamHeaders(req, port) {
  const out = {};
  for (const [name, value] of Object.entries(req.headers)) if (!NOT_SENT(name)) out[name] = value;
  out.host = `localhost:${port}`;
  // Expo reads Origin as an address and fails on a sandboxed page's "null": it is told its own.
  if (req.headers.origin !== undefined) out.origin = `http://localhost:${port}`;
  return out;
}
const OURS = {
  "Access-Control-Allow-Origin": "*", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow, noarchive", "X-Content-Type-Options": "nosniff",
};
const SANDBOX = "sandbox allow-scripts allow-forms allow-popups allow-modals";
const plain = (req, res, status, body, headers = {}) => {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...OURS, ...headers });
  res.end(req.method === "HEAD" ? undefined : body);
};

/** Pass one request to the development server on `port`. `path` is what to ask it for (liveTarget). */
export function proxyLive(req, res, { port, path, token, cookies = null }) {
  const method = req.method || "GET", methods = ["GET", "HEAD", "POST", ...(cookies ? ["PUT", "PATCH", "DELETE"] : [])], allowed = [...methods, "OPTIONS"].join(", ");
  if (method === "OPTIONS") {
    res.writeHead(204, { ...OURS, "Access-Control-Allow-Methods": allowed, "Access-Control-Allow-Headers": req.headers["access-control-request-headers"] || "*", "Access-Control-Max-Age": "600", "Cache-Control": "no-store" });
    return res.end();
  }
  if (!methods.includes(method)) return plain(req, res, 405, "Method not allowed", { Allow: allowed });
  const headers = upstreamHeaders(req, port);
  if (cookies?.size) headers.cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  // Pages are changed on the way back, so they are asked for as they are, not compressed.
  headers["accept-encoding"] = "identity";
  const upstream = http.request({ host: "127.0.0.1", port, method, path, headers, agent: false }, incoming => {
    const kept = {};
    for (const [name, value] of Object.entries(incoming.headers)) if (!NOT_KEPT(name)) kept[name] = value;
    if (cookies) keepCookies(cookies, incoming.headers["set-cookie"]);
    if (typeof kept.location === "string") kept.location = ownPath(kept.location, port);
    // A redirect to a root path stays in the preview.
    if (typeof kept.location === "string" && /^\/(?!\/)/.test(kept.location)) kept.location = `/l/${token}${kept.location}`;
    const html = /^text\/html\b/i.test(incoming.headers["content-type"] || "");
    if (!html || method === "HEAD") {
      res.writeHead(incoming.statusCode || 502, { ...kept, ...(kept["cache-control"] ? {} : { "cache-control": "private, no-cache" }), ...OURS, ...(html ? { "Content-Security-Policy": SANDBOX } : {}) });
      // An event stream is passed on as it comes.
      res.flushHeaders?.();
      incoming.on("error", () => res.destroy());
      return incoming.pipe(res);
    }
    const chunks = [];
    let size = 0;
    incoming.on("data", chunk => { size += chunk.length; if (size > PAGE_LIMIT) { incoming.destroy(); if (!res.headersSent) plain(req, res, 502, "That page is too large to preview"); } else chunks.push(chunk); });
    incoming.on("error", () => { if (!res.headersSent) plain(req, res, 502, "The app's development server stopped answering"); else res.destroy(); });
    incoming.on("end", () => {
      if (res.headersSent) return;
      const body = Buffer.from(liveHtml(Buffer.concat(chunks).toString("utf8"), token, port));
      delete kept["content-length"]; delete kept["content-encoding"]; delete kept.etag; delete kept["last-modified"];
      res.writeHead(incoming.statusCode || 200, { ...kept, "content-length": String(body.length), "cache-control": "no-store", ...OURS, "Content-Security-Policy": SANDBOX });
      res.end(body);
    });
  });
  upstream.on("error", () => { if (!res.headersSent) plain(req, res, 502, "The app's development server isn't answering. Open the chat again to restart it."); else res.destroy(); });
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
  return undefined;
}

/**
 * Pass a WebSocket (Metro's /hot and /message) to the development server: the handshake is sent on as it came, and
 * then the two sockets are joined. Returns the pair's close function, or null when the request was refused.
 */
export function proxyLiveUpgrade(req, socket, head, { port, path, onClose = () => {} }) {
  if ((req.method || "GET") !== "GET" || String(req.headers.upgrade || "").toLowerCase() !== "websocket") {
    socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    return null;
  }
  const lines = [`GET ${path} HTTP/1.1`, `Host: localhost:${port}`, "Connection: Upgrade", "Upgrade: websocket", `Origin: http://localhost:${port}`];
  for (const [name, value] of Object.entries(req.headers)) {
    if (NOT_SENT(name) || /[\r\n]/.test(String(value))) continue;
    lines.push(`${name}: ${Array.isArray(value) ? value.join(", ") : value}`);
  }
  const upstream = net.connect(port, "127.0.0.1");
  let closed = false;
  const close = () => { if (closed) return; closed = true; upstream.destroy(); socket.destroy(); onClose(); };
  upstream.on("connect", () => {
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head?.length) upstream.write(head);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  upstream.on("error", () => { if (!closed && socket.writable && !upstream.bytesRead) socket.write("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n"); close(); });
  socket.on("error", close);
  upstream.on("close", close);
  socket.on("close", close);
  return close;
}
