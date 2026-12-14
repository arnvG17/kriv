import nextWorker from '../.open-next/worker.js';
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from '../.open-next/worker.js';

export default {
  fetch: nextWorker.fetch,
  // Invoke the same authenticated worker endpoint as the local background process.
  // Missing legacy provider settings make the schedule a no-op. Simulated escrow uses no worker.
  async scheduled(_event, env, ctx) {
    if (!env.APP_ORIGIN || !env.DATABASE_URL || !env.GOOGLE_OAUTH_CLIENT_ID ||
        !env.GOOGLE_OAUTH_CLIENT_SECRET || !env.RAZORPAY_KEY_ID ||
        !env.RAZORPAY_KEY_SECRET || !env.KRIV_WORKER_SECRET) return;
    const request = new Request(new URL('/api/ops/worker', env.APP_ORIGIN), {
      method: 'POST', headers: { Authorization: `Bearer ${env.KRIV_WORKER_SECRET}` },
    });
    ctx.waitUntil((async () => {
      const response = await nextWorker.fetch(request, env, ctx);
      await response.arrayBuffer();
      if (!response.ok) throw new Error(`Kriv scheduled worker returned ${response.status}`);
    })());
  },
};
