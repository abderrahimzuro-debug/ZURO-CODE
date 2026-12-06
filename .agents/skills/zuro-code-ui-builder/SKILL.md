---
name: zuro-code-ui-builder
description: Design and implement the production-quality frontend interface for Zuro Code, a Windows desktop AI multi-model coding environment. Use when creating or refining desktop screens, components, navigation, interaction states, design tokens, motion, accessibility, or responsive layouts for this product.
---

# Zuro Code UI Builder

## Mission
Build a coherent, polished, usable Windows desktop application interface for Zuro Code. This is a real product interface, not a landing page, static mockup, or disposable demo. Follow the repository's README, AGENTS.md, GEMINI.md (when working in Google AI Studio), docs/STATUS.md, docs/AI_COLLABORATION.md, docs/DECISION_LOG.md, and docs/blueprint/BLUEPRINT_OVERVIEW_AR.md before implementation.

## Product truth
- Zuro Code is a planned Windows desktop development environment for orchestrating multiple AI models and agents in a user's local coding workspace.
- Preserve the local-first, BYOK, provider-agnostic, least-privilege, human-review, and token-efficiency principles.
- The intended direction is Tauri 2 + Rust host with React + TypeScript UI, but verify the actual repository state and approved decisions before scaffolding. Do not silently switch to a browser-only product or Android app.
- The repository may still be at planning/bootstrap stage. Never claim backend integrations, provider connections, persistence, permissions, or file operations work unless implemented and tested.
- Build incrementally. Do not generate every proposed package or pretend future architecture already exists.

## First step: repository reconnaissance
1. Inspect the current branch, package manifests, existing app entry points, installed dependencies, lint/typecheck/build scripts, and existing UI conventions.
2. Read the product documents listed above.
3. Identify the smallest safe implementation slice and list the files you intend to create or modify.
4. Preserve existing code and dependencies where possible. Do not replace working project configuration wholesale.
5. If the app scaffold or framework is absent/ambiguous, report the finding and propose the smallest validated setup rather than inventing it.

## Visual direction
Create a premium, focused developer workstation: calm dark-first interface, restrained contrast, clear hierarchy, precise spacing, subtle borders, and excellent typography. Support light/dark themes if the existing architecture makes this practical. Avoid visual imitation of a named competitor.

- Use a consistent design system: spacing scale, typography scale, radii, elevations, semantic colors, focus rings, and component states.
- Use professional vector icons from an established icon library already installed in the project (prefer Lucide if compatible). Never use emoji as interface icons. Do not draw improvised Unicode symbols as substitutes.
- Use a coherent icon size/stroke system and accessible labels/tooltips for icon-only controls.
- Use real application layout patterns: title bar/window chrome appropriate to the chosen desktop framework, navigation/sidebar, workspace header, editor area, agent/chat panel, status bar, and contextual panels where relevant.
- Avoid giant hero sections, marketing copy, fake charts, excessive gradients, glassmorphism overload, random decorative cards, and empty panels that only look impressive.
- Make the interface feel like a coding environment: file tree, tabs, editor surface, command/input composer, agent activity, model/provider selector, task plan, diff/review surface, and usage/status information. Only implement screens that fit the agreed MVP; clearly mark unavailable integrations as not connected or planned.

## Interaction and motion
Every visible control must have a defined, honest behavior:
- Buttons need hover, pressed, focus-visible, disabled, and loading states where relevant.
- Add subtle, quick transitions for hover, press, menu open/close, tab changes, panel resizing, and navigation. Prefer CSS transitions and the framework's existing motion solution; do not add a large animation dependency for minor effects.
- Respect reduced-motion preferences. Avoid constant pulsing, distracting movement, and long animations.
- Inputs must accept and validate appropriate values; selectors, tabs, dialogs, menus, tooltips, toggles, and panels must actually work.
- Provide useful empty, loading, success, error, and disabled states.
- Do not use dead buttons, fake progress, fabricated agent output, fabricated usage metrics, or controls that imply a feature is integrated when it is not.
- Where backend services do not exist, define typed interfaces and use clearly labelled local/demo fixtures only when needed to demonstrate interaction. Keep fixture data isolated and make the boundary obvious; do not present fixtures as real provider data.

## Engineering quality
- Use reusable, typed React components and keep presentation separate from application/business logic.
- Keep components reasonably small and composable. Avoid a monolithic App component.
- Use semantic HTML, keyboard navigation, visible focus, accessible names, sensible contrast, and correct dialog/menu behavior.
- Keep state explicit and predictable. Avoid unnecessary global state and unnecessary dependencies.
- Do not put API keys in frontend source, local storage, logs, screenshots, or Git. Provider secrets belong in an OS-backed secure store through the approved host boundary.
- Never let UI components call provider APIs directly. Use application-service interfaces and provider-neutral contracts.
- Any file access, shell execution, installs, network access, deletion, Git operation, or publishing must follow the repository permission model and explicit approval requirements.
- Do not bypass Tauri security boundaries or expose unrestricted filesystem/shell capabilities to the webview.

## Required workflow
1. Inspect first; state assumptions and scope.
2. Create or refine design tokens and foundational components before duplicating styles.
3. Implement the selected screen(s) with real interaction states.
4. Run the available formatter, linter, typecheck, tests, and build. Do not invent commands: inspect package scripts first.
5. Fix issues introduced by the change.
6. Review the result at common desktop window sizes and a narrower window; ensure no clipped controls or unusable overflow.
7. Report exact files changed, commands run and results, what is genuinely functional, what remains mocked/unimplemented, and known risks.
8. Update only your own coordination log: docs/coordination/GOOGLE_AI_STUDIO_WORK.md when working in Google AI Studio, or docs/coordination/ARENA_WORK.md when working in Arena. Do not edit another agent's reserved log.

## Definition of done
- The screen looks cohesive and production-minded, not like a generic generated dashboard.
- No emoji are used as UI icons.
- Important controls have working behavior and complete visual states.
- Keyboard and reduced-motion support are considered.
- No secrets or unsafe permissions are introduced.
- Build/type/test outcomes and limitations are reported truthfully.
