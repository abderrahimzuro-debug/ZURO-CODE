# Google AI Studio project guide

This is the Google AI Studio entry point for this repository. The canonical shared rules are in [AGENTS.md](AGENTS.md); read and obey both files before changing anything.

## Project identity

Build **Zuro Code**, a Windows desktop AI-assisted multi-model development environment. Do not substitute a browser-only website or Android application. The repository is currently at planning/bootstrap stage; no application has been implemented yet.

## Required context

Read `README.md`, `AGENTS.md`, `docs/STATUS.md`, `docs/AI_COLLABORATION.md`, `docs/DECISION_LOG.md`, and `docs/blueprint/BLUEPRINT_OVERVIEW_AR.md`. Then consult the original Arabic prompt in `docs/blueprint/PROJECT_PROMPT_AR.md`.

## Google AI Studio workflow

- Import or link the existing repository `abderrahimzuro-debug/ZURO-CODE`; do not create a separate competing repository for this product.
- Treat GitHub as the canonical source of truth. Synchronize/pull after external changes before starting more work.
- Prefer a task-specific feature branch if the current AI Studio workflow offers branch selection. Do not overwrite work from Arena or another contributor.
- AI Studio GitHub sync is not guaranteed real-time co-editing. Check sync state before pulling or pushing.
- Do not edit files reserved by another contributor in `docs/coordination/`.
- Show the intended file list and diff summary before a broad change. Avoid unreviewed repository-wide rewrites.
- Do not use default web-app or Android scaffolding for this project unless the owner explicitly changes the product target.

## Product constraints

- Keep the app provider-agnostic and BYOK. Never commit or expose user keys.
- Plan for changing, account-specific cloud quotas and optional local models; do not promise unlimited free access.
- Use a central orchestrator with typed task handoffs. Add subagents only when their value exceeds coordination and token costs.
- Load only the skills and tools needed for a task. Review source, version, license, and permissions.
- File writes, shell execution, installs, network access, deletion, and publishing must be covered by explicit permissions in the product design.
- Preserve local-first storage, hierarchical memory, context efficiency, diff review, test evidence, and human approval for consequential actions.

## Report every task

Report changed files, exact test/build commands and results, unverified areas, remaining risks, and whether GitHub synchronization or a PR is pending. Update only `docs/coordination/GOOGLE_AI_STUDIO_WORK.md` for your work log.
