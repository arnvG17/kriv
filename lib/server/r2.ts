/** Legacy R2 entry points delegate to the shared private object-storage adapter. */
import { storageLocation } from '../config/storage';
import { RequestError } from '../http';
import { objectStorage } from './storage';
export { MEDIA_PART_SIZE as R2_PART_SIZE, multipartEtag, validateParts, validMediaHeader } from './storage';
export type { UploadedPart } from './storage';
import type { UploadedPart } from './storage';

function r2() {
  const location = storageLocation('r2');
  if (!location) throw new RequestError('R2 storage is not configured.', 503);
  return objectStorage(location);
}
export const createMultipart = (key: string, type: string) => r2().createMultipart(key, type);
export const signPart = (key: string, uploadId: string, part: number, size: number) => r2().signPart(key, uploadId, part, size);
export const finishMultipart = (key: string, uploadId: string, parts: UploadedPart[]) => r2().finishMultipart(key, uploadId, parts);
export const abortMultipart = (key: string, uploadId: string) => r2().abortMultipart(key, uploadId);
export const headObject = (key: string) => r2().headObject(key);
export const verifyMediaHeader = (key: string, etag: string, type: string) => r2().verifyMediaHeader(key, etag, type);
export const signDownload = (key: string, type: string, disposition: string, seconds: number) => r2().signDownload(key, type, disposition, seconds);
