/** Public storage location metadata. Credentials are resolved server-side by provider. */
export type StorageProvider = 'b2' | 'r2';
export type StorageLocation = { provider: StorageProvider; bucket: string; endpoint: string; region: string };
type Settings = Record<string, string | undefined>;

export function selectedStorageProvider(env: Settings = process.env): StorageProvider | null {
  const provider = env.MEDIA_STORAGE_PROVIDER?.trim() || 'b2';
  return provider === 'b2' || provider === 'r2' ? provider : null;
}

export function parseStorageLocation(provider: string, bucket: string, endpoint: string): StorageLocation | null {
  try {
    const url = new URL(endpoint.includes('://') ? endpoint : `https://${endpoint}`);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash) return null;
    if (provider === 'b2') {
      const match = /^s3\.([a-z0-9]+(?:-[a-z0-9]+)+)\.backblazeb2\.com$/.exec(url.hostname);
      if (!match || !/^[A-Za-z0-9][A-Za-z0-9-]{4,61}[A-Za-z0-9]$/.test(bucket)) return null;
      return { provider, bucket, endpoint: url.origin, region: match[1] };
    }
    if (provider === 'r2' && /^[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/i.test(url.hostname) && /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) {
      return { provider, bucket, endpoint: url.origin, region: 'auto' };
    }
  } catch { /* Invalid or unsupported endpoints are never used for signing. */ }
  return null;
}

export function storageLocation(provider: StorageProvider | null = selectedStorageProvider(), env: Settings = process.env): StorageLocation | null {
  if (provider === 'b2') return parseStorageLocation(provider, env.B2_BUCKET?.trim() ?? '', env.B2_ENDPOINT?.trim() ?? '');
  if (provider === 'r2') return parseStorageLocation(provider, env.R2_PRIVATE_BUCKET?.trim() ?? '', `https://${env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? ''}.r2.cloudflarestorage.com`);
  return null;
}

export function storageCredentials(provider: StorageProvider, env: Settings = process.env) {
  return provider === 'b2'
    ? { accessKeyId: env.B2_KEY_ID?.trim() ?? '', secretAccessKey: env.B2_APPLICATION_KEY?.trim() ?? '' }
    : { accessKeyId: env.R2_ACCESS_KEY_ID?.trim() ?? '', secretAccessKey: env.R2_SECRET_ACCESS_KEY?.trim() ?? '' };
}

export function storageConfigured(provider: StorageProvider | null, env: Settings = process.env) {
  if (!provider || !storageLocation(provider, env)) return false;
  const keys = storageCredentials(provider, env);
  return !!keys.accessKeyId && !!keys.secretAccessKey;
}
