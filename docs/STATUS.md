# Project status

**Last updated:** 2026-12-06  
**Stage:** Phase 0 portable baseline preserved + Phase 1A locally runnable development MVP implemented (Phase 1B Windows desktop packaging & validation pending)

## Present and verified in this repository

- Shared governance instructions (`AGENTS.md`, `GEMINI.md`), Arabic engineering blueprint materials (`docs/blueprint/`), and per-agent coordination logs (`docs/coordination/`).
- **Phase 0 isolated proof-of-concept suite (`experiments/phase0/`)** and reproducible Windows 10/11 validation runbook (`docs/phase0/WINDOWS_VALIDATION_GUIDE.md`, `PROBE-01`..`PROBE-08`, `WIN-BUILD-01`, `WIN-BENCH-01`).
- **Phase 1A locally runnable AI coding agent MVP** (`packages/core`, `packages/application-services`, `apps/desktop`, documented in [`docs/PHASE1A_MVP_GUIDE.md`](PHASE1A_MVP_GUIDE.md)):
  - Genuinely empty first-run state (`0` projects, `0` sample files, `0` saved conversations, `0` connected providers).
  - Real local directory browsing, folder opening, project folder creation, file tree explorer, content search, multi-tab code editor, and unified diff viewer.
  - Session-memory-only BYOK key handling for Google Gemini and Groq (`NOT_CONFIGURED`, `VALIDATING`, `CONNECTED`, `ERROR`, `UNAVAILABLE`) with 4-sink secret redaction and privacy/Local-Only egress gates.
  - Single-agent multi-turn structured tool loop (`list_files`, `read_file`, `search_files`, `create_file`, `write_file`, `edit_file`, `delete_file`, plus approval-gated `run_command`), autonomy controls, and SQLite (`node:sqlite` `STRICT` + `WAL`) conversation/task persistence.
  - Dark / Light / System theme switching and genuine English `LTR` + Arabic `RTL` layout direction.

## Pending / Deferred to Phase 1B (Not complete yet)

- **Live cloud BYOK verification (`PENDING`):** Real Gemini (`PROBE-04`) and Groq (`PROBE-05`) live requests require user-supplied session API keys on a host with unrestricted HTTPS egress (blocked by the Arena container firewall).
- **Phase 1B Windows desktop hardening (`PENDING`):**
  - Native Tauri 2 + Rust Windows build and WebView2 host (`ARCH-001` remains **Proposed**).
  - Windows NTFS junction/reparse-point tests (`PROBE-02`), Windows Credential Manager vault (`PROBE-03`), NTFS SQLite locking (`PROBE-07`, `ARCH-002` **Proposed**), Git for Windows `autocrlf`/`longpaths`/`index.lock` (`PROBE-08`), and Windows WebView2 `Monaco` vs. `CodeMirror 6` benchmarks (`WIN-BENCH-01`, `ARCH-006` **Proposed**).
- Multi-agent Task Graph orchestration, Tree-sitter indexing (`ARCH-003` **Proposed**), Ollama local adapter (`ARCH-005` **Proposed**), skills/MCP runtime, and automated Git commit/rollback UI (later roadmap phases).

## Next action

Review the Phase 1A locally runnable MVP (`npm run dev` / `npm start`), run live BYOK validation with a personal Gemini or Groq key on an unrestricted machine, and authorize Phase 1B Windows validation when ready.
