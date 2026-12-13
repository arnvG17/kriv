import type { Project } from '../projects';

export type DemoRole = 'client' | 'editor';
export type MediaKind = 'source' | 'preview' | 'final';
export type DemoAsset = { id: string; name: string; size: number; type: string; sha256: string; kind: MediaKind; sample: boolean };
export type DemoSubmission = { version: number; preview: DemoAsset; final: DemoAsset; submittedAt: string };
export type ReviewNote = { id: string; version: number; seconds: number; text: string; resolved: boolean; at: string };
export type DemoMedia = { source?: DemoAsset; submissions: DemoSubmission[]; notes?: ReviewNote[] };
export const DEMO_FILE_LIMIT = 100 * 1024 * 1024;

export function validateDemoFile(file: Pick<File, 'name' | 'size'>, kind: MediaKind) {
  if (!file.size || file.size > DEMO_FILE_LIMIT) throw new Error('Choose a non-empty file up to 100 MB for this browser demo.');
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (!['mp4', 'webm', 'jpg', 'jpeg', 'png'].includes(extension ?? '') && !(kind === 'source' && extension === 'zip')) {
    throw new Error('Choose MP4, WebM, JPEG or PNG media (or a ZIP for source footage).');
  }
}

export function validDemoAsset(value: unknown): value is DemoAsset {
  if (!value || typeof value !== 'object') return false;
  const asset = value as DemoAsset;
  return typeof asset.id === 'string' && asset.id.startsWith('asset-') && typeof asset.name === 'string' &&
    Number.isSafeInteger(asset.size) && asset.size > 0 && asset.size <= DEMO_FILE_LIMIT &&
    ['video/mp4', 'video/webm', 'image/jpeg', 'image/png', 'application/zip'].includes(asset.type) && ['source', 'preview', 'final'].includes(asset.kind) &&
    typeof asset.sha256 === 'string' && /^[a-f0-9]{64}$/.test(asset.sha256) && typeof asset.sample === 'boolean';
}

export function validateDemoBytes(bytes: Uint8Array, filename: string) {
  const extension = filename.split('.').pop()?.toLowerCase();
  const matches = extension === 'zip' ? bytes[0] === 0x50 && bytes[1] === 0x4b &&
    ((bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6) || (bytes[2] === 7 && bytes[3] === 8))
    : extension === 'png' ? [137,80,78,71,13,10,26,10].every((value, i) => bytes[i] === value)
    : extension === 'jpg' || extension === 'jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
    : extension === 'webm' ? [26,69,223,163].every((value, i) => bytes[i] === value)
    : new TextDecoder().decode(bytes.subarray(4, 8)) === 'ftyp';
  if (!matches) throw new Error('The file contents do not match its extension. Choose the original exported file.');
}

export function validDemoMedia(value: unknown): value is DemoMedia {
  if (!value || typeof value !== 'object') return false;
  const media = value as DemoMedia;
  return (!media.source || (validDemoAsset(media.source) && media.source.kind === 'source')) &&
    Array.isArray(media.submissions) && media.submissions.every((cut, index) => cut && cut.version === index + 1 &&
      validDemoAsset(cut.preview) && cut.preview.kind === 'preview' && validDemoAsset(cut.final) && cut.final.kind === 'final' &&
      Number.isFinite(Date.parse(cut.submittedAt))) &&
    (media.notes === undefined || (Array.isArray(media.notes) && media.notes.length <= 500 && media.notes.every(note =>
      note && typeof note.id === 'string' && Number.isInteger(note.version) && note.version > 0 && note.version <= media.submissions.length &&
      Number.isFinite(note.seconds) && note.seconds >= 0 && typeof note.text === 'string' && note.text.length > 0 && note.text.length <= 1000 &&
      typeof note.resolved === 'boolean' && Number.isFinite(Date.parse(note.at)))));
}

export function addReviewNote(project: Project, role: DemoRole, version: number, seconds: number, text: string): Project {
  if (role !== 'client' || project.stage !== 'review' || version !== project.version) throw new Error('Add feedback as the client on the latest cut awaiting review.');
  if (!Number.isFinite(seconds) || seconds < 0 || !text.trim() || text.trim().length > 1000) throw new Error('Enter a valid timestamp and a note up to 1,000 characters.');
  const notes = project.demoMedia?.notes ?? [];
  if (notes.length >= 500) throw new Error('This demo supports up to 500 review notes per project.');
  return { ...project, demoMedia: { ...project.demoMedia!, notes: [...notes, { id: crypto.randomUUID(), version, seconds, text: text.trim(), resolved: false, at: new Date().toISOString() }] } };
}

export function resolveReviewNote(project: Project, role: DemoRole, id: string): Project {
  if (role !== 'editor' || !['review', 'revision', 'funded'].includes(project.stage)) throw new Error('Only the editor can mark active feedback addressed.');
  return { ...project, demoMedia: { ...project.demoMedia!, notes: (project.demoMedia?.notes ?? []).map(note => note.id === id ? { ...note, resolved: !note.resolved } : note) } };
}

export function latestSubmission(project: Project) {
  return project.demoMedia?.submissions.find(cut => cut.version === project.version);
}

/** Demonstrates production access rules; this is not an authentication boundary. */
export function canReadDemoAsset(project: Project, role: DemoRole, asset: DemoAsset) {
  if (asset.kind === 'source') {
    return project.demoMedia?.source?.id === asset.id && (role === 'client' ||
      ['funded', 'review', 'revision', 'releasing', 'released'].includes(project.stage));
  }
  const cut = project.demoMedia?.submissions.find(item => item[asset.kind as 'preview' | 'final'].id === asset.id);
  if (!cut) return false;
  return role === 'editor' || asset.kind === 'preview' || (project.stage === 'released' && cut.version === project.version);
}

export function attachDemoSource(project: Project, role: DemoRole, asset: DemoAsset): Project {
  if (role !== 'client' || !['offered', 'brief'].includes(project.stage)) throw new Error('Only the client can add footage before funding.');
  if (!validDemoAsset(asset) || asset.kind !== 'source') throw new Error('Deposit a valid source file first.');
  return { ...project, demoMedia: { submissions: [], ...project.demoMedia, source: asset },
    events: [...project.events, { action: 'source_upload', at: new Date().toISOString(), note: asset.name }] };
}

export function publishDemoDelivery(project: Project, role: DemoRole, preview: DemoAsset, final: DemoAsset, watermarked: boolean): Project {
  if (role !== 'editor' || !['funded', 'revision'].includes(project.stage)) throw new Error('The editor can submit after funding or a revision request.');
  if (!validDemoAsset(preview) || preview.kind !== 'preview' || !validDemoAsset(final) || final.kind !== 'final') {
    throw new Error('Deposit both the review preview and clean final first.');
  }
  if (!watermarked) throw new Error('Confirm the preview has a burned-in watermark.');
  if (preview.id === final.id || preview.sha256 === final.sha256) throw new Error('The review preview and clean final must be different files.');
  const now = new Date().toISOString();
  const version = project.version + 1;
  return { ...project, stage: 'review', version,
    demoMedia: { ...project.demoMedia, submissions: [...(project.demoMedia?.submissions ?? []), { version, preview, final, submittedAt: now }] },
    events: [...project.events, { action: 'submit', at: now, note: `Version ${version}: ${preview.name} + ${final.name}` }] };
}
