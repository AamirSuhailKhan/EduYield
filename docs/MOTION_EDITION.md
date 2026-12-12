# EduYield Motion Edition

## Reference and scope
Creative reference: https://loopsii.com/ and the developer's case study https://tympanus.net/codrops/2026/11/28/loopsii/. This is an original EduYield adaptation, not a pixel-identical clone. No Loopsii assets, fonts, copy, or source code were incorporated.

The marketing page now has a kinetic type hero, CSS sliding geometric tiles, orbit animation, scroll-linked transforms, a three-workflow local interactive demonstration with independent progress, a connected operations diagram, stacking feature panels, paper-inspired pilot plans and a new closing section. The motion control stops ambient animations and scroll transforms; the OS reduced-motion preference disables motion. Pricing, calculator, contact form, legal dialogs, sign-in and full demo callbacks remain from the baseline. Existing workspace receives a visual treatment, not a new workflow rewrite.

The implementation uses React, CSS animations, IntersectionObserver and requestAnimationFrame; it does not implement the reference's GPU fluid simulation, physics clock, shader-driven paper curl, exact scroll pinning or animated loading sequence. No new dependencies were added.

## Verification
- All 209 baseline files retained; four baseline source files changed, with this note and a new stylesheet added.
- 75 TypeScript/TSX files passed transpile-only syntax diagnostics; new CSS parsed with PostCSS.
- Selected Node tests: 31 passed, one suite failed to load (see verification log below). No backend changes.
- Chromium rendered source-derived static marketing previews at 1440, 390 and 320 px. Document widths matched viewport widths. The preview uses substitute icons and a minimal base CSS reset, not the actual React runtime; it cannot verify React interactions or motion fidelity.
- npm registry DNS lookup failed (EAI_AGAIN); full production build, dependency-based type checking, integration tests and live React browser testing remain unverified.

Run locally: `npm ci`, `npm run dev`. Then `npm run lint`, `npm test`, `npm run build` and `npm run test:browser`. Manually check the motion pause control, OS reduced-motion, each of the three tour sequences, independent sample progress and reset, demo routing, mobile menu, pricing, ROI calculator, legal dialogs and contact submission.
