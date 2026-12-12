# EduYield — Revenue Operations Platform & Managed Desk (Hardened Pilot Candidate)

**Positioning:** *EduYield — The Revenue Operations Partner for Educational Institutions.*  
Combines a unified workspace for **Admissions Lead Recovery** and **Fee Collection & Recovery** with human-led operator workflows and strict financial/privacy guardrails.

> **Release Status:** **NOT READY FOR PUBLIC PRODUCTION.** This is an owner-only controlled manual pilot candidate. Demo mode uses synthetic sample data only. Automated messaging (WhatsApp/SMS/telephony) and live payment gateway reconciliation are explicitly disabled until P0 engineering, financial, privacy/legal, operational, and commercial release gates pass (see [`docs/LAUNCH_READINESS.md`](docs/LAUNCH_READINESS.md)).

---

## Local Setup & Verification

Requirements: **Node.js 22/24+** and **npm 10/11+** (`package-lock.json`). Because `@firebase/eslint-plugin-security-rules@0.0.2` and `vite@8.4.2` declare older `typescript`/`esbuild` peer ranges while running on `typescript@7.0.2` and `esbuild@0.25.x`, install using `--legacy-peer-deps` (see `docs/adr/0003-package-manager.md`):
```sh
npm ci --legacy-peer-deps
npm run check
npm run verify:prod
npm run test:browser
npm run dev
```

### URLs
- Landing page & public legal/demo deep links: `http://localhost:3000/` (`/welcome`, `/privacy`, `/terms`, `/security`, `/demo`)
- Sample workspace (demo mode, unsaved): `http://localhost:3000/workspace`
- API health check: `http://localhost:3000/api/health`
- Container build: multi-stage non-root `Dockerfile` with `/api/health` `HEALTHCHECK`

---

## Security & Configuration Notes
- Copy `.env.example` to `.env` only when connecting a dedicated non-production Firebase test project. Never place secrets in `VITE_*` variables.
- `ENABLE_AI=false` and `ENABLE_PAYMENT_WEBHOOKS=false` remain off by default until legal DPAs, merchant KYC, and backend persistence are verified.
- Firebase security smoke check (requires Firebase CLI + Java):
```sh
firebase emulators:exec --only auth,firestore --project demo-eduyield "node scripts/emulator-smoke.mjs"
```

---

## Documentation Index
- **Audit & Readiness:** [`docs/COMPLETE_BUGS_GAPS_AND_FIX_GUIDE.md`](docs/COMPLETE_BUGS_GAPS_AND_FIX_GUIDE.md) · [`docs/PROJECT_AUDIT.md`](docs/PROJECT_AUDIT.md) · [`docs/LAUNCH_READINESS.md`](docs/LAUNCH_READINESS.md) · [`docs/RESEARCH_IMPLEMENTATION_MATRIX.md`](docs/RESEARCH_IMPLEMENTATION_MATRIX.md) · [`docs/PROGRESS.md`](docs/PROGRESS.md)
- **Product & Engineering:** [`docs/PRODUCT_REQUIREMENTS.md`](docs/PRODUCT_REQUIREMENTS.md) · [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`docs/DATABASE_SCHEMA.md`](docs/DATABASE_SCHEMA.md) · [`docs/API_DOCUMENTATION.md`](docs/API_DOCUMENTATION.md) · [`docs/PERMISSION_MATRIX.md`](docs/PERMISSION_MATRIX.md)
- **Security, Privacy & Finance:** [`docs/SECURITY.md`](docs/SECURITY.md) · [`docs/PRIVACY_AND_COMPLIANCE.md`](docs/PRIVACY_AND_COMPLIANCE.md) · [`docs/PAYMENT_RECONCILIATION.md`](docs/PAYMENT_RECONCILIATION.md) · [`docs/INTEGRATIONS.md`](docs/INTEGRATIONS.md)
- **Operations & DevOps:** [`docs/TESTING.md`](docs/TESTING.md) · [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) · [`docs/BACKUP_AND_RESTORE.md`](docs/BACKUP_AND_RESTORE.md) · [`docs/INCIDENT_RESPONSE.md`](docs/INCIDENT_RESPONSE.md) · [`docs/OPERATIONS_SOP.md`](docs/OPERATIONS_SOP.md) · [`docs/CUSTOMER_ONBOARDING.md`](docs/CUSTOMER_ONBOARDING.md)
- **Commercial & Roadmap:** [`docs/GO_TO_MARKET.md`](docs/GO_TO_MARKET.md) · [`docs/PILOT_TEMPLATES.md`](docs/PILOT_TEMPLATES.md) · [`docs/BUSINESS_MODEL.md`](docs/BUSINESS_MODEL.md) · [`docs/IMPLEMENTATION_ROADMAP.md`](docs/IMPLEMENTATION_ROADMAP.md) · [`CHANGELOG.md`](CHANGELOG.md)


## Focus UI redesign

See [Focus redesign and verification](docs/FOCUS_REDESIGN_2026-12-11.md) for the new navigation, module-specific usability improvements, design system and current testing limitations.

## Studio redesign
See [Studio implementation and verification](docs/STUDIO_REDESIGN_2026-12-11.md) for the latest UI iteration and its verification limitations.
