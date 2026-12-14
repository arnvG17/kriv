import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configuration, type Environment } from '../lib/config/environment';

const core: Environment = {
  DATABASE_URL: 'postgresql://example:fake@ep-example-pooler.neon.tech/kriv?sslmode=require',
  APP_ORIGIN: 'http://127.0.0.1:3100', GOOGLE_OAUTH_CLIENT_ID: 'test-id', GOOGLE_OAUTH_CLIENT_SECRET: 'test-secret',
};

test('no keys: connected app is the only entry and real checkout stays closed', () => {
  const result = configuration({});
  assert.equal(result.defaultPath, '/app');
  assert.equal(result.workspaceReady, false);
  assert.equal(result.checkoutReady, false);
  assert.ok(result.services.every(service => !service.configured));
});

test('legacy mode settings cannot open a demo or bypass permissions', () => {
  assert.equal(configuration({ KRIV_MODE: 'live' }).workspaceReady, false);
  assert.equal(configuration({ ...core, KRIV_MODE: 'demo' }).workspaceReady, true);
  assert.equal(configuration({ ...core, KRIV_MODE: 'demo' }).defaultPath, '/app');
  assert.equal(configuration({ ...core, KRIV_MODE: 'live' }).checkoutReady, false);
});

test('rejects malformed URLs and non-HTTPS public origins', () => {
  assert.equal(configuration({ ...core, DATABASE_URL: 'placeholder' }).workspaceReady, false);
  assert.equal(configuration({ ...core, APP_ORIGIN: 'http://kriv.example' }).workspaceReady, false);
  assert.equal(configuration({ ...core, APP_ORIGIN: 'https://kriv.example/path' }).workspaceReady, false);
});

test('real-money checkout stays disabled even with complete credentials and an old enable flag', () => {
  const settings = { ...core, MEDIA_STORAGE_PROVIDER: 'r2', CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), R2_PRIVATE_BUCKET: 'kriv-private-test',
    R2_ACCESS_KEY_ID: 'test-access', R2_SECRET_ACCESS_KEY: 'test-secret',
    RAZORPAY_KEY_ID: 'rzp_test_example', RAZORPAY_KEY_SECRET: 'fake', RAZORPAY_WEBHOOK_SECRET: 'fake',
    KRIV_HOLD_HOURS: '48', KRIV_WORKER_SECRET: 'w'.repeat(32), KRIV_OPS_SECRET: 'o'.repeat(32) };
  assert.equal(configuration(settings).checkoutReady, false);
  assert.equal(configuration({ ...settings, KRIV_PAYMENTS_ENABLED: 'true' }).checkoutReady, false);
  assert.equal(configuration(settings).simulatedCheckoutReady, true);
  for (const key of ['DATABASE_URL','APP_ORIGIN','GOOGLE_OAUTH_CLIENT_ID','GOOGLE_OAUTH_CLIENT_SECRET','CLOUDFLARE_ACCOUNT_ID','R2_PRIVATE_BUCKET','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY']) {
    assert.equal(configuration({ ...settings, [key]: '' }).simulatedCheckoutReady, false, key);
  }
  for (const key of Object.keys(settings)) {
    assert.equal(configuration({ ...settings, [key]: '', KRIV_PAYMENTS_ENABLED: 'true' }).checkoutReady, false, key);
  }
  assert.equal(configuration({ ...settings, KRIV_PAYMENTS_ENABLED: 'true', KRIV_OPS_SECRET: settings.KRIV_WORKER_SECRET }).checkoutReady, false);
  assert.equal(configuration({ ...settings, KRIV_PAYMENTS_ENABLED: 'true', CLOUDFLARE_ACCOUNT_ID: 'invalid' }).checkoutReady, false);
  assert.equal(configuration({ ...settings, KRIV_PAYMENTS_ENABLED: 'true', R2_PRIVATE_BUCKET: 'invalid/bucket' }).checkoutReady, false);
});

test('status output never contains secret values', () => {
  const status = JSON.stringify(configuration(core));
  assert.ok(!status.includes(core.DATABASE_URL!));
  assert.ok(!status.includes(core.GOOGLE_OAUTH_CLIENT_SECRET!));
});

test('B2 is the default and needs its own endpoint, private bucket and application key', () => {
  const settings = { ...core, B2_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com', B2_BUCKET: 'kriv-media-test', B2_KEY_ID: 'b2-test-id', B2_APPLICATION_KEY: 'b2-test-secret' };
  assert.equal(configuration(settings).storageProvider, 'b2');
  assert.equal(configuration(settings).simulatedCheckoutReady, true);
  for (const key of ['B2_ENDPOINT','B2_BUCKET','B2_KEY_ID','B2_APPLICATION_KEY']) assert.equal(configuration({ ...settings, [key]: '' }).simulatedCheckoutReady, false, key);
  assert.equal(configuration({ ...settings, MEDIA_STORAGE_PROVIDER: 'unknown' }).simulatedCheckoutReady, false);
  for (const endpoint of ['http://s3.us-west-004.backblazeb2.com', 'https://localhost', 'https://s3.us-west-004.backblazeb2.com.evil.example', 'https://s3.us-west-004.backblazeb2.com/path']) {
    assert.equal(configuration({ ...settings, B2_ENDPOINT: endpoint }).simulatedCheckoutReady, false);
  }
  const status = JSON.stringify(configuration(settings));
  assert.ok(!status.includes(settings.B2_KEY_ID) && !status.includes(settings.B2_APPLICATION_KEY));
});
