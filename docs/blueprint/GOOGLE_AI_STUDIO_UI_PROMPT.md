# Google AI Studio — Zuro Code UI Foundation Implementation

You are working inside the existing GitHub repository **abderrahimzuro-debug/ZURO-CODE**. Your first assignment is to design and implement the first real application interface for **Zuro Code**.

## Read the project before coding
Read, in this order:
1. `README.md`
2. `AGENTS.md`
3. `GEMINI.md`
4. `docs/STATUS.md`
5. `docs/AI_COLLABORATION.md`
6. `docs/DECISION_LOG.md`
7. `docs/blueprint/BLUEPRINT_OVERVIEW_AR.md`
8. `docs/blueprint/PROJECT_PROMPT_AR.md`
9. `.agents/skills/zuro-code-ui-builder/SKILL.md`

Follow all repository rules. Zuro Code is a **Windows desktop application**, not a website or Android app. The intended direction is Tauri 2 + Rust with React + TypeScript, but inspect the actual repository and validate its current state before choosing or adding dependencies. Do not assume a frontend scaffold already exists.

## Main objective
Create a premium, believable, functional desktop developer workspace — not a static concept, landing page, wireframe, or throwaway prototype. The interface should look like a mature professional coding product that a developer could use daily.

Build the UI foundation and the first coherent workspace experience. Prioritize quality and interaction over breadth. Do not attempt to implement every planned backend feature in this first task.

## Visual quality bar
- Use a refined dark-first developer-tool aesthetic with excellent typography, disciplined spacing, consistent radii, subtle separators, restrained accent color, and clear visual hierarchy.
- Make the layout feel purpose-built for Zuro Code's multi-model agent workflow, not like a generic admin dashboard.
- Use a professional icon library (prefer Lucide if compatible with the existing stack). **Never use emoji as icons**, and do not substitute arbitrary Unicode characters for icons.
- Provide polished hover, pressed, keyboard-focus, disabled, and loading states.
- Add subtle, smooth motion to buttons, menus, tabs, dialogs, panel transitions, and other meaningful interactions. Motion must be quick and purposeful; respect reduced-motion settings. Avoid excessive animation.
- Avoid decorative clutter, huge marketing headers, meaningless cards, fake charts, excessive gradients, and empty placeholder panels.

## Workspace structure
Design a coherent desktop workspace using the following elements where they fit the existing architecture:
- App/window header with product identity, workspace/project context, and useful window-level actions if supported by the desktop framework.
- Left navigation for workspace, agents/activity, providers/models, skills/tools, usage/evaluations, and settings. Do not expose unfinished destinations as if they already work.
- Project/file explorer with clear selected, hover, expanded, and context-menu states.
- Main editor area with file tabs, breadcrumbs, readable code typography, and a useful empty state when no file is selected. If a real editor package is already installed, evaluate using it; otherwise choose a lightweight appropriate option only after inspecting dependencies.
- AI assistant/agent panel with conversation history area, composer, attachment/action affordances where actually supported, and clear model selection.
- Agent/task activity view showing task stages and statuses without fabricating live agents.
- A task-plan/review surface that can present proposed changes and diffs before acceptance. If diff execution is not implemented, make the UI state explicit rather than pretending it is.
- A compact status area for workspace state and truthful usage/provider connection status.

## Functional requirements
1. Navigation, tabs, menus, dialogs, tooltips, selectors, toggles, and panels must work — no dead controls.
2. The message composer must support editing text and a clear send interaction. If no model backend exists, use a clearly labelled local interaction/demo state and never pretend a real AI response was generated.
3. Model/provider selectors must distinguish configured from unconfigured providers. Do not invent live model availability, quotas, or connection status.
4. File explorer interactions may use a small, clearly labelled sample workspace only if real filesystem integration is not yet available. Do not claim local file access works unless it does.
5. Every visible action must either work, be clearly disabled with an explanation, or be explicitly marked as not yet available.
6. Use typed component props and reusable components. Keep UI separate from provider/business logic.
7. Do not add API keys or credentials. Do not put secrets in frontend code, local storage, logs, fixtures, or Git.
8. Do not call model providers directly from UI components. Respect the future application-service/provider-adapter boundary.
9. Do not introduce broad filesystem, shell, network, or publishing permissions. Follow Tauri security boundaries and the repository permission rules.

## Implementation sequence
**Phase A — inspect and report:** inspect repository structure, current branch, manifests, scripts, and installed packages. Before major changes, tell me the intended files and architecture in a short plan.

**Phase B — foundation:** establish design tokens, typography, icon system, reusable buttons/inputs/panels/tabs/tooltips/dialog primitives, and application shell. Reuse existing dependencies where possible.

**Phase C — workspace:** implement the first polished workspace screen with functional navigation, file-tree selection/expansion, tabs, composer, provider selector, agent/task activity states, and useful empty/loading/disabled states.

**Phase D — quality:** test interactions, keyboard navigation, focus states, reduced motion, and desktop layouts at multiple window sizes. Fix overflow and alignment issues.

**Phase E — verification:** inspect package scripts and run all relevant formatter, lint, typecheck, test, and build commands. Report exact commands and outcomes. Do not claim a command passed if it was not run.

## Scope discipline
- Do not generate the entire future monorepo just to make the UI appear complete.
- Do not implement speculative backend integrations or hard-code fake provider responses.
- Do not change the product from Windows desktop to web/mobile.
- Do not overwrite work from Arena or another contributor. Work only on your assigned branch and respect `docs/coordination/` file ownership.
- Keep changes small enough to review. Update only `docs/coordination/GOOGLE_AI_STUDIO_WORK.md` for your work log.
- If a key architectural choice is unclear, record the question and ask instead of silently deciding.

## Final report required
At completion, provide:
- Screens and components implemented.
- Exact files changed.
- Interactions that genuinely work.
- Any local fixtures or mocked boundaries, clearly identified.
- Exact commands run and test/build results.
- Remaining limitations and next recommended implementation slice.
- Git branch and whether changes are committed/pushed or awaiting review.

**Start by inspecting the repository and then build the first high-quality, genuinely interactive Zuro Code desktop workspace UI.**
