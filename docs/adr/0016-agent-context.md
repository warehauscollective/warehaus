# ADR-0016: Agent context: one module, sliced per job kind

Status: Accepted, Peter, 2026-12-27. Settled in the Milestone workflow architecture review (candidate 4). To be built in the Portal milestone "Agent context" (Warehaus Portal).

## Context

The server gathered context in two places (`milestoneContext` for runner jobs, `readProjectContext` for the Context tab, MCP and grilling), and six prompts each picked fields their own way. The planner and build tasks never saw the project brief or glossary; the design check was sent the design-system link but never read it; the 9.5k-character design-system protocol rode on every claim payload but only design tasks used it; no agent saw milestone resources; a grilling prompt could reach hundreds of KB; the no-marked-link fallback lived in the runner, the protocol text and the UI.

## Decisions

1. **One Agent context module in Convex** decides, per job kind, which sections a prompt gets, in what order and within what budget. MCP `get_project_context` and the Context tab read it as a full view.
2. **Sections per kind:**

   | Kind | Project brief | Glossary | Decisions | Milestone brief | Sources | Design-system link | Protocol | Resources |
   |---|---|---|---|---|---|---|---|---|
   | Planning | yes | yes | yes | yes | yes | yes | no | yes |
   | Build task | short | yes | no | yes | yes | no | no | yes |
   | Design task | short | yes | no | yes | yes | yes | yes | yes |
   | Design check | no | no | no | yes | no | yes | no | no |
   | Cursor build | short | yes | no | yes | yes | if visual | no | yes |
   | Assist | yes | yes | no | form text | no | no | no | no |
   | Grilling | yes | yes | yes | yes | yes | yes | no | yes |

   Short is the brief's first section, at most 1.5k characters. Resources are title and link only.
3. **Budgets** (characters of context): planning 16k, build task 6k, design task 6k plus the protocol, Cursor build 6k, assist 6k, grilling 40k. Over budget, the glossary keeps terms named in the milestone or task text first, then the rest alphabetically; decisions keep the newest first; a trimmed section ends "N more: call get_project_context".
4. **Fixed order, most stable first**: protocol, project brief, glossary, decisions, milestone, task, so prompt caching reuses the opening across a milestone's tasks.
5. **One design-system rule.** The marked source link is the design-system file; with none marked, the module lists the Figma sources. The dead `projects.designSystemUrl` field goes, and the runner and protocol text stop repeating the fallback. Amended 2026-12-27 (Deploy fix: 64ab4ba): the field goes in two steps. Dropping it from the schema while a production project still held it made Convex refuse the push. Now it stays `v.optional(v.string())`, never read, and `projectSourceLinks:clearLegacyDesignSystemUrl` marks the matching Figma link when none is marked and unsets the field; every source-link save unsets it too. The schema drops it in a later milestone, once no production project holds it.
6. **Templates stay on the runner** (`tools/runner/prompts/*.md`) and are filled from the server's sections by one shared fill function.
7. **No protocol break.** The claim payload gains a `context` field that newer runners prefer and older ones ignore; the old fields go one release later.

## Consequences

- Plans and builds see the project brief and glossary; non-design jobs stop carrying the protocol.
- Prompt size has a ceiling per kind, and a context rule changes without a runner release.
