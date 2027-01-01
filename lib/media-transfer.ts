/** Direct private-storage transfers. Only signed part URLs cross this boundary, never credentials. */
export type MediaSlot = { id: string; partSize: number };
export type MediaPart = { PartNumber: number; ETag: string };
export type MediaTransfer = { slot: MediaSlot; parts: MediaPart[] };
type Post = <T>(path: string, body: object) => Promise<T>;

export async function transferMedia(projectId: string, transfer: MediaTransfer, file: File,
  post: Post, progress: (percentage: number) => void) {
  const { slot, parts } = transfer;
  const count = Math.ceil(file.size / slot.partSize);
  if (!Number.isSafeInteger(slot.partSize) || slot.partSize < 5 * 1024 * 1024 || file.size < 1) {
    throw new Error('Invalid upload reservation. Choose your file again.');
  }
  // Keep completed parts in memory so a retry only sends the remaining file chunks.
  for (let number = parts.length + 1; number <= count; number++) {
    const start = (number - 1) * slot.partSize;
    const end = Math.min(start + slot.partSize, file.size);
    let uploaded = false;
    for (let attempt = 0; attempt < 4 && !uploaded; attempt++) {
      try {
        const { url } = await post<{ url: string }>('/api/media', {
          action: 'part', projectId, uploadId: slot.id, partNumber: number,
        });
        const response = await fetch(url, { method: 'PUT', body: file.slice(start, end),
          credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(180_000) });
        if (!response.ok) throw new Error('The transfer was interrupted.');
        const etag = response.headers.get('etag');
        if (!etag) throw new Error('Storage must expose the ETag header. Check the bucket CORS settings.');
        parts.push({ PartNumber: number, ETag: etag });
        uploaded = true;
        progress(Math.min(99, Math.floor(end * 100 / file.size)));
      } catch (error) {
        if (error instanceof Error && error.message.includes('CORS')) throw error;
        if (attempt === 3) throw new Error('Transfer paused. Reconnect and submit again to retry the remaining parts.');
        await new Promise(resolve => setTimeout(resolve, (attempt + 1) * 600));
      }
    }
  }
  const completion = { action: 'complete', projectId, uploadId: slot.id, parts };
  const result = await post<{ id: string }>('/api/media', completion).catch(async error => {
    if (!(error instanceof Error) || !('status' in error) || error.status !== 503) throw error;
    // Storage may already have the object. Retry the idempotent completion with the same parts.
    await new Promise(resolve => setTimeout(resolve, 600));
    return post<{ id: string }>('/api/media', completion);
  });
  progress(100);
  return result.id;
}
