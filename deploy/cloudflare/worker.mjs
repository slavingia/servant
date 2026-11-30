// The bare address of the web deployment. The web export puts the app at /index.html and the homepage at
// /site/index.html, so "/" has to be told apart from the app: it shows the homepage. Every other address is
// served straight from the static files (wrangler.jsonc) and never reaches this worker.
//
// HOME_GATE=key keeps a homepage that is not ready for the public out of sight: "/" answers 404 unless the
// address carries a `key` query (any value), the way a link shared by hand does. It hides the page; it is not
// a password, and nothing private belongs on the page.
const NOT_FOUND = '<!doctype html><meta name="robots" content="noindex"><title>404</title><h1>404</h1><p>This page could not be found.</p>';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/") return env.ASSETS.fetch(request);
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    if (env.HOME_GATE === "key" && !url.searchParams.has("key")) {
      return new Response(request.method === "HEAD" ? null : NOT_FOUND, { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
    }
    const page = await env.ASSETS.fetch(new Request(new URL("/site", url), { method: request.method, headers: request.headers }));
    // No homepage in this build: open the app.
    if (page.status === 404) return env.ASSETS.fetch(new Request(new URL("/index.html", url), { method: request.method, headers: request.headers }));
    const headers = new Headers(page.headers);
    // The page must be asked for again each time, so a new deploy or a changed gate shows at once.
    headers.set("Cache-Control", "no-cache");
    return new Response(page.body, { status: page.status, headers });
  },
};
