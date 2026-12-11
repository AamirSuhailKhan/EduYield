# ADR 0003 — Canonical Package Manager & Lockfile Strategy (B8)

**Status:** Accepted (`npm` + `package-lock.json`) — Approved by Owner (`A3`)  
**Date:** 2026-12-11  
**Context:** `package.json` was previously named `"react-example"` (`0.0.0`), relied on `bun.lock`, and omitted explicit direct dependency `react-is` required as a peer by `recharts@3.11.3`. Local Windows hosts `Node v24.14.1` and `npm 11.11.0` without `bun` installed.

---

## Decision
Standardize on **`npm` + `package-lock.json`** across local development, CI (`.github/workflows/verify.yml`), and Docker (`Dockerfile`), remove `bun.lock`, rename `package.json` to `"eduyield"` (`0.1.0`), and pin explicit dependency `"react-is": "19.3.1"`.

### Explicit Dependency Record (Rule 7)
- **Package:** `react-is` (`19.3.1`)
- **Reason Needed:** Direct runtime peer dependency of `recharts@3.11.3` (previously resolved only implicitly via `bun.lock`).
- **License:** `MIT`
- **Known Advisories:** `0` (`npm audit --omit=dev` verified clean).

### Peer Dependency Note
Installing cleanly uses `npm ci --legacy-peer-deps` because `@firebase/eslint-plugin-security-rules@0.0.2` and `vite@8.4.2` declare legacy `typescript <6.1` / optional `esbuild ^0.27` peer ranges while the workspace uses `typescript@7.0.2` and `esbuild@0.25.x`.

## Related Package Decision (B9)
Adding an `.xlsx` workbook parser (`exceljs` vs. SheetJS) remains pending dependency approval (User Skipped `A4`).
