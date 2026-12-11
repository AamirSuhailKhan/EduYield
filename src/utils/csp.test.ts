import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { buildProductionCsp, isValidAuthDomain } from '../server/csp.ts';
import { createApp } from '../server/app.ts';
import { TenantDataStore } from './tenantEngine.ts';

function directive(csp: string, name: string): string[] {
  const found = csp
    .split(';')
    .map((d) => d.trim())
    .find((d) => d.startsWith(`${name} `));
  return found ? found.split(/\s+/).slice(1) : [];
}

test('CSP allows configured Firebase auth iframe, Google OAuth, and Google API scripts cleanly', () => {
  const csp = buildProductionCsp({ firebaseAuthDomain: 'eduyield-pilot.firebaseapp.com' });
  assert.deepEqual(directive(csp, 'frame-src'), [
    'https://accounts.google.com',
    'https://eduyield-pilot.firebaseapp.com',
  ]);
  assert.ok(directive(csp, 'script-src').includes('https://apis.google.com'));
  assert.ok(directive(csp, 'script-src').includes("'self'"));
  assert.ok(directive(csp, 'connect-src').includes('https://firestore.googleapis.com'));
});

test('CSP keeps custom auth domains omitted when missing or malformed', () => {
  assert.deepEqual(directive(buildProductionCsp({}), 'frame-src'), ['https://accounts.google.com']);
  assert.deepEqual(directive(buildProductionCsp({ firebaseAuthDomain: '' }), 'frame-src'), [
    'https://accounts.google.com',
  ]);
  assert.deepEqual(directive(buildProductionCsp({ firebaseAuthDomain: '*.evil.test' }), 'frame-src'), [
    'https://accounts.google.com',
  ]);
  assert.deepEqual(
    directive(buildProductionCsp({ firebaseAuthDomain: 'a.test; script-src *' }), 'frame-src'),
    ['https://accounts.google.com'],
  );
});

test('CSP never grants wildcard script or frame origins', () => {
  const csp = buildProductionCsp({ firebaseAuthDomain: 'eduyield-pilot.firebaseapp.com' });
  assert.ok(!directive(csp, 'script-src').includes('*'));
  assert.ok(!directive(csp, 'frame-src').includes('*'));
  assert.ok(directive(csp, 'frame-ancestors').includes("'none'"));
});

test('isValidAuthDomain accepts FQDNs and rejects URLs, localhost, and injection attempts', () => {
  assert.equal(isValidAuthDomain('eduyield-pilot.firebaseapp.com'), true);
  assert.equal(isValidAuthDomain('auth.eduyield.in'), true);
  assert.equal(isValidAuthDomain('localhost'), false);
  assert.equal(isValidAuthDomain('https://auth.eduyield.in'), false);
  assert.equal(isValidAuthDomain('a.b.c; frame-src *'), false);
  assert.equal(isValidAuthDomain(undefined), false);
});

test('production server sends configured CSP header on HTTP responses', async () => {
  const app = createApp({
    store: new TenantDataStore(),
    enableAi: false,
    enablePaymentWebhooks: false,
    isProduction: true,
    firebaseAuthDomain: 'eduyield-pilot.firebaseapp.com',
    verifyToken: async () => {
      throw Object.assign(new Error('Invalid session.'), { statusCode: 401 });
    },
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const addr = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/health`);
    const csp = res.headers.get('content-security-policy') || '';
    assert.deepEqual(directive(csp, 'frame-src'), [
      'https://accounts.google.com',
      'https://eduyield-pilot.firebaseapp.com',
    ]);
    assert.ok(directive(csp, 'script-src').includes('https://apis.google.com'));
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('CSP only allows Cloudflare Turnstile origins when turnstileEnabled is true', async () => {
  const defaultCsp = buildProductionCsp({ firebaseAuthDomain: 'eduyield-pilot.firebaseapp.com' });
  assert.ok(!directive(defaultCsp, 'script-src').includes('https://challenges.cloudflare.com'));
  assert.ok(!directive(defaultCsp, 'frame-src').includes('https://challenges.cloudflare.com'));

  const enabledCsp = buildProductionCsp({
    firebaseAuthDomain: 'eduyield-pilot.firebaseapp.com',
    turnstileEnabled: true,
  });
  assert.ok(directive(enabledCsp, 'script-src').includes('https://challenges.cloudflare.com'));
  assert.ok(directive(enabledCsp, 'frame-src').includes('https://challenges.cloudflare.com'));
  assert.ok(directive(enabledCsp, 'connect-src').includes('https://challenges.cloudflare.com'));

  const app = createApp({
    store: new TenantDataStore(),
    enableAi: false,
    enablePaymentWebhooks: false,
    isProduction: true,
    turnstileEnabled: true,
    verifyToken: async () => {
      throw Object.assign(new Error('Invalid session.'), { statusCode: 401 });
    },
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const addr = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/health`);
    const csp = res.headers.get('content-security-policy') || '';
    assert.ok(directive(csp, 'script-src').includes('https://challenges.cloudflare.com'));
    assert.ok(directive(csp, 'frame-src').includes('https://challenges.cloudflare.com'));
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('CSP permits loopback auth emulator only when localhost/127.0.0.1 host is given', () => {
  const defaultCsp = buildProductionCsp({ firebaseAuthDomain: 'eduyield-pilot.firebaseapp.com' });
  assert.ok(!defaultCsp.includes('127.0.0.1'));

  const emuCsp = buildProductionCsp({
    firebaseAuthDomain: 'eduyield-pilot.firebaseapp.com',
    authEmulatorOrigin: '127.0.0.1:9099',
  });
  assert.ok(directive(emuCsp, 'connect-src').includes('http://127.0.0.1:9099'));

  const remoteRejected = buildProductionCsp({
    firebaseAuthDomain: 'eduyield-pilot.firebaseapp.com',
    authEmulatorOrigin: 'https://evil-emulator.example.com:9099',
  });
  assert.ok(!remoteRejected.includes('evil-emulator'));
});
