# EduYield — Tomorrow's Live Demo Runbook (5-Minute Walkthrough)

> Purpose: Prepare and execute a trustworthy, smooth, reproducible 5-minute product demo for Indian schools and coaching institutes without risking PII leaks, broken third-party states, or unverified compliance claims.

---

## 1. Pre-Call Checklist (15 Minutes Before Demo)

Run one command locally against the repo (or pass `--url` to verify your live Render / Cloud Run deployment before joining the call):

```bash
# 1. Verify code build + security/pre-demo health check locally
npm run check
node scripts/pre-demo-check.mjs

# 2. Or check your live deployed URL without creating a synthetic demo lead row:
node scripts/pre-demo-check.mjs --url https://your-live-host.example.com --skip-write
```

### Environment Safety Verification
- Ensure the browser opens the **Sample Data (`SAMPLE DATA`)** sandbox banner mode cleanly via **Explore demo** (no school client data uploaded yet — see `docs/LAUNCH_BLOCKERS.md` `LB-01` DPDP gate).
- Warm up your Render Free or Cloud Run Free endpoint + Neon Postgres `ap-south-1` branch 2 minutes before the call by visiting `https://your-host/api/health` once so cold-start latency (~2–5s) never happens on screen.
- Close unrelated browser tabs so popup/third-party cookie issues during Firebase Sign-In don't interfere if showing staff workspace auth.

---

## 2. 5-Minute Live Demo Script

### Minute 0:00 – 1:00 | Positioning & Public Site (`/`)
1. Open `/` and highlight the crisp two-desk value proposition: **Admissions Recovery Desk** + **Fee Collection & Recovery Desk** combined with human-led operations.
2. Click the interactive **Admissions / Fee desk / Tasks** tabs inside the hero product preview card.
3. Scroll briefly to `#roi` (transparent illustrative calculator) and note it calculates directional lift from the prospect's own monthly enquiry and fee assumptions — never fabricated guaranteed ROI.
4. Show the **Book a Pilot Demo** modal (`/demo` or `/contact`) wired to `/api/public/demo-request`.

### Minute 1:00 – 2:15 | Overview & Admissions Recovery Desk
1. Click **Explore the workspace** → Overview tab.
2. Point out the explicit `SAMPLE DATA` banner separating sample exploration from live institute tenants.
3. Switch to **Admissions Desk**:
   - Walk through enquiry stages (`New Enquiry` → `Contacted` → `Visit Scheduled` → `Application Started` → `Enrolled` / `Deferred`).
   - Show manual lead creation and phone normalization (`+91 98xxxxxx`, `098xxxxxx`) preventing duplicate sibling/lead confusion (`409` duplicate warning with explicit override audit option).

### Minute 2:15 – 3:15 | Fee Collection & Respectful Recovery Desk
1. Switch to **Fee Desk**:
   - Show exact **integer paise → ₹** accounting, ageing buckets (`Current`, `1–15`, `16–30`, `31–60+ days`), promise-to-pay commitments, and **Disputed / Hardship Hold** pauses (respectful recovery, zero child shaming).
   - Click a sample student account to show recorded receipts and server-side immutable PDF receipt generation support in authenticated tenants.

### Minute 3:15 – 4:15 | Managed Ops Task Queue, Playbooks & Parent View
1. Open **Task Queue** (daily prioritized operator work queue with SLA tracking and audit history).
2. Open **Playbooks & AI**: show approved Hindi/English templates, quiet hours (`21:00–07:59 IST`), opt-out/suppression enforcement, and note that outbound WhatsApp/SMS delivery & AI drafting stay **feature-gated fail-closed** until DLT/Meta verification and explicit owner opt-in.
3. Mention / switch to **Parent Portal** preview: transparent fee status, payment history, and guardian dispute/callback request path.

### Minute 4:15 – 5:00 | Governance, Import & Audit + Next Pilot Step
1. Open **Import & Audit**:
   - Highlight inline failed-row CSV repair, formula-injection sanitization (`=`, `+`, `-`, `@`), and immutable audit log trail.
2. Open **Governance & RBAC**:
   - Highlight 13-role permission boundaries, branch-level isolation, multi-tenant access controls, and MFA readiness.
3. Close with a clear **30-day controlled pilot** next step (`docs/PILOT_TEMPLATES.md`) subject to signed scope & DPDP counsel readiness (`LB-01`).

---

## 3. Troubleshooting During the Demo

| Symptom | Fast Fix |
|---|---|
| First page load takes ~3–5s | Render/Cloud Run scale-to-zero or Neon compute auto-wake completed; second click will be `<200ms`. |
| Popup blocked during Sign-In demo | Ensure browser allows popups for your domain; COOP is set to `same-origin-allow-popups`. |
| Prospect asks "Can we upload real student Excel tomorrow?" | Answer clearly: sample workspace runs immediately; uploading live student `<18` PII requires formal institution pilot agreement + DPDP verifiable parental consent workflow (`LB-01`). |
| Prospect asks about live Razorpay / WhatsApp today | Explain honestly that webhook signature handlers, fail-closed template adapters, and GST quote estimators are built behind `ENABLE_*` flags and activate immediately after merchant KYC / Meta BSP / TRAI DLT approvals. |
