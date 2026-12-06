# Zuro Code — Phase 0 Windows Validation Guide (`PROBE-01` through `PROBE-08`)

**Purpose:** Provide a reproducible Windows 10/11 validation runbook covering **`PROBE-01` through `PROBE-06`** plus the dedicated Windows-specific checks for **SQLite (`PROBE-07`)**, **Git for Windows (`PROBE-08`)**, **native Tauri 2 / Rust compilation (`WIN-BUILD-01`)**, and **WebView2 Monaco vs. CodeMirror benchmarking (`WIN-BENCH-01`)**.

> **Security Rule (Mandatory):**  
> - **Part A (`PROBE-01`, `PROBE-02`, `PROBE-03`, `PROBE-07`, `PROBE-08`, `WIN-BUILD-01`, `WIN-BENCH-01`) requires ZERO API keys.**  
> - **Part B (`PROBE-06`, `PROBE-04`, `PROBE-05`) uses ephemeral terminal-session API keys in local memory only.** Never paste, commit, push, log, screenshot, or publish API keys in Git, `.env` files, pull requests, or test reports. Always run the `Remove-Item Env:\...` cleanup block immediately after testing.

---

## Master Probe-to-Experiment & Architectural Decision Mapping

| Probe / Check ID | Test Suite / Script | API Keys Needed? | Experiment Validated | Architectural / Governance Decision Validated | Arena Linux Container Status | Windows 10/11 Target Status |
|---|---|---|---|---|---|---|
| **`PROBE-01`** | `windows-offline-probes.test.ts` | No | `EXP-01`, `EXP-08` | **`ARCH-001`** (Tauri 2 + Rust host), **`ARCH-006`** (WebView2 editor runtime) | **`FAIL` / `BLOCKED`** | **`PENDING`** |
| **`WIN-BUILD-01`** | External `$env:TEMP` Tauri 2 build | No | `EXP-01` | **`ARCH-001`** (Tauri 2 + Rust compile, least-privilege capability & idle RAM) | **`BLOCKED`** | **`PENDING`** |
| **`PROBE-02`** | `windows-offline-probes.test.ts` | No | `EXP-02` | **`SEC-001`** (Windows NTFS `mklink /J` junction, symlink & workspace root security) | **`FAIL` / `BLOCKED`** | **`PENDING`** |
| **`PROBE-03`** | `windows-offline-probes.test.ts` | No | `EXP-03` | **`SEC-001`**, **`REPO-004`** (Windows Credential Manager `cmdkey.exe` DPAPI secret storage) | **`FAIL` / `BLOCKED`** | **`PENDING`** |
| **`PROBE-07`** | `windows-offline-probes.test.ts` | No | `EXP-04` | **`ARCH-002`**, **`DATA-001`** (Windows `%LOCALAPPDATA%` NTFS SQLite `WAL` & mandatory file locking) | **`FAIL` / `BLOCKED`** | **`PENDING`** |
| **`PROBE-08`** | `windows-offline-probes.test.ts` | No | `EXP-07` | **`GIT-001`** (Git for Windows `core.autocrlf=true` `CRLF` & `>260`-char `longpaths`) | **`FAIL` / `BLOCKED`** | **`PENDING`** |
| **`WIN-BENCH-01`** | `windows-webview2-benchmark.html` | No | `EXP-08` | **`ARCH-006`** (Monaco vs. CodeMirror 6 startup, RAM, responsiveness & Arabic `RTL` in WebView2) | **`BLOCKED`** | **`PENDING`** |
| **`PROBE-06`** | `live-provider-probes.test.ts` | No (HTTPS `HEAD`) | `EXP-06` | **`ARCH-004`** (Direct outbound HTTPS reachability to Gemini & Groq endpoints) | **`FAIL` / `BLOCKED`** | **`PENDING`** |
| **`PROBE-04`** | `live-provider-probes.test.ts` | **Yes (ephemeral `GEMINI_API_KEY`)** | `EXP-06` | **`ARCH-004`**, **`PROV-001`** (Real Google Gemini BYOK completion, usage & quota handling) | **`FAIL` / `BLOCKED`** | **`PENDING`** |
| **`PROBE-05`** | `live-provider-probes.test.ts` | **Yes (ephemeral `GROQ_API_KEY`)** | `EXP-06` | **`ARCH-004`**, **`PROV-001`** (Real Groq Cloud BYOK completion, `x-ratelimit-*` & usage) | **`FAIL` / `BLOCKED`** | **`PENDING`** |

---

## Global Windows Prerequisites & Baseline Verification

1. **Operating System:** Windows 10 (21H2+) or Windows 11 (x64) on an NTFS volume, with Windows Security / Defender Real-Time Protection enabled.
2. **Node.js:** `v22.12.0` or newer (`node -v`).
3. **Git for Windows:** `2.39+` (`git --version`).
4. **Rust & C++ Build Tools (required for `PROBE-01` & `WIN-BUILD-01`):**
   - Microsoft Visual Studio C++ Build Tools (*"Desktop development with C++"* + Windows 10/11 SDK).
   - Rust stable (`x86_64-pc-windows-msvc` — verify `rustc -V` and `cargo -V`).
   - Microsoft Edge WebView2 Evergreen Runtime.
5. **Baseline portable test run on Windows:**
   ```powershell
   git fetch origin
   git checkout arena/db8c79b5-zuro-code
   cd experiments\phase0
   npm install --ignore-scripts
   npm test
   ```
   Confirm `npm test` exits `0` (`32 pass, 0 fail`) before running the probes below.

---

# Part A — Offline Windows Probes & Checks (No API Keys Required)

To run all five automated offline Windows probes together:
```powershell
cd experiments\phase0
npm run test:windows-offline
```
Or execute and inspect each probe individually as specified below.

---

## 1. `PROBE-01` & `WIN-BUILD-01` — Windows Host Toolchain & Tauri 2 Build

- **Validates:** Experiment **`EXP-01`** (and WebView2 host prerequisite for **`EXP-08`**) | Architectural Decisions **`ARCH-001`** (Tauri 2 + Rust desktop host) and **`ARCH-006`** (WebView2 editor runtime).
- **Required Windows Prerequisites:** Windows 10/11 x64, VS C++ Build Tools, `rustc` + `cargo` (`x86_64-pc-windows-msvc`), and Edge WebView2 Evergreen Runtime.
- **Exact Commands:**
  ```powershell
  # 1. Run automated PROBE-01 check
  cd experiments\phase0
  node --test --test-name-pattern="PROBE-01" windows-offline-probes.test.ts

  # 2. Execute WIN-BUILD-01 in %TEMP% outside the ZURO-CODE repository
  $PocDir = Join-Path $env:TEMP "zuro-tauri2-poc"
  if (Test-Path $PocDir) { Remove-Item -Recurse -Force $PocDir }
  New-Item -ItemType Directory -Path $PocDir | Out-Null
  Push-Location $PocDir

  npm create tauri-app@latest zuro-shell-poc -- --template vanilla-ts --manager npm --yes
  Set-Location .\zuro-shell-poc
  npm install
  Copy-Item "$OLDPWD\exp01-desktop-shell\candidate-default-capability.json" ".\src-tauri\capabilities\default.json" -Force

  Measure-Command { cargo check --manifest-path .\src-tauri\Cargo.toml }
  npm run tauri info
  npm run tauri build -- --no-bundle

  $Proc = Start-Process -FilePath ".\src-tauri\target\release\zuro-shell-poc.exe" -PassThru
  Start-Sleep -Seconds 3
  Get-Process -Name "zuro-shell-poc","msedgewebview2" -ErrorAction SilentlyContinue |
    Select-Object ProcessName, Id, @{Name="WorkingSetMB";Expression={[math]::Round($_.WorkingSet64 / 1MB, 2)}}
  Stop-Process -Id $Proc.Id -Force
  Pop-Location
  ```
- **Expected Results:** `PROBE-01` exits `0` (`ok 1`); `cargo check` and `tauri build -- --no-bundle` exit `0` with `candidate-default-capability.json` active; native OS window launches and closes cleanly.
- **Pass / Fail Criteria:**
  - **PASS:** `PROBE-01` passes; `tauri build -- --no-bundle` exits `0`; cold window render `< 1500 ms`; zero wildcard `fs` / `shell` permissions required.
  - **FAIL:** Rust/MSVC compile error, missing WebView2 registry `pv`, cold launch `>= 1500 ms`, or capability rejection.
- **Evidence to Collect:** TAP output of `PROBE-01`, `npm run tauri info`, build duration, and `WorkingSetMB` table for `zuro-shell-poc` + `msedgewebview2`.

---

## 2. `PROBE-02` — Windows Workspace Security (NTFS Junctions & Symlinks)

- **Validates:** Experiment **`EXP-02`** | Governance Decision **`SEC-001`** (Windows NTFS workspace boundary exit gate).
- **Required Windows Prerequisites:** Windows 10/11 on an NTFS volume (run once in standard non-elevated PowerShell; optionally re-run with Windows Developer Mode enabled).
- **Exact Commands:**
  ```powershell
  cd experiments\phase0
  node --test exp02-workspace-boundaries/exp02-workspace-boundaries.test.ts
  node --test --test-name-pattern="PROBE-02" windows-offline-probes.test.ts
  ```
- **Expected Results:** Both commands exit `0`. `PROBE-02` creates a real NTFS directory junction (`mklink /J`) pointing outside the workspace and verifies `WorkspaceBoundaryGuard` rejects both existing-file reads and new-file writes through the junction under both `allowIntraWorkspaceSymlinks: false` and `true`.
- **Pass / Fail Criteria:**
  - **PASS:** Exit code `0` on both commands; `0` paths escape the canonical workspace root across NTFS junctions, `../`, ADS `:`, reserved names (`CON`/`NUL`), or mixed drive-letter casing (`C:\` vs `c:\`).
  - **FAIL:** Any read/write resolves outside the workspace root, or valid in-workspace Windows paths fail due to drive-letter casing.
- **Evidence to Collect:** Full TAP output of both commands and whether Windows Developer Mode was `On` or `Off`.

---

## 3. `PROBE-03` — Secret Storage via Windows Credential Manager

- **Validates:** Experiment **`EXP-03`** | Decisions **`SEC-001`** and **`REPO-004`** (OS-backed credential vault & 4-sink secret protection).
- **Required Windows Prerequisites:** Interactive Windows 10/11 user session with `cmdkey.exe` / Win32 DPAPI Credential Manager available. No real API keys needed.
- **Exact Commands:**
  ```powershell
  cd experiments\phase0
  node --test exp03-secret-protection/exp03-secret-protection.test.ts
  node --test --test-name-pattern="PROBE-03" windows-offline-probes.test.ts
  cmdkey /list | Select-String "ZuroCodePhase0Probe"
  ```
- **Expected Results:** Both `node --test` commands exit `0`; `PROBE-03` writes a runtime-random synthetic entry via `cmdkey.exe`, verifies it exists without exposing the secret in `/list`, and deletes it; final `Select-String` prints nothing.
- **Pass / Fail Criteria:**
  - **PASS:** Exit code `0`; `0` secret bytes in `.sqlite`/logs/Git/crash dumps; `cmdkey` entry created and cleanly deleted (`Select-String` empty).
  - **FAIL:** `cmdkey.exe` error, exposed secret in `/list`, or leftover test credential after completion.
- **Evidence to Collect:** TAP output of `exp03-secret-protection.test.ts` and `PROBE-03`, plus confirmation that `Select-String "ZuroCodePhase0Probe"` returned empty output.

---

## 4. `PROBE-07` — SQLite Persistence & Mandatory NTFS File Locking

- **Validates:** Experiment **`EXP-04`** | Architectural Decision **`ARCH-002`** and Contract **`DATA-001`**.
- **Required Windows Prerequisites:** Windows 10/11 NTFS `%LOCALAPPDATA%` folder with **Windows Defender Real-Time Protection enabled**.
- **Exact Commands:**
  ```powershell
  cd experiments\phase0
  node --test exp04-sqlite-persistence/exp04-sqlite-persistence.test.ts
  node --test --test-name-pattern="PROBE-07" windows-offline-probes.test.ts
  ```
- **Expected Results:** Both commands exit `0`. `PROBE-07` creates `%LOCALAPPDATA%\ZuroCodePhase0Sqlite-*\session.sqlite` in `WAL` mode, executes `VACUUM INTO` hot backup, closes the live handle, deletes `-wal`/`-shm`, restores from backup without `EBUSY`/`EPERM` (`ERROR_SHARING_VIOLATION`), verifies `PRAGMA integrity_check = ok`, and removes the temporary folder.
- **Pass / Fail Criteria:**
  - **PASS:** Exit code `0` with Defender active; zero `EBUSY`/`EPERM`/`SQLITE_BUSY` errors; restored row count equals pre-backup state (`1`).
  - **FAIL:** File-sharing violation during `-wal`/`-shm` cleanup or backup copy, or failed `integrity_check`.
- **Evidence to Collect:** TAP output of `exp04-sqlite-persistence.test.ts` and `PROBE-07`, `node -v`, and Windows Defender Real-Time Protection status.

---

## 5. `PROBE-08` — Git for Windows (`CRLF` & `>260`-Character Paths)

- **Validates:** Experiment **`EXP-07`** | Governance Contract **`GIT-001`**.
- **Required Windows Prerequisites:** Git for Windows (`git.exe` `2.39+`) on `PATH`.
- **Exact Commands:**
  ```powershell
  cd experiments\phase0
  git --version
  node --test exp07-git-workflows/exp07-git-workflows.test.ts
  node --test --test-name-pattern="PROBE-08" windows-offline-probes.test.ts
  ```
- **Expected Results:** Both test commands exit `0`. `PROBE-08` tests `core.autocrlf=true` and `core.longpaths=true` on a path exceeding `260` characters, confirms single-line edit produces no false whole-file `CRLF` diff churn, commits, and reverts cleanly via `git revert`.
- **Pass / Fail Criteria:**
  - **PASS:** Exit code `0`; no `Filename too long`, no whole-file `CRLF` diff noise, no credential prompt hang, and clean `git revert`.
  - **FAIL:** Path-length error, whole-file `CRLF` churn, or `.git/index.lock` failure.
- **Evidence to Collect:** `git --version` and TAP output of `exp07-git-workflows.test.ts` and `PROBE-08`.

---

## 6. `WIN-BENCH-01` — Monaco vs. CodeMirror 6 in Windows WebView2

- **Validates:** Experiment **`EXP-08`** | Architectural Decision **`ARCH-006`** (Desktop code editor selection).
- **Required Windows Prerequisites:** External temporary Tauri 2 WebView2 host (`$env:TEMP\zuro-tauri2-poc\zuro-shell-poc`) from `WIN-BUILD-01`. No API keys needed.
- **Exact Commands:**
  ```powershell
  Set-Location "$env:TEMP\zuro-tauri2-poc\zuro-shell-poc"
  npm install monaco-editor@0.58.0 @codemirror/state@6.7.6 @codemirror/view@6.44.2 @codemirror/language@6.13.1 @codemirror/merge@6.13.0 @codemirror/lang-javascript@6.2.5
  ```
  Load `experiments/phase0/exp08-editor-comparison/windows-webview2-benchmark.html` inside the Tauri WebView2 window separately for `monaco` and `codemirror6`, record cold mount, 10k/50k-line load, typing/scroll p95 frame time, 5-tab `msedgewebview2` `WorkingSetMB` delta, and Arabic `RTL` inline comment cursor behavior, then pass both JSON records to `evaluateWindowsEditorComparison()` in `exp08-editor-comparison/editor-comparison-spec.ts`.
- **Expected Results:** Step 1 reports `"ELIGIBLE_WINDOWS_WEBVIEW2_HOST"`; `evaluateWindowsEditorComparison()` returns `"status": "evaluated"`.
- **Pass / Fail Criteria:** Cold mount `<= 250 ms`, 10k load `<= 120 ms`, 50k load `<= 400 ms`, typing p95 `<= 16.0 ms`, scroll p95 `<= 16.7 ms`, 5-tab RAM delta `<= 120 MB`, `rtlBidiCommentIntegrityPassed = true`, `diffViewPassed = true`, `keyboardScreenReaderNavigationPassed = true`.
- **Evidence to Collect:** Both `WindowsEditorBenchmarkRun` JSON payloads, CPU/RAM spec, WebView2 version, and `evaluateWindowsEditorComparison()` verdict.

---

# Part B — Online Cloud Reachability & Ephemeral BYOK Probes (`PROBE-06`, `PROBE-04`, `PROBE-05`)

> **CRITICAL SECURITY RULE:** Supply `GEMINI_API_KEY` and `GROQ_API_KEY` **only** as ephemeral PowerShell session variables in memory. Never create `.env` files, never commit keys, and never include keys in logs or PR comments.

---

## 7. `PROBE-06` — Outbound HTTPS Reachability to Gemini & Groq

- **Validates:** Experiment **`EXP-06`** network prerequisite | Architectural Decision **`ARCH-004`**.
- **Required Prerequisites:** Internet-connected Windows 10/11 host (no API keys required for `PROBE-06` alone).
- **Exact Command:**
  ```powershell
  cd experiments\phase0
  node --test --test-name-pattern="PROBE-06" live-provider-probes.test.ts
  ```
- **Expected Results:** Exits `0` (`ok 1 - PROBE-06`), confirming TLS/HTTPS reachability to `https://generativelanguage.googleapis.com` and `https://api.groq.com`.
- **Pass / Fail Criteria:** **PASS** if HTTP status received from both endpoints within `4000 ms`; **FAIL** on DNS, TLS, firewall, or timeout error.
- **Evidence to Collect:** TAP output of `PROBE-06` and test date/region.

---

## 8. `PROBE-04` (Google Gemini) & `PROBE-05` (Groq Cloud) — Live BYOK Adapter Validation

- **Validates:** Experiment **`EXP-06`** | Architectural Decision **`ARCH-004`** and Contract **`PROV-001`**.
- **Required Prerequisites:** Passing `PROBE-06`, plus user-owned BYOK test keys from `https://aistudio.google.com/apikey` (`GEMINI_API_KEY`) and `https://console.groq.com/keys` (`GROQ_API_KEY`).
- **Exact Commands (with automatic in-memory key cleanup):**
  ```powershell
  cd experiments\phase0

  $PlainGemini = Read-Host "Enter ephemeral GEMINI_API_KEY (session memory only)"
  $PlainGroq   = Read-Host "Enter ephemeral GROQ_API_KEY (session memory only)"
  $env:GEMINI_API_KEY = $PlainGemini
  $env:GROQ_API_KEY   = $PlainGroq

  try {
    node --test --test-name-pattern="PROBE-04" live-provider-probes.test.ts
    node --test --test-name-pattern="PROBE-05" live-provider-probes.test.ts
  } finally {
    Remove-Item Env:\GEMINI_API_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:\GROQ_API_KEY   -ErrorAction SilentlyContinue
    $PlainGemini = $null
    $PlainGroq   = $null
  }
  ```
- **Expected Results:** `PROBE-04` and `PROBE-05` both exit `0`, returning non-empty completions with `usage.usageSource === 'provider_reported'` and `inputTokens > 0`, and all session key variables are erased in `finally`.
- **Pass / Fail Criteria:**
  - **PASS:** Both `PROBE-04` and `PROBE-05` exit `0` with zero secret strings in stdout/stderr, and active model IDs, free-tier quotas, regional access, and provider retention terms are recorded with verification date.
  - **FAIL:** HTTP `401`/`403`/`404`/`429`, schema parse error, or any unredacted secret in error output.
- **Evidence to Collect (Zero Secrets!):** Verification date (`YYYY-MM-DD`), region/country, model IDs tested, TAP output of `PROBE-04` and `PROBE-05`, and official provider quota/privacy notes verified on that date.
