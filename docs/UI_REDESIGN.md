# EduYield — UI redesign

## Scope
This edition extends the previously hardened Seatly/EduYield source. The server, Firestore rules, database storage, business logic, seed data, lockfile and provider integrations are unchanged. It does not turn the manual pilot into a public-production service.

- New marketing homepage at `/` and `/welcome`; `/workspace` opens the demo workspace. Browser back/forward works for marketing/demo navigation. Product-specific links open the matching desk. Authenticated users still see the private workspace.
- Original wordmark and inline SVG brand, dark forest/green/lime marketing system, illustrated interactive product preview, bento feature cards, steps, pricing, FAQ, responsive menu and final CTA.
- Shared workspace styling across all six modules: sticky branded desktop sidebar, navigation indicators, sample/private status, hero overview, responsive KPI grid, updated chart colors and legends, compact tables, avatars and stage pills, form/dialog styling and mobile overflow behavior.
- Entrance/scroll-triggered effects, animated preview bars, floating cards, hover/focus feedback and dialog transitions. CSS respects reduced-motion settings; original third-party chart behavior remains unchanged.
- Focus handling for existing modal dialogs, Escape closure, Tab wrapping and return focus; accessible names for fee dialogs; native disclosure FAQ. This is not a formal accessibility certification.
- No additional package dependencies. Existing fonts have local system fallbacks. Optional contact uses `VITE_BUSINESS_EMAIL`; if unset, demo/how-it-works routes remain functional. Sign-in remains disabled without Firebase configuration.

## Verification
- Node 22 business logic: 15/15 tests passed (see `UI_REGRESSION_RESULTS.txt`).
- TypeScript 5.8.3 transpile-only syntax: 22 files, zero diagnostics (see `UI_SYNTAX_RESULTS.txt`). Not a dependency-aware type check.
- Offline Chromium layout inspection: source TSX converted into static HTML using a minimal renderer with stub icons, state and charts; Tailwind 4.1.10 from environment; no app dependencies installed. Landing and six module content views at 1440, 390 and 320 CSS px (21 combinations) had no document horizontal overflow after fixing an overview button group. Intentional table-local scrolling is allowed. Native FAQ disclosure opened at all three widths. Desktop app shell, React state changes, actual charts, backend and Firebase were not executed by this harness. `UI_LAYOUT_RESULTS.txt` captures the measurements.
- The landing preview images supplied separately show the offline-rendered layout; actual icons and fonts may differ. They are not screenshots of a live production build.
- npm registry DNS resolution was blocked. Full dependency install, `bun run lint`, `bun run build`, live React/Chrome E2E, provider and database security verification are still required. Existing launch gates in `LAUNCH_AUDIT.md` remain in force. No real student data should be entered before these gates pass.

## Run locally
```
bun install --frozen-lockfile
bun run test
bun run lint
bun run build
bun run dev
```
Open `http://localhost:3000/` for the landing page, or `/workspace` for the demo. For a full UI review, test keyboard navigation, every button, all forms and error states, mobile menu and modal focus behavior on your machine with actual dependencies installed. Configure Firebase only with a dedicated staging project first.
