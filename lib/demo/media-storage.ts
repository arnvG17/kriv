import { validateDemoFile, validateDemoBytes, type DemoAsset, type MediaKind } from './media-rules';

const DATABASE = 'kriv-demo-media-v1';
const STORE = 'files';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Browser file storage is unavailable. Allow site storage and retry.'));
    request.onblocked = () => reject(new Error('Close other Kriv demo tabs and retry.'));
  });
}

/** Files remain in IndexedDB, never in localStorage, request bodies or live storage. */
export async function depositDemoFile(file: File, kind: MediaKind, sample = false, status?: (text: string) => void): Promise<DemoAsset> {
  validateDemoFile(file, kind);
  status?.('Checking file contents…');
  const bytes = await file.arrayBuffer();
  validateDemoBytes(new Uint8Array(bytes), file.name);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const asset: DemoAsset = { id: `asset-${crypto.randomUUID()}`, name: file.name, size: file.size,
    type: ({ zip: 'application/zip', mp4: 'video/mp4', webm: 'video/webm', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' } as Record<string, string>)[file.name.split('.').pop()!.toLowerCase()], kind, sha256, sample };
  status?.('Saving file in this browser…');
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(new Blob([bytes], { type: asset.type }), asset.id);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(new Error('File could not be saved. Browser storage may be full; try a smaller file.'));
      tx.onerror = () => reject(new Error('Browser file storage failed. Try a smaller file.'));
    });
  } finally { database.close(); }
  status?.('File deposited');
  return asset;
}

export async function readDemoFile(asset: DemoAsset): Promise<Blob> {
  const database = await openDatabase();
  try {
    return await new Promise<Blob>((resolve, reject) => {
      const request = database.transaction(STORE, 'readonly').objectStore(STORE).get(asset.id);
      request.onsuccess = () => {
        if (!(request.result instanceof Blob) || request.result.size !== asset.size) {
          reject(new Error('This file is no longer stored in this browser. Deposit it again, or start a new demo project.'));
        } else resolve(request.result);
      };
      request.onerror = () => reject(new Error('Could not read the stored file. Please retry.'));
    });
  } finally { database.close(); }
}

export async function sampleDemoFile(kind: MediaKind) {
  const filename = kind === 'preview' ? 'preview.mp4' : 'final.mp4';
  const response = await fetch(`/demo-media/${filename}`);
  if (!response.ok) throw new Error('The sample file could not load. Try your own MP4.');
  return new File([await response.blob()], `sample-${kind}.mp4`, { type: 'video/mp4' });
}
