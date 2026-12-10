# EduYield / Seatly — manual pilot hardening candidate

Updated source based on the uploaded Seatly React + Firebase project and EduYield build playbook. This is **not certified public-production ready**. Existing frontend retained, real workspaces are owner-only, and provider-dependent features are explicitly disabled rather than simulated. The demo is local and must never contain real student data.

## Run locally

Requirements: Node 22.16+ (or newer compatible version), Bun for the original dependency lock, internet access to the package registry. No dependency versions were changed; package compatibility and registry availability must be verified in CI.

```sh
bun install --frozen-lockfile
bun run test
bun run lint
bun run build
bun run dev
```

Open `http://localhost:3000` (marketing page), `/welcome` (same marketing page), or `/workspace` (sample workspace). `GET /api/health` is process liveness only. `bun run start` uses the production bundle after build on Linux/macOS; Windows users can use `bun --env-file=.env run start` in WSL or set `NODE_ENV=production` and run `bunx tsx server.ts` in PowerShell. Set `PORT` if necessary. Never place server secrets in VITE_ variables. No credentials are necessary for demo mode.

## Connect a private test workspace

1. Create a Firebase project under your authorized organization; do not reuse the embedded AI Studio project configuration from the original archive. Enable Google authentication, configure authorized origins, and create a Firestore database in an appropriate region. Use a dedicated non-production project first.
2. Copy `.env.example` to `.env`. Fill Firebase public config values. `VITE_FIRESTORE_DATABASE_ID` defaults to `(default)`. Build again after changes; Vite values are build-time browser config. Do not copy real student/parent records into this project until security and privacy gates pass.
3. Install Firebase CLI independently, authenticate with appropriate authorization, and run `firebase deploy --only firestore:rules,firestore:indexes --project YOUR_TEST_PROJECT` for the default DB. Named DB deployment needs an explicitly targeted configuration; verify the console before use. The included firebase.json targets default DB. Never deploy against an existing production database without backup, rule review, and a staging test.
4. Sign in with a verified Google account; create a clean institute. Import structured CSV; fee import requires `student,guardian,phone,class,total,paid,due_date` (optional `due,days_overdue` for analysis). Leads require `student,guardian,phone,course,source,value`. Maximum 100 records per submission. Review records and existing duplicates before confirming. Amounts are rupees with up to two decimals. Imported balances are manually reported, not independently verified.
5. Manual payment requires actual reference; recorded in a transaction with immutable receipt. Payment links/QR, AutoPay and bank reconciliation are not available. Use the school's separately verified payment process. Task queue can generate daily manual fee reviews; no external message or call is sent.
6. `ENABLE_AI=false` must remain until approved processor arrangements and security/privacy checks are complete. If testing with de-identified synthetic text, configure `GEMINI_API_KEY` and a supported `GEMINI_MODEL`. The original model name was removed. Do not provide PII. AI output is draft-only.

## Testing

`bun run test` or `node --experimental-strip-types --test src/utils/*.test.ts` runs dependency-free logic tests. `bun run lint` runs dependency-aware TypeScript checking. `bun run build` produces the Vite bundle. GitHub workflow `.github/workflows/verify.yml` is included but has not been run here.

For local Firebase security smoke: after installing Firebase CLI and Java, run:

```sh
firebase emulators:exec --only auth,firestore --project demo-eduyield "node scripts/emulator-smoke.mjs"
```

The smoke script uses local emulators only; it has not been executed in the packaging environment. See `docs/LAUNCH_AUDIT.md` for verified work, blockers, architecture decision and detailed release gates. The original PDF and generated blueprint are preserved in `docs/` and are not served as public assets.
