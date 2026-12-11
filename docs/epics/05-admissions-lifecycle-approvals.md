# Epic 05 — Extended Admissions Lifecycle Stages & Manager Approval Gates

**Feature Flag:** `ENABLE_EXTENDED_PIPELINE=false`  
**Contract Stub:** `StageTransitionApprovalGate`, `ExtendedLeadStage` in `src/integrations/contracts.ts`

## Design Overview
1. **Extended Stage Catalog:**
   - Extend current lead pipeline (`New`, `Contacted`, `Demo Booked`, `Demo Attended`, `Fee Discussion`, `Admitted`, `Lost`, `Nurture`) with granular K-12 & coaching operational stages:
     - `Visit Scheduled` (campus visit booked after initial counselling)
     - `Application Started` (guardian initiated formal admission form)
     - `Deferred -> Nurture` (guardian deferred enrollment to next academic cycle, preserving opt-in nurture preference)
2. **Manager Approval Gate for Backward Moves & Deletions:**
   - Transitioning a lead backward in funnel order (e.g., `Fee Discussion -> Contacted`, or reopening terminal `Admitted` / `Lost` states) or requesting lead archive/deletion requires a dual-control workflow:
     - Counsellor submits an explicit transition request with reason.
     - An authorized manager role (`Institution Owner`, `Principal`, `Branch Manager`, `EduYield Operations Manager`) approves via audited endpoint before the stage transition commits.
   - Prevents metric tampering (`avgResponseMinutes`, conversion inflation) and preserves immutable stage transition audit history (`stage_history` table in `001_initial_schema.sql`).
