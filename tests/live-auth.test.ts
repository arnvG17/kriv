import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mock, test } from 'node:test';
import { OAuth2Client } from 'google-auth-library';
import { Pool } from '@neondatabase/serverless';
import { NextRequest } from 'next/server';
import { GET, POST } from '../app/api/auth/[action]/route';
import { getLiveUser, signIn, signInDestination } from '../lib/live-auth';

test('Google callback creates an account and hashed session, restores the project destination, and sign-out revokes it', async () => {
  const settings = { APP_ORIGIN: 'https://kriv.example', DATABASE_URL: 'postgresql://test:fake@ep-example.neon.tech/kriv',
    GOOGLE_OAUTH_CLIENT_ID: 'test-client', GOOGLE_OAUTH_CLIENT_SECRET: 'test-secret' };
  const saved = { ...process.env };
  Object.assign(process.env, settings);
  const calls: { sql: string; values: unknown[] }[] = [];
  const sessions = new Map<string, string>();
  const user = { id: 'test-user', name: 'Test Editor', email: 'editor@example.com' };
  const query = async (sql: string, values: unknown[] = []) => {
    calls.push({ sql, values });
    if (sql.includes('INSERT INTO kriv_users')) return { rows: [{ id: user.id }] };
    if (sql.includes('INSERT INTO kriv_sessions')) sessions.set(values[0] as string, values[1] as string);
    if (sql.includes('DELETE FROM kriv_sessions WHERE token_hash')) sessions.delete(values[0] as string);
    if (sql.includes('JOIN kriv_users')) return { rows: sessions.has(values[0] as string) ? [user] : [] };
    return { rows: [] };
  };
  const connection = mock.method(Pool.prototype, 'connect', async () => ({ query, release() {} }));
  const read = mock.method(Pool.prototype, 'query', query);
  const token = mock.method(OAuth2Client.prototype, 'getToken', async () => ({ tokens: { id_token: 'provider-token' } }));
  let nonce = '';
  const verify = mock.method(OAuth2Client.prototype, 'verifyIdToken', async (options: { audience: string }) => {
    assert.equal(options.audience, settings.GOOGLE_OAUTH_CLIENT_ID);
    return { getPayload: () => ({ sub: 'google-user-id', email: user.email, email_verified: true, name: user.name, nonce }) };
  });
  try {
    const login = await GET(new NextRequest('https://kriv.example/api/auth/login?role=editor'), { params: Promise.resolve({ action: 'login' }) });
    const url = new URL(login.headers.get('location')!);
    nonce = url.searchParams.get('nonce')!;
    const cookie = login.headers.get('set-cookie')!;
    const oauth = /__Host-kriv_oauth=([^;]+)/.exec(cookie)![1];
    const callback = new NextRequest(`https://kriv.example/api/auth/callback?code=provider-code&state=${url.searchParams.get('state')}`, {
      headers: { cookie: `__Host-kriv_oauth=${oauth}; __Host-kriv_workspace=editor; __Host-kriv_destination=${encodeURIComponent('/app?project=project-id&tab=files')}` },
    });
    const response = await GET(callback, { params: Promise.resolve({ action: 'callback' }) });
    assert.equal(response.headers.get('location'), 'https://kriv.example/app?project=project-id&tab=files');
    assert.equal(signInDestination('//evil.example/app'), '/app');
    assert.equal(signInDestination('/app/../login'), '/app');
    assert.equal(signInDestination('/app?project=123&tab=files'), '/app?project=123&tab=files');
    const session = /__Host-kriv_session=([^;]+)/.exec(response.headers.get('set-cookie')!)![1];
    const hash = createHash('sha256').update(session).digest('hex');
    assert.ok(sessions.has(hash));
    assert.ok(!calls.some(call => call.values.includes(session)));
    assert.ok(calls.some(call => call.sql === 'COMMIT'));
    const authenticated = new NextRequest('https://kriv.example/api/auth/logout', {
      method: 'POST', headers: { cookie: `__Host-kriv_session=${session}`, origin: settings.APP_ORIGIN },
    });
    assert.deepEqual(await getLiveUser(authenticated), user);
    assert.equal((await POST(authenticated, { params: Promise.resolve({ action: 'logout' }) })).status, 303);
    assert.equal(await getLiveUser(authenticated), null);
    const before = calls.length;
    await assert.rejects(signIn('code', 'verifier', 'wrong-nonce'), /sign-in response has expired/);
    assert.equal(calls.length, before, 'nonce rejection must happen before any database change');
  } finally {
    for (const method of [connection, read, token, verify]) method.mock.restore();
    for (const key of Object.keys(settings)) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
});

test('callback reports cookie, state, consent and token failures without logging secrets', async () => {
  const settings = { APP_ORIGIN: 'https://kriv.example', DATABASE_URL: 'postgresql://test:fake@ep-example.neon.tech/kriv',
    GOOGLE_OAUTH_CLIENT_ID: 'test-client', GOOGLE_OAUTH_CLIENT_SECRET: 'test-secret' };
  const saved = { ...process.env };
  Object.assign(process.env, settings);
  const logs: string[] = [];
  const logger = mock.method(console, 'error', (value: string) => { logs.push(value); });
  const exchange = mock.method(OAuth2Client.prototype, 'getToken', async () => {
    throw { response: { data: { error: 'invalid_grant', error_description: 'sensitive-provider-detail' } } };
  });
  try {
    const cases = [
      { query: 'code=private-code&state=expected', cookie: '', reason: 'missing_cookie' },
      { query: 'code=private-code&state=other', cookie: '__Host-kriv_oauth=expected.private-verifier.private-nonce', reason: 'state_mismatch' },
      { query: 'error=access_denied', cookie: '', reason: 'google_declined' },
      { query: 'code=private-code&state=expected', cookie: '__Host-kriv_oauth=expected.private-verifier.private-nonce', reason: 'google_exchange' },
    ];
    for (const entry of cases) {
      const response = await GET(new NextRequest(`https://kriv.example/api/auth/callback?${entry.query}`, { headers: { cookie: entry.cookie } }), { params: Promise.resolve({ action: 'callback' }) });
      assert.equal(new URL(response.headers.get('location')!).searchParams.get('reason'), entry.reason);
      assert.match(response.headers.get('set-cookie')!, /__Host-kriv_oauth=;.*Max-Age=0/);
      assert.ok(logs.some(log => JSON.parse(log).reason === entry.reason));
    }
    assert.equal(exchange.mock.callCount(), 1, 'invalid browser state must be rejected before Google is contacted');
    assert.doesNotMatch(logs.join('\n'), /private-code|private-verifier|private-nonce|test-secret|sensitive-provider-detail/);
  } finally {
    logger.mock.restore(); exchange.mock.restore();
    for (const key of Object.keys(settings)) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
});
