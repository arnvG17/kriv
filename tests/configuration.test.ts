import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configuration, type Environment } from '../lib/config/environment';

const core: Environment = {
  DATABASE_URL: 'postgresql://example:fake@ep-example-pooler.neon.tech/kriv?sslmode=require',
  APP_ORIGIN: 'http://127.0.0.1:3100', GOOGLE_OAUTH_CLIENT_ID: 'test-id', GOOGLE_OAUTH_CLIENT_SECRET: 'test-secret',
};

test('no keys: demo stays available and live checkout stays closed', () => {
  const result = configuration({});
  assert.equal(result.defaultPath, '/app');
  assert.equal(result.workspaceReady, false);
  assert.equal(result.checkoutReady, false);
  assert.ok(result.services.every(service => !service.configured));
});

test('mode is navigation, never a permission or provider bypass', () => {
  assert.equal(configuration({ KRIV_MODE: 'live' }).workspaceReady, false);
  assert.equal(configuration({ ...core, KRIV_MODE: 'demo' }).workspaceReady, true);
  assert.equal(configuration({ ...core, KRIV_MODE: 'live' }).checkoutReady, false);
});

test('rejects malformed URLs and non-HTTPS public origins', () => {
  assert.equal(configuration({ ...core, DATABASE_URL: 'placeholder' }).workspaceReady, false);
  assert.equal(configuration({ ...core, APP_ORIGIN: 'http://kriv.example' }).workspaceReady, false);
  assert.equal(configuration({ ...core, APP_ORIGIN: 'https://kriv.example/path' }).workspaceReady, false);
});

test('checkout requires every dependency and an explicit server enable flag', () => {
  const settings = { ...core, CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), R2_PRIVATE_BUCKET: 'kriv-private-test',
    R2_ACCESS_KEY_ID: 'test-access', R2_SECRET_ACCESS_KEY: 'test-secret',
    RAZORPAY_KEY_ID: 'rzp_test_example', RAZORPAY_KEY_SECRET: 'fake', RAZORPAY_WEBHOOK_SECRET: 'fake',
    KRIV_HOLD_HOURS: '48', KRIV_WORKER_SECRET: 'w'.repeat(32), KRIV_OPS_SECRET: 'o'.repeat(32) };
  assert.equal(configuration(settings).checkoutReady, false);
  assert.equal(configuration({ ...settings, KRIV_PAYMENTS_ENABLED: 'true' }).checkoutReady, true);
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
