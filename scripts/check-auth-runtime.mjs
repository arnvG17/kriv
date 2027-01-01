import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

await mkdir('.kriv', { recursive: true });
await build({ entryPoints: ['scripts/auth-runtime-worker.ts'], bundle: true,
  outfile: '.kriv/auth-runtime-worker.mjs', format: 'esm', platform: 'node', external: ['node:*'],
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" } });
const bindings = Object.fromEntries(['DATABASE_URL','APP_ORIGIN','GOOGLE_OAUTH_CLIENT_ID','GOOGLE_OAUTH_CLIENT_SECRET'].map(key => {
  assert.ok(process.env[key], `Configure ${key} first.`);
  return [key, process.env[key]];
}));
const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, scriptPath: '.kriv/auth-runtime-worker.mjs',
  compatibilityDate: '2026-12-08', compatibilityFlags: ['nodejs_compat','global_fetch_strictly_public'], bindings }));
try {
  const response = await mf.dispatchFetch('http://localhost/');
  assert.equal(response.status, 200, 'Authentication runtime probe failed.');
  const result = await response.json();
  assert.equal(result.tokenResponse, 'invalid_grant', 'Google token errors must decode as JSON. Check credentials and HTTP transport.');
  assert.equal(result.certificates, true);
  assert.equal(result.databaseTransaction, true);
  console.log('PASS workerd: Google token JSON decoding, signing certificates and read-only Neon session transaction.');
  console.log('The invalid authorization code is intentionally rejected; no account or session is created.');
} finally { await mf.dispose(); }
