# Phase 0 Proof-of-Concept Execution Matrix & Evidence Report

**Last updated:** 2026-12-06  
**Current Phase 0 Overall Status:** **`BLOCKED`** in Arena Linux container / **`PENDING`** Windows 10/11 & live BYOK validation (Phase 0 is **NOT** complete; Phase 1 remains unauthorized).  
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

| ID | Requirement | What Must Be Tested | Isolated PoC Files | Linux Portable / Mock Sub-Tests | Unmocked Host / Live Probes Executed on Linux | Windows / Live-Account Validation | Overall Experiment Status | Architectural Decision State |
|---|---|---|---|---|---|---|---|---|
| **EXP-01** | Windows desktop shell & Tauri 2 feasibility | Native Windows Tauri 2 + Rust compile & launch, WebView2 runtime, least-privilege capability manifest, standard OS window frame, Dark/Light/System theme, and English `LTR` / Arabic `RTL` logical CSS. | `exp01-desktop-shell/*`, `windows-offline-probes.test.ts` (`WIN-OFFLINE-01`) | **`PASS`** (`6/6` Linux-only policy, theme & RTL/LTR logical-CSS unit tests) | **`FAIL`** (`WIN-OFFLINE-01`: OS is `linux`; `rustc`, `cargo`, and WebView2 missing) | **`PENDING`** (`WIN-01` in `WINDOWS_VALIDATION_GUIDE.md`) | **`BLOCKED`** | `ARCH-001` remains **Proposed** |
| **EXP-02** | Workspace-root enforcement, path traversal & symlink handling | Canonical workspace confinement; blocking `../`, sibling-prefix collisions, null bytes, NTFS ADS `:`, Windows reserved names (`CON`/`NUL`), `path.win32` UNC/cross-drive escapes, POSIX symlinks, and native Windows NTFS junctions (`mklink /J`). | `exp02-workspace-boundaries/*`, `windows-offline-probes.test.ts` (`WIN-OFFLINE-02`) | **`PASS`** (`5/5` Linux POSIX symlink & `path.win32` lexical vector tests) | **`FAIL`** (`WIN-OFFLINE-02`: OS is `linux`; cannot create NTFS `mklink /J` junction) | **`PENDING`** (`WIN-02` in `WINDOWS_VALIDATION_GUIDE.md`) | **`BLOCKED`** | Portable guard recorded (`SEC-001`); Windows NTFS check **`PENDING`** |
| **EXP-03** | Secret storage & 4-sink leak prevention | Windows Credential Manager OS vault storage behind opaque `vault://` handles; zero secret leaks into (1) logs, (2) SQLite binary bytes, (3) staged Git diffs/files, and (4) crash reports. | `exp03-secret-protection/*`, `windows-offline-probes.test.ts` (`WIN-OFFLINE-03`) | **`PASS`** (`4/4` Linux 4-sink redaction, SQLite byte-scan, Git guard & crash tests using ephemeral in-memory vault) | **`FAIL`** (`WIN-OFFLINE-03`: OS is `linux`; `cmdkey.exe` / Win32 CredMan unavailable) | **`PENDING`** (`WIN-03` in `WINDOWS_VALIDATION_GUIDE.md`) | **`BLOCKED`** | 4-sink guard recorded (`SEC-001`); Windows Credential Manager **`PENDING`** |
| **EXP-04** | SQLite persistence, migrations & backup/restore | `WAL` mode, `STRICT` tables, `FOREIGN KEYS = ON`, SHA-256 checksummed atomic migrations + rollback, `VACUUM INTO` hot backup, corrupt-backup rejection, and Windows NTFS mandatory file-lock safety under `%LOCALAPPDATA%`. | `exp04-sqlite-persistence/*`, `windows-offline-probes.test.ts` (`WIN-OFFLINE-04`) | **`PASS`** (`3/3` Linux `node:sqlite` persistence, rollback & backup/restore tests) | **`FAIL`** (`WIN-OFFLINE-04`: OS is `linux`; `%LOCALAPPDATA%` NTFS + Defender locking unavailable) | **`PENDING`** (`WIN-04` in `WINDOWS_VALIDATION_GUIDE.md`) | **`BLOCKED`** | `ARCH-002` remains **Proposed** (`DATA-001` portable SQL contract only) |
| **EXP-05** | Provider-neutral request, response, error & usage contracts | Vendor-free TypeScript contracts for completion requests, unified reasoning capability mapping (`Auto \| Fast \| Medium \| High \| Extra High`), non-fabricated token usage, Local-Only & privacy consent gate, and 401/429/quota fallback rules. | `exp05-provider-contracts/*` | **`PASS`** (`tsc --noEmit --strict` + `4/4` contract unit tests on Linux) | N/A (pure TypeScript contract specification) | N/A (portable contract layer; live validation is in `EXP-06`) | **`PASS`** | Contract recorded (`PROV-001`); `ARCH-004` remains **Proposed** |
| **EXP-06** | Two real provider adapters (Gemini & Groq): quota, privacy & failure | Real `GeminiRestAdapter` (`x-goog-api-key`) & `GroqRestAdapter` (`Authorization: Bearer`) wire parsing, rate-limit headers, 401 echoed-key redaction, privacy-gate blocking, 429 fallback handoff, **and real BYOK cloud API calls**. | `exp06-provider-adapters/*`, `live-provider-probes.test.ts` (`LIVE-API-01..03`) | **`PASS`** (`4/4` **mock local `node:http` loopback tests on Linux only — NOT real cloud API calls**) | **`FAIL`** (`LIVE-API-01..03`: outbound HTTPS blocked by sandbox firewall + `GEMINI_API_KEY`/`GROQ_API_KEY` unset) | **`PENDING`** (`WIN-07` in `WINDOWS_VALIDATION_GUIDE.md`) | **`BLOCKED`** | `ARCH-004` remains **Proposed** |
| **EXP-07** | Git branch, diff, commit & rollback workflows | Safe `git` subprocess execution (`shell: false`, `GIT_TERMINAL_PROMPT=0`), flag-injection defense, dirty-tree guard, unified diff, scoped commit, `git revert` byte-exact rollback, and Git for Windows `CRLF`/`longpaths` behavior. | `exp07-git-workflows/*`, `windows-offline-probes.test.ts` (`WIN-OFFLINE-05`) | **`PASS`** (`2/2` Linux `git 2.39.5` workflow & SHA-256 rollback tests) | **`FAIL`** (`WIN-OFFLINE-05`: OS is `linux`; Git for Windows `CRLF` & `>260`-char NTFS check unavailable) | **`PENDING`** (`WIN-05` in `WINDOWS_VALIDATION_GUIDE.md`) | **`BLOCKED`** | Safe CLI contract recorded (`GIT-001`); Git for Windows **`PENDING`** |
| **EXP-08** | Windows editor startup, memory & responsiveness (`Monaco` vs `CodeMirror 6`) | Compare `monaco-editor@0.58.0` vs CodeMirror 6 inside **Windows WebView2** on cold mount (`ms`), 10k/50k-line load (`ms`), p95 frame time (`ms`), 5-tab RAM delta (`MB`), Arabic `RTL` inline comments, and diff view. | `exp08-editor-comparison/*`, `windows-offline-probes.test.ts` (`WIN-OFFLINE-01`) | **`PASS`** (`4/4` Linux package-footprint audit, corpus generator & evaluator unit tests only) | **`FAIL`** (`WIN-OFFLINE-01`: no Windows WebView2 runtime on Linux) | **`PENDING`** (`WIN-06` in `WINDOWS_VALIDATION_GUIDE.md`) | **`BLOCKED`** | `ARCH-006` editor choice remains **Proposed** |

---

## 2. Explicit Disclosure of Linux-Only & Mocked Tests

1. **Linux-only execution:** Every passing test in `npm --prefix experiments/phase0 test` (`32/32 PASS`) ran on `Linux x86_64` (`Node v22.22.3`, `git 2.39.5`). None of these runs establish Windows OS, NTFS, Win32 API, Rust/Tauri, or WebView2 compatibility.
2. **Mocked HTTP provider tests (`EXP-06`):** `exp06-provider-adapters/exp06-provider-adapters.test.ts` tested `GeminiRestAdapter` and `GroqRestAdapter` against a **local `127.0.0.1` mock `node:http` server** simulating HTTP `200`, `401`, `429`, and `503` payloads. **Zero real Gemini or Groq cloud API calls succeeded** (`LIVE-API-01..03` executed without mocks and returned **`FAIL`** because the Arena sandbox blocks external AI API hosts and holds no user BYOK keys).
3. **Why Phase 0 cannot yet be marked complete:** Seven of the eight Phase 0 experiments (`EXP-01`, `EXP-02`, `EXP-03`, `EXP-04`, `EXP-06`, `EXP-07`, `EXP-08`) require real Windows 10/11 OS/NTFS/CredMan/WebView2 execution and/or real BYOK cloud API calls (`WIN-01` through `WIN-07` in [`WINDOWS_VALIDATION_GUIDE.md`](WINDOWS_VALIDATION_GUIDE.md)) before `ARCH-001`, `ARCH-002`, `ARCH-004`, and `ARCH-006` can be evaluated for acceptance.

---

## 3. Exact Commands Run & Recorded Test Results (2026-12-06)

1. **`npm --prefix experiments/phase0 test`** (`tsc --project tsconfig.json --noEmit` + `test:portable`):
   - **Status:** **`PASS`** (Exit code `0`, `8` suites, `32` tests: `32 pass, 0 fail`, `1003.4 ms` — Linux portable & mock HTTP wire tests only).
   - *(Historical note: Initial run during development caught `2` `FAIL` assertions in `EXP-04` caused by `node:sqlite` returning `[Object: null prototype]` rows; fixed by normalizing returned rows to plain objects in `SqliteSessionStore.listMessages()`.)*
2. **`npm --prefix experiments/phase0 run test:windows-offline`** (Unmocked offline Windows probes, no API keys required):
   - **Status:** **`FAIL`** on Linux / **`BLOCKED`** by Linux container (Exit code `1`, `5` probes: `0 pass, 5 fail` — `WIN-OFFLINE-01` through `WIN-OFFLINE-05`).
3. **`npm --prefix experiments/phase0 run test:live-providers`** (Unmocked live Gemini & Groq probes):
   - **Status:** **`FAIL`** in sandbox / **`BLOCKED`** by sandbox firewall & missing ephemeral BYOK keys (Exit code `1`, `3` probes: `0 pass, 3 fail` — `LIVE-API-01` through `LIVE-API-03`).
