# EduYield — Live Headless Chrome Browser & Responsive Test Report

**Tooling:** Headless Chrome (`chrome.exe`) controlled over Chrome DevTools Protocol (`scripts/e2e-browser-check.mjs`) against compiled production `dist/` served by `server.ts` (`NODE_ENV=production`).  
**Latest Verified Result:** **PASS (`ok: true`)** — `pageExceptions: []`, `consoleErrors: []`, `overflows: []`.

## 1. 13-Viewport Responsive Sweep (§9 Compliance)

Tested **LandingPage (`/`):**
`320px`, `360px`, `375px`, `390px`, `414px`, `480px`, `768px`, `820px`, `1024px`, `1280px`, `1440px`, `1920px`, `2560px` -> **`landingViewportsChecked: 13`, `0` horizontal overflows (`scrollWidth <= window.innerWidth`).**

Tested **All 8 Workspace Views (`1440px`, `768px`, `390px`, `320px`):**
- `Overview`, `Admissions Desk`, `Fee Desk`, `Task Queue`, `Playbooks & AI`, `Import & Audit`, `Parent Portal`, `Governance & RBAC`
- **`tabsChecked: 32`** (`8 modules x 4 viewport tiers`), **`0` horizontal overflows (`overflows: []`)**.

## 2. Public Routes, Error Handling & Accessibility Checks

| Route / Flow | Assertion Tested in Live Browser | Outcome |
| --- | --- | --- |
| `/` (`1440px`) | Hero headline renders, ProductPreview toggles `Admissions -> Fee desk` (`Collection ratio`), `#pricing` Pilot Demo form persists to `/api/public/demo-request` & saved file store | **PASS** (`overflow1440: -15`) |
| `/does-not-exist-404` | HTTP response returns status `404`; UI displays `"Page Not Found"` with `noindex, nofollow` meta and navigates cleanly via `"Back to EduYield Home"` | **PASS** |
| `/privacy` | Opens `"Privacy Notice (Pilot Candidate)"` dialog and closes cleanly upon keyboard `Escape` key press (`useDialogFocus`) | **PASS** |
| `/workspace` | Dynamic `<meta name="robots" content="noindex, nofollow" />` verified alongside workspace hydration | **PASS** |

## 3. End-to-End Interactive Workflows Verified in Chrome

1. `overviewResetOk`: Overview Reset Demo Sample restores seed metrics cleanly (`0` errors).
2. `admissionsLifecycleAndDupCheckOk`: Adds `"Nikhil Joshi"`, advances `New -> Contacted -> Demo Booked -> Demo Attended -> Admitted`, verifies `409 DUPLICATE_LEAD` warning on duplicate phone + clean alert dismissal on modal reopen, triggers `"Create Fee Ledger"`.
3. `feePayHoldAndInstallmentOk`: Saves prefilled fee ledger, records manual `₹10,000` UPI payment (`UTR-CHROME-99`), inspects immutable receipt modal, sets & releases Principal Hold, configures 4-part installment plan, confirms in-modal alert on server-only payment intent button.
4. `taskCallbackAndCompleteOk`: Logs shift handover (`Recent Shift Handovers (1)`), creates & completes manual callback task cleanly.
5. `inlineCsvThreeBadRowsRepairedOk`: Loads 3 intentionally invalid rows (`SAMPLE_BAD_ROWS_CSV`), repairs missing student/phone/guardian/numeric cells inline in `AuditImportView`, re-validates cleanly, and imports 3 unique leads.
6. `xlsxUploadImportOk`: Uploads real ZIP OpenXML `.xlsx` binary workbook (`leads-pilot.xlsx`) via `File` input, parses on server `/api/imports/parse-xlsx`, and imports 1 unique lead (`Sanya Iyer`).
7. `parentPortalAndResolveOk`: Opens Parent Portal for `"Nikhil Joshi"`, verifies Installment `#4` & receipt `UTR-CHROME-99`, submits Guardian Request, resolves it cleanly in Fee Desk.
8. **Duplicate Lead->Fee Conversion Regression (`BUG-AUD-01`):** Returning to Admissions Desk and clicking `"Create Fee Ledger"` a second time on already-converted `"Nikhil Joshi"` redirects directly to existing ledger timeline + notice without double-billing.

## 4. Browser Verification Not Covered Locally
- Live cloud Google OAuth sign-in popup & real Firebase Cloud TOTP/Phone OTP UI require real cloud staging credentials (`verified against local Firebase Auth Emulator via Node/tsx smoke instead`).
