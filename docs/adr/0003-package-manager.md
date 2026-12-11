# ADR 0003 — Canonical Package Manager & Lockfile Strategy (B8)

**Status:** Proposed — Awaiting Owner Decision & Clean Tooling Run (Rule 7 & B8)  
**Date:** 2026-12-11  
**Context:** `package.json` is currently named `"react-example"` (`0.0.0`), relies on `bun.lock` (`126,709` bytes, used by `.github/workflows/verify.yml` `bun install --frozen-lockfile`), and omits explicit direct dependency `react-is` required as a peer by `recharts@3.11.3` (causing plain `npm install` to warn unless `--legacy-peer-deps` is used). Local Windows development currently has `npm 11.11.0` (`bun` CLI is not installed locally), with `package-lock.json` (`264,540` bytes) kept gitignored.

---

## Options Evaluated

### Option 1 — Canonical `bun` (`bun.lock`) + Update CI Lockfile
- Rename package `"name": "eduyield"`, `"version": "0.1.0"`, add `"react-is": "19.3.1"` explicitly to `dependencies`.
- Regenerate `bun.lock` (`bun install`) and keep `.github/workflows/verify.yml` on `oven-sh/setup-bun` + `bun install --frozen-lockfile`.
- **Constraint:** Requires installing `bun` locally or updating `bun.lock` in CI/container, because `bun` is missing on this Windows workstation.

### Option 2 — Canonical `npm` (`package-lock.json`) + Update CI & Dockerfile
- Rename package `"name": "eduyield"`, `"version": "0.1.0"`, add `"react-is": "19.3.1"` explicitly to `dependencies`.
- Commit regenerated `package-lock.json`, remove `bun.lock`, and switch `.github/workflows/verify.yml` + `Dockerfile` to `npm ci`.
- **Advantage:** Runs natively on the verified local toolchain (`Node v24.14.1` + `npm 11.11.0`) and `node:22-alpine` without requiring `bun` setup.

---

## Related Package Decision (B9)
- Evaluating `.xlsx` import support requires pinning either `exceljs` or SheetJS after checking current `npm audit` advisories per Rule 7.
