import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mock, test } from 'node:test';
import { Pool } from '@neondatabase/serverless';
import { S3Client } from '@aws-sdk/client-s3';
import { attachMockSource, authorizeDelivery, startUpload, uploadPart } from '../lib/live-media';
import { fundSimulatedProject } from '../lib/escrow';

test('real media gates reject outsiders, wrong roles, expired holds and locked finals before touching R2', async () => {
  const settings = { MEDIA_STORAGE_PROVIDER: 'r2', DATABASE_URL: 'postgresql://test:fake@ep-example.neon.tech/kriv', CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
    R2_PRIVATE_BUCKET: 'kriv-test', R2_ACCESS_KEY_ID: 'test-access', R2_SECRET_ACCESS_KEY: 'test-secret' };
  const saved = { ...process.env };
  Object.assign(process.env, settings);
  const project = { id: '11111111-1111-1111-1111-111111111111', buyer_id: 'buyer', editor_id: 'editor',
    stage: 'brief', version: 1, settlement: 'held', transfer_id: 'tr_test', hold_until: new Date(Date.now() + 60000) };
  const reservation = { id: '22222222-2222-2222-2222-222222222222', project_id: project.id,
    kind: 'preview', version: 2, generation: null, provider_upload_id: 'multipart-session',
    object_name: 'jobs/private-preview.mp4', storage_provider: 'r2', expected_size: '100', created_at: new Date() };
  const db = mock.method(Pool.prototype, 'query', async (sql: string) => ({
    rows: sql.includes('FROM kriv_projects') ? [project] : sql.includes('FROM kriv_uploads') ? [reservation] : [{ count: '0' }],
  }));
  const storage = mock.method(S3Client.prototype, 'send', async () => { throw new Error('Unexpected storage access'); });
  const buyer = { id: 'buyer', name: 'Buyer', email: 'buyer@example.com' };
  const editor = { id: 'editor', name: 'Editor', email: 'editor@example.com' };
  try {
    await assert.rejects(startUpload(project.id, editor, 'source', 100, 'source.mp4'), /Project not found/);
    await assert.rejects(startUpload(project.id, buyer, 'final', 100, 'final.mp4'), /Project not found/);
    await assert.rejects(authorizeDelivery(project.id, { ...buyer, id: 'outsider' }, 'preview'), /Project not found/);
    await assert.rejects(authorizeDelivery(project.id, editor, 'source'), /Source footage is locked/);
    await assert.rejects(authorizeDelivery(project.id, buyer, 'final'), /final is locked/);
    project.stage = 'funded';
    project.hold_until = new Date(0);
    await assert.rejects(startUpload(project.id, editor, 'preview', 100, 'preview.mp4'), /hold needs review/);
    project.hold_until = new Date(Date.now() + 60000);
    reservation.version = 1;
    await assert.rejects(uploadPart(project.id, editor, reservation.id, 1), /review version changed/);
    reservation.version = 2;
    await assert.rejects(uploadPart(project.id, editor, reservation.id, 2), /valid upload part/);
    reservation.created_at = new Date(0);
    await assert.rejects(uploadPart(project.id, editor, reservation.id, 1), /Upload expired/);
    assert.equal(storage.mock.callCount(), 0);
  } finally {
    db.mock.restore(); storage.mock.restore();
    for (const key of Object.keys(settings)) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
});

test('dummy clients can attach one bundled source and unlock it for their editor through test checkout', async () => {
  const original = process.env.KRIV_DUMMY_LOGIN_ENABLED;
  const originalDatabase = process.env.DATABASE_URL;
  process.env.KRIV_DUMMY_LOGIN_ENABLED = 'true';
  process.env.DATABASE_URL = 'postgresql://test:fake@ep-example.neon.tech/kriv';
  const project = { id: '11111111-1111-1111-1111-111111111111', buyer_id: 'buyer', editor_id: 'editor',
    stage: 'brief', payment_mode: 'simulated', source_upload_id: null as string | null,
    simulated_funded_at: null as Date | null, settlement: null as string | null };
  const buyer = { id: 'buyer', name: 'Buyer', email: 'buyer@example.invalid' };
  const editor = { id: 'editor', name: 'Editor', email: 'editor@example.invalid' };
  const group = '22222222-2222-2222-2222-222222222222';
  const pair = { buyer: `dummy:${group}:client`, editor: `dummy:${group}:editor` };
  let upload: { id: string; kind: string; storage_provider: string; generation: unknown; size: unknown } | undefined;
  let sourceEvents = 0;
  const query = async (sql: string, values: unknown[] = []) => {
    if (sql.startsWith('SELECT * FROM kriv_projects')) return { rows: [{ ...project }] };
    if (sql.startsWith('SELECT b.google_sub')) return { rows: [pair] };
    if (sql.startsWith('SELECT * FROM kriv_uploads')) return { rows: upload ? [upload] : [] };
    if (sql.startsWith('INSERT INTO kriv_uploads')) upload = {
      id: String(values[0]), kind: 'source', storage_provider: 'mock', generation: values[4], size: values[3],
    };
    if (sql.startsWith('UPDATE kriv_projects SET source_upload_id')) project.source_upload_id = String(values[1]);
    if (sql.includes("stage='funded'")) Object.assign(project, { stage: 'funded', settlement: 'held', simulated_funded_at: new Date() });
    if (sql.startsWith('INSERT INTO kriv_events') && values[1] === 'source_upload') sourceEvents++;
    return { rows: [], rowCount: 1 };
  };
  const read = mock.method(Pool.prototype, 'query', query);
  const connection = mock.method(Pool.prototype, 'connect', async () => ({ query, release() {} }));
  const storage = mock.method(S3Client.prototype, 'send', async () => { throw new Error('Unexpected storage access'); });
  try {
    const dummyEditor = pair.editor;
    pair.editor = 'google-editor';
    await assert.rejects(attachMockSource(project.id, buyer), /dummy workspaces/);
    pair.editor = dummyEditor;
    await assert.rejects(attachMockSource(project.id, editor), /Project not found/);
    const id = await attachMockSource(project.id, buyer);
    assert.equal(await attachMockSource(project.id, buyer), id);
    assert.equal(sourceEvents, 1);
    await assert.rejects(authorizeDelivery(project.id, editor, 'source'), /Source footage is locked/);
    await fundSimulatedProject(project.id, buyer);
    const location = await authorizeDelivery(project.id, editor, 'source', undefined, id);
    assert.equal(location, '/kriv-mock-source.mp4');
    const clip = await readFile(new URL(`../public${location}`, import.meta.url));
    assert.equal(clip.length, upload?.size);
    assert.equal(clip.toString('ascii', 4, 8), 'ftyp');
    assert.equal(storage.mock.callCount(), 0);
  } finally {
    for (const method of [read, connection, storage]) method.mock.restore();
    if (original === undefined) delete process.env.KRIV_DUMMY_LOGIN_ENABLED;
    else process.env.KRIV_DUMMY_LOGIN_ENABLED = original;
    if (originalDatabase === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabase;
  }
});
