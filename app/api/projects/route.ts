import { NextRequest, NextResponse } from 'next/server';
import { isProjectAction } from '../../../lib/projects';
import { isLive, RequestError, sameOrigin } from '../../../lib/http';
import { requireLiveUser } from '../../../lib/live-auth';
import { createLiveProject, liveProjectAction, liveProjects } from '../../../lib/live-projects';
import { approveSimulatedProject, fundSimulatedProject } from '../../../lib/escrow';
import { saveReviewNote } from '../../../lib/review-notes';
import { expressInterest, listJobs, projectAlerts, publishJob, readProjectAlert, sendProjectMessage } from '../../../lib/marketplace';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest) {
  if (!isLive()) return unavailable();
    try {
      const user = await requireLiveUser(request);
      const [projects, jobs, alerts] = await Promise.all([liveProjects(user), listJobs(user), projectAlerts(user)]);
      return NextResponse.json({ projects, jobs, alerts }, { headers });
    } catch (error) {
      return NextResponse.json({ error: error instanceof RequestError ? error.message : 'Projects could not load.' }, { status: error instanceof RequestError ? error.status : 503, headers });
    }
}

export async function POST(request: NextRequest) {
  if (!isLive()) return unavailable();
  return livePost(request);
}

function unavailable() {
  return NextResponse.json({ error: 'The workspace needs its database and Google sign-in configuration.' }, { status: 503, headers });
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
    if (body.action === 'read_alert') {
      await readProjectAlert(user, body.alertId);
      return NextResponse.json({ saved: true }, { headers });
    }
    if (typeof body.id !== 'string') throw new RequestError('Choose a project.');
    if (body.action === 'publish') {
      await publishJob(body.id, user);
    } else if (body.action === 'interest') {
      const matched = await expressInterest(body.id, user, body.editorId, body.note);
      if (!matched) return NextResponse.json({ saved: true }, { headers });
    } else if (body.action === 'message') {
      await sendProjectMessage(body.id, user, body.editorId, body.note);
      return NextResponse.json({ saved: true }, { headers });
    } else if (body.action === 'fund' || body.action === 'checkout') {
      await fundSimulatedProject(body.id, user);
    } else if (body.action === 'approve') {
      await approveSimulatedProject(body.id, user, body.version);
    } else if (body.action === 'add-note' || body.action === 'resolve-note') {
      await saveReviewNote(body.id, user, body);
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
