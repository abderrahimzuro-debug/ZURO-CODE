# Phase 0 Isolated Proofs of Concept

This directory contains **isolated Phase 0 proof-of-concept experiments** (`EXP-01` through `EXP-08`) for **Zuro Code**, as defined in [`docs/ROADMAP.md`](../../docs/ROADMAP.md), tracked in [`docs/phase0/PHASE0_EXPERIMENT_MATRIX.md`](../../docs/phase0/PHASE0_EXPERIMENT_MATRIX.md), and accompanied by the step-by-step Windows runbook in [`docs/phase0/WINDOWS_VALIDATION_GUIDE.md`](../../docs/phase0/WINDOWS_VALIDATION_GUIDE.md).

> **Isolation boundary:** Nothing in `experiments/phase0/` is production application code. Phase 1 and Phase 1A remain unauthorized until Phase 0 Windows and live BYOK validations are reviewed and approved by the project owner.

## Dependency Audit & Justification

- **Runtime dependencies:** **None (`0`)**. All proofs of concept use Node.js `>=22.12` built-in modules (`node:sqlite`, `node:test`, `node:assert/strict`, `node:crypto`, `node:http`, `node:fs`, `node:path`, `node:child_process`, `node:perf_hooks`).
- **Dev-only dependencies (`devDependencies`):**
  1. `typescript@5.8.3` (`Apache-2.0`, Microsoft) — Required because Node 22 native type-stripping (`process.features.typescript === 'strip'`) erases types without checking them; `tsc --noEmit` with `strict: true` is required to verify the Phase 0 TypeScript contracts (`EXP-05`).
  2. `@types/node@22.15.3` (`MIT`, DefinitelyTyped) — Provides strict Node.js 22 standard-library type definitions for `tsc --noEmit`.
- Install with lifecycle scripts disabled:
  ```bash
  cd experiments/phase0
  npm install --ignore-scripts
  ```

## Reproducible Test Suites

| Command | Probes Covered | Requires API Keys? | Outcome in Arena Linux Container |
|---|---|---|---|
| `npm test` | `tsc --noEmit` + `EXP-01`..`EXP-08` portable/mock-HTTP suites | No | **`PASS`** (`32/32` — Linux-only; `EXP-06` uses local mock `node:http` server) |
| `npm run test:windows-offline` | `PROBE-01`, `PROBE-02`, `PROBE-03`, `PROBE-07`, `PROBE-08` | **No** | **`FAIL` / `BLOCKED`** (`0/5` on Linux; **`PENDING`** execution on Windows 10/11) |
| `npm run test:live-providers` | `PROBE-04`, `PROBE-05`, `PROBE-06` | **Yes (`PROBE-04`/`PROBE-05` ephemeral session env vars only)** | **`FAIL` / `BLOCKED`** (`0/3` in sandbox; **`PENDING`** execution on networked host) |
| `npm run test:host-probes` | All 8 probes (`PROBE-01`..`PROBE-08`) | Yes (for `PROBE-04`/`PROBE-05`) | **`FAIL` / `BLOCKED`** (`0/8` in Linux sandbox) |

For full Windows 10/11 instructions—including external Tauri 2 Rust compilation (`WIN-BUILD-01`), Windows WebView2 Monaco vs. CodeMirror benchmarking (`WIN-BENCH-01`), and safe ephemeral BYOK testing (`PROBE-04`..`PROBE-06`)—follow [`docs/phase0/WINDOWS_VALIDATION_GUIDE.md`](../../docs/phase0/WINDOWS_VALIDATION_GUIDE.md).
