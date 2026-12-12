# EduYield Next — workflow redesign (December 2026)
Base: EduYield-Atlas-Redesign.zip. No new npm dependencies. This is a source implementation, not a production certification.

## Changes
- Today is a new data-backed operations inbox, with overdue/priority ordering, desk filtering and direct opening of the chosen task. Reports now has its own navigation destination; existing analytics remain intact.
- Admissions starts in a record workbench, with enquiry context and stage-specific actions. Existing table, Kanban, duplicate review and bulk assignment remain available.
- Fees starts in a selected-account workbench, using existing payment, promise, reconciliation, refund, hold and concession handlers. Full ledger remains available.
- Task list is actually sorted by overdue status, priority and due date; guidance is collapsed by default.
- Import now separates mapping and review using the existing audit result; going back clears the previous audit. Existing validation and confirmation logic remains.
- Family portal has a primary balance and separate receipt/support views. Existing preferences and requests remain.
- Message library uses search, record selection, draft preview and the existing copy and policy views.
- Landing hero and workflow content are replaced with a three-scenario, interactive fictional walkthrough. Real demo, pilot enquiry, calculator, pricing and legal pages are retained; no new claims about live integrations or revenue performance.
- Shared visual system uses warm paper, ink and restrained clay action accent, responsive record layouts, visible focus, and reduced motion. Settings and auth receive smaller content/design changes, not a full rearchitecture.

## References
- Linear triage and inbox: https://linear.app/docs/triage ; https://linear.app/docs/inbox
- Attio record pages and views: https://attio.com/help/reference/managing-your-data/records/create-and-view-records
- Stripe dashboard search: https://docs.stripe.com/dashboard/search
- Framer product storytelling: https://www.framer.com/blog/tech-website-design-examples/
These inform interaction patterns, not copied artwork or a guarantee of design quality. 2027 is a design target, not a claim about future design research.

## Verification
Global TypeScript 5.8.3 transpile-only inspection (75 files), zero syntax diagnostics. New CSS parsed with PostCSS. Existing npm test: 52 passed, 10 failed to load because Express or PGlite dependencies are absent. Registry DNS failed; no full typecheck, Vite production build, live React screenshots or end-to-end verification. The backend, data, utilities, and deployment files were not changed relative to Atlas. No new integrations enabled.

Local acceptance: npm ci; npm run lint; npm test; npm run build; npm run test:browser. In demo, test each sample walkthrough, task direct opening, admission progression, fee account actions, switching views, import review/back/confirm, family requests, template search/copy, role restrictions and responsive layouts. Do not use real student data in demo.
