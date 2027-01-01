import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { NextRequest } from 'next/server';
import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import { configuration } from '../lib/config/environment';
import { storageLocation } from '../lib/config/storage';
import { query } from '../lib/database';
import { applicationOrigin } from '../lib/http';
import { authCookie, randomToken } from '../lib/live-auth';
import { objectStorage, storageClient, validMediaHeader } from '../lib/server/storage';
import type { Project } from '../lib/projects';
import * as projects from '../app/api/projects/route';
import * as workspace from '../app/api/workspace/route';
import * as media from '../app/api/media/route';
import * as delivery from '../app/api/delivery/[id]/route';
import * as auth from '../app/api/auth/[action]/route';

// Deliberately outside the unit-test glob. This command writes real test objects,
// uses a fresh private database schema, and removes only resources it creates.
// Test sessions exercise API authentication; they do not claim Google consent.
async function main() {
  const args = process.argv.slice(2);
  const option = (name: string) => args.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
  if (!args.includes('--run') || !option('source') || !option('preview') || !option('final')) {
    throw new Error('Use --run --source=FILE.mp4|zip --preview=REVIEW.mp4 --final=FINAL.mp4. Files go to configured private B2 temporarily.');
  }
  const config = configuration();
  const location = storageLocation();
  assert.ok(config.simulatedCheckoutReady && location?.provider === 'b2', 'Configure Google, Neon and private B2 first.');
  const files = await Promise.all(['source', 'preview', 'final'].map(async kind => {
    const path = option(kind)!;
    const data = await readFile(path);
    const type = path.toLowerCase().endsWith('.zip') && kind === 'source' ? 'application/zip' : 'video/mp4';
    assert.ok(validMediaHeader(data.subarray(0, 16), type), `Invalid ${kind} file signature.`);
    assert.ok(data.length <= (kind === 'preview' ? 200 * 1024 ** 2 : 2 * 1024 ** 3), `${kind} exceeds the app limit.`);
    return { name: basename(path), data, type };
  }));
  assert.notEqual(createHash('sha256').update(files[1].data).digest('hex'),
    createHash('sha256').update(files[2].data).digest('hex'), 'Review and final must be separate exports.');
  const originalDatabase = process.env.DATABASE_URL!;
  const schema = `kriv_qa_${randomUUID().replaceAll('-', '')}`;
  assert.match(schema, /^kriv_qa_[a-f0-9]{32}$/);
  const scoped = new URL(process.env.DATABASE_URL_UNPOOLED || originalDatabase);
  // Neon poolers reject search_path at startup; QA needs its direct endpoint.
  if (scoped.hostname.endsWith('.neon.tech')) scoped.hostname = scoped.hostname.replace('-pooler.', '.');
  // No public fallback: a missing QA table must fail instead of touching app data.
  scoped.searchParams.set('options', `-c search_path=${schema}`);
  const origin = applicationOrigin();
  let created = false;
  let initialized = false;
  let step = 'creating isolated schema';
  const pass = (message: string) => console.log(`PASS ${message}`);
  type Actor = { id: string; token: string };
  async function request(path: string, actor: Actor | null, body?: object, expected = 200) {
    const headers = new Headers({ Origin: origin });
    if (actor) headers.set('Cookie', `${authCookie('session')}=${actor.token}`);
    if (body) headers.set('Content-Type', 'application/json');
    const req = new NextRequest(new URL(path, origin), { method: body ? 'POST' : 'GET', headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    const response = path.startsWith('/api/delivery/')
      ? await delivery.GET(req, { params: Promise.resolve({ id: path.split('/')[3].split('?')[0] }) })
      : path.startsWith('/api/auth/')
        ? await auth.POST(req, { params: Promise.resolve({ action: 'logout' }) })
        : path.startsWith('/api/workspace') ? await (body ? workspace.POST(req) : workspace.GET(req))
          : path.startsWith('/api/media') ? await media.POST(req) : await (body ? projects.POST(req) : projects.GET(req));
    assert.equal(response.status, expected, `${step}: ${path.split('?')[0]} returned ${response.status} (expected ${expected})`);
    return response;
  }
  async function json<T>(path: string, actor: Actor, body?: object, expected = 200): Promise<T> {
    return (await request(path, actor, body, expected)).json() as Promise<T>;
  }
  async function actor(name: string): Promise<Actor> {
    const token = randomToken();
    const { rows: [user] } = await query<{ id: string }>('INSERT INTO kriv_users(google_sub,name,email) VALUES($1,$2,$3) RETURNING id',
      [`qa:${schema}:${name}`, `QA ${name}`, `${name}@example.invalid`]);
    await query("INSERT INTO kriv_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
      [createHash('sha256').update(token).digest('hex'), user.id]);
    return { id: user.id, token };
  }
  let projectId = '';
  async function upload(actor: Actor, kind: string, file: typeof files[number]) {
    const slot = await json<{ id: string; partSize: number }>('/api/media', actor,
      { action: 'start', projectId, kind, name: file.name, size: file.data.length });
    const parts: { PartNumber: number; ETag: string }[] = [];
    for (let offset = 0; offset < file.data.length; offset += slot.partSize) {
      const PartNumber = parts.length + 1;
      const { url } = await json<{ url: string }>('/api/media', actor, { action: 'part', projectId, uploadId: slot.id, partNumber: PartNumber });
      if (!offset) {
        const preflight = await fetch(url, { method: 'OPTIONS', headers: { Origin: origin,
          'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type' }, signal: AbortSignal.timeout(30000) });
        assert.ok(preflight.ok, 'B2 browser preflight failed.');
        assert.ok([origin, '*'].includes(preflight.headers.get('access-control-allow-origin') ?? ''), 'B2 did not allow the app origin.');
      }
      const response = await fetch(url, { method: 'PUT', body: file.data.subarray(offset, offset + slot.partSize),
        headers: { Origin: origin }, signal: AbortSignal.timeout(180000) });
      assert.ok(response.ok, `B2 part ${PartNumber} failed with ${response.status}.`);
      assert.ok([origin, '*'].includes(response.headers.get('access-control-allow-origin') ?? ''), 'B2 upload CORS failed.');
      assert.match(response.headers.get('access-control-expose-headers') ?? '', /etag/i);
      const ETag = response.headers.get('etag');
      assert.ok(ETag, 'B2 omitted ETag.');
      parts.push({ PartNumber, ETag });
    }
    for (let retry = 0; retry < 2; retry++) {
      const result = await json<{ id: string }>('/api/media', actor, { action: 'complete', projectId, uploadId: slot.id, parts });
      assert.equal(result.id, slot.id);
    }
    pass(`${kind}: ${file.data.length} real bytes, ${parts.length} part(s), CORS and idempotent completion`);
    return slot.id;
  }
  async function download(actor: Actor, suffix: string, file: typeof files[number]) {
    const response = await request(`/api/delivery/${projectId}${suffix}`, actor, undefined, 302);
    const url = response.headers.get('location')!;
    assert.ok(new URL(url).searchParams.get('versionId'), 'Download must pin a B2 file version.');
    const downloaded = await fetch(url, { headers: { Origin: origin }, signal: AbortSignal.timeout(180000) });
    assert.ok(downloaded.ok, `B2 download failed with ${downloaded.status}.`);
    assert.equal(downloaded.headers.get('content-type'), file.type);
    const actualHash = createHash('sha256').update(Buffer.from(await downloaded.arrayBuffer())).digest('hex');
    assert.equal(actualHash, createHash('sha256').update(file.data).digest('hex'), 'Downloaded bytes changed.');
    const range = await fetch(url, { headers: { Range: 'bytes=0-15', Origin: origin }, signal: AbortSignal.timeout(30000) });
    assert.equal(range.status, 206, 'Video seeking/range requests must work.');
    await range.arrayBuffer();
  }
  try {
    await query(`CREATE SCHEMA "${schema}"`);
    created = true;
    process.env.DATABASE_URL = scoped.href;
    step = 'checking schema isolation';
    assert.equal((await query<{ schema: string }>('SELECT current_schema() AS schema')).rows[0].schema, schema);
    step = 'initializing isolated schema';
    await query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
    initialized = true;
    pass('isolated Neon schema; existing accounts and projects untouched');
    const buyer = await actor('client');
    const editor = await actor('editor');
    const outsider = await actor('outsider');
    step = 'directory and project creation';
    await request('/api/workspace', null, undefined, 401);
    await json('/api/workspace', editor, { city: 'Test studio', category: 'Short-form', languages: 'English', rate: '1000',
      portfolio: 'QA only', portfolioUrl: 'https://example.com', about: 'Temporary isolated integration fixture.' });
    const directory = await json<{ editors: { id: string }[] }>('/api/workspace', buyer);
    assert.equal(directory.editors[0]?.id, editor.id);
    const createdProject = await json<{ project: Project }>('/api/projects', buyer,
      { action: 'create', editorId: editor.id, title: 'Temporary connected verification', brief: 'Exercise real files and virtual escrow.' }, 201);
    projectId = createdProject.project.id;
    await request('/api/projects', editor, { action: 'fund', id: projectId }, 404);
    await request('/api/projects', buyer, { action: 'fund', id: projectId }, 409);
    const source = await upload(buyer, 'source', files[0]);
    await request(`/api/delivery/${projectId}?source=1`, editor, undefined, 403);
    await request(`/api/delivery/${projectId}?source=1`, outsider, undefined, 404);
    await json('/api/projects', editor, { action: 'accept', id: projectId, version: 0 });
    step = 'held virtual payment';
    await Promise.all([0, 1].map(() => json('/api/projects', buyer, { action: 'fund', id: projectId })));
    await download(editor, `?source=1&file=${source}`, files[0]);
    pass('directory, brief acceptance, client-only funding, held payment and exact editor source download');
    for (const version of [1, 2]) {
      step = `review version ${version}`;
      const previewId = await upload(editor, 'preview', files[1]);
      const finalId = await upload(editor, 'final', files[2]);
      await json('/api/media', editor, { action: 'submit', projectId, previewId, finalId });
      await json('/api/media', editor, { action: 'submit', projectId, previewId, finalId });
      await download(buyer, `?preview=1&v=${version}`, files[1]);
      await request(`/api/delivery/${projectId}?v=${version}`, buyer, undefined, 403);
      await request('/api/projects', editor, { action: 'approve', id: projectId, version }, 404);
      const feedback = await json<{ project: Project }>('/api/projects', buyer,
        { action: 'add-note', id: projectId, version, seconds: 0.5, text: `Feedback for version ${version}` });
      const note = feedback.project.notes!.find(item => item.version === version)!;
      await json('/api/projects', editor, { action: 'resolve-note', id: projectId, noteId: note.id, resolved: true });
      assert.equal(feedback.project.settlement, 'held');
      assert.equal(feedback.project.releasedAt, undefined);
      if (version === 1) await json('/api/projects', buyer, { action: 'revise', id: projectId, version, note: 'Prepare the next cut.' });
    }
    await download(buyer, '?preview=1&v=1', files[1]);
    await request('/api/projects', buyer, { action: 'approve', id: projectId, version: 1 }, 409);
    pass('two persisted review versions, playback ranges, timestamp notes, addressed feedback and held funds through revision');
    step = 'storage-verified approval';
    // Change only a QA record to prove a mismatched final cannot release funds.
    const { rows: [final] } = await query<{ id: string; generation: string }>(
      'SELECT u.id,u.generation FROM kriv_submissions s JOIN kriv_uploads u ON u.id=s.final_id WHERE s.project_id=$1 AND s.version=2', [projectId]);
    await query('UPDATE kriv_uploads SET generation=$2 WHERE id=$1', [final.id, '"changed-qa-fingerprint"']);
    await request('/api/projects', buyer, { action: 'approve', id: projectId, version: 2 }, 409);
    const held = (await json<{ projects: Project[] }>('/api/projects', buyer)).projects[0];
    assert.equal(held.settlement, 'held');
    assert.equal(held.releasedAt, undefined);
    await query('UPDATE kriv_uploads SET generation=$2 WHERE id=$1', [final.id, final.generation]);
    await Promise.all([0, 1].map(() => json('/api/projects', buyer, { action: 'approve', id: projectId, version: 2 })));
    await download(buyer, '?v=2', files[2]);
    await request(`/api/delivery/${projectId}?v=1`, buyer, undefined, 403);
    const saved = (await json<{ projects: Project[] }>('/api/projects', editor)).projects[0];
    assert.equal(saved.stage, 'released');
    assert.equal(saved.settlement, 'settled');
    assert.equal(saved.approvedVersion, 2);
    assert.equal(saved.sellerPaise, 88000);
    assert.equal(saved.notes?.length, 2);
    assert.ok(saved.notes?.every(note => note.resolved));
    for (const action of ['fund', 'approve']) assert.equal(saved.events.filter(event => event.action === action).length, 1);
    assert.equal((await query<{ count: string }>('SELECT count(*) FROM kriv_outbox')).rows[0].count, '0');
    pass('changed final blocks release; concurrent approval pays once; exact approved final and virtual payout persist');
    step = 'session revocation';
    await request('/api/auth/logout', buyer, {}, 303);
    await request('/api/projects', buyer, undefined, 401);
    pass('hashed database session revoked on logout');
    console.log('Google account selection/consent and browser UI exchange still require two real signed-in accounts.');
  } catch (error) {
    console.error(`FAIL at ${step}.`);
    throw error;
  } finally {
    let cleanupFailed = false;
    if (initialized) {
      const uploads = await query<{ object_name: string; provider_upload_id: string | null; storage_version_id: string | null }>('SELECT object_name,provider_upload_id,storage_version_id FROM kriv_uploads');
      const store = objectStorage(location);
      const client = storageClient(location);
      for (const upload of uploads.rows) {
        try {
          assert.ok(projectId && upload.object_name.startsWith(`jobs/${projectId}/`), 'Refusing cleanup outside this QA project.');
          if (upload.provider_upload_id) await store.abortMultipart(upload.object_name, upload.provider_upload_id).catch(() => {});
          const metadata = await store.headObject(upload.object_name, upload.storage_version_id ?? undefined);
          const version = upload.storage_version_id ?? metadata?.VersionId;
          if (metadata) {
            assert.ok(version, 'Refusing unversioned B2 deletion.');
            await client.send(new DeleteObjectCommand({ Bucket: location.bucket, Key: upload.object_name, VersionId: version }));
            assert.equal(await store.headObject(upload.object_name, version), null, 'QA object cleanup was not confirmed.');
          }
        } catch { cleanupFailed = true; }
      }
    }
    process.env.DATABASE_URL = originalDatabase;
    if (created && !cleanupFailed) {
      await query(`DROP SCHEMA "${schema}" CASCADE`);
      pass('removed this run’s B2 versions and isolated QA schema');
    } else if (created) {
      console.error(`Cleanup incomplete; retained isolated schema ${schema} for targeted recovery.`);
      process.exitCode = 1;
    }
  }
}

main().catch(error => {
  // Do not serialize SDK/connection errors: they may contain signed URLs.
  let message = error instanceof Error ? error.message : 'Connected verification failed.';
  for (const [key, value] of Object.entries(process.env)) {
    if (/URL|SECRET|KEY|TOKEN/.test(key) && value && value.length > 4) message = message.replaceAll(value, '[redacted]');
  }
  console.error(message.replace(/(?:https?|postgres(?:ql)?):\/\/\S+/gi, '[redacted URL]'));
  process.exitCode = 1;
});
