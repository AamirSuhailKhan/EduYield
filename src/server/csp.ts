/**
 * Production Content-Security-Policy builder for EduYield.
 *
 * Firebase Google / Email / Phone Sign-In requires:
 *   - script-src https://apis.google.com (and reCAPTCHA only if App Check is active)
 *   - frame-src https://accounts.google.com + validated Firebase authDomain
 *   - connect-src for Firebase Auth / Identity Toolkit / Secure Token / Firestore
 *
 * authDomain must come from environment configuration and pass strict hostname validation
 * so malformed or wildcard values cannot widen the policy.
 */

const FQDN_HOSTNAME_PATTERN =
  /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

/**
 * Returns true only for bare FQDN hostnames (rejects schemes, wildcards, semicolons, and localhost).
 */
export function isValidAuthDomain(value: string | undefined | null): value is string {
  if (!value) return false;
  return FQDN_HOSTNAME_PATTERN.test(value.trim());
}

/**
 * Normalizes optional https:// URL or bare hostname input into a validated hostname or null.
 */
export function normalizeAuthDomain(raw: string | undefined | null): string | null {
  const cleaned = (raw || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
  return isValidAuthDomain(cleaned) ? cleaned : null;
}

function normalizeLoopbackOrigin(raw: string | undefined | null): string | null {
  const cleaned = (raw || '').trim();
  if (!cleaned) return null;
  const candidate = /^https?:\/\//i.test(cleaned) ? cleaned : `http://${cleaned}`;
  try {
    const parsed = new URL(candidate);
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
      /^\d+$/.test(parsed.port || '')
    ) {
      return parsed.origin;
    }
  } catch {
    return null;
  }
  return null;
}

export function buildProductionCsp(options: {
  firebaseAuthDomain?: string | null;
  appCheckEnabled?: boolean;
  turnstileEnabled?: boolean;
  authEmulatorOrigin?: string | null;
} = {}): string {
  const safeAuthDomain = normalizeAuthDomain(options.firebaseAuthDomain);
  const safeEmulatorOrigin = normalizeLoopbackOrigin(options.authEmulatorOrigin);
  const recaptchaOrigins = options.appCheckEnabled
    ? ' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/'
    : '';
  const turnstileOrigin = options.turnstileEnabled ? ' https://challenges.cloudflare.com' : '';
  const emulatorConnect = safeEmulatorOrigin ? ` ${safeEmulatorOrigin}` : '';
  const frameSrc =
    ['https://accounts.google.com', ...(safeAuthDomain ? [`https://${safeAuthDomain}`] : [])].join(' ') +
    recaptchaOrigins +
    turnstileOrigin;
  const connectAuthOrigin = safeAuthDomain ? ` https://${safeAuthDomain}` : '';

  return [
    "default-src 'self'",
    `script-src 'self' https://apis.google.com${recaptchaOrigins}${turnstileOrigin}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: https:",
    `connect-src 'self' https://*.googleapis.com https://firestore.googleapis.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com${connectAuthOrigin}${turnstileOrigin}${emulatorConnect} wss://*.firebaseio.com`,
    `frame-src ${frameSrc}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}
