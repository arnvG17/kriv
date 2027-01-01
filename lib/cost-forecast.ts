export const mediaProfiles = {
  Light: [.35, .35, .15, .15, .05, .05],
  Typical: [1, 1, .5, .5, .15, .15],
  Heavy: [1.95, 1.95, 1.95, 1.95, .9, .9, .15, .15],
} as const;

export const storageProviders = ['Backblaze B2', 'Cloudflare R2 Standard'] as const;
export const workerPlans = ['Free', 'Paid'] as const;
export const neonPlans = ['Free', 'Launch', 'Scale'] as const;
export const retentionOptions = ['30 days', '90 days', 'Keep all'] as const;

export type ForecastInputs = {
  users: number;
  rate: number;
  profile: keyof typeof mediaProfiles;
  retention: typeof retentionOptions[number];
  downloads: number;
  month: number;
  inventory: number;
  worker: typeof workerPlans[number];
  neon: typeof neonPlans[number];
  provider: typeof storageProviders[number];
  fx: number;
  r2Rate: number;
  databaseProvider: 'Neon' | 'Supabase' | 'AWS RDS';
  databaseComputeBudget: number;
  rdsHourly: number;
  rdsStorageRate: number;
  auth: 'Google OAuth' | 'Clerk Pro' | 'Supabase Auth';
  stream: boolean;
  images: boolean;
  previewMinutes: number;
  previewViews: number;
  imagesPerProject: number;
  imageViews: number;
  payments: 'Simulated' | 'Razorpay Route' | 'Cashfree Easy Split' | 'Stripe Connect';
  averageProjectValue: number;
  creatorShare: number;
  stripeActiveAccounts: number;
  cashfreeGateway: number;
  cashfreeSplit: number;
  moderation: 'Off' | 'OCR + NLP' | 'OCR + NLP + Whisper';
  scanMinutes: number;
  scanCost: number;
  waf: 'Off / Free' | 'Pro' | 'Business';
  sentryBudget: number;
};

export const defaultForecast: ForecastInputs = {
  users: 10000, rate: 10, profile: 'Typical', retention: 'Keep all', downloads: 1.2,
  month: 12, inventory: 0, worker: 'Paid', neon: 'Launch', provider: 'Backblaze B2',
  fx: 92.1442, r2Rate: .0185,
  databaseProvider: 'Neon', databaseComputeBudget: 0, rdsHourly: .04, rdsStorageRate: .14,
  auth: 'Google OAuth', stream: false, images: false, previewMinutes: 10, previewViews: 5,
  imagesPerProject: 2, imageViews: 10, payments: 'Simulated', averageProjectValue: 5000,
  creatorShare: 85, stripeActiveAccounts: 100, cashfreeGateway: 1.95, cashfreeSplit: .25,
  moderation: 'Off', scanMinutes: 20, scanCost: .003, waf: 'Off / Free', sentryBudget: 0,
};

const over = (amount: number, allowance: number) => Math.max(0, amount - allowance);
const round8 = (amount: number) => Math.round(amount * 1e8) / 1e8;

export function forecastCost(input: ForecastInputs) {
  const projects = Math.round(input.users * input.rate / 100);
  const files = mediaProfiles[input.profile];
  const parts = files.reduce<number>((sum, gb) => sum + Math.ceil(gb * 1e9 / (16 * 2 ** 20)), 0);
  const uploads = round8(projects * files.reduce<number>((sum, gb) => sum + gb, 0));
  const retention = { '30 days': 1, '90 days': 3, 'Keep all': Infinity }[input.retention];
  const stored = round8(input.inventory + uploads * Math.min(retention, input.month - .5));
  const downloads = round8(uploads * input.downloads);
  const dynamic = 100 * input.users + (parts + 2 * files.length) * projects;
  const calls = 43200 + dynamic;
  const cpu = 43200 + 8 * dynamic;
  const peak = 1440 + Math.ceil(3 * dynamic / 30);
  const logs = calls * .000002;
  const logStorage = logs * 7 / 30;
  const workerRuntime = input.worker === 'Free' ? 0 : 5 + .30 * over(calls, 1e7) / 1e6 + .02 * over(cpu, 3e7) / 1e6;
  const workerLogs = input.worker === 'Free' ? 0 : .25 * over(logs, 50) + .10 * over(logStorage, 10);
  const workers = workerRuntime + workerLogs;
  const load = dynamic / 121;
  const cu = Math.min(182.5, 20 + .12 * load) + .012 * load;
  const db = .25 + .001 * projects * input.month / 12;
  const history = .0001 * projects;
  const dbOut = .002 * load;
  const neonDatabase = input.neon === 'Free' ? 0 : (input.neon === 'Launch' ? .106 : .222) * cu
    + .35 * db + .20 * history + .09 * over(dbOut, 500);
  const database = input.databaseProvider === 'Neon' ? neonDatabase
    : input.databaseProvider === 'Supabase' ? 25 + input.databaseComputeBudget + .125 * over(db, 8) + .09 * over(dbOut, 250)
    : 730 * input.rdsHourly + Math.max(20, db) * input.rdsStorageRate + input.databaseComputeBudget;
  const writes = (parts + 3 * files.length) * projects;
  const reads = 3 * files.length * projects + Math.ceil(downloads / .05);
  const b2 = input.provider === storageProviders[0];
  const storage = b2 ? .00695 * over(stored, 10) : input.r2Rate * over(Math.ceil(stored), 10);
  const transfer = b2 ? .01 * over(downloads, 3 * stored) : 0;
  const api = b2 ? 0 : 4.50 * over(Math.ceil(writes / 1e6), 1) + .36 * over(Math.ceil(reads / 1e6), 10);
  const blocked: string[] = [];
  if (input.worker === 'Free' && peak > 100000) blocked.push('Workers peak-day requests');
  if (input.databaseProvider === 'Neon' && input.neon === 'Free') {
    if (cu > 100) blocked.push('Neon CU-hours');
    if (db > 1) blocked.push('Neon database storage');
    if (dbOut > 5) blocked.push('Neon network transfer');
    if (history > 1) blocked.push('Neon restore history');
  }
  // Stream and Images are additive preview services; existing private masters remain in object storage.
  const retainedMonths = Math.min(retention, input.month);
  const streamStored = projects * input.previewMinutes * retainedMonths;
  const streamDelivered = projects * input.previewMinutes * input.previewViews;
  const imageStored = projects * input.imagesPerProject * retainedMonths;
  const imageDelivered = projects * input.imagesPerProject * input.imageViews;
  const streamStorage = input.stream ? 5 * Math.ceil(streamStored / 1000) : 0;
  const streamDelivery = input.stream ? streamDelivered / 1000 : 0;
  const stream = streamStorage + streamDelivery;
  const imageStorage = input.images ? 5 * Math.ceil(imageStored / 100000) : 0;
  const imageDelivery = input.images ? imageDelivered / 100000 : 0;
  const images = imageStorage + imageDelivery;
  const auth = input.auth === 'Google OAuth' ? 0 : input.auth === 'Clerk Pro'
    ? 25 + .02 * Math.min(over(input.users, 50000), 50000) + .018 * over(input.users, 100000)
    : (input.databaseProvider === 'Supabase' ? 0 : 25) + .00325 * over(input.users, 100000);
  const gross = projects * input.averageProjectValue;
  const payout = gross * input.creatorShare / 100;
  const paymentGatewayInr = input.payments === 'Simulated' ? 0 : gross * (input.payments === 'Cashfree Easy Split' ? input.cashfreeGateway / 100 : .02);
  const paymentPayoutInr = input.payments === 'Razorpay Route' ? .0025 * payout
    : input.payments === 'Cashfree Easy Split' ? payout * input.cashfreeSplit / 100
    : input.payments === 'Stripe Connect' ? .0025 * payout + 20 * projects + 150 * Math.min(projects, input.stripeActiveAccounts) : 0;
  const paymentInr = paymentGatewayInr + paymentPayoutInr;
  const scanMinutes = projects * input.scanMinutes;
  const ocr = input.moderation === 'Off' ? 0 : scanMinutes * input.scanCost;
  const whisper = input.moderation === 'OCR + NLP + Whisper' ? scanMinutes * .006 : 0;
  const moderation = ocr + whisper;
  const waf = input.waf === 'Pro' ? 25 : input.waf === 'Business' ? 250 : 0;
  const sentry = input.sentryBudget;
  const security = waf + sentry;
  const core = workers + database + storage + transfer + api;
  const additional = stream + images + auth + paymentInr / input.fx + moderation + security;
  return { projects, uploads, stored, downloads, cu, calls, cpu, logs, db, dbOut, writes, reads, workers, workerRuntime, workerLogs, database, storage, transfer, api,
    stream, streamStored, streamDelivered, streamStorage, streamDelivery, images, imageStored, imageDelivered, imageStorage, imageDelivery,
    auth, gross, payout, paymentInr, paymentGatewayInr, paymentPayoutInr, scanMinutes, ocr, whisper, moderation, waf, sentry, security, core, additional,
    blocked, total: blocked.length ? null : core + additional };
}

export const scenarioOptions = {
  users: [100, 500, 1000, 10000, 50000, 100000],
  rate: [5, 10, 25],
  profile: ['Light', 'Typical', 'Heavy'],
  retention: retentionOptions,
  downloads: [1.2, 4, 12],
  provider: storageProviders,
  worker: workerPlans,
  neon: neonPlans,
  month: [1, 12],
} as const;
