import { randomUUID } from 'node:crypto';
import { query, transaction } from './database';
import type { DatabaseClient } from './database';
import { RequestError } from './http';
import { configuration } from './config/environment';
import { abortMultipart, createMultipart, finishMultipart, headObject, multipartEtag, R2_PART_SIZE, signDownload, signPart, validateParts, verifyMediaHeader } from './server/r2';
import type { LiveUser } from './live-auth';
import { appendEvent, editorCanAccessSource, liveProject, participant, uuid, type LiveProject } from './live-projects';

type Kind = 'source' | 'preview' | 'final';
type Upload = { id: string; project_id: string; version: number; kind: Kind; object_name: string; content_type: string;
  expected_size: string; generation: string | null; checksum: string | null;
  storage_provider: string; provider_upload_id: string | null; created_at: Date; original_name?: string };

function requireR2() {
  if (!configuration().services.find(service => service.id === 'media')?.configured) {
    throw new RequestError('Video storage is temporarily unavailable. Please try again later.', 503);
  }
}

function r2Upload(upload: Upload) {
  requireR2();
  if (upload.storage_provider !== 'r2') throw new RequestError('This file uses earlier storage. Transfer it to R2 before continuing.', 409);
}

function canUpload(project: LiveProject, user: LiveUser, kind: Kind) {
  participant(project, user, kind === 'source' ? 'buyer' : 'editor');
  const allowed = kind === 'source' ? ['offered', 'brief', 'funded', 'revision'] : ['funded', 'revision'];
  if (!allowed.includes(project.stage)) throw new RequestError('Uploads are closed for this stage.', 409);
  const held = project.payment_mode === 'simulated' ? !!project.simulated_funded_at && project.settlement === 'held'
    : project.settlement === 'held' && !!project.hold_until && project.hold_until > new Date();
  if (kind !== 'source' && !held) {
    throw new RequestError('The payment hold needs review.', 409);
  }
}

export async function startUpload(projectId: string, user: LiveUser, kind: unknown, size: unknown, fileName: unknown) {
  requireR2();
  if (kind !== 'source' && kind !== 'preview' && kind !== 'final') throw new RequestError('Choose a valid file type.');
  const project = await liveProject(projectId);
  canUpload(project, user, kind);
  const maxSize = kind === 'preview' ? 200 * 1024 ** 2 : 2 * 1024 ** 3;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1 || size > maxSize) {
    throw new RequestError(kind === 'preview' ? 'Preview limit is 200 MB.' : 'File limit is 2 GB.');
  }
  const suffix = typeof fileName === 'string' ? fileName.split('.').pop()?.toLowerCase() : '';
  if (suffix !== 'mp4' && (kind !== 'source' || suffix !== 'zip')) throw new RequestError(kind === 'source' ? 'Choose an MP4 or ZIP.' : 'Choose an MP4.');
  const contentType = suffix === 'zip' ? 'application/zip' : 'video/mp4';
  const id = randomUUID();
  const objectName = `jobs/${projectId}/${id}.${suffix}`;
  const recent = await query<{ count: string }>('SELECT count(*) FROM kriv_uploads WHERE project_id=$1 AND kind=$2 AND created_at > now()-interval \'1 hour\'', [projectId, kind]);
  if (Number(recent.rows[0].count) >= 10) throw new RequestError('Upload limit reached. Try again later.', 429);
  const uploadId = await createMultipart(objectName, contentType);
  try {
    await query(`INSERT INTO kriv_uploads(id,project_id,version,kind,object_name,content_type,expected_size,storage_provider,provider_upload_id,original_name)
      VALUES($1,$2,$3,$4,$5,$6,$7,'r2',$8,$9)`,
    [id, projectId, kind === 'source' ? 0 : project.version + 1, kind, objectName, contentType, size, uploadId,
      String(fileName).replace(/[\u0000-\u001f/\\]/g, '_').slice(-180)]);
  } catch (error) {
    await abortMultipart(objectName, uploadId).catch(() => {});
    throw error;
  }
  return { id, partSize: R2_PART_SIZE };
}

async function reservedUpload(projectId: string, user: LiveUser, id: unknown) {
  if (typeof id !== 'string' || !uuid.test(id)) throw new RequestError('Upload not found.', 404);
  const { rows: [upload] } = await query<Upload>('SELECT * FROM kriv_uploads WHERE id=$1 AND project_id=$2', [id, projectId]);
  if (!upload) throw new RequestError('Upload not found.', 404);
  r2Upload(upload);
  const project = await liveProject(projectId);
  canUpload(project, user, upload.kind);
  if (!upload.generation && Date.now() - new Date(upload.created_at).getTime() > 24 * 60 * 60_000) {
    throw new RequestError('Upload expired. Start a fresh transfer.', 410);
  }
  if (upload.kind !== 'source' && upload.version !== project.version + 1) throw new RequestError('The review version changed.', 409);
  return upload;
}

export async function uploadPart(projectId: string, user: LiveUser, id: unknown, partNumber: unknown) {
  const upload = await reservedUpload(projectId, user, id);
  if (upload.generation || !upload.provider_upload_id) throw new RequestError('This upload is already finalized.', 409);
  const size = Number(upload.expected_size);
  if (typeof partNumber !== 'number' || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > Math.ceil(size / R2_PART_SIZE)) {
    throw new RequestError('Choose a valid upload part.');
  }
  const bytes = Math.min(R2_PART_SIZE, size - (partNumber - 1) * R2_PART_SIZE);
  return { url: await signPart(upload.object_name, upload.provider_upload_id, partNumber, bytes) };
}

export async function completeUpload(projectId: string, user: LiveUser, id: unknown, parts: unknown) {
  const upload = await reservedUpload(projectId, user, id);
  if (upload.generation) return upload.id;
  const validated = validateParts(parts, Number(upload.expected_size));
  // HEAD recovers a completed R2 operation if the database commit or HTTP response was lost.
  let metadata = await headObject(upload.object_name);
  if (!metadata) {
    if (!upload.provider_upload_id) throw new RequestError('Upload session is unavailable.', 409);
    try { await finishMultipart(upload.object_name, upload.provider_upload_id, validated); }
    catch (error) {
      // Another retry may have completed this exact multipart session concurrently.
      if (!await headObject(upload.object_name)) throw error;
    }
    metadata = await headObject(upload.object_name);
  }
  if (!metadata || String(metadata.ContentLength) !== String(upload.expected_size) || metadata.ContentType !== upload.content_type ||
      metadata.ETag !== multipartEtag(validated)) {
    throw new RequestError('The uploaded file does not match its reservation.', 409);
  }
  const etag = metadata.ETag!;
  await verifyMediaHeader(upload.object_name, etag, upload.content_type);
  return transaction(async client => {
    const locked = await liveProject(projectId, client, true);
    canUpload(locked, user, upload.kind);
    if (upload.kind !== 'source' && upload.version !== locked.version + 1) throw new RequestError('The review version changed.', 409);
    const recorded = await query('UPDATE kriv_uploads SET generation=$2,checksum=$2,provider_upload_id=NULL WHERE id=$1 AND generation IS NULL RETURNING id', [upload.id, etag], client);
    if (!recorded.rowCount) return upload.id;
    if (upload.kind === 'source') {
      await query('UPDATE kriv_projects SET source_upload_id=$2 WHERE id=$1', [projectId, upload.id], client);
      await appendEvent(projectId, 'source_upload', upload.original_name ?? 'Source footage', client);
    }
    return upload.id;
  });
}

export async function submitDelivery(projectId: string, user: LiveUser, previewId: unknown, finalId: unknown) {
  if (typeof previewId !== 'string' || typeof finalId !== 'string' || !uuid.test(previewId) || !uuid.test(finalId) || previewId === finalId) {
    throw new RequestError('Upload both the watermarked preview and the clean final.');
  }
  await transaction(async client => {
    const project = await liveProject(projectId, client, true);
    participant(project, user, 'editor');
    const existing = await query('SELECT version FROM kriv_submissions WHERE project_id=$1 AND preview_id=$2 AND final_id=$3', [projectId, previewId, finalId], client);
    if (existing.rowCount) return;
    canUpload(project, user, 'final');
    const version = project.version + 1;
    const { rows } = await query<Upload>('SELECT * FROM kriv_uploads WHERE project_id=$1 AND version=$2 AND id IN($3,$4) AND generation IS NOT NULL',
      [projectId, version, previewId, finalId], client);
    const preview = rows.find(upload => upload.id === previewId && upload.kind === 'preview');
    const final = rows.find(upload => upload.id === finalId && upload.kind === 'final');
    if (!preview || !final || (preview.checksum === final.checksum && preview.expected_size === final.expected_size)) {
      throw new RequestError('Use a separate, verified watermarked preview and clean final.', 409);
    }
    r2Upload(preview);
    r2Upload(final);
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

async function downloadUrl(upload: Upload) {
  await verifyObject(upload);
  const inline = upload.kind === 'preview';
  const name = (upload.original_name ?? (upload.kind === 'source' ? `kriv-source.${upload.content_type === 'application/zip' ? 'zip' : 'mp4'}` : 'kriv-final.mp4'))
    .replace(/[^a-zA-Z0-9._ -]/g, '_');
  return signDownload(upload.object_name, upload.content_type,
    inline ? 'inline' : `attachment; filename="${name}"`, (inline ? 15 : 3) * 60);
}

async function verifyObject(upload: Upload) {
  r2Upload(upload);
  const metadata = await headObject(upload.object_name);
  if (!metadata || metadata.ETag !== upload.generation || String(metadata.ContentLength) !== String(upload.expected_size) ||
      metadata.ContentType !== upload.content_type) throw new RequestError('The finalized file is unavailable or has changed.', 409);
}

export async function preflightFinal(project: LiveProject, client?: DatabaseClient) {
  const upload = await deliveryUpload(project, 'final', client);
  await verifyObject(upload);
  return upload.id;
}

export async function preflightSource(project: LiveProject, client?: DatabaseClient) {
  await verifyObject(await deliveryUpload(project, 'source', client));
}

export async function authorizeDelivery(projectId: string, user: LiveUser, kind: Kind, version?: number, sourceId?: string) {
  const project = await liveProject(projectId);
  const role = participant(project, user);
  if (sourceId && !uuid.test(sourceId)) throw new RequestError('File not found.', 404);
  const chosen = version ?? project.version;
  if (kind !== 'source' && (!Number.isInteger(chosen) || chosen < 1 || chosen > project.version)) throw new RequestError('Version not found.', 404);
  if (kind === 'final' && role === 'buyer' && (project.stage !== 'released' || chosen !== (project.approved_version ?? project.version) ||
      !['pending', 'settled'].includes(project.settlement ?? '') || (project.payment_mode === 'simulated' && !project.simulated_released_at))) {
    throw new RequestError('The final is locked.', 403);
  }
  if (kind === 'source' && role === 'editor' && !editorCanAccessSource(project)) {
    throw new RequestError('Source footage is locked.', 403);
  }
  const upload = await deliveryUpload({ ...project, version: chosen }, kind, undefined, sourceId);
  if (kind === 'final' && role === 'buyer' && project.payment_mode === 'simulated' && upload.id !== project.approved_final_id) {
    throw new RequestError('The final does not match the approved delivery.', 409);
  }
  return downloadUrl(upload);
}
