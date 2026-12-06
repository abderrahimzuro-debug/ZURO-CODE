# Phase 0 Proof-of-Concept Execution Matrix & Evidence Report

**Last updated:** 2026-12-06  
**Current Phase 0 Overall Status:** **`BLOCKED`** in Arena Linux container / **`PENDING`** Windows 10/11 & live BYOK validation (Phase 0 is **NOT** complete; Phase 1 and Phase 1A remain unauthorized).  
**Execution environment for recorded runs:** Arena Linux container (`Linux x86_64`, `Node.js v22.22.3`, `npm 10.9.8`, `TypeScript 5.8.3`, `git 2.39.5`; no Windows OS, no `rustc`/`cargo`, no WebView2, no Windows Credential Manager, no BYOK keys, and outbound HTTPS restricted to GitHub/package registries).  
**Isolated experiment code:** [`experiments/phase0/`](../../experiments/phase0/)  
**Windows execution runbook:** [`docs/phase0/WINDOWS_VALIDATION_GUIDE.md`](WINDOWS_VALIDATION_GUIDE.md)

---

## Status Definitions (Strict Governance Vocabulary)

Only these four statuses are used throughout this document:
- **`PASS`**: Tested successfully with recorded evidence.
- **`FAIL`**: Executed and failed.
- **`PENDING`**: Not yet executed.
- **`BLOCKED`**: Cannot be executed in the current environment because a required OS, runtime, network path, or credential prerequisite is unavailable.

---

## 1. Phase 0 Master Execution Matrix

| ID | Requirement | Decisions Validated | Isolated PoC & Probe Files | Linux Portable / Mock Sub-Tests | Unmocked Probes Executed in Linux Sandbox | Windows 10/11 / Live BYOK Validation | Overall Experiment Status | Architectural Decision State |
|---|---|---|---|---|---|---|---|---|
| **EXP-01** | Windows desktop shell & Tauri 2 feasibility | `ARCH-001`, `UI-001` | `exp01-desktop-shell/*`, `PROBE-01`, `WIN-BUILD-01` | **`PASS`** (`6/6` Linux-only policy, theme & RTL/LTR logical-CSS unit tests) | **`FAIL`** (`PROBE-01`: OS is `linux`; `rustc`, `cargo`, and WebView2 missing) | **`PENDING`** (`PROBE-01` & `WIN-BUILD-01` in `WINDOWS_VALIDATION_GUIDE.md`) | **`BLOCKED`** | `ARCH-001` remains **Proposed** |
| **EXP-02** | Workspace-root enforcement, path traversal & symlink handling | `SEC-001` | `exp02-workspace-boundaries/*`, `PROBE-02` | **`PASS`** (`5/5` Linux POSIX symlink & `path.win32` lexical vector tests) | **`FAIL`** (`PROBE-02`: OS is `linux`; cannot create NTFS `mklink /J` junction) | **`PENDING`** (`PROBE-02` in `WINDOWS_VALIDATION_GUIDE.md`) | **`BLOCKED`** | Portable guard recorded (`SEC-001`); Windows NTFS check **`PENDING`** |
| **EXP-03** | Secret storage & 4-sink leak prevention | `SEC-001`, `REPO-004` | `exp03-secret-protection/*`, `PROBE-03` | **`PASS`** (`4/4` Linux 4-sink redaction, SQLite byte-scan, Git guard & crash tests using ephemeral in-memory vault) | **`FAIL`** (`PROBE-03`: OS is `linux`; `cmdkey.exe` / Win32 CredMan unavailable) | **`PENDING`** (`PROBE-03` in `WINDOWS_VALIDATION_GUIDE.md`) | **`BLOCKED`** | 4-sink guard recorded (`SEC-001`); Windows Credential Manager **`PENDING`** |
| **EXP-04** | SQLite persistence, migrations & backup/restore | `ARCH-002`, `DATA-001` | `exp04-sqlite-persistence/*`, `PROBE-07` | **`PASS`** (`3/3` Linux `node:sqlite` persistence, rollback & backup/restore tests) | **`FAIL`** (`PROBE-07`: OS is `linux`; `%LOCALAPPDATA%` NTFS + Defender locking unavailable) | **`PENDING`** (`PROBE-07` in `WINDOWS_VALIDATION_GUIDE.md`) | **`BLOCKED`** | `ARCH-002` remains **Proposed** (`DATA-001` portable SQL contract only) |
| **EXP-05** | Provider-neutral request, response, error & usage contracts | `PROV-001`, `ARCH-004` (contract layer) | `exp05-provider-contracts/*` | **`PASS`** (`tsc --noEmit --strict` + `4/4` contract unit tests on Linux) | N/A (pure TypeScript contract specification) | N/A (portable contract layer; live API validation is in `EXP-06`) | **`PASS`** | Contract recorded (`PROV-001`); `ARCH-004` remains **Proposed** |
| **EXP-06** | Two real provider adapters (Gemini & Groq): quota, privacy & failure | `ARCH-004`, `PROV-001` | `exp06-provider-adapters/*`, `PROBE-04`, `PROBE-05`, `PROBE-06` | **`PASS`** (`4/4` **mock local `127.0.0.1` `node:http` tests on Linux only — NOT real cloud API calls**) | **`FAIL`** (`PROBE-04`, `PROBE-05`, `PROBE-06`: outbound HTTPS blocked by sandbox firewall + `GEMINI_API_KEY`/`GROQ_API_KEY` unset) | **`PENDING`** (`PROBE-06`, `PROBE-04`, `PROBE-05` in `WINDOWS_VALIDATION_GUIDE.md`) | **`BLOCKED`** | `ARCH-004` remains **Proposed** |
| **EXP-07** | Git branch, diff, commit & rollback workflows | `GIT-001` | `exp07-git-workflows/*`, `PROBE-08` | **`PASS`** (`2/2` Linux `git 2.39.5` workflow & SHA-256 rollback tests) | **`FAIL`** (`PROBE-08`: OS is `linux`; Git for Windows `CRLF` & `>260`-char NTFS check unavailable) | **`PENDING`** (`PROBE-08` in `WINDOWS_VALIDATION_GUIDE.md`) | **`BLOCKED`** | Safe CLI contract recorded (`GIT-001`); Git for Windows **`PENDING`** |
| **EXP-08** | Windows editor startup, memory & responsiveness (`Monaco` vs `CodeMirror 6`) | `ARCH-006`, `UI-001` | `exp08-editor-comparison/*`, `PROBE-01`, `WIN-BENCH-01` | **`PASS`** (`4/4` Linux package-footprint audit, corpus generator & evaluator unit tests only) | **`FAIL`** (`PROBE-01`: no Windows WebView2 runtime on Linux) | **`PENDING`** (`WIN-BENCH-01` in `WINDOWS_VALIDATION_GUIDE.md`) | **`BLOCKED`** | `ARCH-006` editor choice remains **Proposed** |

---

## 2. Explicit Disclosure of Linux-Only & Mocked Tests

1. **Linux-only execution:** Every passing test in `npm --prefix experiments/phase0 test` (`32/32 PASS`) ran exclusively on `Linux x86_64` (`Node v22.22.3`, `git 2.39.5`). None of these runs claim Windows OS, Win32 API, NTFS, Rust/Tauri, or WebView2 compatibility.
2. **Mocked HTTP provider tests (`EXP-06`):** `exp06-provider-adapters/exp06-provider-adapters.test.ts` tested `GeminiRestAdapter` and `GroqRestAdapter` against a **local `127.0.0.1` mock `node:http` server** simulating HTTP `200`, `401`, `429`, and `503` payloads. **Zero real Gemini or Groq cloud API calls succeeded** (`PROBE-04`, `PROBE-05`, and `PROBE-06` executed without mocks and returned **`FAIL`** because the Arena sandbox blocks external AI API hosts and holds no user BYOK keys).
3. **Why Phase 0 cannot yet be marked complete:** Seven of the eight Phase 0 experiments (`EXP-01`, `EXP-02`, `EXP-03`, `EXP-04`, `EXP-06`, `EXP-07`, `EXP-08`) are **`BLOCKED`** in the Linux container and **`PENDING`** Windows 10/11 OS/NTFS/CredMan/WebView2 and live BYOK verification (`PROBE-01` through `PROBE-08`, `WIN-BUILD-01`, and `WIN-BENCH-01` in [`WINDOWS_VALIDATION_GUIDE.md`](WINDOWS_VALIDATION_GUIDE.md)).

---

## 3. Exact Commands Run & Recorded Test Results (2026-12-06)

1. **`npm --prefix experiments/phase0 test`** (`tsc --project tsconfig.json --noEmit` + `test:portable`):
   - **Status:** **`PASS`** (Exit code `0`, `8` suites, `32` tests: `32 pass, 0 fail` — Linux portable & mock HTTP wire tests only).
2. **`npm --prefix experiments/phase0 run test:windows-offline`** (`PROBE-01`, `PROBE-02`, `PROBE-03`, `PROBE-07`, `PROBE-08` — no API keys required):
   - **Status:** **`FAIL`** on Linux / **`BLOCKED`** by Linux container (Exit code `1`, `5` probes: `0 pass, 5 fail`).
3. **`npm --prefix experiments/phase0 run test:live-providers`** (`PROBE-04`, `PROBE-05`, `PROBE-06` — unmocked live cloud probes):
   - **Status:** **`FAIL`** in sandbox / **`BLOCKED`** by sandbox firewall & missing ephemeral BYOK keys (Exit code `1`, `3` probes: `0 pass, 3 fail`).
