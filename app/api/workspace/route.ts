import { NextRequest, NextResponse } from 'next/server';
import { isLive, privateHeaders, RequestError, sameOrigin } from '../../../lib/http';
import { requireLiveUser } from '../../../lib/live-auth';
import { directory, editorProfile, saveEditorProfile } from '../../../lib/live-projects';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  if (!isLive()) return NextResponse.json({ error: 'Connected workspace is not configured.' }, { status: 503, headers: privateHeaders });
  try {
    const user = await requireLiveUser(request);
    const [editors, profile] = await Promise.all([directory(user), editorProfile(user.id)]);
    return NextResponse.json({ mode: 'live', user, editors, profile }, { headers: privateHeaders });
  } catch (error) {
    return NextResponse.json({ error: error instanceof RequestError ? error.message : 'The workspace could not load.' }, { status: error instanceof RequestError ? error.status : 503, headers: privateHeaders });
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!isLive() || !sameOrigin(request)) throw new RequestError('Request rejected.', 403);
    const user = await requireLiveUser(request);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') throw new RequestError('Invalid profile.');
    return NextResponse.json({ profile: await saveEditorProfile(user.id, body) }, { headers: privateHeaders });
  } catch (error) {
    const status = error instanceof RequestError ? error.status : 503;
    return NextResponse.json({ error: error instanceof RequestError ? error.message : 'Could not save the profile.' }, { status, headers: privateHeaders });
  }
}
