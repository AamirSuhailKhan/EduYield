# ADR 0002 — Staff & Parent Authentication Providers and MFA (B7)

**Status:** Proposed — Awaiting Owner Decision on Parent Auth Method (Rule 8 / B7 Checkpoint)  
**Date:** 2026-12-11  
**Context:** `src/lib/firebase.ts` currently wires only `signInWithGoogle` (`GoogleAuthProvider`). Indian parents, accountants, and institutional staff often operate without Google Workspace accounts, while privileged backend routes (`Institution Owner`, `Principal`, `Finance Manager`, `EduYield Super Administrator`) check `claims.firebase.sign_in_second_factor` without an in-app MFA enrollment UI.

---

## Decision Scope

### Staff Authentication (Unblocked Candidate)
- Add Firebase **Email/Password** authentication for staff alongside Google Sign-In, requiring verified email before tenant access (`emailVerified === true` enforced in server auth).
- Add in-app **MFA Enrollment** (TOTP / SMS via Firebase `multiFactor(user)`) in `GovernanceView.tsx`, leaving mandatory admin MFA enforcement staged off until verified end-to-end in staging.

### Parent Self-Service Authentication (Checkpoint Requiring Owner Choice)
- **Option 1 — Mobile Phone OTP (`PhoneAuthProvider` + App Check / reCAPTCHA) behind `ENABLE_PHONE_AUTH`:**
  - *Pros:* Matches how Indian K-12 guardians access fee portals cleanly without remembering passwords.
  - *Cons & Indian Context Gate:* Requires Firebase App Check / invisible reCAPTCHA to prevent SMS toll fraud, SMS quota billing, and verification of Indian DLT/sender delivery rules before production activation.
- **Option 2 — Email + Password / Email Link:**
  - *Pros:* Zero SMS billing cost or DLT sender dependency; uniform Firebase Identity API.
  - *Cons:* Higher friction for guardians who rarely check personal email or use mobile numbers only.

---

## Decision Needed Before Coding
Owner must explicitly choose whether Parents authenticate via **Phone OTP** (behind `ENABLE_PHONE_AUTH=false` initially + App Check) or **Email/Password** (Rule 8).
