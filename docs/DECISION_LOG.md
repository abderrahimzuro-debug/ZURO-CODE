# Decision log

Product architecture proposals remain open until supported by prototype evidence and owner approval.

## Accepted repository decisions

| ID | Decision | Status |
|---|---|---|
| REPO-001 | This repository is the canonical shared source of truth for Zuro Code. | Accepted |
| REPO-002 | `main` is the integration branch; task work should use branches and reviewed PRs. | Accepted convention; branch protection is not configured here |
| REPO-003 | Keep Arabic project materials alongside readable agent instructions. | Accepted |
| REPO-004 | Keep secrets, local state, and private conversations out of Git. | Accepted |

## Proposed product decisions awaiting proof of concept

| ID | Proposal | Evidence required |
|---|---|---|
| ARCH-001 | Tauri 2 + Rust desktop host and React + TypeScript UI. | Minimal Windows build and permission review. |
| ARCH-002 | SQLite for local sessions and task state. | Persistence, migration, backup/restore tests. |
| ARCH-003 | Tree-sitter-assisted local project indexing. | Language coverage and incremental-index performance. |
| ARCH-004 | Provider-neutral adapters and central orchestrator. | Working prototype with two providers and typed task handoffs. |
| ARCH-005 | Ollama as optional local-model path. | Windows compatibility, latency, and quality tests. |

For each new decision record context, alternatives, choice, consequences, evidence, date, and owner. Do not silently change an accepted decision; propose an amendment in a PR.
