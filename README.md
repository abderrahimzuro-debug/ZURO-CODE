# ZURO CODE

**Less Token Waste, More Development.**

Zuro Code is a planned Windows desktop development environment that coordinates multiple AI models and specialized agents inside one software project.

> Current state: planning and repository setup only. The application has not been implemented. Proposed architecture and technology choices remain subject to proof-of-concept tests.

## Start here
1. Read AGENTS.md and the mandatory [ZURO CODE Guardrails skill](.agents/skills/zuro-code-guardrails/SKILL.md) before every task.
2. For Google AI Studio, also read GEMINI.md.
3. Read docs/STATUS.md and docs/AI_COLLABORATION.md.
4. Read docs/blueprint/BLUEPRINT_OVERVIEW_AR.md and docs/blueprint/PROJECT_PROMPT_AR.md.
5. For Arena's initial UI task, use [ARENA_UI_START_PROMPT.md](docs/prompts/ARENA_UI_START_PROMPT.md).

## Product principles
Local-first storage, BYOK, provider-neutral adapters, orchestrated agents, least privilege, efficient context, evidence-based model routing, and human review.

## Proposed technical direction
The blueprint suggests Tauri 2 + Rust and React + TypeScript, SQLite, local indexing, provider adapters, an orchestrator, a permission engine, tools/skills, Git integration, and optional Ollama models. These are candidates, not finalized decisions.

## Shared repository
This repository is the source of truth for Arena and Google AI Studio. Their Git workflows are handoffs, not one shared live filesystem. Follow docs/AI_COLLABORATION.md: separate branches, review diffs, and never let agents edit the same files concurrently.

## Security
Never commit keys, tokens, passwords, certificates, .env files, local databases, private conversations, or private project data. Review dependencies, skills, MCP servers, and external scripts before enabling them.
