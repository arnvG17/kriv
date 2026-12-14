import { S3Client, HeadBucketCommand, GetBucketCorsCommand } from '@aws-sdk/client-s3';
import { configuration } from '../lib/config/environment';
import { applicationOrigin, required } from '../lib/http';
import { query } from '../lib/database';

async function main() {
  const config = configuration();
  let failed = false;
  if (config.services.find(service => service.id === 'database')?.configured) {
    try {
      const result = await query<{ ready: boolean }>(`SELECT
        to_regclass('public.kriv_users') IS NOT NULL AND to_regclass('public.kriv_sessions') IS NOT NULL AND
        to_regclass('public.kriv_projects') IS NOT NULL AND to_regclass('public.kriv_review_notes') IS NOT NULL AND EXISTS (
          SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='kriv_projects' AND column_name='payment_mode'
        ) AS ready`);
      if (!result.rows[0]?.ready) throw new Error('Apply the database migration.');
      console.log('PASS Neon: connection and current account/media/review/escrow schema.');
    } catch { failed = true; console.log('FAIL Neon: check credentials, network and npm run db:migrate.'); }
  } else { failed = true; console.log('MISSING Neon: DATABASE_URL.'); }

  if (config.services.find(service => service.id === 'media')?.configured) {
    try {
      const storage = new S3Client({ region: 'auto',
        endpoint: `https://${required('CLOUDFLARE_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
        credentials: { accessKeyId: required('R2_ACCESS_KEY_ID'), secretAccessKey: required('R2_SECRET_ACCESS_KEY') } });
      const Bucket = required('R2_PRIVATE_BUCKET');
      await storage.send(new HeadBucketCommand({ Bucket }));
      console.log('PASS R2: private S3 API bucket connection.');
      try {
        const cors = await storage.send(new GetBucketCorsCommand({ Bucket }));
        const rules = cors.CORSRules ?? [];
        const ready = rules.some(rule => rule.AllowedOrigins?.includes(applicationOrigin()) &&
          ['GET', 'HEAD', 'PUT'].every(method => rule.AllowedMethods?.includes(method)) &&
          rule.ExposeHeaders?.some(header => header.toLowerCase() === 'etag'));
        if (!ready) throw new Error('CORS mismatch');
        console.log('PASS R2 CORS: app origin, transfer methods and exposed ETag.');
      } catch {
        failed = true;
        console.log('CHECK R2 CORS: policy missing, mismatched, or this bucket-scoped key cannot read configuration. Inspect it in Cloudflare.');
      }
    } catch { failed = true; console.log('FAIL R2: check account, bucket, API credentials and network.'); }
  } else { failed = true; console.log('MISSING R2: account ID, bucket and S3 API credentials.'); }
  console.log(config.services.find(service => service.id === 'auth')?.configured
    ? 'Google settings present. Verify actual sign-in and sign-out in the browser; this script cannot validate OAuth consent or redirect registration.'
    : 'MISSING Google: APP_ORIGIN and OAuth client credentials.');
  if (!config.workspaceReady) failed = true;
  if (failed) process.exitCode = 1;
}
main().catch(() => { console.error('Integration checks could not finish. Check your settings and network.'); process.exitCode = 1; });
