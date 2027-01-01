import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { Pool } from '@neondatabase/serverless';
import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { approveSimulatedProject, fundSimulatedProject } from '../lib/escrow';
import { authorizeDelivery, submitDelivery } from '../lib/live-media';
import { saveReviewNote } from '../lib/review-notes';
import type { LiveProject } from '../lib/live-projects';

const buyer = { id: 'buyer', name: 'Client', email: 'client@example.com' };
const editor = { id: 'editor', name: 'Editor', email: 'editor@example.com' };
const projectId = '11111111-1111-1111-1111-111111111111';

function setup() {
  const saved = { ...process.env };
  Object.assign(process.env, { MEDIA_STORAGE_PROVIDER: 'r2', DATABASE_URL: 'postgresql://test:fake@ep-example.neon.tech/kriv', CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
    R2_PRIVATE_BUCKET: 'kriv-test', R2_ACCESS_KEY_ID: 'test-key', R2_SECRET_ACCESS_KEY: 'test-secret' });
  const project: LiveProject = { id: projectId, buyer_id: buyer.id, editor_id: editor.id, title: 'Actual project', brief: 'A brief',
    source_url: null, source_upload_id: '22222222-2222-2222-2222-222222222222', amount_paise: 100000, seller_paise: 88000,
    linked_account: null, stage: 'brief', version: 0, payment_mode: 'simulated', simulated_funded_at: null,
    simulated_released_at: null, approved_version: null, approved_final_id: null, settlement: null, hold_until: null,
    order_id: null, payment_id: null, transfer_id: null, refund_id: null, order_attempted_at: null,
    created_at: new Date(), published_at: null };
  const asset = (id: string, kind: string, size: number) => ({ id, project_id: projectId, version: 1, kind, object_name: `files/${kind}.mp4`,
    content_type: 'video/mp4', expected_size: String(size), generation: `"${kind}"`, checksum: kind, storage_provider: 'r2' });
  const source = asset(project.source_upload_id!, 'source', 4096);
  const preview = asset('33333333-3333-3333-3333-333333333333', 'preview', 1024);
  const final = asset('44444444-4444-4444-4444-444444444444', 'final', 2048);
  const calls: { sql: string; values: unknown[] }[] = [];
  let missingFinal = false;
  let changedFinal = false;
  let published = false;
  let snapshot: LiveProject;
  const query = async (sql: string, values: unknown[] = []) => {
    calls.push({ sql, values });
    if (sql === 'BEGIN') snapshot = { ...project };
    if (sql === 'ROLLBACK') Object.assign(project, snapshot);
    if (sql.includes('kriv_outbox')) throw new Error('Simulation must not enqueue a provider operation');
    if (sql.startsWith('SELECT * FROM kriv_projects')) return { rows: [{ ...project }] };
    if (sql.includes('kind=\'source\'')) return { rows: [source] };
    if (sql.startsWith('SELECT version FROM kriv_submissions')) return { rows: published ? [{ version: project.version }] : [], rowCount: published ? 1 : 0 };
    if (sql.startsWith('INSERT INTO kriv_submissions')) published = true;
    if (sql.includes('FROM kriv_uploads') && sql.includes('id IN')) return { rows: [preview, final] };
    if (sql.includes('FROM kriv_submissions')) return { rows: [sql.includes('s.preview_id') ? preview : final] };
    if (sql.includes('simulated_funded_at=now()')) Object.assign(project, { stage: 'funded', settlement: 'held', simulated_funded_at: new Date() });
    if (sql.includes("SET stage='review'")) Object.assign(project, { stage: 'review', version: values[1] });
    if (sql.includes('simulated_released_at=now()')) Object.assign(project, { stage: 'released', settlement: 'settled', approved_version: values[1], approved_final_id: values[2], simulated_released_at: new Date() });
    return { rows: [], rowCount: 1 };
  };
  const connection = mock.method(Pool.prototype, 'connect', async () => ({ query, release() {} }));
  const read = mock.method(Pool.prototype, 'query', query);
  const storage = mock.method(S3Client.prototype, 'send', async (command: unknown) => {
    assert.ok(command instanceof HeadObjectCommand, 'escrow can only verify objects');
    const file = [source, preview, final].find(item => item.object_name === command.input.Key)!;
    if (file === final && missingFinal) throw Object.assign(new Error('Missing object'), { $metadata: { httpStatusCode: 404 } });
    return { ContentLength: Number(file.expected_size), ContentType: file.content_type, ETag: file === final && changedFinal ? '"changed"' : file.generation };
  });
  const network = mock.method(globalThis, 'fetch', async () => { throw new Error('Simulation must not contact a payment provider'); });
  return { project, preview, final, calls, storage, network,
    missing(value: boolean) { missingFinal = value; }, changed(value: boolean) { changedFinal = value; },
    restore() { for (const method of [connection, read, storage, network]) method.mock.restore(); for (const key of ['MEDIA_STORAGE_PROVIDER','DATABASE_URL','CLOUDFLARE_ACCOUNT_ID','R2_PRIVATE_BUCKET','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY']) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; } },
  };
}

test('two-stop escrow: client funding is held, final publication does not pay, approval verifies and releases exactly once', async () => {
  const state = setup();
  try {
    await assert.rejects(fundSimulatedProject(projectId, editor), /Project not found/);
    await fundSimulatedProject(projectId, buyer);
    await fundSimulatedProject(projectId, buyer);
    assert.equal(state.project.stage, 'funded');
    assert.equal(state.project.settlement, 'held');
    assert.equal(state.calls.filter(call => call.sql.startsWith('INSERT INTO kriv_events') && call.values[1] === 'fund').length, 1);
    await assert.rejects(approveSimulatedProject(projectId, buyer, 0), /Approval requires/);
    await submitDelivery(projectId, editor, state.preview.id, state.final.id);
    await submitDelivery(projectId, editor, state.preview.id, state.final.id);
    assert.equal(state.calls.filter(call => call.sql.startsWith('INSERT INTO kriv_submissions')).length, 1);
    assert.equal(state.project.stage, 'review');
    assert.equal(state.project.simulated_released_at, null);
    await assert.rejects(approveSimulatedProject(projectId, editor, 1), /Project not found/);
    await assert.rejects(approveSimulatedProject(projectId, buyer, 2), /latest submitted version/);
    await assert.rejects(authorizeDelivery(projectId, buyer, 'final'), /final is locked/);
    state.missing(true);
    await assert.rejects(approveSimulatedProject(projectId, buyer, 1), /unavailable or has changed/);
    assert.equal(state.project.settlement, 'held');
    assert.equal(state.project.approved_final_id, null);
    state.missing(false); state.changed(true);
    await assert.rejects(approveSimulatedProject(projectId, buyer, 1), /unavailable or has changed/);
    state.changed(false);
    await approveSimulatedProject(projectId, buyer, 1);
    await approveSimulatedProject(projectId, buyer, 1);
    assert.equal(state.project.stage, 'released');
    assert.equal(state.project.approved_final_id, state.final.id);
    assert.equal(state.project.approved_version, 1);
    assert.ok(state.project.simulated_released_at);
    assert.equal(state.calls.filter(call => call.sql.startsWith('INSERT INTO kriv_events') && call.values[1] === 'approve').length, 1);
    assert.equal(state.network.mock.callCount(), 0);
    assert.ok(!state.calls.some(call => call.sql.includes('kriv_outbox')));
    state.project.approved_final_id = '55555555-5555-5555-5555-555555555555';
    await assert.rejects(authorizeDelivery(projectId, buyer, 'final'), /does not match the approved delivery/);
  } finally { state.restore(); }
});

test('simulation cannot be used to fund a live project or overwrite provider payment records', async () => {
  const state = setup();
  try {
    state.project.payment_mode = 'live';
    await assert.rejects(fundSimulatedProject(projectId, buyer), /not using simulated escrow/);
    state.project.payment_mode = 'simulated'; state.project.payment_id = 'pay_existing';
    await assert.rejects(fundSimulatedProject(projectId, buyer), /Provider-backed payment records/);
    assert.equal(state.storage.mock.callCount(), 0);
    assert.ok(!state.calls.some(call => call.sql.startsWith('UPDATE')));
  } finally { state.restore(); }
});

test('persistent notes enforce project membership, current review version, author role, and valid timestamps', async () => {
  const state = setup();
  try {
    state.project.stage = 'review'; state.project.version = 1;
    await assert.rejects(saveReviewNote(projectId, { ...buyer, id: 'outsider' }, { action: 'add-note' }), /Project not found/);
    await assert.rejects(saveReviewNote(projectId, editor, { action: 'add-note', version: 1, seconds: 3, text: 'Change this' }), /latest version/);
    await assert.rejects(saveReviewNote(projectId, buyer, { action: 'add-note', version: 0, seconds: 3, text: 'Old' }), /latest version/);
    await assert.rejects(saveReviewNote(projectId, buyer, { action: 'add-note', version: 1, seconds: NaN, text: 'Bad time' }), /valid playback time/);
    await saveReviewNote(projectId, buyer, { action: 'add-note', version: 1, seconds: 12.3456, text: 'Shorten this shot' });
    const insert = state.calls.find(call => call.sql.startsWith('INSERT INTO kriv_review_notes'))!;
    assert.deepEqual(insert.values, [projectId, 1, buyer.id, 12.346, 'Shorten this shot']);
    await assert.rejects(saveReviewNote(projectId, buyer, { action: 'resolve-note', noteId: state.final.id, resolved: true }), /assigned editor/);
    await saveReviewNote(projectId, editor, { action: 'resolve-note', noteId: state.final.id, resolved: true });
    const update = state.calls.find(call => call.sql.startsWith('UPDATE kriv_review_notes'))!;
    assert.deepEqual(update.values, [state.final.id, projectId, true, 1]);
  } finally { state.restore(); }
});
