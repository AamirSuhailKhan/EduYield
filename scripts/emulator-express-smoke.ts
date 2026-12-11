// Express Bearer Auth Emulator Smoke Test — run inside `firebase emulators:exec --only auth,firestore`
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  getAuth,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  applyActionCode,
} from 'firebase/auth';
import { createApp } from '../src/server/app.ts';
import { TenantDataStore } from '../src/utils/tenantEngine.ts';

const projectId = process.env.VITE_FIREBASE_PROJECT_ID || 'demo-eduyield';
const rawAuthHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
process.env.VITE_FIREBASE_PROJECT_ID = projectId;
process.env.FIREBASE_AUTH_EMULATOR_HOST = rawAuthHost;

const authBaseUrl = rawAuthHost.startsWith('http') ? rawAuthHost : `http://${rawAuthHost}`;
const app = initializeApp({ apiKey: 'demo-key', projectId, appId: 'demo' }, `express-auth-${Date.now()}`);
const auth = getAuth(app);
connectAuthEmulator(auth, authBaseUrl, { disableWarnings: true });

const server = await new Promise<import('node:http').Server>((resolve) => {
  const expressApp = createApp({ store: new TenantDataStore() });
  const s = expressApp.listen(0, '127.0.0.1', () => resolve(s));
});

try {
  const addr = server.address() as import('node:net').AddressInfo;
  const apiUrl = `http://127.0.0.1:${addr.port}`;
  const email = `expr-${Date.now()}@example.test`;
  const cred = await createUserWithEmailAndPassword(auth, email, 'local-smoke-only-123');

  // Unverified user ID token must receive HTTP 403 from Express verifyFirebaseBearerToken
  const unverifiedTok = await cred.user.getIdToken(true);
  const unverifiedRes = await fetch(`${apiUrl}/api/tenants`, {
    headers: { Authorization: `Bearer ${unverifiedTok}` },
  });
  assert.equal(unverifiedRes.status, 403);

  // Verify email via Firebase Auth Emulator OOB endpoint
  await sendEmailVerification(cred.user);
  const oobRes = await fetch(`${authBaseUrl}/emulator/v1/projects/${projectId}/oobCodes`);
  assert.ok(oobRes.ok);
  const oobData = (await oobRes.json()) as { oobCodes?: Array<{ email: string; requestType: string; oobCode: string }> };
  const code = oobData.oobCodes?.find((c) => c.email === email && c.requestType === 'VERIFY_EMAIL');
  assert.ok(code, 'Verification code missing from Auth emulator');
  await applyActionCode(auth, code.oobCode);
  await cred.user.reload();
  const verifiedTok = await cred.user.getIdToken(true);

  const createRes = await fetch(`${apiUrl}/api/tenants`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${verifiedTok}` },
    body: JSON.stringify({ name: 'Emulator Test Institute', city: 'Indore', segment: 'School' }),
  });
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as { institute: { id: string; name: string } };
  assert.equal(created.institute.name, 'Emulator Test Institute');

  console.log('Express + Firebase Auth Emulator smoke passed: unverified rejected (403), verified created tenant (201).');
} finally {
  await new Promise<void>((res, rej) => server.close((e) => (e ? rej(e) : res())));
  await deleteApp(app);
}
