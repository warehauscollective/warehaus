# ADR-0018: Two Figma files per project, and a publish step

Status: Accepted, Peter, 2026-12-29. Settled in the grilling of the Portal milestone "Two-file design process" (Warehaus Portal, decision 0029). Replaces decisions 1, 2, 3, 8 and 9 of [ADR-0012](0012-design-system-per-project.md) and extends the design gate of [ADR-0008](0008-design-gate.md) and the context of [ADR-0016](0016-agent-context.md). The rules are version 2 of the protocol the Portal serves (`apps/portal/convex/_lib/designSystemProtocol.ts`).

## Context

ADR-0012 put everything a project designs in one Figma file and forbade publishing. Peter then restructured the Portal's design into two: a published library, Warehaus Portal Design System, and Warehaus Studio App, where screens are laid out from the library's instances. A library in its own file can be reviewed and published by itself, and a screen can no longer be drawn from parts that only exist on that screen.

The Portal still taught the old process, so a design task run by the runner would have worked in the wrong file.

## Decisions

1. **Two files per app or website.** The Design System file holds reusable parts with neutral sample content. The App file holds real screens and overlays with real copy, built from library instances. Small one-off work, such as one marketing template, stays in one file. No library is shared between projects.
2. **Two starters.** Each file starts as a copy of its own starter. Neither starter is published; each project's copy of the Design System starter is.
3. **Layers are Foundations, Primitives, Patterns, Templates and Screens.** "Components" is no longer a layer. The variable collection named `Primitives` keeps its name. Component names are flat and match the React component (`Button`), with camelCase properties.
4. **Agents never publish. Peter does.** He reviews the changed parts, publishes in Figma, then presses Published in the Portal.
5. **Design tasks have a step: Design system, then Screens.** Screens tasks wait until every Design system task is Done and, when the library changed, Peter has pressed Published. When nothing changed, that stop is skipped. Approve designs stays the second stop, and build stays locked until then.
6. **A Screens task never draws a stand-in.** It checks in Figma that each part it needs is published. If one is not, it stops, and the Ask names the part.
7. **Two marks on Project Details:** Design system and App screens, at most one link each. A one-file project puts both on the same link. When either is missing, "Set up design system" is the first design task and creates what is missing.
8. **The design check compares the build with the App file only.** It reads the Design System file to name a component or token, and never compares with Proposals, Playground or Archive.
9. **Adoption.** Each existing project switches at its next visual milestone. Until then its Figma file stays as it is.

## How the publish step is stored

- A design task may carry `designStep` (`system` or `screens`). A task without one behaves as before; when a milestone has Design system tasks, it waits like a Screens task.
- A Design system task's report says whether the library changed, which parts, and which breaking changes affect which screens. The Portal keeps this on the milestone as `designPublish`. Published stamps it; a later change opens the stop again.
- A runner too old to send the report leaves the parts unknown, so the Portal opens the stop instead of assuming nothing changed.
- When staff mark a Design system task Done by hand there is no report and no stop. Decision 6 still protects the screens.
- Every new field is optional, so existing production data passes the schema push.

## Considered options

- **Keep one file and publish it.** Rejected: publishing would carry every screen in the library file, and screens and parts could not be reviewed apart.
- **Let agents publish.** Rejected: a publish changes every file that uses the library, so it is Peter's decision.
- **Detect publishing through the Figma API instead of a button.** Rejected for now: it needs a Figma token in the Portal. The Screens task checks in Figma before it draws.

## Consequences

- `docs/design/figma-protocol.md`, `AGENTS.md` and `CLAUDE.md` describe the two files. ADR-0012's other decisions stand.
- The runner's prompts change, so the change reaches runners with a Mac app release. The step rules are served by the Portal with the protocol, so later changes to them need only a Portal deploy.
