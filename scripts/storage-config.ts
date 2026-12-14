import { mkdir, writeFile } from 'node:fs/promises';
import { selectedStorageProvider, storageLocation } from '../lib/config/storage';
import { applicationOrigin } from '../lib/http';
import { applyMediaCors, mediaCorsRule } from '../lib/server/storage-cors';

async function main() {
  const origin = process.argv.find(value => value.startsWith('--origin='))?.slice('--origin='.length) || applicationOrigin();
  const rule = mediaCorsRule(origin);
  await mkdir('.kriv', { recursive: true });
  await writeFile('.kriv/storage-cors.s3.json', JSON.stringify({ CORSRules: [rule] }, null, 2));
  await writeFile('.kriv/b2-cors.json', JSON.stringify([{ corsRuleName: rule.ID, allowedOrigins: rule.AllowedOrigins,
    allowedOperations: ['s3_get','s3_head','s3_put'], allowedHeaders: rule.AllowedHeaders,
    exposeHeaders: rule.ExposeHeaders, maxAgeSeconds: rule.MaxAgeSeconds }], null, 2));
  console.log(`Prepared CORS for ${rule.AllowedOrigins![0]}. Files: .kriv/storage-cors.s3.json and .kriv/b2-cors.json.`);
  if (!process.argv.includes('--apply')) { console.log('No cloud settings changed. Add --apply to merge this origin into the configured bucket.'); return; }
  const location = storageLocation(selectedStorageProvider());
  if (!location) throw new Error('Set the selected provider endpoint and bucket first.');
  await applyMediaCors(location, origin);
  console.log(`Applied CORS to ${location.provider.toUpperCase()} bucket ${location.bucket}. Existing unrelated rules and app origins were retained.`);
}
main().catch(() => { console.error('CORS setup could not finish. Check the selected storage settings and bucket-scoped read/write permissions. No credentials are printed.'); process.exitCode = 1; });
