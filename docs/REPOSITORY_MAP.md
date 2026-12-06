# Proposed repository structure

The blueprint recommends a Monorepo. Create these directories incrementally; this is the intended destination, not a claim that the packages exist today.

```text
ZURO-CODE/
├── apps/desktop/                 # Windows desktop app
│   ├── src/                      # React + TypeScript UI
│   └── src-tauri/                # Tauri + Rust host and OS services
├── packages/
│   ├── core/                     # Shared types and contracts
│   ├── application-services/     # Use cases and application services
│   ├── orchestrator/             # Task graph and delegation
│   ├── agent-runtime/            # Agent lifecycle and handoffs
│   ├── model-registry/           # Model capabilities and versions
│   ├── model-router/              # Selection and fallback
│   ├── provider-adapters/        # Provider-neutral integrations
│   ├── prompt-enhancer/          # User prompt refinement
│   ├── context-engine/           # Index, retrieval, memory, cache
│   ├── workspace/                # File access, patches, diffs
│   ├── permission-engine/        # Authorization and approvals
│   ├── tool-runtime/              # Built-in tools and MCP
│   ├── skills/                    # Skill discovery and validation
│   ├── research/                  # Search and page extraction
│   ├── git/                       # Local Git operations
│   ├── github/                    # Later GitHub API integration
│   ├── storage/                   # SQLite schema and migrations
│   ├── usage-monitor/              # Usage and error analytics
│   ├── security/                  # Secret handling and audit log
│   └── evaluations/               # Model/task evaluation
├── resources/
│   ├── built-in-skills/
│   ├── provider-catalog/
│   └── tool-manifests/
├── tests/
├── docs/
└── .github/workflows/
```

## Dependency direction

- UI -> application services -> core contracts.
- Orchestrator delegates typed tasks to agent runtime and model router.
- Provider adapters implement shared contracts; the UI never calls provider SDKs directly.
- Every local tool call passes through a tool gateway and permission engine.
- Context engine retrieves task-relevant project memory and snippets.
- Storage keeps sessions local; secrets belong in the OS credential vault, not SQLite or Git.

## Package boundaries

| Package | Owns | Must not own |
|---|---|---|
| core | Shared contracts and types | UI or provider-specific SDKs |
| provider-adapters | API translation, errors, usage metadata | Secret persistence or routing policy |
| model-registry/router | Capabilities, versions, task routing | Unsupported rankings |
| orchestrator | Task graph, dependencies, delegation | UI rendering |
| context-engine | Local retrieval, summaries, cache | Unnecessary full-project uploads |
| permission-engine/tool-runtime | Authorization, tool execution, audit | Unchecked shell execution |
| storage | Conversations, tasks, indexes, migrations | API keys or raw access tokens |
| evaluations | Success, quality, latency, usage | Training on private code without consent |
