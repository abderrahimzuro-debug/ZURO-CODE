# Google AI Studio project guide

The canonical shared rules are in AGENTS.md. Read both this file and the mandatory [ZURO CODE Guardrails skill](.agents/skills/zuro-code-guardrails/SKILL.md) before every task.

## Project identity
Build Zuro Code, a Windows desktop AI-assisted multi-model development environment. Do not substitute a browser-only website or Android app. The repository is currently at planning/bootstrap stage; do not claim an application has been implemented.

## Required context
Read README.md, AGENTS.md, docs/STATUS.md, docs/AI_COLLABORATION.md, docs/DECISION_LOG.md, docs/ROADMAP.md, docs/blueprint/BLUEPRINT_OVERVIEW_AR.md, and docs/blueprint/PROJECT_PROMPT_AR.md.

## Workflow
- Use the existing repository abderrahimzuro-debug/ZURO-CODE as the single source of truth.
- Sync before work and after external changes. GitHub sync is not guaranteed real-time co-editing.
- Use a task branch where supported; never overwrite Arena's work or edit its reserved files.
- Show intended files and diff summary before broad changes.
- Do not use default web/Android scaffolding unless the owner changes the target.
- Update only docs/coordination/GOOGLE_AI_STUDIO_WORK.md for your work log.

## Shared guardrails
- The owner makes material product, UX, architecture, technology, dependency, and security decisions. Ask when unclear; wait for approval.
- Stay within the blueprint and roadmap.
- Never create fake files, fake integrations, invented API capabilities, fabricated statistics, fake test results, or placeholders presented as finished.
- Use professional vector icons, not emoji, in product UI. Implement real interactions and accessible, restrained motion only when approved.
- Keep provider-agnostic BYOK, local-first storage, permission controls, diff review, and human approval.
- Review skills, tools, dependencies, licenses, and permissions before enabling them.
- Report exact test/build commands and results, unverified areas, risks, and sync/PR status.
