const ROUTES = [/^\/health$/, /^\/join\/?$/, /^\/welcome$/, /^\/privacy$/, /^\/terms$/, /^\/support$/, /^\/robots\.txt$/,
  /^\/v1\//, /^\/ota\//, /^\/p\//, /^\/a\//, /^\/review\//, /^\/contact\//];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const prefix = `/${env.ORIGIN_KEY}`;
    if (!env.ORIGIN_KEY || !url.pathname.startsWith(`${prefix}/`)) return new Response('Not found', { status: 404 });
    const path = url.pathname.slice(prefix.length);
    if (!ROUTES.some(route => route.test(path))) return new Response('Not found', { status: 404 });
    const headers = new Headers(request.headers);
    const visitor = (headers.get('x-forwarded-for') || '').split(',')[0].trim() || headers.get('cf-connecting-ip') || '';
    for (const name of ['x-servant-admin', 'x-forwarded-for', 'x-real-ip', 'x-forwarded-host', 'forwarded']) headers.delete(name);
    if (visitor) headers.set('cf-connecting-ip', visitor);
    const body = ['GET', 'HEAD'].includes(request.method) ? undefined : request.body;
    try {
      return await env.SERVANT.fetch(`http://127.0.0.1:${env.ORIGIN_PORT}${path}${url.search}`, { method: request.method, headers, body, redirect: 'manual' });
    } catch {
      return Response.json({ error: 'Server unreachable' }, { status: 502 });
    }
  },
};
