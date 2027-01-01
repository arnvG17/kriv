import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand,
  GetBucketAclCommand, GetObjectCommand, HeadObjectCommand, ListPartsCommand, S3Client, UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { FetchHttpHandler } from '@smithy/fetch-http-handler';
import { createHash } from 'node:crypto';
import { parseStorageLocation, storageCredentials, type StorageLocation } from '../config/storage';
import { RequestError } from '../http';

export const MEDIA_PART_SIZE = 16 * 1024 * 1024;
export type UploadedPart = { PartNumber: number; ETag: string };
const tag = (etag: string) => etag.replaceAll('"', '').toLowerCase();

export function validateParts(value: unknown, size: number): UploadedPart[] {
  const count = Math.ceil(size / MEDIA_PART_SIZE);
  if (!Array.isArray(value) || value.length !== count || value.some((part, index) =>
    !part || part.PartNumber !== index + 1 || typeof part.ETag !== 'string' || !/^"?[a-fA-F0-9]{32}"?$/.test(part.ETag))) {
    throw new RequestError('Upload every file part before completing the transfer.');
  }
  return value.map(part => ({ PartNumber: part.PartNumber, ETag: part.ETag }));
}

export function multipartEtag(parts: UploadedPart[]) {
  const hashes = Buffer.concat(parts.map(part => Buffer.from(tag(part.ETag), 'hex')));
  return `"${createHash('md5').update(hashes).digest('hex')}-${parts.length}"`;
}

export function partsFingerprint(parts: UploadedPart[]) {
  return createHash('sha256').update(JSON.stringify(parts.map(part => [part.PartNumber, tag(part.ETag)]))).digest('hex');
}

export function validMediaHeader(header: Uint8Array, type: string) {
  if (type === 'video/mp4') return header.length >= 12 && Buffer.from(header.slice(4, 8)).toString('ascii') === 'ftyp';
  return type === 'application/zip' && header[0] === 0x50 && header[1] === 0x4b &&
    ((header[2] === 3 && header[3] === 4) || (header[2] === 5 && header[3] === 6) || (header[2] === 7 && header[3] === 8));
}

export function storageClient(location: StorageLocation) {
  const validated = parseStorageLocation(location.provider, location.bucket, location.endpoint);
  if (!validated || validated.region !== location.region) throw new RequestError('The file storage location is invalid.', 503);
  const credentials = storageCredentials(location.provider);
  if (!credentials.accessKeyId || !credentials.secretAccessKey) throw new RequestError('Private media storage needs its access credentials.', 503);
  return new S3Client({
    region: validated.region, endpoint: validated.endpoint, credentials,
    forcePathStyle: location.provider === 'b2', requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
    // Node's HTTP transport misbehaves in workerd and Cloudflare edge caching converts HEAD to GET unless bypassed.
    requestHandler: new FetchHttpHandler({ cache: 'no-store', customFetch: (...args) => globalThis.fetch(...args) }),
  });
}

export function objectStorage(location: StorageLocation) {
  const client = storageClient(location);
  const object = (key: string, version?: string) => ({ Bucket: location.bucket, Key: key, ...(version ? { VersionId: version } : {}) });
  async function readB2Range(key: string, end: number, version?: string) {
    // The edge can reissue a cached object request without its original Range header.
    // Sign only the object/version, then verify the byte range before using the response.
    const url = await getSignedUrl(client, new GetObjectCommand(object(key, version)), { expiresIn: 60 });
    const response = await fetch(url, {
      headers: { Range: `bytes=0-${end}` }, cache: 'no-store', redirect: 'manual',
    });
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (response.status !== 206) {
      await response.body?.cancel();
      throw Object.assign(new Error('Storage could not read the requested file range.'), {
        name: 'StorageRangeError', $metadata: { httpStatusCode: response.status },
      });
    }
    const range = /^bytes 0-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '');
    const size = Number(range?.[2]);
    const last = Number(range?.[1]);
    if (!Number.isSafeInteger(size) || size < 1 || last !== Math.min(end, size - 1)) {
      await response.body?.cancel();
      throw new RequestError('Storage could not verify the requested file range.', 503);
    }
    return { response, size, length: last + 1 };
  }

  return {
    async assertPrivateBucket() {
      const acl = await client.send(new GetBucketAclCommand({ Bucket: location.bucket }));
      if (!acl.Grants?.length) throw new RequestError('Storage could not confirm that the media bucket is private.', 503);
      if (acl.Grants.some(grant => grant.Grantee?.Type === 'Group' || !!grant.Grantee?.URI)) {
        throw new RequestError('Make the media bucket private before uploading project files.', 409);
      }
    },
    async createMultipart(key: string, contentType: string, reservation?: string) {
      const result = await client.send(new CreateMultipartUploadCommand({ ...object(key), ContentType: contentType,
        CacheControl: 'private, no-store', ...(reservation ? { Metadata: { 'kriv-upload-id': reservation } } : {}) }));
      if (!result.UploadId) throw new Error('Storage did not create an upload.');
      return result.UploadId;
    },
    signPart(key: string, uploadId: string, partNumber: number, size: number) {
      return getSignedUrl(client, new UploadPartCommand({ ...object(key), UploadId: uploadId, PartNumber: partNumber, ContentLength: size }), { expiresIn: 900 });
    },
    async verifyParts(key: string, uploadId: string, parts: UploadedPart[], size: number) {
      const found: { PartNumber?: number; ETag?: string; Size?: number }[] = [];
      let marker: string | undefined;
      for (let page = 0; page < 11; page++) {
        const response = await client.send(new ListPartsCommand({ ...object(key), UploadId: uploadId, PartNumberMarker: marker }));
        found.push(...(response.Parts ?? []));
        if (!response.IsTruncated) break;
        if (!response.NextPartNumberMarker || response.NextPartNumberMarker === marker || page === 10) throw new RequestError('Storage could not verify all uploaded parts.', 409);
        marker = response.NextPartNumberMarker;
      }
      if (found.length !== parts.length || found.some((part, index) => part.PartNumber !== parts[index].PartNumber ||
        !part.ETag || tag(part.ETag) !== tag(parts[index].ETag) || part.Size !== Math.min(MEDIA_PART_SIZE, size - index * MEDIA_PART_SIZE))) {
        throw new RequestError('The stored parts do not match the submitted transfer.', 409);
      }
    },
    finishMultipart(key: string, uploadId: string, parts: UploadedPart[]) {
      return client.send(new CompleteMultipartUploadCommand({ ...object(key), UploadId: uploadId, MultipartUpload: { Parts: parts },
        // B2 consumes one upload session; unique keys + the recorded VersionId protect its finalized object.
        ...(location.provider === 'r2' ? { IfNoneMatch: '*' } : {}) }));
    },
    abortMultipart(key: string, uploadId: string) {
      return client.send(new AbortMultipartUploadCommand({ ...object(key), UploadId: uploadId }));
    },
    async headObject(key: string, version?: string) {
      try {
        if (location.provider === 'r2') return await client.send(new HeadObjectCommand(object(key, version)));
        const result = await readB2Range(key, 0, version);
        if (!result) return null;
        const { response, size } = result;
        await response.body?.cancel();
        const headers = response.headers;
        return { ETag: headers.get('etag') ?? undefined, VersionId: headers.get('x-amz-version-id') ?? undefined,
          ContentType: headers.get('content-type') ?? undefined, ContentLength: size,
          Metadata: { 'kriv-upload-id': headers.get('x-amz-meta-kriv-upload-id') ?? undefined } };
      }
      catch (error) {
        if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
        throw error;
      }
    },
    async verifyMediaHeader(key: string, etag: string, type: string, version?: string) {
      if (location.provider === 'b2') {
        const result = await readB2Range(key, 15, version);
        if (!result || result.response.headers.get('etag') !== etag || result.response.headers.get('x-amz-version-id') !== version) {
          await result?.response.body?.cancel();
          throw new RequestError('The finalized file is unavailable or has changed.', 409);
        }
        const header = new Uint8Array(await result.response.arrayBuffer());
        if (header.length !== result.length || !validMediaHeader(header, type)) {
          throw new RequestError('The file contents must match its MP4 or ZIP extension.', 409);
        }
        return;
      }
      const result = await client.send(new GetObjectCommand({ ...object(key, version), Range: 'bytes=0-15', IfMatch: etag }));
      const header = await result.Body?.transformToByteArray();
      if (!header || !validMediaHeader(header, type)) throw new RequestError('The file contents must match its MP4 or ZIP extension.', 409);
    },
    signDownload(key: string, contentType: string, disposition: string, seconds: number, version?: string) {
      return getSignedUrl(client, new GetObjectCommand({ ...object(key, version), ResponseContentType: contentType, ResponseContentDisposition: disposition }), { expiresIn: seconds });
    },
  };
}
