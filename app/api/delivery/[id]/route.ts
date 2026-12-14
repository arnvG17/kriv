import type { NextRequest } from 'next/server';
import { isLive, RequestError } from '../../../../lib/http';
import { requireLiveUser } from '../../../../lib/live-auth';
import { authorizeDelivery } from '../../../../lib/live-media';

export const runtime = 'nodejs';

/** Every playback and download is scoped to a real project participant. */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
  if (!isLive()) return new Response('Connected delivery is not configured.', { status: 503, headers });
  try {
    const { id } = await context.params;
    const user = await requireLiveUser(request);
    const kind = request.nextUrl.searchParams.get('preview') === '1' ? 'preview' : request.nextUrl.searchParams.has('source') ? 'source' : 'final';
    const version = request.nextUrl.searchParams.has('v') ? Number(request.nextUrl.searchParams.get('v')) : undefined;
    const sourceId = request.nextUrl.searchParams.get('file') ?? undefined;
    const url = await authorizeDelivery(id, user, kind, version, sourceId);
    return new Response(null, { status: 302, headers: { ...headers, Location: url } });
  } catch (error) {
    return new Response(error instanceof RequestError ? error.message : 'Delivery is temporarily unavailable.',
      { status: error instanceof RequestError ? error.status : 503, headers });
  }
}
