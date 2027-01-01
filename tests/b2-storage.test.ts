import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { Pool } from '@neondatabase/serverless';
import { CompleteMultipartUploadCommand, CreateMultipartUploadCommand, GetBucketAclCommand, GetBucketCorsCommand, ListPartsCommand, PutBucketCorsCommand, S3Client } from '@aws-sdk/client-s3';
import { parseStorageLocation, storageLocation } from '../lib/config/storage';
import { MEDIA_PART_SIZE, objectStorage, partsFingerprint } from '../lib/server/storage';
import { applyMediaCors, mediaCorsRule, mergeMediaCors } from '../lib/server/storage-cors';
import { authorizeDelivery, completeUpload } from '../lib/live-media';
import { approveSimulatedProject } from '../lib/escrow';

const settings = { MEDIA_STORAGE_PROVIDER: 'b2', B2_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com', B2_BUCKET: 'kriv-media-test',
  B2_KEY_ID: 'test-b2-key-id', B2_APPLICATION_KEY: 'test-b2-application-key', DATABASE_URL: 'postgresql://test:fake@ep-example.neon.tech/kriv' };
const part = { PartNumber: 1, ETag: `"${'a'.repeat(32)}"` };
function environment() {
  const saved = { ...process.env }; Object.assign(process.env, settings);
  return () => { for (const key of Object.keys(settings)) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; } };
}

test('B2 signed URLs are limited to a regional endpoint, exact part, byte length and immutable download version', async () => {
  const restore = environment();
  try {
    const location = storageLocation()!;
    assert.equal(location.region, 'us-west-004');
    assert.equal(parseStorageLocation('b2', location.bucket, 's3.us-west-004.backblazeb2.com')?.endpoint, settings.B2_ENDPOINT);
    assert.equal(parseStorageLocation('b2', location.bucket, 'https://s3.us-west-004.backblazeb2.com@evil.example'), null);
    const storage = objectStorage(location);
    const url = new URL(await storage.signPart('jobs/project/file.mp4', 'b2-upload-id', 1, 100));
    assert.equal(url.hostname, 's3.us-west-004.backblazeb2.com');
    assert.equal(url.pathname, '/kriv-media-test/jobs/project/file.mp4');
    assert.equal(url.searchParams.get('uploadId'), 'b2-upload-id');
    assert.equal(url.searchParams.get('X-Amz-Expires'), '900');
    assert.ok(url.searchParams.get('X-Amz-SignedHeaders')?.includes('content-length'));
    const download = new URL(await storage.signDownload('jobs/project/file.mp4', 'video/mp4', 'inline', 180, 'b2-final-version'));
    assert.equal(download.searchParams.get('versionId'), 'b2-final-version');
    assert.ok(!url.href.includes(settings.B2_APPLICATION_KEY) && !download.href.includes(settings.B2_APPLICATION_KEY));
  } finally { restore(); }
});

test('B2 verifies provider-listed parts and private ACL, then completes one upload session without R2-only headers', async () => {
  const restore = environment();
  const commands: unknown[] = [];
  let publicBucket = false;
  let wrongPart = false;
  const send = mock.method(S3Client.prototype, 'send', async (command: unknown) => {
    commands.push(command);
    if (command instanceof GetBucketAclCommand) return { Grants: publicBucket ? [{ Grantee: { Type: 'Group', URI: 'http://acs.amazonaws.com/groups/global/AllUsers' }, Permission: 'READ' }] : [{ Grantee: { Type: 'CanonicalUser', ID: 'owner' }, Permission: 'FULL_CONTROL' }] };
    if (command instanceof CreateMultipartUploadCommand) return { UploadId: 'b2-upload-id' };
    if (command instanceof ListPartsCommand) return command.input.PartNumberMarker ? { Parts: [{ PartNumber: 2, ETag: `"${'b'.repeat(32)}"`, Size: 17 }] }
      : { Parts: [{ ...part, Size: wrongPart ? 123 : MEDIA_PART_SIZE }], IsTruncated: true, NextPartNumberMarker: '1' };
    if (command instanceof CompleteMultipartUploadCommand) { assert.equal(command.input.IfNoneMatch, undefined); return { ETag: '"provider-tag"', VersionId: 'b2-version' }; }
    throw new Error('Unexpected storage request');
  });
  try {
    const storage = objectStorage(storageLocation()!);
    await storage.assertPrivateBucket();
    publicBucket = true; await assert.rejects(storage.assertPrivateBucket(), /bucket private/); publicBucket = false;
    await storage.createMultipart('jobs/private.mp4', 'video/mp4', 'reservation-id');
    const create = commands.find(item => item instanceof CreateMultipartUploadCommand) as CreateMultipartUploadCommand;
    assert.equal(create.input.Metadata?.['kriv-upload-id'], 'reservation-id');
    assert.equal(create.input.ACL, undefined);
    const parts = [part, { PartNumber: 2, ETag: `"${'b'.repeat(32)}"` }];
    await storage.verifyParts('jobs/private.mp4', 'b2-upload-id', parts, MEDIA_PART_SIZE + 17);
    wrongPart = true; await assert.rejects(storage.verifyParts('jobs/private.mp4', 'b2-upload-id', parts, MEDIA_PART_SIZE + 17), /stored parts/); wrongPart = false;
    const done = await storage.finishMultipart('jobs/private.mp4', 'b2-upload-id', parts);
    assert.equal(done.VersionId, 'b2-version');
  } finally { send.mock.restore(); restore(); }
});

test('CORS setup preserves other rules and app origins, and never overwrites configuration after an authorization failure', async () => {
  const restore = environment();
  const existing = [{ ID: 'other-app', AllowedOrigins: ['https://other.example'], AllowedMethods: ['GET'] }, mediaCorsRule('http://127.0.0.1:3100')];
  const merged = mergeMediaCors(existing, mediaCorsRule('https://kriv.kriv.workers.dev'));
  assert.deepEqual(merged[0], existing[0]);
  assert.deepEqual(merged[1].AllowedOrigins, ['http://127.0.0.1:3100', 'https://kriv.kriv.workers.dev']);
  assert.throws(() => mediaCorsRule('https://app.example/path'));
  let unauthorized = false;
  let writes = 0;
  const send = mock.method(S3Client.prototype, 'send', async (command: unknown) => {
    if (command instanceof GetBucketCorsCommand) {
      if (unauthorized) throw Object.assign(new Error('denied'), { name: 'AccessDenied' });
      return { CORSRules: existing };
    }
    assert.ok(command instanceof PutBucketCorsCommand); writes++;
    assert.deepEqual(command.input.CORSConfiguration?.CORSRules, merged);
    return {};
  });
  try {
    await applyMediaCors(storageLocation()!, 'https://kriv.kriv.workers.dev');
    unauthorized = true;
    await assert.rejects(applyMediaCors(storageLocation()!, 'https://kriv.kriv.workers.dev'), /denied/);
    assert.equal(writes, 1);
  } finally { send.mock.restore(); restore(); }
});

test('CORS setup initializes buckets with either B2 or S3 missing-policy error names', async () => {
  const restore = environment();
  const written: PutBucketCorsCommand[] = [];
  let errorName = 'NoSuchCorsConfiguration';
  const send = mock.method(S3Client.prototype, 'send', async (command: unknown) => {
    if (command instanceof GetBucketCorsCommand) throw Object.assign(new Error('No CORS policy'), { name: errorName });
    assert.ok(command instanceof PutBucketCorsCommand);
    written.push(command);
    return {};
  });
  try {
    for (const name of ['NoSuchCorsConfiguration', 'NoSuchCORSConfiguration']) {
      errorName = name;
      await applyMediaCors(storageLocation()!, 'https://kriv.kriv.workers.dev');
    }
    assert.equal(written.length, 2);
    for (const command of written) {
      assert.equal(command.input.Bucket, settings.B2_BUCKET);
      assert.deepEqual(command.input.CORSConfiguration?.CORSRules, [mediaCorsRule('https://kriv.kriv.workers.dev')]);
    }
  } finally { send.mock.restore(); restore(); }
});

test('B2 lost-completion recovery records the storage version; approval and downloads stay pinned to it', async () => {
  const restore = environment();
  const user = { id: 'buyer', name: 'Client', email: 'client@example.com' };
  const project = { id: '11111111-1111-1111-1111-111111111111', buyer_id: user.id, editor_id: 'editor', stage: 'offered', version: 0,
    payment_mode: 'simulated', simulated_funded_at: new Date(), simulated_released_at: null as Date | null, settlement: 'held',
    approved_version: null as number | null, approved_final_id: null as string | null, order_id: null, payment_id: null, transfer_id: null, refund_id: null };
  const upload = { id: '22222222-2222-2222-2222-222222222222', project_id: project.id, kind: 'source', version: 0,
    object_name: 'jobs/private.mp4', storage_provider: 'b2', storage_endpoint: settings.B2_ENDPOINT, storage_bucket: settings.B2_BUCKET,
    expected_size: '100', content_type: 'video/mp4', generation: null as string | null, checksum: null as string | null,
    storage_version_id: null as string | null, provider_upload_id: 'b2-upload-id' as string | null, completion_fingerprint: null as string | null, created_at: new Date() };
  let finished = false;
  let wrongReservation = false;
  const calls: { sql: string; values: unknown[] }[] = [];
  const query = async (sql: string, values: unknown[] = []) => {
    calls.push({ sql, values });
    if (sql.startsWith('SELECT * FROM kriv_projects')) return { rows: [{ ...project }] };
    if (sql.includes('FROM kriv_uploads') || sql.includes('FROM kriv_submissions')) return { rows: [{ ...upload }] };
    if (sql.startsWith('UPDATE kriv_uploads SET completion_fingerprint')) upload.completion_fingerprint = values[1] as string;
    if (sql.includes('SET generation=')) Object.assign(upload, { generation: values[1], checksum: values[2], storage_version_id: values[3], provider_upload_id: null });
    if (sql.includes('simulated_released_at=now()')) Object.assign(project, { stage: 'released', settlement: 'settled', approved_version: values[1], approved_final_id: values[2], simulated_released_at: new Date() });
    if (sql.includes('kriv_outbox')) throw new Error('No payment worker for simulated escrow');
    return { rows: [], rowCount: 1 };
  };
  const read = mock.method(Pool.prototype, 'query', query);
  const connection = mock.method(Pool.prototype, 'connect', async () => ({ query, release() {} }));
  const heads: URL[] = [];
  const fetchMock = mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const signed = new URL(url);
    assert.equal(signed.searchParams.get('X-Amz-SignedHeaders'), 'host');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'manual');
    const range = new Headers(init.headers).get('Range');
    if (range === 'bytes=0-0') heads.push(signed);
    if (!finished) return new Response(null, { status: 404 });
    const prefix = range === 'bytes=0-0' ? Buffer.alloc(1) : Buffer.concat([Buffer.from([0,0,0,20,...Buffer.from('ftypisom')]), Buffer.alloc(4)]);
    if (range !== 'bytes=0-0') assert.equal(signed.searchParams.get('versionId'), 'immutable-version');
    return new Response(new Uint8Array(prefix), { status: 206, headers: {
      'content-range': `bytes 0-${prefix.length - 1}/100`, etag: '"opaque-b2-etag"', 'x-amz-version-id': 'immutable-version',
      'content-type': 'video/mp4', 'x-amz-meta-kriv-upload-id': wrongReservation ? 'another-reservation' : upload.id,
    } });
  });
  const send = mock.method(S3Client.prototype, 'send', async (command: unknown) => {
    if (command instanceof ListPartsCommand) return { Parts: [{ ...part, Size: 100 }] };
    if (command instanceof CompleteMultipartUploadCommand) { finished = true; throw new Error('Response lost after provider completion'); }
    assert.fail('Unexpected storage command');
  });
  try {
    assert.equal(await completeUpload(project.id, user, upload.id, [part]), upload.id);
    assert.equal(upload.storage_version_id, 'immutable-version');
    assert.equal(upload.checksum, partsFingerprint([part]));
    assert.equal(await completeUpload(project.id, user, upload.id, [part]), upload.id);
    assert.equal(calls.filter(call => call.sql.startsWith('INSERT INTO kriv_events')).length, 1);
    const source = new URL(await authorizeDelivery(project.id, user, 'source'));
    assert.equal(source.searchParams.get('versionId'), 'immutable-version');
    assert.equal(heads.at(-1)?.searchParams.get('versionId'), 'immutable-version');
    project.stage = 'review'; project.version = 1; upload.kind = 'final'; upload.version = 1;
    wrongReservation = true;
    await assert.rejects(approveSimulatedProject(project.id, user, 1), /unavailable or has changed/);
    assert.equal(project.simulated_released_at, null);
    wrongReservation = false;
    await approveSimulatedProject(project.id, user, 1);
    assert.equal(project.approved_final_id, upload.id);
    const final = new URL(await authorizeDelivery(project.id, user, 'final', 1));
    assert.equal(final.searchParams.get('versionId'), 'immutable-version');
  } finally { for (const method of [read, connection, send, fetchMock]) method.mock.restore(); restore(); }
});
