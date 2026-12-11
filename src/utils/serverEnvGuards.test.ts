import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTrustProxy, validateServerEnvConfig } from './serverSecurity.ts';

test('TRUST_PROXY accepts false, 0, loopback, and bounded hop counts (1-10) only', () => {
  assert.equal(parseTrustProxy(undefined), false);
  assert.equal(parseTrustProxy(''), false);
  assert.equal(parseTrustProxy('false'), false);
  assert.equal(parseTrustProxy('0'), false);
  assert.equal(parseTrustProxy('loopback'), 'loopback');
  assert.equal(parseTrustProxy('1'), 1);
  assert.equal(parseTrustProxy(' 2 '), 2);
});

test('TRUST_PROXY rejects "true" and other values that trust spoofed client headers', () => {
  for (const bad of ['true', 'yes', '-1', '1.5', '11', '10.0.0.1', '*']) {
    assert.throws(() => parseTrustProxy(bad), /Invalid TRUST_PROXY/, `value ${bad} must be rejected`);
  }
});

test('production refuses to start on single-node file store without explicit DATABASE_URL or ALLOW_FILE_PERSISTENCE=true', () => {
  assert.throws(
    () => validateServerEnvConfig({ NODE_ENV: 'production' }),
    /DATABASE_URL is required/,
  );
  const pgConfigured = validateServerEnvConfig({
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://user:pass@db.local:5432/eduyield',
  });
  assert.equal(pgConfigured.trustProxy, false);
});

test('production with explicit opt-in starts and reports validated trust-proxy setting', () => {
  const summary = validateServerEnvConfig({
    NODE_ENV: 'production',
    ALLOW_FILE_PERSISTENCE: 'true',
    TRUST_PROXY: '1',
  });
  assert.equal(summary.trustProxy, 1);
  assert.equal(summary.port, 3000);
});
