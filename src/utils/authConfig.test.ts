import test from 'node:test';
import assert from 'node:assert/strict';
import { formatIndianE164Phone, parsePhoneAuthEnabled, resolveAppCheckSiteKey } from '../lib/authConfig.ts';

test('authConfig keeps Phone OTP disabled by default and formats Indian +91 numbers', () => {
  assert.equal(parsePhoneAuthEnabled({}), false);
  assert.equal(parsePhoneAuthEnabled({ ENABLE_PHONE_AUTH: 'false', VITE_ENABLE_PHONE_AUTH: 'false' }), false);
  assert.equal(parsePhoneAuthEnabled({ ENABLE_PHONE_AUTH: 'true' }), true);
  assert.equal(parsePhoneAuthEnabled({ VITE_ENABLE_PHONE_AUTH: 'true' }), true);

  assert.equal(formatIndianE164Phone('9876543210'), '+919876543210');
  assert.equal(formatIndianE164Phone('098765-43210'), '+919876543210');
  assert.equal(formatIndianE164Phone('+91 98765 43210'), '+919876543210');
  assert.throws(() => formatIndianE164Phone('1234567890'), /valid 10-digit Indian mobile/);

  assert.equal(resolveAppCheckSiteKey({}), null);
  assert.equal(resolveAppCheckSiteKey({ VITE_FIREBASE_APP_CHECK_SITE_KEY: 'short' }), null);
  assert.equal(
    resolveAppCheckSiteKey({ VITE_FIREBASE_APP_CHECK_SITE_KEY: '6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI' }),
    '6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI',
  );
});
