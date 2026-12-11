# EduYield — Institution Onboarding Guide & Launch Checklist

## 1. Pre-Onboarding Prerequisites (Mandatory Before Live Student Records)
- Signed Master Services Agreement (MSA) and Data Processing Agreement (DPA).
- Verified Institution Owner Google/Auth account.
- Confirmed scope (`admissions`, `fees`, or `both`), working hours (IST), and approved communication channels.
- Explicit separation verified between `/workspace` sample demo and the clean private institute workspace.

---

## 2. Step-by-Step Activation Flow
1. **Provision Clean Institute Workspace:** Owner signs in and creates the institute profile (name, city, segment).
2. **Collect Baseline Parameters:**
   - Courses/batches, current term fee schedules, concession approval authorities.
   - Official school payment instructions (no custody by EduYield).
   - Existing ERP/CRM export format (CSV / Google Sheets).
3. **Structured Data Import (`Import & Audit`):**
   - **Leads CSV required columns:** `student,guardian,phone,course,source,value` (max 100 rows per submission).
   - **Fee Ledger CSV required columns:** `student,guardian,phone,class,total,paid,due_date` (optional `due,days_overdue`).
   - Run **Dedupe & Leakage Audit**, review duplicate count, confirm import, and verify records appear in Admissions/Fee Desk.
4. **Configure Safeguards:**
   - Identify existing hardship/disputed accounts and place them on **Principal Hold** immediately.
   - Verify quiet hours (`9 PM–8 AM IST`) and Principal escalation contact.
5. **Run Day-1 Dry Run:**
   - Log 1 test follow-up task, 1 manual payment reference test (on staging/test workspace), and verify 3-line daily Founder Digest.

---

## 3. Institution Go-Live Checklist
- [ ] Clean institute workspace created (zero synthetic demo rows).
- [ ] MSA + DPA + Code of Conduct signed.
- [ ] Principal Hold accounts flagged prior to any outreach.
- [ ] Lead & Fee CSV imports validated with 0 invalid phone/balance errors.
- [ ] Verified payment channels confirmed (direct to institute account).
- [ ] Weekly 15-minute review cadence scheduled with Founder/Principal.
