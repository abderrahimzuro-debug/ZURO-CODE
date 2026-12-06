# Implementation roadmap

This sequence follows the engineering blueprint. It is a plan, not a claim that the features exist.

| Phase | Scope | Exit evidence |
|---|---|---|
| 0. Proof of concepts | Test Windows desktop shell, workspace boundaries, SQLite, Git, and two cloud provider adapters. | Small prototypes, recorded risks, accepted technical decisions. |
| 1. Core workspace | Desktop shell, project/file explorer, code editor, project chat, provider/key settings. | Create/read/edit files inside the selected workspace and review diffs. |
| 2. Agent and context | Orchestrator, task state, hierarchical memory, project indexing, prompt enhancer, basic tools. | Complete a multi-step task without sending the whole project as context. |
| 3. Permissions and Git | Permission engine, audit log, Git diff/commit flows, rollback. | Demonstrate workspace boundaries and reliable undo. |
| 4. Efficiency and routing | Model registry/router, fallback, usage analytics, evaluation harness. | Measurements show improvements without quality regression. |
| 5. Extensions | Skills, MCP, advanced search, more providers, local models. | Source/license/permission review and compatibility tests for each extension. |

## Phase 0 checklist

- Validate project-root path enforcement, traversal protection, and symlink handling on Windows.
- Test secret storage and ensure secrets never enter logs, SQLite, Git, or crash reports.
- Test SQLite persistence and backup/restore.
- Define provider-neutral request, response, error, and usage contracts.
- Test two provider adapters on real accounts and record quota/privacy caveats.
- Test Git branch, diff, commit, and rollback flows.
- Compare desktop-shell/editor candidates on Windows.
- Record each accepted/rejected technical choice in `docs/DECISION_LOG.md`.

Do not start a later phase until the prior phase's exit evidence is reviewed.
