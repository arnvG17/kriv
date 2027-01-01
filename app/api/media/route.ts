import { NextRequest, NextResponse } from 'next/server';
import { isLive, privateHeaders, RequestError, sameOrigin } from '../../../lib/http';
import { requireLiveUser } from '../../../lib/live-auth';
import { attachMockSource, completeUpload, startUpload, submitDelivery, uploadPart } from '../../../lib/live-media';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  let action: string | undefined;
  try {
    if (!isLive() || !sameOrigin(request)) throw new RequestError('Request rejected.', 403);
    const user = await requireLiveUser(request);
    const body = await request.json().catch(() => null);
    if (!body || typeof body.projectId !== 'string') throw new RequestError('Choose a project.');
    if (typeof body.action === 'string') action = body.action;
    let result: object;
    if (body.action === 'start') result = await startUpload(body.projectId, user, body.kind, body.size, body.name);
    else if (body.action === 'mock_source') result = { id: await attachMockSource(body.projectId, user) };
    else if (body.action === 'part') result = await uploadPart(body.projectId, user, body.uploadId, body.partNumber);
    else if (body.action === 'complete') result = { id: await completeUpload(body.projectId, user, body.uploadId, body.parts) };
    else if (body.action === 'submit') {
      await submitDelivery(body.projectId, user, body.previewId, body.finalId);
      result = { submitted: true };
    } else throw new RequestError('Invalid media action.');
    return NextResponse.json(result, { headers: privateHeaders });
  } catch (error) {
    if (!(error instanceof RequestError)) {
      const failure = error as { name?: unknown; code?: unknown; krivStep?: unknown; $metadata?: { httpStatusCode?: unknown }; $response?: { headers?: Record<string, string> } };
      const headers = failure?.$response?.headers;
      // Never log error messages or SDK objects: they may include signed URLs or database strings.
      console.error(JSON.stringify({
        event: 'media_api_failed',
        action: action && /^[a-z_]{1,24}$/.test(action) ? action : undefined,
        step: typeof failure?.krivStep === 'string' ? failure.krivStep : undefined,
        errorName: typeof failure?.name === 'string' ? failure.name.slice(0, 80) : undefined,
        code: typeof failure?.code === 'string' ? failure.code.slice(0, 80) : undefined,
        httpStatusCode: typeof failure?.$metadata?.httpStatusCode === 'number' ? failure.$metadata.httpStatusCode : undefined,
        server: headers?.server?.slice(0, 40),
        contentType: headers?.['content-type']?.slice(0, 40),
        amzRequestId: headers?.['x-amz-request-id']?.slice(0, 40),
        cfRay: headers?.['cf-ray']?.slice(0, 40),
      }));
    }
    return NextResponse.json({ error: error instanceof RequestError ? error.message : 'Media provider unavailable. Try again.' },
      { status: error instanceof RequestError ? error.status : 503, headers: privateHeaders });
  }
}
