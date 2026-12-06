# Shared-repository collaboration protocol

This repository is the canonical source of truth for Zuro Code across Arena Agent Mode, Google AI Studio, local IDEs, and human contributors.

## One repository does not mean one live filesystem

- Arena Agent Mode connects to GitHub, creates a separate sandboxed copy for a session, and supports diff review plus Git operations such as commit, push, and pull request creation.
- Google AI Studio Build mode supports importing/linking GitHub projects and synchronizing changes in both directions.
- These workflows do not guarantee that both tools see each other's uncommitted changes in real time. AI Studio documents GitHub synchronization, not direct real-time collaborative editing.

GitHub commits and reviewed merges are the handoff points. Always sync before starting and after another contributor's changes land.

## Branch and merge policy

1. `main` is the integration branch; do not use it as a working branch.
2. Create a task branch from the latest `main`.
3. Suggested names: `agent/arena/<task>`, `agent/gemini/<task>`, or `work/<task>`.
4. Do not have two agents edit the same file concurrently. Assign non-overlapping files or sequence the work.
5. Prefer a pull request for each task. Include the scope, files changed, tests run, and follow-up work.
6. Review diffs before merging. Merge one overlapping work stream at a time.
7. After a merge, the other platform must sync the latest `main`.
8. Never force-push, overwrite another branch, or resolve a conflict by blindly choosing one side.

## Task reservation

Before editing, update your own coordination note:
- Arena: `docs/coordination/ARENA_WORK.md`
- Google AI Studio: `docs/coordination/GOOGLE_AI_STUDIO_WORK.md`

Record task, branch, base commit, reserved files, acceptance criteria, status, and blockers. Do not edit the other agent's note.

## Platform-specific cautions

- **Arena:** it works in a repository copy. Inspect the full branch diff before asking it to push or open a PR. Arena's help page says one chat session currently supports one PR.
- **Google AI Studio:** check the GitHub sync state before pushing or pulling. If the current UI connects to `main` without branch selection, avoid overlapping active Arena work; wait for its PR to merge and sync before editing the same area.

## Conflict recovery

Stop editing conflicted files, sync the latest GitHub state, compare both diffs, preserve valid changes, run the relevant checks, and document the resolution.

## Official platform references

Checked on 2026-12-06; recheck because product workflows can change:
- Arena Agent Mode: https://help.arena.ai/articles/1655691990-how-to-use-coding-in-agent-mode
- Google AI Studio Build mode and GitHub sync: https://ai.google.dev/gemini-api/docs/aistudio-build-mode
