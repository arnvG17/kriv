import { HeadBucketCommand, GetBucketCorsCommand } from '@aws-sdk/client-s3';
import { configuration } from '../lib/config/environment';
import { applicationOrigin } from '../lib/http';
import { query } from '../lib/database';
import { storageLocation } from '../lib/config/storage';
import { objectStorage, storageClient } from '../lib/server/storage';

async function main() {
  const config = configuration();
  let failed = false;
  if (config.services.find(service => service.id === 'database')?.configured) {
    try {
      const result = await query<{ ready: boolean }>(`SELECT
        to_regclass('public.kriv_users') IS NOT NULL AND to_regclass('public.kriv_sessions') IS NOT NULL AND
        to_regclass('public.kriv_projects') IS NOT NULL AND to_regclass('public.kriv_review_notes') IS NOT NULL AND EXISTS (
          SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='kriv_uploads' AND column_name='completion_fingerprint'
        ) AS ready`);
      if (!result.rows[0]?.ready) throw new Error('Apply the database migration.');
      console.log('PASS Neon: connection and current account/media/review/escrow schema.');
    } catch { failed = true; console.log('FAIL Neon: check credentials, network and npm run db:migrate.'); }
  } else { failed = true; console.log('MISSING Neon: DATABASE_URL.'); }

  const location = storageLocation(config.storageProvider);
  const providerName = config.storageProvider === 'r2' ? 'R2' : 'B2';
  if (config.services.find(service => service.id === 'media')?.configured && location) {
    try {
      const storage = storageClient(location);
      const Bucket = location.bucket;
      await storage.send(new HeadBucketCommand({ Bucket }));
      if (location.provider === 'b2') await objectStorage(location).assertPrivateBucket();
      console.log(`PASS ${providerName}: S3 API connection${location.provider === 'b2' ? ' and private bucket ACL' : ''}.`);
      try {
        const cors = await storage.send(new GetBucketCorsCommand({ Bucket }));
        const rules = cors.CORSRules ?? [];
        const ready = rules.some(rule => rule.AllowedOrigins?.includes(applicationOrigin()) &&
          ['GET', 'HEAD', 'PUT'].every(method => rule.AllowedMethods?.includes(method)) &&
          rule.ExposeHeaders?.some(header => header.toLowerCase() === 'etag'));
        if (!ready) throw new Error('CORS mismatch');
        console.log(`PASS ${providerName} CORS: app origin, transfer methods and exposed ETag.`);
      } catch {
        failed = true;
        console.log(`CHECK ${providerName} CORS: policy missing, mismatched, or the key cannot read bucket configuration. Run storage:config or inspect bucket settings.`);
      }
    } catch { failed = true; console.log(`FAIL ${providerName}: check endpoint, bucket privacy, API credentials and network.`); }
  } else { failed = true; console.log(`MISSING ${providerName}: ${providerName === 'B2' ? 'B2_ENDPOINT, B2_BUCKET, B2_KEY_ID and B2_APPLICATION_KEY' : 'R2 account, bucket and S3 API credentials'}.`); }
  console.log(config.services.find(service => service.id === 'auth')?.configured
    ? 'Google settings present. Verify actual sign-in and sign-out in the browser; this script cannot validate OAuth consent or redirect registration.'
    : 'MISSING Google: APP_ORIGIN and OAuth client credentials.');
  if (!config.workspaceReady) failed = true;
  if (failed) process.exitCode = 1;
}
main().catch(() => { console.error('Integration checks could not finish. Check your settings and network.'); process.exitCode = 1; });
