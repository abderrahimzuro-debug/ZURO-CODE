# ZURO CODE

**Less Token Waste, More Development.**

Zuro Code is a planned Windows desktop development environment that coordinates multiple AI models and specialized agents inside one software project. It should understand project structure, split work into tasks, select models by measured capability, use scoped tools and skills, review diffs, run tests, and conserve API usage.

> **Current state:** planning and repository setup only. The application has not been implemented. The proposed architecture and technology choices remain subject to proof-of-concept tests.

## Start here

1. Read [AGENTS.md](AGENTS.md) before making changes.
2. For Google AI Studio, also read [GEMINI.md](GEMINI.md).
3. Read [project status](docs/STATUS.md) and [collaboration rules](docs/AI_COLLABORATION.md).
4. Read the [Arabic engineering blueprint overview](docs/blueprint/BLUEPRINT_OVERVIEW_AR.md).
5. Read the [original concise project prompt](docs/blueprint/PROJECT_PROMPT_AR.md).

## Product principles

- **Local-first:** project files, conversations, task state, and indexes stay local by default.
- **BYOK:** users supply their own provider API keys. Never promise unlimited free cloud use.
- **Model-agnostic:** provider adapters implement shared contracts so vendors can be replaced.
- **Orchestrated agents:** a central orchestrator decomposes work, delegates tasks, and validates results.
- **Least privilege:** file access, shell commands, installs, network access, deletion, and publishing are permission-controlled.
- **Efficient context:** retrieve only the relevant files, snippets, tools, and skills.
- **Evidence-based routing:** evaluate model versions by task quality, latency, and actual usage.
- **Human review:** show diffs and test evidence before accepting consequential changes.

## Proposed technical direction

The blueprint suggests a Windows desktop app using Tauri 2 + Rust and React + TypeScript, with SQLite, local project indexing, provider adapters, an orchestrator, a permission engine, tools/skills, Git integration, and optional local models through Ollama. These are candidates, not finalized decisions.

## Working with Arena and Google AI Studio

Use this repository as the single source of truth. Arena Agent Mode works on a sandboxed repository copy and supports Git commits, pushes, and pull requests. Google AI Studio supports importing and synchronizing a GitHub repository. These are Git-based handoffs, not one shared live filesystem. Follow [docs/AI_COLLABORATION.md](docs/AI_COLLABORATION.md): separate branches, review diffs, and never let two agents edit the same file at the same time.

## Security baseline

Never commit API keys, OAuth tokens, passwords, certificates, `.env` files, local databases, private conversations, or private project data. Review dependencies, skills, MCP servers, and external scripts before enabling them.

The existing MIT license is preserved in [LICENSE](LICENSE).
