/** Server-only configuration. Never send environment values to the browser. */
import { selectedStorageProvider, storageConfigured } from './storage';
export type Environment = Record<string, string | undefined>;
export type ServiceStatus = { id: string; name: string; configured: boolean; description: string };

const present = (env: Environment, ...keys: string[]) => keys.every(key => !!env[key]?.trim());

function validOrigin(value: string | undefined) {
  try {
    const url = new URL(value ?? '');
    return !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash &&
      (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)));
  } catch { return false; }
}

function validDatabase(value: string | undefined) {
  try {
    const url = new URL(value ?? '');
    return ['postgres:', 'postgresql:'].includes(url.protocol) && !!url.hostname && !!url.username;
  } catch { return false; }
}

export function configuration(env: Environment = process.env) {
  const database = validDatabase(env.DATABASE_URL);
  const auth = validOrigin(env.APP_ORIGIN) && present(env, 'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET');
  const storageProvider = selectedStorageProvider(env);
  const media = storageConfigured(storageProvider, env);
  const hours = Number(env.KRIV_HOLD_HOURS);
  const operations = (env.KRIV_WORKER_SECRET?.length ?? 0) >= 32 && (env.KRIV_OPS_SECRET?.length ?? 0) >= 32 &&
    env.KRIV_WORKER_SECRET !== env.KRIV_OPS_SECRET;
  const payments = present(env, 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET') &&
    Number.isInteger(hours) && hours >= 1 && hours <= 720;
  return {
    workspaceReady: database && auth,
    // This workspace permits simulated escrow only, even if old provider keys remain.
    checkoutReady: false,
    simulatedCheckoutReady: database && auth && media,
    storageProvider,
    defaultPath: '/app',
    services: [
      { id: 'database', name: 'Neon PostgreSQL', configured: database, description: 'Users, sessions, projects and the payment ledger.' },
      { id: 'auth', name: 'Google sign-in + sign-out', configured: auth, description: 'Verified identities and revocable private sessions.' },
      { id: 'media', name: storageProvider === 'r2' ? 'Cloudflare R2 video storage' : 'Backblaze B2 video storage', configured: media, description: 'Private multipart video uploads and short-lived, authorized download links.' },
      { id: 'payments', name: 'Razorpay Route', configured: payments, description: 'Held settlement, release verification and refunds.' },
      { id: 'operations', name: 'Background processing', configured: operations, description: 'Independent worker and operations secrets.' },
    ] satisfies ServiceStatus[],
  };
}
