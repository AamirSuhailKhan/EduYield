# ADR 0002 — Staff & Parent Authentication Providers and MFA (B7)

**Status:** Accepted (Owner Decision `A1` — Staff Email/Password + TOTP/SMS MFA Enrollment; Parent Phone OTP gated behind `ENABLE_PHONE_AUTH=false` + Firebase App Check)  
**Date:** 2026-12-11  
**Context:** EduYield previously exposed only Google Sign-In (`GoogleAuthProvider`), while backend privileged routes inspect `claims.firebase.sign_in_second_factor` without an in-app MFA enrollment UI. Indian K-12 staff and parents commonly lack Google Workspace accounts.

---

## Decision

1. **Staff Authentication (`Email/Password` + Google OAuth):**
   - Enable Firebase Email/Password sign-in, account creation (`sendEmailVerification`), and password reset (`sendPasswordResetEmail`) alongside Google Sign-In in `src/components/AuthModal.tsx` and `src/lib/firebase.ts`.
   - Maintain server enforcement requiring `emailVerified === true` for staff access (`src/server/app.ts` `verifyFirebaseBearerToken`).

2. **In-App MFA Enrollment (`GovernanceView.tsx` + Sign-In Resolver):**
   - Add Firebase Multi-Factor Authentication (`multiFactor(user)`) enrollment in `GovernanceView.tsx` supporting **TOTP authenticator apps** (`TotpMultiFactorGenerator`) and SMS MFA (`PhoneMultiFactorGenerator`), plus automatic `auth/multi-factor-auth-required` second-factor resolution during sign-in (`AuthModal.tsx`).
   - Keep mandatory admin MFA enforcement staged non-blocking for standard logins until end-to-end enrollment passes in staging (`GovernanceView` banner). Platform Super Admin routes retain MFA enforcement (`mfaVerified === true`).

3. **Parent Self-Service Authentication (`Owner Choice A1 — Gated Phone OTP + App Check`):**
   - Implement Firebase Phone OTP helpers (`startParentPhoneOtp`, `confirmParentPhoneOtp` using canonical Indian `+91` 10-digit normalization) gated behind `ENABLE_PHONE_AUTH` / `VITE_ENABLE_PHONE_AUTH` (default **`false`**).
   - Wire optional Firebase App Check (`initializeAppCheck` + `ReCaptchaV3Provider`) behind `VITE_FIREBASE_APP_CHECK_SITE_KEY` alongside invisible `RecaptchaVerifier` on Phone OTP flows to protect against SMS toll-fraud abuse.

## Production Activation Prerequisites (Before Setting `ENABLE_PHONE_AUTH=true`)
- Configure Firebase App Check site key (`VITE_FIREBASE_APP_CHECK_SITE_KEY`) in Firebase Console.
- Verify SMS OTP delivery reliability to Indian mobile carriers (+91), billing caps, and applicable DLT/sender requirements in staging before enabling `ENABLE_PHONE_AUTH=true`.
- Complete end-to-end TOTP MFA enrollment verification in staging before enforcing mandatory MFA on `Institution Owner` / `Finance Manager`.
