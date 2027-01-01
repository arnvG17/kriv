import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { transferMedia, type MediaTransfer } from '../lib/media-transfer';

test('browser sends separate R2 parts, omits cookies and retries completion without reuploading the file', async () => {
  const partSize = 5 * 1024 * 1024;
  const transfer: MediaTransfer = { slot: { id: 'reservation', partSize }, parts: [] };
  const file = new File([new Uint8Array(partSize + 7)], 'video.mp4');
  const puts: RequestInit[] = [];
  const fetch = mock.method(globalThis, 'fetch', async (_url: string | URL | Request, options?: RequestInit) => {
    puts.push(options!);
    return new Response(null, { status: 200, headers: { etag: `"${'a'.repeat(32)}"` } });
  });
  let completes = 0;
  let signed = 0;
  const progress: number[] = [];
  const post = async <T>(_path: string, body: object): Promise<T> => {
    const data = body as Record<string, unknown>;
    if (data.action === 'part') { signed++; return { url: `https://r2.example/part-${data.partNumber}` } as T; }
    assert.equal(data.action, 'complete');
    assert.deepEqual((data.parts as { PartNumber: number }[]).map(part => part.PartNumber), [1, 2]);
    if (++completes === 1) throw new Error('Connection lost after provider completion');
    return { id: 'reservation' } as T;
  };
  try {
    await assert.rejects(transferMedia('project', transfer, file, post, value => progress.push(value)), /Connection lost/);
    assert.equal(await transferMedia('project', transfer, file, post, value => progress.push(value)), 'reservation');
    assert.equal(puts.length, 2);
    assert.equal(signed, 2);
    assert.equal((puts[0].body as Blob).size, partSize);
    assert.equal((puts[1].body as Blob).size, 7);
    assert.ok(puts.every(options => options.credentials === 'omit' && options.referrerPolicy === 'no-referrer'));
    assert.equal(progress.at(-1), 100);
  } finally { fetch.mock.restore(); }
});

test('missing CORS ETag fails visibly and never finalizes an unverified transfer', async () => {
  const fetch = mock.method(globalThis, 'fetch', async () => new Response(null, { status: 200 }));
  const transfer: MediaTransfer = { slot: { id: 'reservation', partSize: 5 * 1024 * 1024 }, parts: [] };
  const post = async <T>(_path: string, body: object): Promise<T> => {
    assert.equal((body as { action: string }).action, 'part');
    return { url: 'https://r2.example/part' } as T;
  };
  try {
    await assert.rejects(transferMedia('project', transfer, new File(['video'], 'test.mp4'), post, () => {}), /CORS/);
    assert.equal(transfer.parts.length, 0);
  } finally { fetch.mock.restore(); }
});

test('a temporary completion failure retries the same upload without sending any file bytes', async () => {
  const fetch = mock.method(globalThis, 'fetch', async () => { throw new Error('A completed part was sent again'); });
  const transfer: MediaTransfer = { slot: { id: 'reservation', partSize: 5 * 1024 * 1024 },
    parts: [{ PartNumber: 1, ETag: `"${'a'.repeat(32)}"` }] };
  const requests: object[] = [];
  const post = async <T>(_path: string, body: object): Promise<T> => {
    requests.push(body);
    if (requests.length === 1) throw Object.assign(new Error('Media provider unavailable.'), { status: 503 });
    return { id: 'reservation' } as T;
  };
  try {
    assert.equal(await transferMedia('project', transfer, new File(['video'], 'test.mp4'), post, () => {}), 'reservation');
    const completion = { action: 'complete', projectId: 'project', uploadId: 'reservation', parts: transfer.parts };
    assert.deepEqual(requests, [completion, completion]);
    assert.equal(fetch.mock.callCount(), 0);
  } finally { fetch.mock.restore(); }
});
