import assert from 'node:assert/strict';

// Run against a preview with no provider keys. No writes to external services.
const origin = process.argv[2] ?? 'http://127.0.0.1:8787';
const request = (path, init = {}) => fetch(new URL(path, origin), { ...init, redirect: 'manual', signal: AbortSignal.timeout(15_000) });

for (const path of ['/demo', '/login', '/demo?role=client', '/demo?role=editor', '/dev']) {
  const response = await request(path);
  assert.equal(response.status, 200, path);
  const html = await response.text();
  assert.ok(html.includes(path === '/demo' || path === '/login' ? 'I’m a client.' : path === '/dev' ? 'Needs setup' : 'Open media review demo'), path);
}
const app = await request('/app');
assert.ok([303, 307].includes(app.status));
assert.equal(new URL(app.headers.get('location'), origin).pathname, '/login');
const failure = await request('/login?sign_in=failed');
assert.equal(failure.status, 200);
const loginHtml = await failure.text();
assert.ok(loginHtml.includes('Google sign-in did not complete'));
assert.ok(!loginHtml.includes('Dev workspace'));

for (const path of ['/api/projects', '/api/workspace', '/api/delivery/demo-forged']) {
  const response = await request(path, { headers: { cookie: 'kriv_mode=demo; kriv_session=fake' } });
  assert.equal(response.status, 503, path);
}
const mutation = await request('/api/projects?mode=demo', { method: 'POST',
  headers: { origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'demo-forged', action: 'approve' }) });
assert.equal(mutation.status, 503);
const login = await request('/api/auth/login');
assert.ok([303, 307].includes(login.status));
assert.equal(new URL(login.headers.get('location'), origin).pathname, '/login');

for (const name of ['preview', 'final']) {
  const response = await request(`/demo-media/${name}.mp4`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /video\/mp4/);
  assert.ok((await response.arrayBuffer()).byteLength > 1000);
}
console.log('PASS: customer sign-in, visible OAuth failure, demo/setup pages, missing-key redirects, real API isolation, and sample media.');
