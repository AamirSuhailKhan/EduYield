# EduYield — Updated System & Workflow Architecture Diagrams (§14)

## 1. System & Deployment Architecture

```mermaid
flowchart LR
  User["User / Principal / Counsellor / Parent Browser"] --> SPA["React 19 + Vite 8 Lazy Workspace (dist/)"]
  SPA -->|"HTTPS Bearer ID Token"| API["Express API + 13-Role RBAC & Rate Limit (server.ts / app.ts)"]
  API -->|"Snapshot CAS + Option B Sync (pg.Pool)"| PG["Neon / Cloud PostgreSQL (001..003 SQL)"]
  API -->|"Accounts Lookup (TLS / Emulator)"| FB["Firebase Auth (Email / Google / TOTP MFA / Gated OTP)"]
  API -.->|"Flag-Gated Default OFF"| EXT["Razorpay/Cashfree · Meta BSP/DLT · Exotel · Gemini AI · Sentry"]
```

## 2. Authentication & Tenant Authorization Flow

```mermaid
sequenceDiagram
  participant Client
  participant Firebase as Firebase Auth
  participant API as Express Server
  participant RBAC as rbac.ts + Branch Guard
  Client->>Firebase: Sign in (Email/Password, Google, TOTP MFA)
  Firebase-->>Client: Signed ID Token (JWT)
  Client->>API: API Request + Authorization Bearer JWT
  API->>Firebase: accounts:lookup verify exp/aud/iss/emailVerified
  API->>RBAC: Check institute membership, role permission & branchIds
  RBAC-->>API: Allowed / 403 Branch or Tenant Forbidden
  API-->>Client: Cache-Control: no-store JSON / PDF Response
```

## 3. Unified Admissions-to-Fee Lifecycle & Anti-Duplication Flow

```mermaid
flowchart LR
  Lead["Lead Intake (CSV / .xlsx / Manual / Webhook)"] -->|"409 DUPLICATE_LEAD check"| Pipe["Admissions Pipeline (5m SLA + Stage Approval Gate)"]
  Pipe -->|"Convert Admitted Lead"| DupFee{"Matching Fee Account Exists?"}
  DupFee -->|"Yes (BUG-AUD-01 Fix)"| OpenExisting["Open Existing Student Fee Ledger"]
  DupFee -->|"No (Siblings Allowed)"| FeeAcc["Create Fee Account (Paise Math + Installments)"]
  FeeAcc --> Pay["Manual UTR / Verified Gateway Webhook -> Immutable Receipt & <4KB PDF"]
```
