// The personal address on Cloudflare: the pages in public/ are static files, and the server's four public route
// families are forwarded to the Mac's tunnel. wrangler.jsonc sends only those four here first; any other address
// that is not a file ends as a plain 404. Nothing forwarded is cached, and /admin is never forwarded.
const ORIGIN = "https://personal.servant.com";
const ROUTES = [/^\/health$/, /^\/join$/, /^\/v1(\/|$)/, /^\/ota(\/|$)/];
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" };

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (!ROUTES.some(route => route.test(url.pathname))) return new Response("Not found", { status: 404, headers: HEADERS });
    const headers = new Headers(request.headers);
    headers.delete("x-servant-admin");
    const body = ["GET", "HEAD"].includes(request.method) ? undefined : request.body;
    let answer;
    try {
      answer = await fetch(`${ORIGIN}${url.pathname}${url.search}`, { method: request.method, headers, body, redirect: "manual", cf: { cacheTtl: 0 }, ...(body ? { duplex: "half" } : {}) });
    } catch {
      return Response.json({ error: "Server unreachable" }, { status: 502, headers: HEADERS });
    }
    const out = new Headers(answer.headers);
    for (const [name, value] of Object.entries(HEADERS)) out.set(name, value);
    return new Response(answer.body, { status: answer.status, statusText: answer.statusText, headers: out });
  },
};
