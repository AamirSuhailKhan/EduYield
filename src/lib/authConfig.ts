import { normalizeIndianMobile } from '../utils/revenueLogic.ts';

/**
 * Resolves whether guardian Phone OTP authentication is enabled via feature flags.
 * Defaults to false (fail-closed) until Indian SMS/DLT sender verification is completed.
 */
export function parsePhoneAuthEnabled(env: Record<string, unknown>): boolean {
  return env.ENABLE_PHONE_AUTH === 'true' || env.VITE_ENABLE_PHONE_AUTH === 'true';
}

/**
 * Formats an Indian mobile number input into canonical E.164 (+91XXXXXXXXXX) for Firebase Phone Auth.
 */
export function formatIndianE164Phone(input: string): string {
  const normalized = normalizeIndianMobile(input);
  if (!normalized) {
    throw new Error('Enter a valid 10-digit Indian mobile number starting with 6–9.');
  }
  return `+91${normalized}`;
}

/**
 * Returns configured Firebase App Check reCAPTCHA site key or null when unset.
 */
export function resolveAppCheckSiteKey(env: Record<string, unknown>): string | null {
  const raw = env.VITE_FIREBASE_APP_CHECK_SITE_KEY;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length >= 16 ? trimmed : null;
}
