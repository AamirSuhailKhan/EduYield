# EduYield Atlas — redesign handoff

## Reference research
- Linear: https://linear.app/docs/triage and https://linear.app/docs/inbox — action-oriented inbox.
- Attio: https://attio.com/help/reference/managing-your-data/views/create-and-manage-table-views — record views and filters.
- Stripe: https://docs.stripe.com/dashboard/search — financial record navigation.
- Raycast: https://www.raycast.com/ — product-led presentation.

Original design, not a clone. The illustrative marketing preview uses fictional values, not live data. The landing demo request, pricing, FAQ and policy flows are retained.

## Changes
New RevenueShowcase component and Atlas CSS; original marketing hero and workflow replaced. Admissions status presets, fee summary and expandable ageing/guard details, task status presets, simplified navigation, auth, import and family wording, unified indigo/navy visual system, reduced motion. Existing data mutations, backend, auth handlers and safety checks were not rewritten. Settings keeps system health available but opens access first.

## Verification
- 73 TS/TSX files passed TypeScript 5.8.3 transpile-only syntax inspection; not a full typecheck.
- Atlas CSS parsed with PostCSS.
- Selected test run: 40 passed, 3 test files failed to load because Express is not installed (csp, leadDedupe, telemetry).
- npm ci failed with EAI_AGAIN resolving registry.npmjs.org; no production build, browser end-to-end, or visual screenshots verified.
- Original files retained; only the following original files changed:
  - `src/App.tsx`
  - `src/components/AdmissionsDeskView.tsx`
  - `src/components/AuditImportView.tsx`
  - `src/components/AuthModal.tsx`
  - `src/components/FeeDeskView.tsx`
  - `src/components/GovernanceView.tsx`
  - `src/components/LandingPage.tsx`
  - `src/components/OverviewView.tsx`
  - `src/components/ParentPortalView.tsx`
  - `src/components/TaskQueueView.tsx`
  - `src/index.css`

## Run
`npm ci` then `npm run dev`. Verify using `npm run lint`, `npm test`, `npm run build`, and `npm run test:browser`. Do not deploy live student data before required readiness checks.
