# Project status

**Last updated:** 2026-12-06  
**Stage:** Planning and repository bootstrap only

## Present in this repository

- Shared instructions for Arena and Google AI Studio.
- The concise Arabic project prompt.
- An Arabic overview of the 32-page engineering blueprint.
- Collaboration rules, a proposed repository map, a roadmap, and a decision log.
- A per-agent work log for Arena and Google AI Studio.

## Not implemented yet

- Desktop application shell or UI.
- Provider adapters or API integrations.
- Orchestrator, agent runtime, tool/skills runtime, or permission engine.
- Local project index, SQLite schema, or conversation storage.
- Automated build/test pipeline.

## Product baseline

- Target: Windows desktop app.
- Core principles: local-first, BYOK, provider-agnostic, least privilege, context efficiency, human review.
- Candidate stack: Tauri 2 + Rust, React + TypeScript, SQLite, Tree-sitter, Git for Windows, and optional Ollama. These remain proposals pending Phase 0 tests.
- Provider shortlist from the blueprint: Gemini, Groq, OpenRouter, Cloudflare Workers AI, and optional local Ollama. Recheck current model IDs, free tiers, regional access, privacy terms, and quotas before implementation.

## Next action

Start Phase 0 proof-of-concept tasks in `docs/ROADMAP.md`. Do not scaffold the full product until workspace security, local persistence, provider contracts, Git workflow, and the Windows desktop/editor candidates have been tested.

Update this file after each accepted milestone with verifiable evidence. Do not mark a feature complete based only on an agent's claim.
