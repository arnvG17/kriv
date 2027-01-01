import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NextRequest } from 'next/server';
import { GET as getProjects, POST as postProjects } from '../app/api/projects/route';
import { GET as getDelivery } from '../app/api/delivery/[id]/route';
import { GET as authGet, POST as authPost } from '../app/api/auth/[action]/route';
import { checkoutOrder } from '../lib/razorpay';
import { POST as mediaPost } from '../app/api/media/route';

const settings = ['DATABASE_URL', 'APP_ORIGIN', 'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'KRIV_PAYMENTS_ENABLED'] as const;
const saved = Object.fromEntries(settings.map(key => [key, process.env[key]]));
function restore() {
  for (const key of settings) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
}

test('unconfigured real APIs do not simulate success', async () => {
  try {
    for (const key of settings) delete process.env[key];
    const request = new NextRequest('http://127.0.0.1:3100/api/projects');
    assert.equal((await getProjects(request)).status, 503);
    const mutation = new NextRequest(request.url, { method: 'POST', body: JSON.stringify({ action: 'fund', id: 'demo-example' }) });
    assert.equal((await postProjects(mutation)).status, 503);
    assert.equal((await getDelivery(request, { params: Promise.resolve({ id: 'demo-example' }) })).status, 503);
    const login = await authGet(request, { params: Promise.resolve({ action: 'login' }) });
    assert.equal(login.headers.get('location'), '/login?sign_in=unavailable');
  } finally { restore(); }
});

test('configured APIs reject anonymous users and cross-origin sign-out', async () => {
  try {
    Object.assign(process.env, { DATABASE_URL: 'postgresql://test:fake@ep-example.neon.tech/kriv',
      APP_ORIGIN: 'https://kriv.example', GOOGLE_OAUTH_CLIENT_ID: 'test-id', GOOGLE_OAUTH_CLIENT_SECRET: 'test-secret' });
    const mutation = new NextRequest('https://kriv.example/api/projects', { method: 'POST', headers: { origin: 'https://kriv.example' }, body: '{}' });
    assert.equal((await postProjects(mutation)).status, 401);
    assert.equal((await mediaPost(mutation)).status, 401);
    assert.equal((await getDelivery(mutation, { params: Promise.resolve({ id: 'demo-anything' }) })).status, 401);
    const forged = new NextRequest('https://kriv.example/api/auth/logout', { method: 'POST', headers: { origin: 'https://evil.example' } });
    assert.equal((await authPost(forged, { params: Promise.resolve({ action: 'logout' }) })).status, 403);
    const logout = new NextRequest('https://kriv.example/api/auth/logout', { method: 'POST', headers: { origin: 'https://kriv.example' } });
    const response = await authPost(logout, { params: Promise.resolve({ action: 'logout' }) });
    assert.equal(response.status, 303);
    assert.match(response.headers.get('set-cookie')!, /Max-Age=0/i);
    assert.match(response.headers.get('set-cookie')!, /HttpOnly/i);
    assert.match(response.headers.get('set-cookie')!, /Secure/i);
  } finally { restore(); }
});

test('OAuth starts with PKCE and rejects callbacks without matching state', async () => {
  try {
    Object.assign(process.env, { DATABASE_URL: 'postgresql://test:fake@ep-example.neon.tech/kriv',
      APP_ORIGIN: 'https://kriv.example', GOOGLE_OAUTH_CLIENT_ID: 'test-id', GOOGLE_OAUTH_CLIENT_SECRET: 'test-secret' });
    const request = new NextRequest('https://kriv.example/api/auth/login?role=editor');
    const response = await authGet(request, { params: Promise.resolve({ action: 'login' }) });
    const destination = new URL(response.headers.get('location')!);
    assert.equal(destination.hostname, 'accounts.google.com');
    assert.equal(destination.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(destination.searchParams.get('state'));
    assert.ok(destination.searchParams.get('nonce'));
    assert.equal(destination.searchParams.get('prompt'), 'select_account');
    assert.equal(destination.searchParams.get('redirect_uri'), 'https://kriv.example/api/auth/callback');
    assert.match(response.headers.get('set-cookie')!, /__Host-kriv_oauth/);
    assert.match(response.headers.get('set-cookie')!, /__Host-kriv_workspace=editor/);
    const rejected = await authGet(new NextRequest('https://kriv.example/api/auth/callback?code=bad&state=bad'), { params: Promise.resolve({ action: 'callback' }) });
    assert.equal(rejected.headers.get('location'), 'https://kriv.example/login?sign_in=failed&role=client&reason=missing_cookie');
    assert.ok(!rejected.headers.get('set-cookie')?.includes('kriv_session'));
  } finally { restore(); }
});

test('checkout without service setup fails before making an order or database write', async () => {
  try {
    for (const key of settings) delete process.env[key];
    await assert.rejects(checkoutOrder('demo-example', { id: 'fake', name: 'Test', email: 'test@example.com' }), /Payments are not enabled/);
  } finally { restore(); }
});
