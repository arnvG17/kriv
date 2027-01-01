import assert from 'node:assert/strict';

// No external writes or fake sign-in. --configured also checks a live deployment.
const origin = process.argv.slice(2).find(value => !value.startsWith('--')) ?? 'http://127.0.0.1:8787';
const configured = process.argv.includes('--configured');
const request = (path, init = {}) => fetch(new URL(path, origin), { ...init, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
const entrance = await request('/');
assert.equal(entrance.status, 200);
const entryHtml = await entrance.text();
assert.ok(entryHtml.includes('/login?role=client') && entryHtml.includes('/login?role=editor'));
const login = await request('/login?role=client');
assert.equal(login.status, 200);
const html = await login.text();
assert.ok(html.includes(configured ? 'Continue with Google' : 'Google sign-in unavailable'));
assert.ok(!html.includes('Try demo'));
const editorLogin = await request('/login?role=editor');
assert.equal(editorLogin.status, 200);
assert.ok((await editorLogin.text()).includes('EDITOR DESK'));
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
  assert.equal(response.status, configured ? 401 : 503, path);
}
if (configured) {
  const response = await request('/api/auth/login?next=%2Fapp%3Fview%3Deditors');
  assert.ok([302, 303, 307].includes(response.status));
  const url = new URL(response.headers.get('location'));
  assert.equal(url.origin, 'https://accounts.google.com');
  assert.equal(url.searchParams.get('redirect_uri'), `${origin}/api/auth/callback`);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  for (const key of ['state', 'nonce', 'code_challenge']) assert.ok(url.searchParams.get(key));
  const cookie = response.headers.get('set-cookie') ?? '';
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
  if (origin.startsWith('https:')) assert.match(cookie, /Secure/i);
}
for (const name of ['preview','final']) assert.equal((await request(`/demo-media/${name}.mp4`)).status, 404);
  console.log(`PASS: ${configured ? 'configured Google authorization, ' : ''}real login boundary, retired demo/setup redirects, authenticated API isolation, and no legacy demo exports.`);
