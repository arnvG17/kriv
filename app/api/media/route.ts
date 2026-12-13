import { NextRequest, NextResponse } from 'next/server';
import { isLive, privateHeaders, RequestError, sameOrigin } from '../../../lib/http';
import { requireLiveUser } from '../../../lib/live-auth';
import { completeUpload, startUpload, submitDelivery, uploadPart } from '../../../lib/live-media';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    if (!isLive() || !sameOrigin(request)) throw new RequestError('Request rejected.', 403);
    const user = await requireLiveUser(request);
    const body = await request.json().catch(() => null);
    if (!body || typeof body.projectId !== 'string') throw new RequestError('Choose a project.');
    let result: object;
    if (body.action === 'start') result = await startUpload(body.projectId, user, body.kind, body.size, body.name);
    else if (body.action === 'part') result = await uploadPart(body.projectId, user, body.uploadId, body.partNumber);
    else if (body.action === 'complete') result = { id: await completeUpload(body.projectId, user, body.uploadId, body.parts) };
    else if (body.action === 'submit') {
      await submitDelivery(body.projectId, user, body.previewId, body.finalId);
      result = { submitted: true };
    } else throw new RequestError('Invalid media action.');
    return NextResponse.json(result, { headers: privateHeaders });
  } catch (error) {
    return NextResponse.json({ error: error instanceof RequestError ? error.message : 'Media provider unavailable. Try again.' },
      { status: error instanceof RequestError ? error.status : 503, headers: privateHeaders });
  }
}
