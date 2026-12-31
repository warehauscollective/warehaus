# ADR-0018: A Design System file, the files built from it, and a publish step

Status: Accepted, Peter, 2026-12-29. Decisions 1, 7 and 8 amended by Peter, 2026-12-31: file slots. Settled in the grilling of the Portal milestone "Two-file design process" (Warehaus Portal, decision 0029). Replaces decisions 1, 2, 3, 8 and 9 of [ADR-0012](0012-design-system-per-project.md) and extends the design gate of [ADR-0008](0008-design-gate.md) and the context of [ADR-0016](0016-agent-context.md). The rules are version 2 of the protocol the Portal serves (`apps/portal/convex/_lib/designSystemProtocol.ts`).

## Context

ADR-0012 put everything a project designs in one Figma file and forbade publishing. Peter then restructured the Portal's design into two: a published library, Warehaus Portal Design System, and Warehaus Studio App, where screens are laid out from the library's instances. A library in its own file can be reviewed and published by itself, and a screen can no longer be drawn from parts that only exist on that screen.

The Portal still taught the old process, so a design task run by the runner would have worked in the wrong file.

## Decisions

1. **Every project has a Design System file; every other file is built from it.** The Design System file holds reusable parts with neutral sample content. The files built from it hold real work with real copy, from library instances: App (screens and overlays), Website (pages) and Marketing (campaign artwork). A project has the ones it needs, and may have several of a kind. Small one-off work, such as one marketing template, may stay in one file. No library is shared between projects.
2. **Two starters.** Each file starts as a copy of its own starter. Neither starter is published; each project's copy of the Design System starter is.
3. **Layers are Foundations, Primitives, Patterns, Templates and Screens.** "Components" is no longer a layer. The variable collection named `Primitives` keeps its name. Component names are flat and match the React component (`Button`), with camelCase properties.
4. **Agents never publish. Peter does.** He reviews the changed parts, publishes in Figma, then presses Published in the Portal.
5. **Design tasks have a step: Design system, then Screens.** Screens tasks wait until every Design system task is Done and, when the library changed, Peter has pressed Published. When nothing changed, that stop is skipped. Approve designs stays the second stop, and build stays locked until then.
6. **A Screens task never draws a stand-in.** It checks in Figma that each part it needs is published. If one is not, it stops, and the Ask names the part.
7. **Slots on Project Details.** Its Figma files section has one Design system slot, always required, and App, Website and Marketing slots, any number of each. The Design System file can be changed, not removed. A one-file project adds the same link to two slots. When the Design System file or every built file is missing, "Set up design system" is the first design task and creates what is missing. When a project has several built files, each Screens task names the one it uses; a task that names none uses the App file, or the only built file there is.
8. **The design check compares the build with the built files only.** It reads the Design System file to name a component or token, and never compares with Proposals, Playground or Archive.
9. **Adoption.** Each existing project switches at its next visual milestone. Until then its Figma file stays as it is.

## How the slots are stored

A Figma source link on the project carries `designSystem: true` (at most one) or `slot` (`app`, `website` or `marketing`). A link in no slot shows under Other links, where staff can put a Figma link in a slot. The rules are in `apps/portal/convex/_lib/sourceLinks.ts`. The first version of this decision had one `App screens` mark instead; it was never released, so nothing had to be migrated.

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

- `docs/design/figma-protocol.md`, `AGENTS.md` and `CLAUDE.md` describe the files. ADR-0012's other decisions stand.
- The runner's prompts change, so the change reaches runners with a Mac app release. The step rules are served by the Portal with the protocol, so later changes to them need only a Portal deploy.
