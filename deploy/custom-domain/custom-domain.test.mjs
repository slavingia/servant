import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './worker.mjs';
import { vercelJson, EXACT, TREES } from './vercel-json.mjs';

const KEY = 'k'.repeat(48);
const env = (seen = []) => ({ ORIGIN_KEY: KEY, ORIGIN_PORT: '8787', SERVANT: { fetch: async (url, init) => { seen.push({ url, init }); return new Response('ok'); } } });
const ask = (path, init, e = env()) => worker.fetch(new Request(`https://w.example.workers.dev${path}`, init), e);

test('the worker answers only under its key', async () => {
  assert.equal((await ask('/health')).status, 404);
  assert.equal((await ask('/wrong/health')).status, 404);
  assert.equal((await ask(`/${KEY}/health`)).status, 200);
  assert.equal((await ask('/health', undefined, { ...env(), ORIGIN_KEY: '' })).status, 404);
});

test('the worker forwards the public routes and nothing else', async () => {
  for (const path of ['/health', '/join', '/v1/secure', '/v1/server', '/ota/manifest', '/l/abc/index.html', '/privacy']) {
    assert.equal((await ask(`/${KEY}${path}`)).status, 200, path);
  }
  for (const path of ['/p/abc/index.html', '/a/example-app/', '/review/abc', '/admin/releases', '/admin', '/ready', '/', '/v1', '/api/v1/me']) {
    assert.equal((await ask(`/${KEY}${path}`)).status, 404, path);
  }
});

test('the worker sends the path, query, body and visitor address to the local server', async () => {
  const seen = [];
  await ask(`/${KEY}/v1/secure?x=1`, { method: 'POST', body: 'sealed', headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1', 'x-servant-admin': '1' } }, env(seen));
  const [{ url, init }] = seen;
  assert.equal(url, 'http://127.0.0.1:8787/v1/secure?x=1');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.get('cf-connecting-ip'), '203.0.113.9');
  assert.equal(init.headers.get('x-servant-admin'), null);
  assert.equal(init.headers.get('x-forwarded-for'), null);
  assert.equal(await new Response(init.body).text(), 'sealed');
});

test('a server that cannot be reached is a 502, not an exception', async () => {
  const down = { ...env(), SERVANT: { fetch: async () => { throw new Error('tunnel down'); } } };
  assert.equal((await ask(`/${KEY}/health`, undefined, down)).status, 502);
});

test('vercel.json sends each public route to the worker and everything else to the app', () => {
  const origin = `https://w.example.workers.dev/${KEY}`;
  const config = vercelJson(`${origin}/`);
  assert.equal(config.rewrites.length, EXACT.length + TREES.length + 1);
  assert.deepEqual(config.rewrites[0], { source: '/health', destination: `${origin}/health` });
  assert.ok(config.rewrites.some(r => r.source === '/v1/:path*' && r.destination === `${origin}/v1/:path*`));
  assert.equal(config.rewrites.at(-1).destination, '/index.html');
  assert.ok(!config.rewrites.some(r => r.source.startsWith('/admin')));
  assert.throws(() => vercelJson('https://w.example.workers.dev'), /with its key/);
  assert.throws(() => vercelJson('http://w.example.workers.dev/' + KEY), /with its key/);
});
