# Zuro Code — Phase 0 Windows Validation Guide

**Purpose:** Execute and record the remaining Windows-specific and live BYOK provider validations that are **`BLOCKED`** inside the Arena Linux container and **`PENDING`** on a real Windows 10/11 host before Phase 0 can be marked complete.

> **Security Rule (Mandatory):**  
> **Part A (Tests `WIN-01` through `WIN-06`) requires ZERO API keys.**  
> **Part B (Test `WIN-07`) uses ephemeral terminal-session API keys in local memory only.** Never paste, commit, push, log, screenshot, or publish real API keys in Git, GitHub issues, pull requests, `.env` files, or test reports. Always clear environment variables immediately after running Part B.

---

## Baseline Setup on Windows 10 / 11 (x64)

### Shared Prerequisites
- **Operating System:** Windows 10 (21H2+) or Windows 11 (x64) on an NTFS volume.
- **Node.js:** `v22.12.0` or newer (`node -v` — provides native TypeScript execution and `node:sqlite`).
- **Git for Windows:** `2.39+` (`git --version`).
- **Repository checkout:**
  ```powershell
  git fetch origin
  git checkout arena/db8c79b5-zuro-code
  cd experiments\phase0
  npm install --ignore-scripts
  npm test
  ```
  Confirm `npm test` exits `0` (`32 pass, 0 fail`) on Windows before starting the host-specific tests below.

---

# Part A — Offline Windows Host Validations (No API Keys Required)

First run the automated 5-probe offline suite from PowerShell (`experiments\phase0`), then run the dedicated Tauri 2 build check (`WIN-01B`) and WebView2 editor benchmark (`WIN-06`):

```powershell
cd experiments\phase0
npm run test:windows-offline
```

Each individual validation (`WIN-01` through `WIN-06`) is detailed below.

---

## Test `WIN-01`: Native Windows Tauri 2 / Rust Host Build & Security Boundary (`EXP-01` / `ARCH-001`)

### 1. Required Environment and Prerequisites
- Windows 10/11 (x64).
- Microsoft Visual Studio C++ Build Tools (*"Desktop development with C++"* workload + Windows 10/11 SDK).
- Rust stable toolchain (`x86_64-pc-windows-msvc` — verify via `rustc -V` and `cargo -V`).
- Microsoft Edge WebView2 Evergreen Runtime installed.
- `create-tauri-app` / `@tauri-apps/cli@^2` executed in an **external temporary folder outside this Git repository** (`$env:TEMP\zuro-tauri-poc`) so experimental Rust build artifacts are never committed to `ZURO-CODE`.

### 2. Exact Commands to Execute
```powershell
# Step 1: Verify Rust, Cargo, and WebView2 Evergreen registry presence via automated probe
cd experiments\phase0
node --test --test-name-pattern="WIN-OFFLINE-01" windows-offline-probes.test.ts

# Step 2: Build and launch an isolated Tauri 2 prototype outside the repository
$PocDir = Join-Path $env:TEMP "zuro-tauri2-poc"
if (Test-Path $PocDir) { Remove-Item -Recurse -Force $PocDir }
New-Item -ItemType Directory -Path $PocDir | Out-Null
Push-Location $PocDir

npm create tauri-app@latest zuro-shell-poc -- --template vanilla-ts --manager npm --yes
Set-Location .\zuro-shell-poc
npm install

# Copy Zuro Code Phase 0 least-privilege capability manifest into the isolated prototype
Copy-Item "$OLDPWD\exp01-desktop-shell\candidate-default-capability.json" ".\src-tauri\capabilities\default.json" -Force

# Measure Rust host check and release build
Measure-Command { cargo check --manifest-path .\src-tauri\Cargo.toml }
npm run tauri info
npm run tauri build -- --no-bundle

# Launch built binary briefly to measure cold window appearance and idle process tree RAM
$Proc = Start-Process -FilePath ".\src-tauri\target\release\zuro-shell-poc.exe" -PassThru
Start-Sleep -Seconds 3
Get-Process -Name "zuro-shell-poc","msedgewebview2" -ErrorAction SilentlyContinue |
  Select-Object ProcessName, Id, @{Name="WorkingSetMB";Expression={[math]::Round($_.WorkingSet64 / 1MB, 2)}}
Stop-Process -Id $Proc.Id -Force
Pop-Location
```

### 3. Expected Results
- `WIN-OFFLINE-01` exits `0` (`ok 1`).
- `cargo check` and `npm run tauri build -- --no-bundle` exit `0` with the least-privilege `candidate-default-capability.json` active.
- Native OS window opens with standard Windows titlebar/frame (`decorations: true`) and cleanly terminates.

### 4. Pass / Fail Criteria
- **PASS:** `WIN-OFFLINE-01` passes; `tauri build -- --no-bundle` exits `0`; cold launch renders within `< 1500 ms`; least-privilege capability manifest compiles without requiring `fs:allow-all` or `shell:allow-execute`.
- **FAIL:** Rust/MSVC linker failure, WebView2 runtime initialization failure, cold start `>= 1500 ms`, or Tauri v2 rejecting the capability manifest.

### 5. Evidence That Must Be Recorded
- Output of `npm run tauri info` (OS build number, `rustc` version, WebView2 version).
- Exit code and duration of `cargo check` and `tauri build -- --no-bundle`.
- Idle `WorkingSetMB` table for `zuro-shell-poc` and `msedgewebview2` processes.

### 6. How to Report Failures
- Record exact command run, exit code, OS build (`winver`), `rustc -V`, and full compiler/linker `stderr` (scrubbing local usernames if desired) in a comment on the Phase 0 Draft PR, marking `EXP-01` as **`FAIL`**.

---

## Test `WIN-02`: Windows Workspace Security — NTFS Junctions, Symlinks & Canonical Paths (`EXP-02`)

### 1. Required Environment and Prerequisites
- Windows 10/11 on an NTFS volume.
- Run once in a standard non-elevated PowerShell session (tests `mklink /J` NTFS junctions, which require **no** elevation) and optionally once with Windows *Developer Mode* enabled (to also test unprivileged `mklink /D` symbolic links).

### 2. Exact Commands to Execute
```powershell
cd experiments\phase0
node --test exp02-workspace-boundaries/exp02-workspace-boundaries.test.ts
node --test --test-name-pattern="WIN-OFFLINE-02" windows-offline-probes.test.ts
```

### 3. Expected Results
- `exp02-workspace-boundaries.test.ts` exits `0` (`5/5 pass`).
- `WIN-OFFLINE-02` creates a real NTFS directory junction (`mklink /J`) pointing outside the workspace and verifies `WorkspaceBoundaryGuard` throws `WorkspaceBoundaryError` (`symlink_disallowed` under strict policy and `symlink_escapes_workspace` when intra-workspace links are enabled) for both existing outside files and new-file creation paths.

### 4. Pass / Fail Criteria
- **PASS:** Both commands exit `0`; `0` escape vectors resolve outside the canonical workspace root regardless of drive-letter casing (`C:\` vs `c:\`) or NTFS junction indirection.
- **FAIL:** Any read or new-file path resolves through an NTFS junction or symlink to `outside-target`, or valid in-workspace Windows paths falsely throw due to drive-letter casing.

### 5. Evidence That Must Be Recorded
- Complete TAP output of both commands above, plus whether Windows Developer Mode was `On` or `Off`.

### 6. How to Report Failures
- Paste the failing TAP subtest block (`error`, `expected`, `actual`, stack trace) and NTFS volume type (`fsutil fsinfo volumeinfo C:`) on the Draft PR, marking `EXP-02` as **`FAIL`**.

---

## Test `WIN-03`: Windows Credential Manager Secure Secret Lifecycle (`EXP-03`)

### 1. Required Environment and Prerequisites
- Logged-in interactive Windows 10/11 user session (`cmdkey.exe` / Win32 DPAPI Credential Manager available).
- Zero real API keys needed (`WIN-OFFLINE-03` generates a random synthetic string at runtime and deletes the test entry in `finally`).

### 2. Exact Commands to Execute
```powershell
cd experiments\phase0
node --test exp03-secret-protection/exp03-secret-protection.test.ts
node --test --test-name-pattern="WIN-OFFLINE-03" windows-offline-probes.test.ts

# Confirm zero leftover test entries remain in Windows Credential Manager
cmdkey /list | Select-String "ZuroCodePhase0Probe"
```

### 3. Expected Results
- `exp03-secret-protection.test.ts` exits `0` (`4/4 pass` across logs, SQLite disk bytes, Git staging, and crash reports).
- `WIN-OFFLINE-03` exits `0` (synthetic credential written, verified present without exposing password in `/list`, and deleted).
- Final `Select-String "ZuroCodePhase0Probe"` returns empty output (clean teardown).

### 4. Pass / Fail Criteria
- **PASS:** Both test commands exit `0`; `cmdkey` stores and deletes generic credentials cleanly; `0` raw secret bytes appear in `.sqlite` files, logs, or `cmdkey /list`.
- **FAIL:** `cmdkey.exe` fails under standard user permissions, leaves orphaned entries, or exposes raw secret values.

### 5. Evidence That Must Be Recorded
- TAP output of `exp03-secret-protection.test.ts` and `WIN-OFFLINE-03`, plus confirmation that post-test `Select-String "ZuroCodePhase0Probe"` was empty.

### 6. How to Report Failures
- Report exact `cmdkey.exe` exit code / error code (without any secret strings) and Windows edition (Home/Pro/Enterprise) on the Draft PR, marking `EXP-03` as **`FAIL`**.

---

## Test `WIN-04`: SQLite WAL Persistence & Mandatory File-Locking on Windows NTFS (`EXP-04` / `ARCH-002`)

### 1. Required Environment and Prerequisites
- Windows 10/11 NTFS `%LOCALAPPDATA%` directory with **Windows Security / Defender Real-Time Protection enabled** (default end-user state).

### 2. Exact Commands to Execute
```powershell
cd experiments\phase0
node --test exp04-sqlite-persistence/exp04-sqlite-persistence.test.ts
node --test --test-name-pattern="WIN-OFFLINE-04" windows-offline-probes.test.ts
```

### 3. Expected Results
- Both commands exit `0`.
- `WIN-OFFLINE-04` creates `%LOCALAPPDATA%\ZuroCodePhase0Sqlite-*\session.sqlite` in `WAL` mode, runs `VACUUM INTO` hot backup, closes the live handle, removes `-wal`/`-shm` sidecars, restores the backup file without `EBUSY` / `EPERM` (`ERROR_SHARING_VIOLATION`), verifies `PRAGMA integrity_check = ok`, and cleans up the temporary directory.

### 4. Pass / Fail Criteria
- **PASS:** Exit code `0` on NTFS with Defender active; zero `EBUSY`/`EPERM` file-lock failures during `close()`-then-restore; restored message count matches pre-backup state (`1`).
- **FAIL:** `EBUSY`/`EPERM` sharing violation on `-wal`/`-shm` cleanup or file copy, `SQLITE_BUSY` timeout, or failed `integrity_check`.

### 5. Evidence That Must Be Recorded
- TAP output of `exp04-sqlite-persistence.test.ts` and `WIN-OFFLINE-04`, Node version (`node -v`), and confirmation whether Windows Defender Real-Time Protection was enabled.

### 6. How to Report Failures
- Paste the exact `ErrnoException` (`code`, `syscall`, `path` with username redacted) and TAP failure block on the Draft PR, marking `EXP-04` as **`FAIL`**.

---

## Test `WIN-05`: Git for Windows (`git.exe`) `CRLF` & Long-Path (`>260` Chars) Behavior (`EXP-07`)

### 1. Required Environment and Prerequisites
- Git for Windows (`git --version`) accessible on `PATH`.

### 2. Exact Commands to Execute
```powershell
cd experiments\phase0
git --version
node --test exp07-git-workflows/exp07-git-workflows.test.ts
node --test --test-name-pattern="WIN-OFFLINE-05" windows-offline-probes.test.ts
```

### 3. Expected Results
- Both commands exit `0`.
- `WIN-OFFLINE-05` initializes a disposable repo with `core.autocrlf=true` and `core.longpaths=true`, creates a `CRLF` TypeScript file at a path exceeding `260` characters, modifies a single line, verifies `git diff` reports **only** the changed line (no whole-file `CRLF` diff noise), commits, and cleanly rolls back via `git revert`.

### 4. Pass / Fail Criteria
- **PASS:** Exit code `0`; no `Filename too long` errors; no false whole-file `CRLF` diffs; no `.git/index.lock` errors; clean `git revert`.
- **FAIL:** `Filename too long` failure, whole-file `CRLF` diff churn on single-line edit, credential prompt hang, or `index.lock` failure.

### 5. Evidence That Must Be Recorded
- Output of `git --version` and TAP output of `exp07-git-workflows.test.ts` and `WIN-OFFLINE-05`.

### 6. How to Report Failures
- Paste `git --version`, `git config --list --show-origin` (redacting user name/email), and the failing TAP output on the Draft PR, marking `EXP-07` as **`FAIL`**.

---

## Test `WIN-06`: Monaco vs. CodeMirror 6 Performance Inside Windows WebView2 (`EXP-08` / `ARCH-006`)

### 1. Required Environment and Prerequisites
- The isolated `$env:TEMP\zuro-tauri2-poc\zuro-shell-poc` project from Test `WIN-01` on Windows 10/11 WebView2.
- No API keys required.

### 2. Exact Commands to Execute
```powershell
# Inside the external temporary Tauri prototype ($env:TEMP\zuro-tauri2-poc\zuro-shell-poc — NOT inside ZURO-CODE repo):
Set-Location "$env:TEMP\zuro-tauri2-poc\zuro-shell-poc"
npm install monaco-editor@0.58.0 @codemirror/state@6.7.6 @codemirror/view@6.44.2 @codemirror/language@6.13.1 @codemirror/merge@6.13.0 @codemirror/lang-javascript@6.2.5

# Copy windows-webview2-benchmark.html from ZURO-CODE\experiments\phase0\exp08-editor-comparison\ into the prototype src/
# Mount Candidate A (Monaco) -> run "1. Probe Host" & "2. Measure Corpus", record coldMountMs, 10k/50k load ms, p95 frame ms, and 5-tab msedgewebview2 WorkingSetMB delta.
# Repeat identically in a fresh process launch for Candidate B (CodeMirror 6).
```
Then feed both recorded JSON objects into `evaluateWindowsEditorComparison(monacoRun, codemirrorRun)` in `experiments/phase0/exp08-editor-comparison/editor-comparison-spec.ts`.

### 3. Expected Results
- Step 1 button outputs `"verdictEligibility": "ELIGIBLE_WINDOWS_WEBVIEW2_HOST"`.
- Both editors load the deterministic 1,000 / 10,000 / 50,000-line mixed TypeScript + Arabic `RTL` comment corpus (`// السطر ...`) and render side-by-side/unified diffs.

### 4. Pass / Fail Criteria (Default Budgets in `editor-comparison-spec.ts`)
- Cold mount `<= 250 ms`
- 10,000-line load `<= 120 ms`; 50,000-line load `<= 400 ms`
- Typing edit transaction p95 `<= 16.0 ms`; scroll frame p95 `<= 16.7 ms`
- 5-tab WebView2 working-set delta `<= 120 MB`
- Arabic `RTL` inline comments maintain accurate cursor/selection boundaries (`rtlBidiCommentIntegrityPassed = true`)
- Keyboard focus escape (`Escape` / `Tab` trap toggle) and diff view work (`true`)

### 5. Evidence That Must Be Recorded
- Complete `WindowsEditorBenchmarkRun` JSON metrics for **both** `monaco` and `codemirror6`, Windows CPU/RAM hardware spec, WebView2 version, and output of `evaluateWindowsEditorComparison()`.

### 6. How to Report Failures
- Record exact metric numbers where either or both candidates exceed budget or break Arabic `RTL` cursor movement on the Draft PR, marking `EXP-08` accordingly so the owner can select or tune the editor choice.

---

# Part B — Live BYOK Provider Validations (Requires Ephemeral API Keys)

> **CRITICAL SECURITY REMINDER:**  
> - Set `GEMINI_API_KEY` and `GROQ_API_KEY` **only** as temporary in-memory PowerShell session variables (`$env:...`).  
> - **NEVER** create a `.env` file, **NEVER** commit keys to Git, and **NEVER** paste keys into terminal logs or PR comments.  
> - Always execute the `Remove-Item Env:\...` cleanup line immediately after the test completes.

---

## Test `WIN-07`: Real Gemini & Groq API Integration (`EXP-06` / `ARCH-004`)

### 1. Required Environment and Prerequisites
- Outbound HTTPS internet access to `https://generativelanguage.googleapis.com` and `https://api.groq.com`.
- User-owned free-tier / BYOK test API keys obtained directly from official portals:
  - Google Gemini API: `https://aistudio.google.com/apikey`
  - Groq Cloud API: `https://console.groq.com/keys`

### 2. Exact Commands to Execute
```powershell
cd experiments\phase0

# Enter keys interactively into session memory ONLY (Read-Host -MaskInput hides keystrokes in PowerShell 7+; or assign in memory and clear history)
$PlainGemini = Read-Host "Enter ephemeral GEMINI_API_KEY (session memory only)"
$PlainGroq   = Read-Host "Enter ephemeral GROQ_API_KEY (session memory only)"
$env:GEMINI_API_KEY = $PlainGemini
$env:GROQ_API_KEY   = $PlainGroq

# Optional: override default model IDs if provider catalog changed since 2026-12-06
# $env:ZURO_TEST_GEMINI_MODEL = "gemini-2.5-flash"
# $env:ZURO_TEST_GROQ_MODEL   = "llama-3.3-70b-versatile"

try {
  npm run test:live-providers
} finally {
  Remove-Item Env:\GEMINI_API_KEY -ErrorAction SilentlyContinue
  Remove-Item Env:\GROQ_API_KEY   -ErrorAction SilentlyContinue
  $PlainGemini = $null
  $PlainGroq   = $null
}
```

### 3. Expected Results
- `LIVE-API-01` confirms HTTPS reachability to both hosts (`ok 1`).
- `LIVE-API-02` completes a real minimal prompt (`maxOutputTokens: 16`, `containsProjectCode: false`) against Google Gemini REST (`x-goog-api-key` header) and verifies `usage.usageSource === 'provider_reported'` (`ok 2`).
- `LIVE-API-03` completes a real minimal prompt against Groq REST (`Authorization: Bearer` header) and verifies `usage.usageSource === 'provider_reported'` and quota header parsing (`ok 3`).
- `finally` block clears all secret variables from PowerShell memory even if a test fails.

### 4. Pass / Fail Criteria
- **PASS:** `LIVE-API-01`, `LIVE-API-02`, and `LIVE-API-03` all exit `0` (`3/3 pass`), zero secret values appear in console output, and current model IDs, regional availability, free-tier quota limits, and privacy/retention terms are recorded with verification date.
- **FAIL:** Regional `403` block, deprecated `404` model ID, unexpected schema mismatch in `usageMetadata` / `usage`, or unredacted credential in any error message.

### 5. Evidence That Must Be Recorded (Zero Secrets!)
- Verification date (`YYYY-MM-DD`) and country/region tested from.
- Exact model IDs tested (`gemini-...`, `llama-...` / `qwen-...`).
- TAP pass/fail output of `npm run test:live-providers` (confirming no keys appear in output).
- Current free-tier RPM/RPD/TPM limits and data-retention/training policies documented on each provider's official docs page on that date.

### 6. How to Report Failures
- Confirm first that **no API key substring** appears anywhere in the error text.
- Report the normalized `ProviderErrorCode` (`permission_or_region_denied`, `model_not_found`, `quota_exhausted`, `malformed_provider_response`), HTTP status code, model ID, and region on the Draft PR, marking `EXP-06` as **`FAIL`** (or **`BLOCKED`** if regionally restricted).
