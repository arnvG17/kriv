import { setTimeout as delay } from 'node:timers/promises';

const origin = process.env.APP_ORIGIN;
const secret = process.env.KRIV_WORKER_SECRET;
if (!origin || !secret || secret.length < 32 || !process.env.DATABASE_URL) {
  throw new Error('Configure DATABASE_URL, APP_ORIGIN and an independent KRIV_WORKER_SECRET.');
}
const endpoint = new URL('/api/ops/worker', origin);
if (endpoint.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(endpoint.hostname)) throw new Error('Use HTTPS outside loopback.');

for (;;) {
  try {
    const response = await fetch(endpoint, { method: 'POST', headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(100_000) });
    if (!response.ok) throw new Error(`Worker endpoint returned ${response.status}.`);
    const result = await response.json();
    if (result.done || result.retrying || result.reconciliationErrors) console.log(new Date().toISOString(), result);
  } catch (error) {
    console.error(new Date().toISOString(), error.message);
  }
  await delay(15_000);
}
