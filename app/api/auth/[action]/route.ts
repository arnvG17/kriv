import { NextRequest, NextResponse } from 'next/server';
import { authCookie, authorization, endSession, safeEqual, setAuthCookie, signIn, signInDestination } from '../../../../lib/live-auth';
import { applicationOrigin, isLive, privateHeaders, sameOrigin } from '../../../../lib/http';

export const runtime = 'nodejs';
type Context = { params: Promise<{ action: string }> };

export async function GET(request: NextRequest, context: Context) {
  if (!isLive()) return new Response(null, { status: 303, headers: { ...privateHeaders, Location: '/login?sign_in=unavailable' } });
  const { action } = await context.params;
  if (action === 'login') {
    let flow;
    try { flow = await authorization(); }
    catch { return NextResponse.redirect(`${applicationOrigin()}/login?sign_in=failed`, { headers: privateHeaders }); }
    const response = NextResponse.redirect(flow.url, { headers: privateHeaders });
    setAuthCookie(response, 'oauth', `${flow.state}.${flow.codeVerifier}.${flow.nonce}`, 600);
    setAuthCookie(response, 'workspace', request.nextUrl.searchParams.get('role') === 'editor' ? 'editor' : 'client', 600);
    setAuthCookie(response, 'destination', signInDestination(request.nextUrl.searchParams.get('next')), 600);
    return response;
  }
  if (action !== 'callback') return new Response(null, { status: 404 });

  const role = request.cookies.get(authCookie('workspace'))?.value === 'editor' ? 'editor' : 'client';
  const destination = signInDestination(request.cookies.get(authCookie('destination'))?.value ?? null);
  const response = NextResponse.redirect(`${applicationOrigin()}${destination}`, { headers: privateHeaders });
  setAuthCookie(response, 'destination', '', 0);
  setAuthCookie(response, 'workspace', '', 0);
  setAuthCookie(response, 'oauth', '', 0);
  const [expected, verifier, nonce] = (request.cookies.get(authCookie('oauth'))?.value ?? '').split('.');
  const { searchParams } = request.nextUrl;
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  try {
    if (!code || !state || !verifier || !nonce || !safeEqual(expected, state)) throw new Error('Invalid sign-in response');
    const token = await signIn(code, verifier, nonce, request.cookies.get(authCookie('session'))?.value);
    setAuthCookie(response, 'session', token, 60 * 60 * 24 * 14);
  } catch {
    response.headers.set('Location', `${applicationOrigin()}/login?sign_in=failed&role=${role}`);
  }
  return response;
}

export async function POST(request: NextRequest, context: Context) {
  if (!isLive() || (await context.params).action !== 'logout') return new Response(null, { status: 404 });
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  try { await endSession(request); }
  catch { return new Response('Sign-out could not be verified. Please retry.', { status: 503, headers: privateHeaders }); }
  const response = NextResponse.redirect(`${applicationOrigin()}/login`, { status: 303, headers: privateHeaders });
  setAuthCookie(response, 'session', '', 0);
  setAuthCookie(response, 'oauth', '', 0);
  setAuthCookie(response, 'workspace', '', 0);
  setAuthCookie(response, 'destination', '', 0);
  return response;
}
