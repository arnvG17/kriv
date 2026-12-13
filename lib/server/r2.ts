import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand,
  GetObjectCommand, HeadObjectCommand, S3Client, UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHash } from 'node:crypto';
import { required, RequestError } from '../http';

export const R2_PART_SIZE = 16 * 1024 * 1024;
export type UploadedPart = { PartNumber: number; ETag: string };

// Explicit credentials prevent accidentally using a developer's ambient AWS account.
function client() {
  return new S3Client({
    region: 'auto', endpoint: `https://${required('CLOUDFLARE_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: required('R2_ACCESS_KEY_ID'), secretAccessKey: required('R2_SECRET_ACCESS_KEY') },
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  });
}
const object = (key: string) => ({ Bucket: required('R2_PRIVATE_BUCKET'), Key: key });

export async function createMultipart(key: string, contentType: string) {
  const result = await client().send(new CreateMultipartUploadCommand({ ...object(key),
    ContentType: contentType, CacheControl: 'private, no-store' }));
  if (!result.UploadId) throw new Error('R2 did not create an upload.');
  return result.UploadId;
}

export function signPart(key: string, uploadId: string, partNumber: number, size: number) {
  return getSignedUrl(client(), new UploadPartCommand({ ...object(key), UploadId: uploadId,
    PartNumber: partNumber, ContentLength: size }), { expiresIn: 900 });
}

export function validateParts(value: unknown, size: number): UploadedPart[] {
  const count = Math.ceil(size / R2_PART_SIZE);
  if (!Array.isArray(value) || value.length !== count || value.some((part, index) =>
    !part || part.PartNumber !== index + 1 || typeof part.ETag !== 'string' ||
    !/^"?[a-fA-F0-9]{32}"?$/.test(part.ETag))) {
    throw new RequestError('Upload every file part before completing the transfer.');
  }
  return value.map(part => ({ PartNumber: part.PartNumber, ETag: part.ETag }));
}

export async function finishMultipart(key: string, uploadId: string, parts: UploadedPart[]) {
  await client().send(new CompleteMultipartUploadCommand({ ...object(key), UploadId: uploadId,
    MultipartUpload: { Parts: parts }, IfNoneMatch: '*' }));
}

export function multipartEtag(parts: UploadedPart[]) {
  const hashes = Buffer.concat(parts.map(part => Buffer.from(part.ETag.replaceAll('"', ''), 'hex')));
  return `"${createHash('md5').update(hashes).digest('hex')}-${parts.length}"`;
}

export function validMediaHeader(header: Uint8Array, type: string) {
  if (type === 'video/mp4') return header.length >= 12 && Buffer.from(header.slice(4, 8)).toString('ascii') === 'ftyp';
  return type === 'application/zip' && header[0] === 0x50 && header[1] === 0x4b &&
    ((header[2] === 3 && header[3] === 4) || (header[2] === 5 && header[3] === 6) || (header[2] === 7 && header[3] === 8));
}

export async function verifyMediaHeader(key: string, etag: string, type: string) {
  const result = await client().send(new GetObjectCommand({ ...object(key), Range: 'bytes=0-15', IfMatch: etag }));
  const header = await result.Body?.transformToByteArray();
  if (!header || !validMediaHeader(header, type)) throw new RequestError('The file contents must match its MP4 or ZIP extension.', 409);
}

export async function abortMultipart(key: string, uploadId: string) {
  await client().send(new AbortMultipartUploadCommand({ ...object(key), UploadId: uploadId }));
}

export async function headObject(key: string) {
  try { return await client().send(new HeadObjectCommand(object(key))); }
  catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
    throw error;
  }
}

export function signDownload(key: string, contentType: string, disposition: string, seconds: number) {
  return getSignedUrl(client(), new GetObjectCommand({ ...object(key),
    ResponseContentType: contentType, ResponseContentDisposition: disposition }),
  { expiresIn: seconds });
}
