import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  parseRazorpayWebhookPayload,
  redactLogText,
  resolveProductionPersistenceConfig,
  screenTextForPii,
  validateServerEnvConfig,
  verifyHmacSha256Signature,
} from './serverSecurity.ts';

test('screenTextForPii detects phones, emails, and 12-digit identifiers while allowing de-identified aggregates', () => {
  assert.equal(screenTextForPii('Class 11 NEET summary: 14 leads, ₹45,000 collected, 50% conv.').hasPii, false);
  assert.equal(screenTextForPii('Call parent on 9876543210 tomorrow').hasPii, true);
  assert.equal(screenTextForPii('Reach out +91 98230 12345').hasPii, true);
  assert.equal(screenTextForPii('Email parent@example.org about fee plan').hasPii, true);
  assert.equal(screenTextForPii('Ref ID 1234 5678 9012 attached').hasPii, true);
});

test('redactLogText strips bearer tokens, emails, and phone numbers', () => {
  const dirty = 'Auth Bearer eyJhbGciOiJIUzI1NiJ9.abc.def failed for user@school.in +91 9876543210';
  const clean = redactLogText(dirty);
  assert.ok(!clean.includes('eyJhbGciOiJIUzI1NiJ9'));
  assert.ok(!clean.includes('user@school.in'));
  assert.ok(!clean.includes('9876543210'));
  assert.ok(clean.includes('Bearer [REDACTED]'));
});

test('verifyHmacSha256Signature validates authentic HMAC-SHA256 webhooks and rejects tampering', () => {
  const secret = 'test-webhook-secret-123';
  const rawBody = JSON.stringify({
    event: 'payment.captured',
    payload: { payment: { entity: { id: 'pay_123', order_id: 'order_456', amount: 2500000, currency: 'INR', status: 'captured' } } },
  });
  const sig = createHmac('sha256', secret).update(rawBody).digest('hex');

  assert.equal(verifyHmacSha256Signature({ rawBody, signatureHex: sig, secret }), true);
  assert.equal(verifyHmacSha256Signature({ rawBody: rawBody + ' ', signatureHex: sig, secret }), false);
  assert.equal(verifyHmacSha256Signature({ rawBody, signatureHex: 'badhex', secret }), false);
  assert.equal(verifyHmacSha256Signature({ rawBody, signatureHex: sig, secret: '' }), false);
});

test('parseRazorpayWebhookPayload normalizes valid events and rejects invalid amounts', () => {
  const parsed = parseRazorpayWebhookPayload(
    {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_abc',
            order_id: 'order_xyz',
            amount: 150000,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    },
    'evt_001',
  );
  assert.equal(parsed.paymentId, 'pay_abc');
  assert.equal(parsed.amountPaise, 150000);
  assert.equal(parsed.idempotencyKey, 'razorpay:evt_001');

  assert.throws(() =>
    parseRazorpayWebhookPayload({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_bad', amount: -10 } } },
    }),
  );
  assert.throws(() => parseRazorpayWebhookPayload({ event: 'payment.captured' }));
});

test('validateServerEnvConfig rejects missing/placeholder secrets when sensitive flags are enabled', () => {
  const safeDefault = validateServerEnvConfig({});
  assert.deepEqual(safeDefault, {
    port: 3000,
    aiEnabled: false,
    paymentWebhooksEnabled: false,
    superAdminConfigured: false,
    legacyFirestoreFallback: false,
    trustProxy: false,
  });

  assert.throws(() => validateServerEnvConfig({ PORT: '99999' }), /Invalid PORT/);
  assert.throws(
    () => validateServerEnvConfig({ ENABLE_AI: 'true', GEMINI_API_KEY: 'MY_GEMINI_API_KEY', GEMINI_MODEL: 'gemini-2.5-flash' }),
    /GEMINI_API_KEY/,
  );
  assert.throws(
    () => validateServerEnvConfig({ ENABLE_PAYMENT_WEBHOOKS: 'true', RAZORPAY_WEBHOOK_SECRET: 'short' }),
    /RAZORPAY_WEBHOOK_SECRET/,
  );

  const configured = validateServerEnvConfig({
    PORT: '8080',
    ENABLE_AI: 'true',
    GEMINI_API_KEY: 'synthetic-nonsecret-ai-key-value-0001',
    GEMINI_MODEL: 'gemini-2.5-flash',
    ENABLE_PAYMENT_WEBHOOKS: 'true',
    RAZORPAY_WEBHOOK_SECRET: 'whsec_test_1234567890_secret',
    EDUYIELD_SUPER_ADMIN_UIDS: 'uid-admin-1',
  });
  assert.deepEqual(configured, {
    port: 8080,
    aiEnabled: true,
    paymentWebhooksEnabled: true,
    superAdminConfigured: true,
    legacyFirestoreFallback: false,
    trustProxy: false,
  });

  assert.throws(
    () => validateServerEnvConfig({ NODE_ENV: 'production' }),
    /DATABASE_URL is required/,
  );
  assert.throws(
    () => resolveProductionPersistenceConfig({ NODE_ENV: 'production', DATABASE_URL: 'mysql://localhost/db' }),
    /postgresql:\/\//,
  );
  assert.deepEqual(
    resolveProductionPersistenceConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://user:pass@db.local:5432/eduyield' }),
    { mode: 'postgres', databaseUrl: 'postgresql://user:pass@db.local:5432/eduyield', allowFileFallback: false },
  );
  assert.deepEqual(resolveProductionPersistenceConfig({ NODE_ENV: 'production', ALLOW_FILE_PERSISTENCE: 'true' }), {
    mode: 'file',
    allowFileFallback: true,
  });
});
