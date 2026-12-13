import { mkdir, writeFile } from 'node:fs/promises';
import { applicationOrigin, required } from '../lib/http';

async function main() {
  const origin = applicationOrigin();
  const bucket = required('R2_PRIVATE_BUCKET');
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error('Set a valid private R2 bucket name.');
  const allowed = { origins: [origin], methods: ['GET', 'HEAD', 'PUT'],
    headers: ['Content-Type', 'Content-Length', 'Range'] };
  const exposed = ['ETag', 'Content-Length', 'Content-Range', 'Accept-Ranges'];
  await mkdir('.kriv', { recursive: true });
  await writeFile('.kriv/r2-cors.json', JSON.stringify({ rules: [{ allowed, exposeHeaders: exposed, maxAgeSeconds: 3600 }] }, null, 2));
  await writeFile('.kriv/r2-cors.dashboard.json', JSON.stringify([{ AllowedOrigins: allowed.origins,
    AllowedMethods: allowed.methods, AllowedHeaders: allowed.headers, ExposeHeaders: exposed, MaxAgeSeconds: 3600 }], null, 2));
  console.log(`Prepared R2 CORS for ${origin}. This command makes no cloud changes.`);
  console.log(`For a NEW bucket: npx wrangler r2 bucket create ${bucket}`);
  console.log(`Apply CORS: npx wrangler r2 bucket cors set ${bucket} --file .kriv/r2-cors.json`);
  console.log('For an existing bucket, merge any other required origins before replacing its CORS policy.');
  console.log('Dashboard format: .kriv/r2-cors.dashboard.json. Keep public bucket access disabled.');
}
main().catch(() => { console.error('Set APP_ORIGIN and R2_PRIVATE_BUCKET in .env.local before generating R2 configuration.'); process.exitCode = 1; });
