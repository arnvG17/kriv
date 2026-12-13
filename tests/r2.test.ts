import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { S3Client } from '@aws-sdk/client-s3';
import { createMultipart, finishMultipart, headObject, multipartEtag, R2_PART_SIZE,
  signDownload, signPart, validateParts, validMediaHeader, verifyMediaHeader } from '../lib/server/r2';

const settings = { CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), R2_PRIVATE_BUCKET: 'kriv-test-private',
  R2_ACCESS_KEY_ID: 'test-access-key', R2_SECRET_ACCESS_KEY: 'test-secret-key' };
const part = { PartNumber: 1, ETag: '"d41d8cd98f00b204e9800998ecf8427e"' };

test('multipart completion rejects missing, duplicate, unordered and malformed parts', () => {
  assert.deepEqual(validateParts([part], 10), [part]);
  for (const parts of [null, [], [part, part], [{ ...part, PartNumber: 2 }], [{ ...part, ETag: 'forged' }]]) {
    assert.throws(() => validateParts(parts, 10), /Upload every file part/);
  }
  assert.throws(() => validateParts([part], R2_PART_SIZE + 1), /Upload every file part/);
  assert.equal(multipartEtag([part]), '"59adb24ef3cdbe0297f05b395827453f-1"');
});

test('presigned part URL is restricted to one private object, upload, part and exact byte length', async () => {
  const saved = { ...process.env };
  Object.assign(process.env, settings);
  try {
    const url = new URL(await signPart('jobs/project/asset.mp4', 'provider-upload-id', 2, 123));
    assert.equal(url.hostname, `${settings.R2_PRIVATE_BUCKET}.${settings.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`);
    assert.equal(url.pathname, '/jobs/project/asset.mp4');
    assert.equal(url.searchParams.get('uploadId'), 'provider-upload-id');
    assert.equal(url.searchParams.get('partNumber'), '2');
    assert.equal(url.searchParams.get('X-Amz-Expires'), '900');
    assert.ok(url.searchParams.get('X-Amz-SignedHeaders')?.includes('content-length'));
    assert.ok(!url.href.includes(settings.R2_SECRET_ACCESS_KEY));
    const download = new URL(await signDownload('jobs/project/asset.mp4', 'video/mp4', 'inline', 180));
    assert.equal(download.searchParams.get('X-Amz-Expires'), '180');
    assert.equal(download.searchParams.get('response-content-disposition'), 'inline');
    assert.ok(!download.searchParams.has('uploadId'));
  } finally {
    for (const key of Object.keys(settings)) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
});

test('storage operations keep files private, prevent replacement and check actual file signatures', async () => {
  const saved = { ...process.env };
  Object.assign(process.env, settings);
  const commands: { constructor: { name: string }; input: Record<string, unknown> }[] = [];
  const send = mock.method(S3Client.prototype, 'send', async (command: unknown) => {
    const value = command as unknown as typeof commands[number];
    commands.push(value);
    if (value.constructor.name === 'CreateMultipartUploadCommand') return { UploadId: 'private-upload' };
    if (value.constructor.name === 'HeadObjectCommand') throw Object.assign(new Error('missing'), { $metadata: { httpStatusCode: 404 } });
    if (value.constructor.name === 'GetObjectCommand') return { Body: { transformToByteArray: async () => new Uint8Array(16) } };
    return {};
  });
  try {
    assert.equal(await createMultipart('jobs/test.mp4', 'video/mp4'), 'private-upload');
    assert.equal(commands[0].input.CacheControl, 'private, no-store');
    assert.equal(commands[0].input.ACL, undefined);
    await finishMultipart('jobs/test.mp4', 'private-upload', [part]);
    assert.equal(commands[1].input.IfNoneMatch, '*');
    assert.equal(await headObject('jobs/missing.mp4'), null);
    await assert.rejects(verifyMediaHeader('jobs/test.mp4', '"etag"', 'video/mp4'), /file contents/);
    assert.equal(commands[3].input.Range, 'bytes=0-15');
    assert.equal(commands[3].input.IfMatch, '"etag"');
    assert.ok(validMediaHeader(Buffer.from([0, 0, 0, 20, ...Buffer.from('ftypisom')]), 'video/mp4'));
    assert.ok(validMediaHeader(new Uint8Array([0x50, 0x4b, 3, 4]), 'application/zip'));
    assert.equal(validMediaHeader(Buffer.from('<html>not a video'), 'video/mp4'), false);
  } finally {
    send.mock.restore();
    for (const key of Object.keys(settings)) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
});
