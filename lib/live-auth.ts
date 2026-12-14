import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { OAuth2Client, CodeChallengeMethod } from 'google-auth-library';
import type { NextRequest, NextResponse } from 'next/server';
import { query, transaction } from './database';
import { applicationOrigin, RequestError, required } from './http';

export type LiveUser = { id: string; name: string; email: string };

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

function google() {
  return new OAuth2Client(required('GOOGLE_OAUTH_CLIENT_ID'), required('GOOGLE_OAUTH_CLIENT_SECRET'), `${applicationOrigin()}/api/auth/callback`);
}

export async function authorization() {
  const client = google();
  const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
  const state = randomToken();
  const nonce = randomToken();
  const url = client.generateAuthUrl({
    scope: ['openid', 'email', 'profile'], state, code_challenge: codeChallenge, code_challenge_method: CodeChallengeMethod.S256,
    nonce, prompt: 'select_account',
  });
  return { url, state, codeVerifier, nonce };
}

export async function signIn(code: string, verifier: string, nonce: string, previousToken?: string) {
  const client = google();
  const { tokens } = await client.getToken({ code, codeVerifier: verifier });
  if (!tokens.id_token) throw new RequestError('Google did not return an identity token.');
  const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: required('GOOGLE_OAUTH_CLIENT_ID') });
  const identity = ticket.getPayload();
  if (!identity?.sub || !identity.email || !identity.email_verified) throw new RequestError('A verified Google email is required.');
  if (!identity.nonce || !safeEqual(identity.nonce, nonce)) throw new RequestError('The sign-in response has expired. Please try again.');
  const token = randomToken();
  await transaction(async client => {
    const result = await query<{ id: string }>(`INSERT INTO kriv_users(google_sub, name, email) VALUES ($1,$2,$3)
      ON CONFLICT (google_sub) DO UPDATE SET name=excluded.name,email=excluded.email RETURNING id`,
    [identity.sub, (identity.name || identity.email!.split('@')[0]).slice(0, 100), identity.email], client);
    if (previousToken) await query('DELETE FROM kriv_sessions WHERE token_hash=$1', [hash(previousToken)], client);
    await query('DELETE FROM kriv_sessions WHERE user_id=$1 AND expires_at <= now()', [result.rows[0].id], client);
    await query(`INSERT INTO kriv_sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+ interval '14 days')`,
      [hash(token), result.rows[0].id], client);
  });
  return token;
}
