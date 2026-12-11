import { initializeApp, getApps, getApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  getMultiFactorResolver,
  GoogleAuthProvider,
  multiFactor,
  PhoneAuthProvider,
  PhoneMultiFactorGenerator,
  RecaptchaVerifier,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  TotpMultiFactorGenerator,
  type ConfirmationResult,
  type MultiFactorError,
  type MultiFactorInfo,
  type MultiFactorResolver,
  type TotpSecret,
  type UserCredential,
} from 'firebase/auth';
import { formatIndianE164Phone, parsePhoneAuthEnabled, resolveAppCheckSiteKey } from './authConfig';

export const cloudConfigured = Boolean(
  import.meta.env.VITE_FIREBASE_API_KEY &&
    import.meta.env.VITE_FIREBASE_PROJECT_ID &&
    import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
);

const config = cloudConfigured
  ? {
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
      appId: import.meta.env.VITE_FIREBASE_APP_ID,
    }
  : { apiKey: 'demo-only-not-a-real-key', projectId: 'demo-eduyield', appId: 'demo' };

export const firebaseApp = getApps().length ? getApp() : initializeApp(config);

export const legacyFirestoreFallbackEnabled =
  (typeof __LEGACY_FIRESTORE_FALLBACK__ !== 'undefined' && __LEGACY_FIRESTORE_FALLBACK__ === true) ||
  import.meta.env.VITE_LEGACY_FIRESTORE_FALLBACK === 'true';

export const phoneAuthEnabled =
  (typeof __ENABLE_PHONE_AUTH__ !== 'undefined' && __ENABLE_PHONE_AUTH__ === true) ||
  parsePhoneAuthEnabled(import.meta.env as Record<string, unknown>);

const appCheckSiteKey = resolveAppCheckSiteKey(import.meta.env as Record<string, unknown>);
export const appCheckConfigured = Boolean(cloudConfigured && appCheckSiteKey);

if (typeof window !== 'undefined' && cloudConfigured && appCheckSiteKey) {
  initializeAppCheck(firebaseApp, {
    provider: new ReCaptchaV3Provider(appCheckSiteKey),
    isTokenAutoRefreshEnabled: true,
  });
}

export const auth = getAuth(firebaseApp);

const rawEmulatorHost =
  typeof import.meta !== 'undefined' && typeof import.meta.env?.VITE_FIREBASE_AUTH_EMULATOR_HOST === 'string'
    ? import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_HOST.trim()
    : '';
if (rawEmulatorHost) {
  const candidateUrl = /^https?:\/\//i.test(rawEmulatorHost) ? rawEmulatorHost : `http://${rawEmulatorHost}`;
  try {
    const parsed = new URL(candidateUrl);
    if (parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) {
      connectAuthEmulator(auth, parsed.origin, { disableWarnings: true });
    }
  } catch {
    // Ignore malformed emulator host cleanly
  }
}

export class MfaChallengeRequiredError extends Error {
  readonly resolver: MultiFactorResolver;

  constructor(resolver: MultiFactorResolver) {
    super('Multi-factor verification is required to complete sign-in.');
    this.name = 'MfaChallengeRequiredError';
    this.resolver = resolver;
  }
}

function rethrowWithMfaHandling(err: unknown): never {
  if (err && typeof err === 'object' && 'code' in err && (err as { code?: unknown }).code === 'auth/multi-factor-auth-required') {
    throw new MfaChallengeRequiredError(getMultiFactorResolver(auth, err as MultiFactorError));
  }
  throw err;
}

export async function signInWithGoogle(): Promise<UserCredential> {
  if (!cloudConfigured) throw new Error('Cloud setup required. See README.md.');
  try {
    return await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (err) {
    return rethrowWithMfaHandling(err);
  }
}

export async function signInWithStaffEmail(email: string, password: string): Promise<{ credential: UserCredential; emailVerified: boolean }> {
  if (!cloudConfigured) throw new Error('Firebase configuration required before staff sign-in.');
  try {
    const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
    if (!credential.user.emailVerified) {
      await sendEmailVerification(credential.user).catch(() => undefined);
    }
    return { credential, emailVerified: credential.user.emailVerified };
  } catch (err) {
    return rethrowWithMfaHandling(err);
  }
}

export async function registerStaffWithEmail(email: string, password: string): Promise<UserCredential> {
  if (!cloudConfigured) throw new Error('Firebase configuration required before registration.');
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
  await sendEmailVerification(credential.user);
  return credential;
}

export async function requestStaffPasswordReset(email: string): Promise<void> {
  if (!cloudConfigured) throw new Error('Firebase configuration required.');
  await sendPasswordResetEmail(auth, email.trim());
}

export async function resendCurrentUserEmailVerification(): Promise<void> {
  if (!auth.currentUser) throw new Error('Sign in first to resend verification.');
  await sendEmailVerification(auth.currentUser);
}

export async function startParentPhoneOtp(
  phoneInput: string,
  recaptchaContainerId: string,
): Promise<{ confirmationResult: ConfirmationResult; verifier: RecaptchaVerifier }> {
  if (!cloudConfigured) throw new Error('Firebase configuration required.');
  if (!phoneAuthEnabled) {
    throw new Error('Parent Phone OTP is disabled until ENABLE_PHONE_AUTH=true and Indian SMS/DLT sender verification are complete.');
  }
  const e164Phone = formatIndianE164Phone(phoneInput);
  const verifier = new RecaptchaVerifier(auth, recaptchaContainerId, { size: 'invisible' });
  try {
    const confirmationResult = await signInWithPhoneNumber(auth, e164Phone, verifier);
    return { confirmationResult, verifier };
  } catch (err) {
    verifier.clear();
    throw err;
  }
}

export async function confirmParentPhoneOtp(
  confirmationResult: ConfirmationResult,
  otpCode: string,
): Promise<UserCredential> {
  if (!phoneAuthEnabled) {
    throw new Error('Parent Phone OTP is disabled by configuration.');
  }
  return confirmationResult.confirm(otpCode.trim());
}

export function listEnrolledMfaFactors(): readonly MultiFactorInfo[] {
  if (!auth.currentUser) return [];
  return multiFactor(auth.currentUser).enrolledFactors;
}

export async function beginTotpMfaEnrollment(): Promise<{
  secret: TotpSecret;
  secretKey: string;
  otpAuthUri: string;
}> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in with a verified account before enrolling MFA.');
  const session = await multiFactor(user).getSession();
  const secret = await TotpMultiFactorGenerator.generateSecret(session);
  const otpAuthUri = secret.generateQrCodeUrl(user.email || user.uid, 'EduYield');
  return {
    secret,
    secretKey: secret.secretKey,
    otpAuthUri,
  };
}

export async function completeTotpMfaEnrollment(
  secret: TotpSecret,
  verificationCode: string,
  displayName = 'Authenticator App',
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in first.');
  const assertion = TotpMultiFactorGenerator.assertionForEnrollment(secret, verificationCode.trim());
  await multiFactor(user).enroll(assertion, displayName.trim() || 'Authenticator App');
}

export async function beginSmsMfaEnrollment(
  phoneInput: string,
  recaptchaContainerId: string,
): Promise<{ verificationId: string; verifier: RecaptchaVerifier }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in with a verified account before enrolling SMS MFA.');
  if (!phoneAuthEnabled) {
    throw new Error('SMS MFA enrollment is gated behind ENABLE_PHONE_AUTH until SMS/DLT verification completes.');
  }
  const e164 = formatIndianE164Phone(phoneInput);
  const session = await multiFactor(user).getSession();
  const verifier = new RecaptchaVerifier(auth, recaptchaContainerId, { size: 'invisible' });
  try {
    const provider = new PhoneAuthProvider(auth);
    const verificationId = await provider.verifyPhoneNumber({ phoneNumber: e164, session }, verifier);
    return { verificationId, verifier };
  } catch (err) {
    verifier.clear();
    throw err;
  }
}

export async function completeSmsMfaEnrollment(
  verificationId: string,
  code: string,
  displayName = 'SMS Phone',
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in first.');
  const cred = PhoneAuthProvider.credential(verificationId, code.trim());
  const assertion = PhoneMultiFactorGenerator.assertion(cred);
  await multiFactor(user).enroll(assertion, displayName.trim() || 'SMS Phone');
}

export async function unenrollMfaFactor(factorUid: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in first.');
  await multiFactor(user).unenroll(factorUid);
}

export async function resolveMfaSignInWithTotp(
  resolver: MultiFactorResolver,
  enrollmentUid: string,
  otpCode: string,
): Promise<UserCredential> {
  const assertion = TotpMultiFactorGenerator.assertionForSignIn(enrollmentUid, otpCode.trim());
  return resolver.resolveSignIn(assertion);
}

export async function resolveMfaSignInWithSmsStart(
  resolver: MultiFactorResolver,
  hintIndex: number,
  recaptchaContainerId: string,
): Promise<{ verificationId: string; verifier: RecaptchaVerifier }> {
  const verifier = new RecaptchaVerifier(auth, recaptchaContainerId, { size: 'invisible' });
  try {
    const provider = new PhoneAuthProvider(auth);
    const verificationId = await provider.verifyPhoneNumber(
      { multiFactorHint: resolver.hints[hintIndex], session: resolver.session },
      verifier,
    );
    return { verificationId, verifier };
  } catch (err) {
    verifier.clear();
    throw err;
  }
}

export async function resolveMfaSignInWithSmsCode(
  resolver: MultiFactorResolver,
  verificationId: string,
  otpCode: string,
): Promise<UserCredential> {
  const cred = PhoneAuthProvider.credential(verificationId, otpCode.trim());
  return resolver.resolveSignIn(PhoneMultiFactorGenerator.assertion(cred));
}

export const logOut = () => signOut(auth);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export function handleFirestoreError(error: unknown, operationType: OperationType, _path: string | null): never {
  const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : 'unknown';
  throw new Error(`Database ${operationType} failed (${code}). Check connection and access permissions.`);
}
