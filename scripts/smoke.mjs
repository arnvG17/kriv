import assert from 'node:assert/strict';

// Run against an unconfigured local server. No external writes or fake sign-in.
const origin = process.argv[2] ?? 'http://127.0.0.1:8787';
const request = (path, init = {}) => fetch(new URL(path, origin), { ...init, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
const login = await request('/login');
assert.equal(login.status, 200);
const html = await login.text();
assert.ok(html.includes('Google sign-in unavailable'));
assert.ok(!html.includes('Try demo'));
for (const path of ['/demo','/demo?role=editor','/dev']) {
  const response = await request(path);
  assert.ok([303,307].includes(response.status), path);
  assert.equal(new URL(response.headers.get('location'), origin).pathname, '/app');
}
const app = await request('/app');
assert.ok([303,307].includes(app.status));
assert.equal(new URL(app.headers.get('location'), origin).pathname, '/login');
for (const path of ['/api/projects','/api/workspace','/api/delivery/11111111-1111-1111-1111-111111111111']) {
  const response = await request(path, { headers: { cookie: 'kriv_session=fake' } });
  assert.equal(response.status, 503, path);
}
for (const name of ['preview','final']) assert.equal((await request(`/demo-media/${name}.mp4`)).status, 404);
console.log('PASS: real login boundary, retired demo/setup redirects, authenticated API isolation, and no sample media.');
