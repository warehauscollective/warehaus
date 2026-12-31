# Figma protocol

This doc used to hold the Figma rules for Warehaus Studio (ADR-0006). The rules now apply to every Warehaus project and live in one place: the **design-system protocol** the Portal serves.

- Source: `apps/portal/convex/_lib/designSystemProtocol.ts`.
- Read it: MCP tool `get_design_system_protocol`, or `GET /api/v1/context/design-system` with a staff token. It returns `{ version, protocol }`.
- Decisions: `docs/adr/0018-two-file-design-process.md` (file slots, publish step), which replaces part of `docs/adr/0012-design-system-per-project.md`, which amends `docs/adr/0006-figma-atomic-protocol.md`.
- Research behind the structure: `docs/design/design-system-research.md`.
- The Portal's own two files and their page IDs: `AGENTS.md`, "Design source". Moves go in `docs/design/figma-id-map.md`.

In the Design System file itself, the Docs page and the Doc/Block beside each part are the guidelines. Do not restate the protocol here or in `AGENTS.md` and `CLAUDE.md`; change `designSystemProtocol.ts` and bump `DESIGN_SYSTEM_PROTOCOL_VERSION`.
