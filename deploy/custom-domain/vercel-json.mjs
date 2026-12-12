#!/usr/bin/env node
import { pathToFileURL } from 'node:url';

export const EXACT = ['/health', '/join', '/welcome', '/privacy', '/terms', '/support', '/robots.txt'];
export const TREES = ['/v1', '/ota', '/p', '/a', '/review', '/contact'];

export function vercelJson(origin) {
  const base = String(origin || '').replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9_-]{32,}$/.test(base)) throw new Error('Give the Worker address with its key: https://<worker>.<subdomain>.workers.dev/<key>');
  const noStore = [{ key: 'x-vercel-enable-rewrite-caching', value: '0' }, { key: 'Cache-Control', value: 'no-store' }];
  return {
    $schema: 'https://openapi.vercel.sh/vercel.json',
    framework: null,
    buildCommand: null,
    installCommand: null,
    outputDirectory: 'public',
    rewrites: [
      ...EXACT.map(source => ({ source, destination: base + source })),
      ...TREES.map(tree => ({ source: `${tree}/:path*`, destination: `${base}${tree}/:path*` })),
      { source: '/((?!_expo/|assets/|favicon\\.ico|sw\\.js).*)', destination: '/index.html' },
    ],
    headers: [
      ...EXACT.map(source => ({ source, headers: noStore })),
      ...TREES.map(tree => ({ source: `${tree}/:path*`, headers: noStore })),
      { source: '/:path*', headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'no-referrer' }] },
    ],
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  try { process.stdout.write(`${JSON.stringify(vercelJson(process.argv[2]), null, 2)}\n`); }
  catch (error) { console.error(error.message); process.exit(2); }
}
