import { randomUUID } from 'node:crypto';
import { query, transaction, type DatabaseClient } from './database';
import { RequestError } from './http';
import { configuration } from './config/environment';
import { dummyLoginEnabled } from './dummy-auth';
import { parseStorageLocation, storageLocation, type StorageLocation } from './config/storage';
import { objectStorage, MEDIA_PART_SIZE, multipartEtag, partsFingerprint, validateParts } from './server/storage';
import type { LiveUser } from './live-auth';
import { appendEvent, editorCanAccessSource, isDummyPair, liveProject, participant, uuid, type LiveProject } from './live-projects';

type Kind = 'source' | 'preview' | 'final';
type Upload = { id: string; project_id: string; version: number; kind: Kind; object_name: string; content_type: string;
  expected_size: string; generation: string | null; checksum: string | null; storage_provider: string;
  provider_upload_id: string | null; created_at: Date; original_name?: string; storage_bucket?: string | null;
  storage_endpoint?: string | null; storage_version_id?: string | null; completion_fingerprint?: string | null };

const mockSource = { path: '/kriv-mock-source.mp4', name: 'kriv-mock-source.mp4', size: 4125, generation: 'mock-source-v1' };

function requireStorage() {
  const config = configuration();
  const location = storageLocation(config.storageProvider);
  if (!config.services.find(service => service.id === 'media')?.configured || !location) {
    throw new RequestError('Private media storage needs configuration. Please try again after setup.', 503);
  }
  return location;
}

function uploadLocation(upload: Upload): StorageLocation {
  if (upload.storage_provider !== 'r2' && upload.storage_provider !== 'b2') throw new RequestError('This file uses an earlier storage provider and requires a deliberate migration.', 409);
  // New uploads retain their original destination even when the active provider changes.
  const location = upload.storage_bucket || upload.storage_endpoint
    ? parseStorageLocation(upload.storage_provider, upload.storage_bucket ?? '', upload.storage_endpoint ?? '')
    : upload.storage_provider === 'r2' ? storageLocation('r2') : null;
  if (!location) throw new RequestError('The recorded file storage location is unavailable.', 503);
  if (upload.storage_provider === 'b2' && upload.generation && !upload.storage_version_id) throw new RequestError('This B2 file is missing its verified storage version.', 409);
  return location;
}

function canUpload(project: LiveProject, user: LiveUser, kind: Kind) {
  participant(project, user, kind === 'source' ? 'buyer' : 'editor');
  const allowed = kind === 'source' ? ['offered', 'brief', 'funded', 'revision'] : ['funded', 'revision'];
  if (!allowed.includes(project.stage)) throw new RequestError('Uploads are closed for this stage.', 409);
  const held = project.payment_mode === 'simulated' ? !!project.simulated_funded_at && project.settlement === 'held'
    : project.settlement === 'held' && !!project.hold_until && project.hold_until > new Date();
  if (kind !== 'source' && !held) throw new RequestError('The payment hold needs review.', 409);
}

export async function attachMockSource(projectId: string, user: LiveUser) {
  if (!dummyLoginEnabled()) throw new RequestError('Mock footage is available in dummy workspaces.', 403);
  return transaction(async client => {
    const project = await liveProject(projectId, client, true);
    canUpload(project, user, 'source');
    const { rows: [pair] } = await query<{ buyer: string; editor: string }>(
      'SELECT b.google_sub AS buyer,e.google_sub AS editor FROM kriv_users b CROSS JOIN kriv_users e WHERE b.id=$1 AND e.id=$2',
      [project.buyer_id, project.editor_id], client);
    if (project.payment_mode !== 'simulated' || !pair || !isDummyPair(pair.buyer, pair.editor)) {
      throw new RequestError('Mock footage is available in dummy workspaces.', 403);
    }
    if (project.source_upload_id) {
      const source = await deliveryUpload(project, 'source', client);
      if (source.storage_provider === 'mock') return source.id;
      throw new RequestError('This project already has source footage.', 409);
    }
    const id = randomUUID();
    await query(`INSERT INTO kriv_uploads(id,project_id,version,kind,object_name,content_type,expected_size,generation,storage_provider,original_name)
      VALUES($1,$2,0,'source',$3,'video/mp4',$4,$5,'mock',$6)`,
    [id, project.id, `mock/${id}`, mockSource.size, mockSource.generation, mockSource.name], client);
    await query('UPDATE kriv_projects SET source_upload_id=$2 WHERE id=$1', [project.id, id], client);
    await appendEvent(project.id, 'source_upload', 'Mock source footage added for testing', client);
    return id;
  });
}

export async function startUpload(projectId: string, user: LiveUser, kind: unknown, size: unknown, fileName: unknown) {
  const location = requireStorage();
  if (kind !== 'source' && kind !== 'preview' && kind !== 'final') throw new RequestError('Choose a valid file type.');
  const project = await liveProject(projectId);
  canUpload(project, user, kind);
  const maxSize = kind === 'preview' ? 200 * 1024 ** 2 : 2 * 1024 ** 3;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1 || size > maxSize) throw new RequestError(kind === 'preview' ? 'Preview limit is 200 MB.' : 'File limit is 2 GB.');
  const suffix = typeof fileName === 'string' ? fileName.split('.').pop()?.toLowerCase() : '';
  if (suffix !== 'mp4' && (kind !== 'source' || suffix !== 'zip')) throw new RequestError(kind === 'source' ? 'Choose an MP4 or ZIP.' : 'Choose an MP4.');
  const contentType = suffix === 'zip' ? 'application/zip' : 'video/mp4';
  const id = randomUUID();
  const objectName = `jobs/${projectId}/${id}.${suffix}`;
  const recent = await query<{ count: string }>('SELECT count(*) FROM kriv_uploads WHERE project_id=$1 AND kind=$2 AND created_at > now()-interval \'1 hour\'', [projectId, kind]);
  if (Number(recent.rows[0].count) >= 10) throw new RequestError('Upload limit reached. Try again later.', 429);
  const store = objectStorage(location);
  if (location.provider === 'b2') await store.assertPrivateBucket();
  const uploadId = await store.createMultipart(objectName, contentType, id);
  try {
    await query(`INSERT INTO kriv_uploads(id,project_id,version,kind,object_name,content_type,expected_size,storage_provider,provider_upload_id,original_name,storage_bucket,storage_endpoint)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [id, projectId, kind === 'source' ? 0 : project.version + 1, kind, objectName, contentType, size, location.provider, uploadId,
      String(fileName).replace(/[\u0000-\u001f/\\]/g, '_').slice(-180), location.bucket, location.endpoint]);
  } catch (error) { await store.abortMultipart(objectName, uploadId).catch(() => {}); throw error; }
  return { id, partSize: MEDIA_PART_SIZE };
}

async function reservedUpload(projectId: string, user: LiveUser, id: unknown) {
  if (typeof id !== 'string' || !uuid.test(id)) throw new RequestError('Upload not found.', 404);
  const { rows: [upload] } = await query<Upload>('SELECT * FROM kriv_uploads WHERE id=$1 AND project_id=$2', [id, projectId]);
  if (!upload) throw new RequestError('Upload not found.', 404);
  uploadLocation(upload);
  const project = await liveProject(projectId);
  canUpload(project, user, upload.kind);
  if (!upload.generation && Date.now() - new Date(upload.created_at).getTime() > 24 * 60 * 60_000) throw new RequestError('Upload expired. Start a fresh transfer.', 410);
  if (upload.kind !== 'source' && upload.version !== project.version + 1) throw new RequestError('The review version changed.', 409);
  return upload;
}

export async function uploadPart(projectId: string, user: LiveUser, id: unknown, partNumber: unknown) {
  const upload = await reservedUpload(projectId, user, id);
  if (upload.generation || !upload.provider_upload_id || upload.completion_fingerprint) throw new RequestError('This upload is finalized or is being completed.', 409);
  const size = Number(upload.expected_size);
  if (typeof partNumber !== 'number' || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > Math.ceil(size / MEDIA_PART_SIZE)) throw new RequestError('Choose a valid upload part.');
  return { url: await objectStorage(uploadLocation(upload)).signPart(upload.object_name, upload.provider_upload_id, partNumber,
    Math.min(MEDIA_PART_SIZE, size - (partNumber - 1) * MEDIA_PART_SIZE)) };
}

export async function completeUpload(projectId: string, user: LiveUser, id: unknown, parts: unknown) {
  const reserved = await reservedUpload(projectId, user, id);
  if (reserved.generation) return reserved.id;
  const validated = validateParts(parts, Number(reserved.expected_size));
  const fingerprint = partsFingerprint(validated);
  const upload = await transaction(async client => {
    const locked = await liveProject(projectId, client, true);
    canUpload(locked, user, reserved.kind);
    const { rows: [current] } = await query<Upload>('SELECT * FROM kriv_uploads WHERE id=$1 AND project_id=$2 FOR UPDATE', [reserved.id, projectId], client);
    if (!current) throw new RequestError('Upload not found.', 404);
    if (current.kind !== 'source' && current.version !== locked.version + 1) throw new RequestError('The review version changed.', 409);
    if (current.completion_fingerprint && current.completion_fingerprint !== fingerprint) throw new RequestError('Completion is already reserved for different file parts.', 409);
    if (!current.generation) await query('UPDATE kriv_uploads SET completion_fingerprint=$2 WHERE id=$1', [current.id, fingerprint], client);
    return current;
  });
  if (upload.generation) return upload.id;
  const location = uploadLocation(upload);
  const store = objectStorage(location);
  const tagStep = (step: string, error: unknown) => {
    if (!(error instanceof RequestError) && error && typeof error === 'object') (error as { krivStep?: string }).krivStep = step;
    return error;
  };
  let metadata = await store.headObject(upload.object_name).catch(error => { throw tagStep('head_before', error); });
  let completed: { ETag?: string; VersionId?: string } | undefined;
  if (!metadata) {
    if (!upload.provider_upload_id) throw new RequestError('Upload session is unavailable.', 409);
    try {
      if (location.provider === 'b2') await store.verifyParts(upload.object_name, upload.provider_upload_id, validated, Number(upload.expected_size)).catch(error => { throw tagStep('verify_parts', error); });
      completed = await store.finishMultipart(upload.object_name, upload.provider_upload_id, validated).catch(error => { throw tagStep('finish_multipart', error); });
    } catch (error) {
      // Only the server can complete this unique reservation. Recover a lost completion response.
      metadata = await store.headObject(upload.object_name).catch(headError => { throw tagStep('head_recover', headError); });
      if (!metadata) throw error;
    }
    metadata ??= await store.headObject(upload.object_name, completed?.VersionId).catch(error => { throw tagStep('head_after', error); });
  }
  if (!metadata?.ETag || String(metadata.ContentLength) !== String(upload.expected_size) || metadata.ContentType !== upload.content_type ||
      (location.provider === 'r2' && metadata.ETag !== multipartEtag(validated)) ||
      (location.provider === 'b2' && (!metadata.VersionId || metadata.Metadata?.['kriv-upload-id'] !== upload.id)) ||
      (completed?.ETag && completed.ETag !== metadata.ETag)) {
    throw new RequestError('The uploaded file does not match its reservation.', 409);
  }
  const etag = metadata.ETag;
  const storageVersion = metadata.VersionId ?? null;
  await store.verifyMediaHeader(upload.object_name, etag, upload.content_type, storageVersion ?? undefined).catch(error => { throw tagStep('verify_header', error); });
  return transaction(async client => {
    const locked = await liveProject(projectId, client, true);
    canUpload(locked, user, upload.kind);
    if (upload.kind !== 'source' && upload.version !== locked.version + 1) throw new RequestError('The review version changed.', 409);
    const recorded = await query(`UPDATE kriv_uploads SET generation=$2,checksum=$3,storage_version_id=$4,provider_upload_id=NULL
      WHERE id=$1 AND generation IS NULL AND completion_fingerprint=$3 RETURNING id`, [upload.id, etag, fingerprint, storageVersion], client);
    if (!recorded.rowCount) {
      const current = (await query<Upload>('SELECT * FROM kriv_uploads WHERE id=$1', [upload.id], client)).rows[0];
      if (current?.generation !== etag || (current.storage_version_id ?? null) !== storageVersion) throw new RequestError('The finalized upload changed.', 409);
      return upload.id;
    }
    if (upload.kind === 'source') {
      await query('UPDATE kriv_projects SET source_upload_id=$2 WHERE id=$1', [projectId, upload.id], client);
      await appendEvent(projectId, 'source_upload', upload.original_name ?? 'Source footage', client);
    }
    return upload.id;
  });
}

export async function submitDelivery(projectId: string, user: LiveUser, previewId: unknown, finalId: unknown) {
  if (typeof previewId !== 'string' || typeof finalId !== 'string' || !uuid.test(previewId) || !uuid.test(finalId) || previewId === finalId) throw new RequestError('Upload both the watermarked preview and the clean final.');
  await transaction(async client => {
    const project = await liveProject(projectId, client, true);
    participant(project, user, 'editor');
    const existing = await query('SELECT version FROM kriv_submissions WHERE project_id=$1 AND preview_id=$2 AND final_id=$3', [projectId, previewId, finalId], client);
    if (existing.rowCount) return;
    canUpload(project, user, 'final');
    const version = project.version + 1;
    const { rows } = await query<Upload>('SELECT * FROM kriv_uploads WHERE project_id=$1 AND version=$2 AND id IN($3,$4) AND generation IS NOT NULL', [projectId, version, previewId, finalId], client);
    const preview = rows.find(upload => upload.id === previewId && upload.kind === 'preview');
    const final = rows.find(upload => upload.id === finalId && upload.kind === 'final');
    if (!preview || !final || (preview.checksum === final.checksum && preview.expected_size === final.expected_size)) throw new RequestError('Use a separate, verified review export and clean final.', 409);
    await verifyObject(preview);
    await verifyObject(final);
    await query('INSERT INTO kriv_submissions(project_id,version,preview_id,final_id) VALUES($1,$2,$3,$4)', [projectId, version, previewId, finalId], client);
    await query("UPDATE kriv_projects SET stage='review',version=$2 WHERE id=$1", [projectId, version], client);
    await appendEvent(projectId, 'submit', null, client);
  });
}

async function deliveryUpload(project: LiveProject, kind: Kind, client?: DatabaseClient, sourceId?: string) {
  const { rows: [upload] } = kind === 'source'
    ? await query<Upload>("SELECT * FROM kriv_uploads WHERE id=$1 AND project_id=$2 AND kind='source'", [sourceId ?? project.source_upload_id, project.id], client)
    : await query<Upload>(`SELECT u.* FROM kriv_submissions s JOIN kriv_uploads u ON u.id=s.${kind}_id WHERE s.project_id=$1 AND s.version=$2`, [project.id, project.version], client);
  if (!upload?.generation) throw new RequestError('File not available.', 404);
  return upload;
}

async function verifyObject(upload: Upload) {
  const location = uploadLocation(upload);
  const store = objectStorage(location);
  const metadata = await store.headObject(upload.object_name, upload.storage_version_id ?? undefined);
  if (!metadata || metadata.ETag !== upload.generation || String(metadata.ContentLength) !== String(upload.expected_size) || metadata.ContentType !== upload.content_type ||
      (location.provider === 'b2' && (metadata.VersionId !== upload.storage_version_id || metadata.Metadata?.['kriv-upload-id'] !== upload.id))) {
    throw new RequestError('The finalized file is unavailable or has changed.', 409);
  }
  return store;
}

async function downloadUrl(upload: Upload) {
  if (isMockSource(upload)) return mockSource.path;
  const store = await verifyObject(upload);
  const inline = upload.kind === 'preview';
  const name = (upload.original_name ?? (upload.kind === 'source' ? `kriv-source.${upload.content_type === 'application/zip' ? 'zip' : 'mp4'}` : 'kriv-final.mp4')).replace(/[^a-zA-Z0-9._ -]/g, '_');
  return store.signDownload(upload.object_name, upload.content_type, inline ? 'inline' : `attachment; filename="${name}"`, (inline ? 15 : 3) * 60, upload.storage_version_id ?? undefined);
}

export async function preflightFinal(project: LiveProject, client?: DatabaseClient) {
  const upload = await deliveryUpload(project, 'final', client);
  await verifyObject(upload);
  return upload.id;
}

function isMockSource(upload: Upload) {
  return upload.kind === 'source' && upload.storage_provider === 'mock' && upload.generation === mockSource.generation;
}

export async function preflightSource(project: LiveProject, client?: DatabaseClient) {
  const upload = await deliveryUpload(project, 'source', client);
  if (!isMockSource(upload)) await verifyObject(upload);
}

export async function authorizeDelivery(projectId: string, user: LiveUser, kind: Kind, version?: number, sourceId?: string) {
  const project = await liveProject(projectId);
  const role = participant(project, user);
  if (sourceId && !uuid.test(sourceId)) throw new RequestError('File not found.', 404);
  const chosen = version ?? project.version;
  if (kind !== 'source' && (!Number.isInteger(chosen) || chosen < 1 || chosen > project.version)) throw new RequestError('Version not found.', 404);
  if (kind === 'final' && role === 'buyer' && (project.stage !== 'released' || chosen !== (project.approved_version ?? project.version) ||
      !['pending', 'settled'].includes(project.settlement ?? '') || (project.payment_mode === 'simulated' && !project.simulated_released_at))) throw new RequestError('The final is locked.', 403);
  if (kind === 'source' && role === 'editor' && !editorCanAccessSource(project)) throw new RequestError('Source footage is locked.', 403);
  const upload = await deliveryUpload({ ...project, version: chosen }, kind, undefined, sourceId);
  if (kind === 'final' && role === 'buyer' && project.payment_mode === 'simulated' && upload.id !== project.approved_final_id) throw new RequestError('The final does not match the approved delivery.', 409);
  return downloadUrl(upload);
}
