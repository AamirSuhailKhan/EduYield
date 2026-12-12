# EduYield Focus — frontend redesign

## Design direction
A warm, editorial public site and a restrained operational workspace: deep teal navigation, neutral surfaces, clear green action states and semantic warning/error colours. The intent is a professional institutional tool rather than a decorative dashboard. All eight workspace modules and the public landing experience share the new visual system. The new CSS is loaded after the existing CSS so the original utilities and component functionality remain available.

## What changed
- Public site: new headline and editorial hero, updated interactive product preview styling, sticky navigation, clear outcome strip, product/pricing/FAQ treatments, and responsive public dialogs. Existing pilot forms, estimator, pricing and sample labels remain.
- Workspace: grouped daily operations/tools/administration navigation, keyboard-accessible page finder (Ctrl/Cmd+K), current-page indicator, clearer demo/private status, mobile role selector and skip link. Page finder uses the existing role-filtered navigation list and does not search personal records.
- Overview: accessible DOM-based data bars using existing computed lead and ageing values, no chart measurement dependency, quick task access, section focus selector (all sections by default).
- Admissions: clearer title context, table/kanban preserved, live result count and filter reset.
- Fee desk: stronger ageing cards, pressed states, live result count and filter reset.
- Task queue: selected-state indicator and mobile scroll to the selected task workbench; handover and logging retained.
- Playbooks & AI: focus controls for AI assistance, message safety, workflow rules, templates and reminder schedule; all sections can be restored. Underlying components stay mounted so input state is retained.
- Import & Audit: three-step guidance above existing import and compliance workflow; no import validation changes.
- Parent portal: readable fee balance cards and clearer guardian context.
- Governance: focused system status, institute/access, permissions, account security and outreach safety; all sections available. Backend permission enforcement is unchanged.
- Authentication: branded sign-in, legible explanatory text, responsive overlays; unchanged authentication and MFA actions.
- Motion: short entry transitions, data-bar reveals, scroll-in effects, hover/press feedback, reduced-motion handling. No perpetual decorative floating on the redesigned hero.

## Verification in this environment
- All 194 original files retained. Backend, database migrations, Firebase rules, integration contracts, deployment configuration and dependency lockfile are byte-identical to the supplied archive. Frontend and test scripts were changed deliberately.
- TypeScript 5.8.3 transpile-only syntax check: 72 source/config files, zero diagnostics. The existing syntax script was corrected to skip declaration files in transpile-only mode.
- CSS: all four CSS files parsed by PostCSS. Browser test script passes Node syntax check.
- Selected existing dependency-independent regression suites: 34 tests passed (revenue, engines, pilot safety, RBAC, workflow, communications and auth configuration).
- Added browser regression coverage for the quick page finder and focus controls; updated hero marker and visible navigation selection.
- Full dependency install was attempted offline and online. Offline cache lacked project packages; online registry lookup failed with EAI_AGAIN. Consequently the full TypeScript typecheck, production build, integrated browser tests, screenshots and live Firebase/provider workflows were NOT verified. Do not treat this archive as a certified production release. Existing historical test reports in the project refer to earlier versions.

## Run on your machine
Use a Node version compatible with the existing locked dependencies (Node 22.16+ recommended; check npm engine requirements), then from the extracted project directory:

```sh
npm ci
npm run dev
```

Open the localhost URL printed by the server (normally port 3000). Use Explore demo with synthetic records. For verification run:

```sh
npm run lint
npm test
npm run build
npm run test:browser
```

The original Firebase, database and other provider settings still apply; see `.env.example` and the existing deployment documentation. Never enter real student or guardian records in demo mode. Review the full browser suite on desktop/tablet/mobile before deploying. No new package was added.
