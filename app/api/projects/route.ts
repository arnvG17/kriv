import { NextRequest, NextResponse } from 'next/server';
import { isProjectAction } from '../../../lib/projects';
import { isLive, RequestError, sameOrigin } from '../../../lib/http';
import { getLiveUser, requireLiveUser } from '../../../lib/live-auth';
import { createLiveProject, liveProject, liveProjectAction, liveProjects, participant } from '../../../lib/live-projects';
import { checkoutOrder, reconcileFunding } from '../../../lib/razorpay';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest) {
  if (!isLive()) return unavailable();
    try {
      const user = await getLiveUser(request);
      return NextResponse.json({ projects: user ? await liveProjects(user) : [] }, { headers });
    } catch {
      return NextResponse.json({ error: 'Projects could not load.' }, { status: 503, headers });
    }
}

export async function POST(request: NextRequest) {
  if (!isLive()) return unavailable();
  return livePost(request);
}

function unavailable() {
  return NextResponse.json({ error: 'The connected workspace needs configuration. The demo is available at /demo.' }, { status: 503, headers });
}

async function livePost(request: NextRequest) {
  try {
    if (!sameOrigin(request)) throw new RequestError('Request rejected.', 403);
    const user = await requireLiveUser(request);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') throw new RequestError('Invalid request.');
    if (body.action === 'create') {
      const id = await createLiveProject(user, body);
      return NextResponse.json({ project: (await liveProjects(user)).find(item => item.id === id) }, { status: 201, headers });
    }
    if (typeof body.id !== 'string') throw new RequestError('Choose a project.');
    if (body.action === 'checkout') return NextResponse.json(await checkoutOrder(body.id, user), { headers });
    if (body.action === 'verify-payment') {
      const project = await liveProject(body.id);
      participant(project, user, 'buyer');
      await reconcileFunding(project);
    } else {
      if (!isProjectAction(body.action)) throw new RequestError('Invalid action.');
      await liveProjectAction(user, body.id, body.action, body.version, body.note);
    }
    return NextResponse.json({ project: (await liveProjects(user)).find(item => item.id === body.id) }, { headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof RequestError ? error.message : 'The operation could not be verified. Refresh before trying again.' },
      { status: error instanceof RequestError ? error.status : 503, headers });
  }
}
