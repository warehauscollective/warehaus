<!-- BRAND-GUIDELINES-START -->
## Brand Guidelines

### Fonts

- **Heading**: Eurostile
<!-- BRAND-GUIDELINES-END -->

## Milestone Build Protocol

Approved by Peter in Grok Bot (Portal room), 2026-11-17, 11:46 AM ET. Canonical writeup: `AGENTS.md`. Cursor rule: `.cursor/rules/milestone-build-protocol.mdc`.

- Every change belongs to a Portal milestone or a task inside one. One PR per milestone: it names the milestone and carries every task's commits.
- Design tasks come first, in Dark and Light at 1440 and 390. Peter approves design in Grok Bot or the Portal before build. In the Portal that is Approve designs in the tile's Status box, or Request design changes beside it. The runner enforces it: on a milestone with a design task it builds nothing until the designs are approved (ADR-0008).
- Dev updates: when the runner builds, its feed events are the dev updates. An agent working outside the runner posts a milestone note with the next action and the PR link.
- A milestone has one Status (Idea, Planning, Awaiting Go, Building, Ready to Ship, Shipped, Parked). Staff can set Shipped when every task that is not Parked is Done. The server play never moves to Shipped. Play on Ready to Ship in the Portal is the Shipped pick and follows the same rules (canClose, "Only Peter can ship", Peter's ship confirm). Awaiting Go means the plan waits for staff Go. Shipped means merged, never deployed. Approval is the separate review result.
- The Product Design Lead check is a runner job. When a visual milestone (one with a design task) enters Ready to Ship, the runner screenshots the build in Dark and Light at 1440 and 390 and compares it with Figma. Pass opens Peter's approval Ask, then Peter previews. Fail adds iteration tasks and sends the milestone back to Building. Staff can mark the check passed or failed by hand, with a reason. Nobody does the check by hand.
- Two previews. Peter always approves from the local one: a build on his Mac against shared dev Convex `graceful-mastiff-960`. The Vercel branch preview is for staff only and is never the link in his approval request. Its workflow pushes the branch's Convex code to shared dev: one branch's backend runs there at a time, the preview lives until Shipped, and shared dev then returns to `main`'s backend. Never production `unique-turtle-383`, for either.
- On his Mac: `npm run preview:pr -- <branch>`. It prints the localhost URL, refuses a production Convex URL, and does not run `convex dev`.
- Peter's feedback becomes iteration tasks in the same milestone.
- Shipped merges (ADR-0009, built): Peter moving a milestone with an open pull request to Shipped in the Portal is his approval and the merge. `portal-merge.yml` checks and squash-merges it and deletes the branch, the Portal posts the deploy instructions as a milestone note, and the runner removes its worktree and local branch. It deploys nothing. Other staff, the staff API, MCP and bots are refused with "Only Peter can ship".
- Who merges (ADR-0009, A11): the rule changes only after the first successful merge from the Portal. Until then a milestone pull request merges on Peter's word in chat or the Portal. The rule then reads: "Peter moving a milestone to Shipped in the Portal is the only way a milestone pull request merges. Agents never merge one, even when asked. A pull request that belongs to no milestone still merges on Peter's word in chat." Agents never start `portal-merge.yml` by hand.
- Nothing merges or goes live until Peter approves in Grok Bot chat or the Portal. Peter never approves in Notion, and agents record his decisions in the Portal, never in Notion. Merging does not deploy. Production deploys only when Peter presses Deploy to main on the Warehaus Portal project page (ADR-0009, live since 2026-11-27). One exception (ADR-0009, amendment of 2026-12-20): when a Deploy fix milestone merges and `main` holds nothing new except the fix, the Portal starts the redeploy by itself on Peter's behalf; otherwise it waits for his press. "deploy main" in chat is retired and agents never deploy, even when asked.
- Decided, not built yet (ADR-0009, replaces the Ship and deploy button of ADR-0007): Peter approves from the Vercel branch preview link on the Ready to Ship tile once the Notion warning on the tile and Retry on production are built. Until then he approves from the local preview, as above. Agents never merge on their own.
- Troubleshoot & fix (ADR-0009, amendment of 2026-12-20): on a failed or Partly deployed Deploy to main run, any staff member presses Troubleshoot & fix; the runner diagnoses read only, and Approve fix opens the Deploy fix milestone at Building. The runner fixes on a branch and opens a pull request. It never pushes to `main`, never changes production settings, secrets or data, and Claude never runs `vercel` or `convex deploy` or starts the deploy workflow. Test failure records go to shared dev `graceful-mastiff-960` only (`scripts/deploy-test-failure.mjs`), never production.
- Keep Convex usage low: indexed reads, bounded pagination, no whole-table scans, skip no-op writes, no lingering `convex dev`.

Open item: shared dev still uses the production Notion token, so a local preview that writes can touch the real Warehaus Notion. The test Notion spec is coming.

## Design source

Every project has a Design System file (reusable parts, a published library). Its other Figma files are built from that library: App (real screens and overlays), Website and Marketing, one or several of each. All follow the design-system protocol the Portal serves: MCP `get_design_system_protocol` (`GET /api/v1/context/design-system`, source `apps/portal/convex/_lib/designSystemProtocol.ts`, ADR-0018 and ADR-0012). Read it before any design task. Full section: `AGENTS.md`, "Design source".

- A project's files are in the Figma files section of its Project Details tab, one slot per kind; the Design system slot is always required. The Context tab shows them read-only; `get_project_context` returns them in `designSystem.files`, `designSystemUrl` and `appFileUrl`. Staff change them on Project Details, never on Context. A Screens task works in the file it names; when it names none, the App file, or the only one there is.
- The Portal's files are [Warehaus Portal Design System](https://www.figma.com/design/E9GFLqViSvJOhiykGlZP62/Warehaus-Portal-Design-System) (`E9GFLqViSvJOhiykGlZP62`) and [Warehaus Studio App](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio-App) (`TS3DcaCgrIdYf0jhvnMy3k`). Page IDs are in `AGENTS.md`.
- Order: Design system tasks, Peter publishes and presses Published, Screens tasks, Peter approves the designs, build. No publish stop when the library did not change.
- Agents never publish a library, and never draw a stand-in for a part that is missing or unpublished: they stop and name it.
- No other Figma file.

## Code graph (graphify)

Local only. Never Graphify Cloud, and no semantic pass over docs or images.

- To find where a symbol is defined or what calls it, run `graphify explain "<symbol>"` from `apps/portal` before grepping. Then read the file it points to before editing.
- Do not use `graphify path` or `graphify query` to trace Convex flows. The graph does not follow `ctx.scheduler.runAfter`, `ctx.runMutation`, `ctx.runQuery` or `ctx.runAction` through `internal.*`, so "no path" proves nothing. Grep for those.
- The graph is not committed. If `apps/portal/graphify-out/` is missing or stale, run `graphify update .` in `apps/portal` (about 6 seconds, no LLM).

## Agent skills

### Issue tracker

Work is tracked as Portal milestones and their tasks, not GitHub Issues. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root, created when the first term or decision is settled. See `docs/agents/domain.md`.
