# ZURO CODE — Phase 1A Locally Runnable MVP Guide & Phase 1B Deferred Track

**Milestone:** Phase 1A — Locally Runnable AI Coding Agent Development Application  
**Last updated:** 2026-12-06  
**Status:** Locally runnable development MVP implemented and verified on Node.js `>= 22.5`; **not** a finished packaged Windows desktop release (`ARCH-001`..`ARCH-006` remain `Proposed` pending Phase 1B Windows validation).

---

## 1. Architecture & Runtime Boundary

Phase 1A implements the layered architecture required by the Arabic engineering blueprint while keeping the host boundary replaceable for Phase 1B:

```text
apps/desktop/src (React 19 + Strict TS UI)
        │
        ▼  ZuroHostRuntimePort (`@zuro-code/core`, relative `/api/*` in Phase 1A)
apps/desktop/server (Local Node.js Development Host)
        │
        ▼
packages/application-services (`ZuroRuntimeService`)
  ├── WorkspaceBoundaryGuard (`realpath`/`lstat` confinement, symlink/ADS/reserved-name blocks)
  ├── EphemeralProcessMemoryVault & SecretRedactor (process-RAM BYOK keys, 4-sink scrubbing)
  ├── SqliteStateStore (`node:sqlite` STRICT + WAL, empty first-run, zero secret columns)
  ├── WorkspaceToolsService (`list_files`, `read_file`, `search_files`, `create_file`, `write_file`, `edit_file`, `delete_file`)
  ├── GuardedCommandRunner (`run_command` with per-command explicit approval & scrubbed child env)
  └── ProviderRuntimeAdapters (`GeminiRestAdapter`, `GroqRestAdapter` — real HTTPS + structured tool calls)
```

* **UI never calls cloud APIs directly:** Browser components communicate exclusively with `ZuroHostRuntimePort` (`HttpHostRuntimeClient` using relative `/api/*` paths).
* **Host portability for Phase 1B:** Because `ZuroHostRuntimePort` is defined in `@zuro-code/core`, a Tauri 2 Rust IPC host can replace or wrap the HTTP development bridge in Phase 1B without rewriting the React UI or agent contracts.

---

## 2. Installation, Development & Production Startup Commands

### Prerequisites
* **Node.js `>= 22.5.0`** (verified on `v22.22.3`, utilizing built-in `node:sqlite` and native TypeScript execution)
* **npm `>= 10`**

### Install Dependencies
```bash
npm install --ignore-scripts
```

### Start Interactive Development Workstation (Vite + Local Host Runtime)
```bash
npm run dev
```
* Binds to `http://0.0.0.0:5173` (accessible locally at `http://localhost:5173`).

### Build & Start Standalone Local Production Server
```bash
npm run build
npm start
```
* Compiles static UI assets into `apps/desktop/dist/` and launches `apps/desktop/server/main.ts` on `http://0.0.0.0:4173` (configurable via `PORT`, `HOST`, and `ZURO_DATA_DIR`).

### Run Strict Typechecks & Automated Test Suites
```bash
npm run typecheck
npm test
npm run test:phase0
```

---

## 3. Security, BYOK & Autonomy Guarantees in Phase 1A

1. **Genuinely Empty First-Run State:**
   * Fresh startup initializes `.local-data/zuro-phase1a.sqlite` with **0 projects, 0 sample files, 0 saved conversations, 0 fake tasks, and 0 configured providers**.
   * Conversations are persisted to SQLite **only** when the user starts an actual task.
2. **Session-Memory-Only BYOK Credentials:**
   * Entered Gemini and Groq API keys reside **only in backend Node.js process RAM** (`EphemeralProcessMemoryVault`) for the active session and vanish when the server exits.
   * Entering/staging a key **never** marks a provider `CONNECTED`; status transitions to `VALIDATING` during a real HTTPS call, `CONNECTED` only after HTTP `200`, `ERROR` on HTTP `4xx`/`5xx` failures, and `UNAVAILABLE` if the endpoint cannot be reached.
   * Keys are never stored in SQLite, `localStorage`, project files, child-command environments, prompts, or logs.
3. **Autonomy & Changes Review:**
   * **Read-only workspace tools** (`list_files`, `read_file`, `search_files`): run automatically strictly inside the canonical workspace root.
   * **File modifications** (`create_file`, `write_file`, `edit_file`): require individual user approval with a unified diff preview by default (`ask_always`), or can be explicitly enabled per task (`allow_for_task`).
   * **File deletion (`delete_file`) & Commands (`run_command`)**: **always** require explicit individual user approval (`ask_always`). Approval prompts are user-consent gates, **not** OS-level kernel sandboxing.

---

## 4. End-to-End Acceptance Walkthrough (16 Steps)

1. Launch `npm run dev` (or `npm run build && npm start`) and open the UI.
2. Confirm `0` workspaces, `0` open files, `0` saved conversations, and `NOT_CONFIGURED` provider badges.
3. Click **Create Project**, choose a real parent directory, enter a new folder name, and confirm.
4. Verify the Explorer displays `Directory is empty (0 files on disk)`.
5. Open **AI Providers**, paste a real Gemini or Groq API key, click **Stage Key in Memory** (confirming status remains `NOT_CONFIGURED`), and check the provider privacy acknowledgment box.
6. Click **Validate Live Connection**.
7. Confirm the badge changes to `VALIDATING` and then `CONNECTED` only after the live HTTPS response succeeds.
8. Enter a coding task in **Agent Workspace** and click **Run Agent Task**.
9. Inspect the live **Task Execution Timeline** and structured tool calls (`create_file` / `edit_file`).
10. Click **Inspect Diff** on the pending approval card to review the proposed `+` / `-` unified diff, then click **Approve & Execute**.
11. Allow the agent to create the requested project files.
12. Confirm on disk (`ls` / Explorer) that the created files genuinely exist.
13. Click a created file in **Explorer** to open and inspect it in the central **Code Editor**.
14. Ask the agent to modify an existing file (or approve the next `edit_file` step).
15. Review the resulting unified diff and timeline execution summary.
16. Stop and restart the application: confirm session API keys cleared (`NOT_CONFIGURED`) and zero fabricated projects or conversations exist.

---

## 5. Phase 1B: Deferred Windows & Release Hardening Track

The following items are explicitly deferred to **Phase 1B** and must pass before ZURO CODE can be described as a production-ready packaged Windows desktop application (see [`docs/phase0/WINDOWS_VALIDATION_GUIDE.md`](phase0/WINDOWS_VALIDATION_GUIDE.md)):

1. **Native Tauri 2 Windows Build & WebView2 Integration** (`PROBE-01`, `WIN-BUILD-01` $\rightarrow$ `ARCH-001`).
2. **Windows NTFS Junctions & Reparse-Point Confinement** (`PROBE-02` $\rightarrow$ `SEC-001`).
3. **Windows Credential Manager (`Win32 CredMan` / DPAPI) Integration & Verification** (`PROBE-03` $\rightarrow$ `SEC-001`, `REPO-004`).
4. **SQLite Windows NTFS Mandatory File-Locking & Defender Restore Behavior** (`PROBE-07` $\rightarrow$ `ARCH-002`, `DATA-001`).
5. **Git for Windows `core.autocrlf`, `core.longpaths`, and `.git/index.lock` Contention** (`PROBE-08` $\rightarrow$ `GIT-001`).
6. **Native Windows WebView2 Editor Performance & RAM Benchmark (`Monaco` vs. `CodeMirror 6`)** (`WIN-BENCH-01` $\rightarrow$ `ARCH-006`).
7. **Deeper OS-Level Process Isolation & Command Execution Hardening** on Windows 10/11.
8. **Full Windows Installer Packaging, Code Signing & Release Validation**.
