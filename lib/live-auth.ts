import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { OAuth2Client, CodeChallengeMethod } from 'google-auth-library';
import type { NextRequest, NextResponse } from 'next/server';
import { query, transaction } from './database';
import { applicationOrigin, RequestError, required } from './http';

export type LiveUser = { id: string; name: string; email: string };

export class AuthFailure extends Error {
  constructor(readonly reason: string, message: string) { super(message); }
}

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');
export function signInDestination(value: string | null) {
  if (!value || !value.startsWith('/app')) return '/app';
  try { const url = new URL(value, applicationOrigin()); return url.origin === applicationOrigin() && url.pathname === '/app' ? `${url.pathname}${url.search}` : '/app'; }
  catch { return '/app'; }
}
export function safeEqual(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

const secure = () => applicationOrigin().startsWith('https:');
export const authCookie = (name: string) => `${secure() ? '__Host-' : ''}kriv_${name}`;
export function setAuthCookie(response: NextResponse, name: string, value: string, maxAge: number) {
  response.cookies.set(authCookie(name), value, { httpOnly: true, sameSite: 'lax', secure: secure(), path: '/', maxAge });
}

export async function getLiveUser(request: NextRequest): Promise<LiveUser | null> {
  const token = request.cookies.get(authCookie('session'))?.value;
  if (!token || !/^[a-zA-Z0-9_-]{43}$/.test(token)) return null;
  const result = await query<LiveUser>(`SELECT u.id, u.name, u.email FROM kriv_sessions s JOIN kriv_users u ON u.id=s.user_id
    WHERE s.token_hash=$1 AND s.expires_at > now()`, [hash(token)]);
  return result.rows[0] ?? null;
}

export async function endSession(request: NextRequest) {
  const token = request.cookies.get(authCookie('session'))?.value;
  if (token) await query('DELETE FROM kriv_sessions WHERE token_hash=$1', [hash(token)]);
}

export async function requireLiveUser(request: NextRequest) {
  const user = await getLiveUser(request);
  if (!user) throw new RequestError('Sign in to continue.', 401);
  return user;
}

export function googleOAuthClient() {
  return new OAuth2Client({
    clientId: required('GOOGLE_OAUTH_CLIENT_ID'),
    clientSecret: required('GOOGLE_OAUTH_CLIENT_SECRET'),
    redirectUri: `${applicationOrigin()}/api/auth/callback`,
    // The Node HTTP transport leaves Google's gzip token response encoded in
    // workerd. Native fetch handles response decoding in both supported runtimes.
    transporterOptions: { fetchImplementation: (...args) => globalThis.fetch(...args) },
  });
}

export async function authorization() {
  const client = googleOAuthClient();
  const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
  const state = randomToken();
  const nonce = randomToken();
  const url = client.generateAuthUrl({
    scope: ['openid', 'email', 'profile'], state, code_challenge: codeChallenge, code_challenge_method: CodeChallengeMethod.S256,
    nonce, prompt: 'select_account',
  });
  return { url, state, codeVerifier, nonce };
}

async function authStep<T>(step: string, work: () => Promise<T>): Promise<T> {
  try { return await work(); }
  catch (error) {
    const failure = error as { response?: { data?: { error?: unknown } } };
    const provider = failure?.response?.data?.error;
    // Never log the SDK error object: it includes authorization codes and secrets.
    console.error(JSON.stringify({ event: 'google_auth_failed', step,
      provider: typeof provider === 'string' && /^[a-z_]{1,60}$/.test(provider) ? provider : undefined }));
    throw new AuthFailure(step === 'token_exchange' ? 'google_exchange' : step === 'identity_verification' ? 'google_identity' : 'account_session', 'Sign-in could not complete.');
  }
}

export async function signIn(code: string, verifier: string, nonce: string, previousToken?: string) {
  const client = googleOAuthClient();
  const { tokens } = await authStep('token_exchange', () => client.getToken({ code, codeVerifier: verifier }));
  if (!tokens.id_token) throw new AuthFailure('missing_identity', 'Google did not return an identity token.');
  const ticket = await authStep('identity_verification', () => client.verifyIdToken({ idToken: tokens.id_token!, audience: required('GOOGLE_OAUTH_CLIENT_ID') }));
  const identity = ticket.getPayload();
  if (!identity?.sub || !identity.email || !identity.email_verified) throw new AuthFailure('unverified_email', 'A verified Google email is required.');
  if (!identity.nonce || !safeEqual(identity.nonce, nonce)) throw new AuthFailure('nonce_mismatch', 'The sign-in response has expired. Please try again.');
  const token = randomToken();
  await authStep('account_session', () => transaction(async client => {
    const result = await query<{ id: string }>(`INSERT INTO kriv_users(google_sub, name, email) VALUES ($1,$2,$3)
      ON CONFLICT (google_sub) DO UPDATE SET name=excluded.name,email=excluded.email RETURNING id`,
    [identity.sub, (identity.name || identity.email!.split('@')[0]).slice(0, 100), identity.email], client);
    if (previousToken) await query('DELETE FROM kriv_sessions WHERE token_hash=$1', [hash(previousToken)], client);
    await query('DELETE FROM kriv_sessions WHERE user_id=$1 AND expires_at <= now()', [result.rows[0].id], client);
    await query(`INSERT INTO kriv_sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+ interval '14 days')`,
      [hash(token), result.rows[0].id], client);
  }));
  return token;
}
