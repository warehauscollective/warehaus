# ADR-0012: One design-system file per project

Status: Accepted, Peter, 2026-12-21. Settled in the grilling of the Portal milestone "Figma Design Skills Update" (Warehaus Portal); designs approved by Peter in the Portal on 2026-12-21. Amends ADR-0006. The rules are the design-system protocol the Portal serves (`apps/portal/convex/_lib/designSystemProtocol.ts`, `GET /api/v1/context/design-system`, MCP `get_design_system_protocol`). The research behind the structure is `docs/design/design-system-research.md`.

> Decisions 1, 2, 3, 8 and 9 (one file, one starter with eight pages, the layer names, the Portal leaving Warehaus Studio as an archive, nothing published) are replaced by [ADR-0018](0018-two-file-design-process.md), 2026-12-29. The rest stands.

## Context

ADR-0006 organised the Portal's designs atomically inside Warehaus Studio, a Figma file shared with other Warehaus work. It had no Templates tier, its rules lived in this repo only, and they covered the Portal only. Other Warehaus projects (client apps, websites, marketing templates) had no common structure, so each file grew its own pages and screens, and states were drawn as copied screens again.

Peter asked for every project, including this one, to be designed from a design system first: primitives, components, patterns and templates, documented in Figma, and reused so that fewer screens are drawn.

## Decisions

1. **One Figma file per project: its design-system file.** Everything the project designs lives in it. The rule "no new page, no new file" becomes "no new file outside the project's own design-system file".
2. **A Warehaus starter template.** Every design-system file starts as a copy of one starter template that has the eight pages (Read me, Primitives, Components, Patterns, Templates, Screens, Exploration, Archive), their names and the documentation blocks, and no brand values. Each file is standalone and owns its own primitives. No library is shared across clients.
3. **Five layers, each a glossary term.** Primitives, Components (atoms and molecules), Patterns (organisms, overlays and repeated compositions), Templates (page layouts with slots) and Screens (only truly unique screens). This adds the Templates tier ADR-0006 rejected and renames its library Organisms to Patterns.
4. **Primitives are variables in two tiers.** A `Primitives` collection of raw values and a `Theme` collection of semantic aliases with `Dark` and `Light` modes. 1440 and 390 stay frame sizes. Variable names mirror the CSS token names. Automatic token sync is out of scope.
5. **Guidelines live in Figma.** A Read me page (cover, file map, rules, token map) and a documentation block beside every component and pattern. There is no separate design document; `docs/design/figma-protocol.md` becomes a pointer.
6. **The Portal serves the protocol.** Agents read it the way they read the grilling instructions. The runner gives it to every design task in every project. `AGENTS.md` and `CLAUDE.md` link to it instead of restating it.
7. **The Context holds the link.** Each project's Context stores one link to its design-system file. When a milestone gets design tasks and the project has no link, the planner first adds a "Set up design system" design task: copy the starter template and fill in the primitives. No screen task runs until that task is Done and Peter has approved it.
8. **The Portal moves out of Warehaus Studio.** The Portal gets its own design-system file, Warehaus Portal Design System. Its old pages in Warehaus Studio become a read-only archive: nobody edits or builds from them.
9. **Nothing is published.** Components are local to each file. The "do not publish" rule stays.
10. **Adoption per project.** Each other project adopts the protocol in its own milestone, at the latest at its next visual milestone.

Unchanged from ADR-0006: components carry the states as variants; 1440 Dark and 390 Dark are hand built and the Light frames are instances on the Light mode; iterate in place with a Changelog line; options only in Exploration; Archive, never delete; Peter approves from the changed components and one screen.

## Considered options

- **Keep one shared Warehaus Studio file for every project.** Rejected: client work and the Portal would share pages, variables and components, and one client's brand values would leak into another's file.
- **A published Warehaus core library shared by every project.** Rejected: clients own their brands, a shared library ties their files to Warehaus releases, and publishing breaks the "do not publish" rule.
- **Guidelines in a repo document or Notion.** Rejected: designers work in Figma, and a second document drifts. The repo keeps only the served protocol and this ADR.
- **Three token tiers (with component tokens).** Rejected for now: the code has no component tokens. One is added only when code adds it.
- **No Templates tier (ADR-0006).** Reversed: with a shared template per layout, a screen only fills slots, so layout changes once instead of on every screen.

## Consequences

- ADR-0006 decision 1 (no Templates tier) and decision 4 (library and tab-page layout inside Warehaus Studio) are replaced by decisions 2, 3 and 8 here. Its other decisions stand.
- `docs/design/figma-protocol.md` is a short pointer to the served protocol and this ADR.
- The milestone's later tasks store the design-system link in each project's Context, hand the protocol and the link to every design task and the planner, and hold screen design tasks until "Set up design system" is Done and approved.
- `docs/design/figma-id-map.md` records the moves from Warehaus Studio into the Portal's design-system file.
