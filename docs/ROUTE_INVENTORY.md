# EduYield OS 2027 — Route & Endpoint Inventory

## 1. Public Frontend Routes (SPA + SEO)
- `/` — Motion Edition Public Landing Page (`LandingPage.tsx` + `RevenueShowcase.tsx`)
- `/welcome`, `/pricing`, `/how-it-works`, `/demo`, `/contact`, `/about` — Section deep-linked landing views
- `/privacy`, `/terms`, `/security` — Public legal & pilot policy routes (marked draft pending counsel review)
- `/robots.txt` — Dynamic crawler directives (allows public pages, disallows `/workspace` & `/api/`)
- `/sitemap.xml` — Dynamic public sitemap
- `/*` (unknown) — Custom HTTP 404 Not Found UI
- `/workspace` — Multi-tenant Operations & ERP Workspace (`App.tsx`, `noindex, nofollow`)

## 2. Backend API Routes (`src/server/app.ts`)

### Public / Health / Platform Admin
- `GET /api/health` — Liveness & persistence mode (`file` vs `postgres`) without DB ping overhead
- `POST /api/public/demo-request` — Pilot/demo lead capture (strict schema validation + rate limit + Turnstile flag)
- `GET /api/admin/overview`, `/telemetry`, `/demo-requests`, `/backups`, `POST /backups`, `/launch-gates`, `PUT /launch-gates/:id`, `GET /admin/tenants/:id/diagnostics`, `PATCH /admin/institutes/:id/status`

### Tenant, Auth, Branches, Sessions & Settings
- `GET /api/tenants`, `POST /api/tenants`, `POST /api/invites/accept`
- `GET /api/tenants/:instituteId/workspace`
- `GET|POST /members`, `/invites`, `/members/:userId/revoke`, `PATCH /members/:userId`
- `GET|POST /branches`, `GET|POST /sessions`, `GET|POST /courses`, `GET|PUT /onboarding`, `PATCH /settings` *(target OS 2027 extension for School/Coaching mode & module entitlements)*

### Revenue OS (Admissions, Fees, Tasks, Imports, Workflows)
- `GET|POST /leads`, `GET /leads/duplicates`, `PATCH /leads/bulk-assign`, `PATCH /leads/:leadId/stage`, `GET|POST /stage-approval-requests*`
- `GET|POST /fee-accounts`, `/fee-accounts/:accountId/payments`, `/concession`, `/hold`, `/reconcile`, `/commitments`, `/refunds*`, `/installment-plan`, `GET /receipts/:receiptId/pdf`
- `GET|POST|PATCH /tasks*`, `/handovers`, `GET|POST /imports*`, `/imports/parse-xlsx`
- `GET|POST /workflows/*`, `/jobs*`, `POST /messages/dispatch`
- `POST /ai/tone-check`, `/ai/draft-reply`, `/ai/call-summary`, `/ai/weekly-digest` *(disabled when `ENABLE_AI=false`)*
- `POST /api/webhooks/razorpay`, `/api/webhooks/messaging/inbound`, `/api/webhooks/telephony`, `GET|POST /api/webhooks/meta-leads`

### Family Portal & DPDP
- `GET /parent/summary`, `PATCH /parent/preferences`, `GET|POST|PATCH /parent/requests*`
- `GET|POST /consent`, `GET /dsar/export`, `POST /dsar/anonymize`, `PATCH /dsar/correct`, `GET /export-archive`

### Target EduYield OS 2027 ERP Endpoints (Planned in Next Slice)
- `GET|POST /classes-batches` — Manage Classes/Sections (School) & Courses/Batches (Coaching)
- `GET|POST /students`, `POST /leads/:leadId/enroll`, `PATCH /students/:studentId` — Canonical SIS & 1-transaction lead conversion
- `GET|PUT /attendance` — Class/session daily attendance marking + post-submit correction reason audit
- `GET|POST /timetable`, `POST /substitutions` — Period scheduling with teacher conflict detection
- `GET|POST /homework` — Class assignments visible to authorized staff & linked guardians
- `GET|POST /exams`, `PUT /exams/:examId/marks`, `POST /exams/:examId/publish`, `GET /students/:studentId/report-cards/:examId/pdf`
- `GET|POST|PATCH /operations/leaves*`, `/operations/library/*`, `/operations/transport/*` — Focused P1 campus modules
