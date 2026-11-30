# Warehaus agent instructions

Heading font: **Eurostile**. The brand block in `CLAUDE.md` stays as written.

## Milestone Build Protocol

Standing rule. Approved by Peter in Grok Bot (Portal room), 2026-11-17, 11:46 AM ET. Source: Notion task "Protocol: milestone-first builds with local Mac preview" and the Milestone Build Protocol SOP under Build Protocol - Idea to Shipped.

Every plan or feature follows this. Cursor agents, Claude agents, and Grok bots use the same rule.

### Work

- Every change belongs to a Portal milestone, or a task inside one. Nothing is coded without that link.
- One pull request per milestone. It names the milestone and its `Milestone-Id`, and carries every task's commits. The runner opens it this way, and an agent working outside the runner does the same.
- Design tasks come first, in Dark and Light at 1440 and 390. The Figma screens and the spec are tasks before any build task. Peter approves the plan and the design in Grok Bot or the Portal before build starts. Every task has a kind, Design or Build (ADR-0008). A milestone with a design task is a visual milestone: the runner works only its design tasks until Peter approves the designs, and Building shows its phase (Designs, Waiting on design approval, Build). When the last design task is done, an Approve designs Ask opens on Peter. In the Portal he presses Approve designs or Request design changes in the milestone tile's Status box (Idea to Building only). Both buttons show only on a visual milestone with at least one design task done; a milestone with no design task, or with none done yet, has no Approve designs button and the Portal refuses the approval. Approve designs saves who and when, unlocks build and closes the Ask. Request design changes adds design tasks that name what they revise and keeps build locked. Neither changes Status, merges or deploys.
- Dev updates: when the runner builds, its feed events (run, commit, blocked, Ready to Ship) are the dev updates, and the pull request link is stored on the milestone. Do not post them by hand. An agent working outside the runner posts a milestone note with the next action and the pull request link.
- Product Design Lead checks the build against Figma from screenshots (Dark and Light, desktop and phone) and posts pass or fixes on the milestone. Then Peter opens the build.
- Peter's feedback becomes iteration tasks in the same milestone ("Iteration N: …"). If the design changes, Product Design Lead updates Figma first so Figma and the build match. Rebuild and preview again on his Mac.

### Milestone status

- A milestone has one field, Status: Idea, Planning, Awaiting Go, Building, Ready to Ship, Shipped, Parked.
- Every status write goes through `changeMilestoneStatus()` in `apps/portal/convex/_lib/milestoneLifecycle.ts`. It applies the rules in `transitionMilestone()` (`apps/portal/convex/_lib/milestoneStatus.ts`), writes one activity row and runs the entry and exit effects.
- Awaiting Go means the plan is ready and waits for staff to press Go. Only staff in the Portal can move a milestone to Building.
- Shipped means merged to `main`, or closed by staff with Mark complete. It never means deployed.
- Staff can set Shipped when every task that is not Parked is Done. The play button never moves to Shipped.
- A milestone with an open pull request (a link stored, not merged) is the exception (ADR-0009 decisions 8 and 13): the status menu, Mark complete, the staff API, MCP and AI are refused with "Only Peter can ship". Peter's `milestones.ship` starts a merge run and Status stays Ready to Ship; while it runs every other status change is refused. A merged milestone cannot leave Shipped. The merge runs in `.github/workflows/portal-merge.yml`: the job that runs branch code holds no secret, and a separate job merges through the GitHub API, deletes the branch and reports with `scripts/merge-report.mjs`. It never deploys, and no agent starts it by hand. The Portal side is `apps/portal/convex/merges.ts`: `dispatch` starts the workflow, the signed `/merge-run` route takes its reports, and a run with no report in 30 minutes is failed. On merged the milestone moves to Shipped in Peter's name with the merge commit stored, and Deploy to main counts it. A conflict or a failed check adds the task "Bring the branch up to date with main" and moves the milestone to Building. Any other failure stays at Ready to Ship with an Ask on Peter, and his `merges.retryShip` starts the next attempt. A pull request is linked to its milestone by its `milestone/<slug>` branch; when no milestone owns the branch, a title ending "(Portal milestone: <name>)" links it to the milestone of that name on the same repository, unless that milestone has another pull request, two share the name, or the branch is in a fork (A7, `milestoneForInbound()` in `apps/portal/convex/sync/inbound.ts`). A pull request merged on GitHub outside the Portal still ships the milestone, recorded as "Merged on GitHub", once every task that is not Parked is Done; with a task still open the merge is stored and Status stays where it is, and a merge run on that milestone is cleared with the Ask it left on Peter, since nothing is left to retry. Entering Shipped clears the merge run and closes the Ask a failed merge left on Peter. The workflow has a dry run in `scripts/portal-merge-workflow.test.mjs` (`npm run test:merge-report`): it runs the workflow's own step scripts against a throwaway git repository, a stand-in `gh` and a local server, and reaches neither GitHub nor Convex. Change the workflow and the dry run together. After the merge each runner that ran the milestone removes its own copies of the branch (the worktree and the local `milestone/<slug>`): the Portal lists them on the runner's claim and ping (`cleanup`, from `branchCleanups`, queued only for a Shipped milestone with a merge time), `cleanupMilestoneBranch()` in `tools/runner/src/repo.mjs` removes them without forcing, and the runner's `/agent/branch-cleanup` report posts "Branch cleaned up · code is on main". A dirty worktree, an unpushed commit, a branch still on origin or a run in progress keeps everything in place, with the reason in the feed. In the Portal, Peter picking Shipped on such a milestone opens the confirm step and calls `milestones.ship`; other staff see the option disabled with "Only Peter can ship". Until both merge secrets are set the merge stays hidden (decision 24): the view carries `shipNotSetUp`, Peter gets no confirm step and no Retry, and his Shipped option is disabled with "Shipping from the Portal is not set up yet". Staff see "Merging…" with the status locked, a failed merge with its reason, the log link and Retry (Peter only), and after the merge the on-main, not-deployed line. The merge run reaches staff as `mergeRun` in the milestone view and never reaches clients. Fixture states: `/preview?ship=confirm|not-set-up|locked|merging|failed|shipped`, with `-staff` for other staff and `&details=ship` for the milestone page.
- The play button moves one step: Idea, Planning, Awaiting Go, Building, Ready to Ship. No play on Ready to Ship, Shipped, or Parked.
- Approval is not a status. It is the review result. Approve unlocks when Status is Ready to Ship and a preview is attached. Request changes from the Portal moves Status back to Building. From chat it moves to Awaiting Go today; decision 0018 sends both to Building.
- The staff API and MCP return and accept `status`. `stage` and `workStatus` are aliases for one release.

### Preview

- There are two previews. Peter always approves from the local one. Decided by Peter, 2026-11-20 and 2026-11-21.
- Local: a build on his Mac against shared dev Convex `graceful-mastiff-960`. This is the link in every approval request.
- Vercel: a branch preview for staff only. It is never the link Peter is asked to approve from. It also runs against shared dev Convex. The Portal starts it on every entry into Ready to Ship from an earlier status, once per iteration, by any path (runner, play, status menu, staff API), and the workflow stores its link on the production milestone through the signed `/review-preview` route, which takes the link and nothing else (ADR-0005, amendment of 2026-11-27). It needs a pull request on the milestone and Peter's two secrets in production Convex (`LOCAL_DEV.md`, "Review preview secrets").
- Never production Convex `unique-turtle-383`, for either preview.
- On his Mac, from the repo root: `npm run preview:pr -- <branch>`.
- That command fetches and checks out the branch, installs dependencies, and starts the portal dev server. It prints the localhost URL (port 3100 unless `PORTAL_PORT` is set).
- It refuses to start if the Convex URL is production: `unique-turtle-383`, a `prod:` deployment, a Vercel host, or any other Convex host that is not shared dev `graceful-mastiff-960`.
- It does not start `convex dev` and does not push Convex functions. Do not leave a `convex dev` process running for a preview.
- Send the localhost link and the approval request in Grok Bot chat. He can approve or request changes there or in the Portal.

### Approval

- Nothing merges, and nothing goes live, until Peter approves in Grok Bot chat or the Portal.
- Shipped merges (ADR-0009, built in the milestone Shipped status trigger). Peter moving a milestone with an open pull request to Shipped in the Portal is his approval and the merge: `.github/workflows/portal-merge.yml` merges `main` into the branch, runs type check, lint and tests, squash-merges the pull request as `<milestone name> (Portal milestone: <name>)` and deletes the branch on GitHub. The Portal then posts the deploy instructions as a feed line and a milestone note ("Pull request #N merged · <commit> · On main · Not deployed · Peter presses Deploy to main on the project page"), and the workflow comments the same line on the pull request. Each runner that ran the milestone then removes its worktree and its local branch. Nothing in this deploys.
- Who merges (ADR-0009, amendment A11). The standing rule changes only after the first successful merge from the Portal, which is Peter shipping a throwaway docs-only milestone (A10; the check is in the ADR's amendment of 2026-11-29). Until then a milestone pull request merges on Peter's word in chat or the Portal. The rule then reads: "Peter moving a milestone to Shipped in the Portal is the only way a milestone pull request merges. Agents never merge one, even when asked. A pull request that belongs to no milestone still merges on Peter's word in chat." If the Portal merge is broken, Peter can lift the rule in chat for one named pull request (A12). An agent never starts `portal-merge.yml` by hand, before or after.
- Peter never approves in Notion. He does not give the OK in Notion, and he does not interact with Notion directly.
- Agents record his decision in the Portal on his behalf, with the date and where he said it: a milestone review, an Ask answer, or a project decision. Never in Notion.
- After that approval, the code can merge and the milestone can close: Peter ships it in the Portal, as above. Merging does not deploy. Production deploys only when Peter presses Deploy to main on the Warehaus Portal project page (ADR-0009, live since 2026-11-27): the GitHub `portal-deploy` workflow deploys Convex then Vercel from one `main` commit. "deploy main" in chat is retired and agents never deploy, even when asked: no `vercel`, no `convex deploy` to production, and no starting the workflow by hand.

### Asks

Decided by Peter, 2026-11-25. Full record: `docs/adr/0006-multi-platform-portal.md`.

- An Ask is a milestone note that waits on one named staff member: an approval request or a blocked task. See `GLOSSARY.md`.
- The Portal shows an open Ask as Needs you to the person it waits on.
- Approval Asks wait on Peter, the only approver. Blocked Asks wait on Peter until milestones or tasks have an owner.
- Agents read open Asks with `list_asks`, with an optional `person` (`docs/portal-mcp.md`). `list_needs_peter` is the old name and answers for one release.
- Say Ask in code, notes and docs. ADR-0001 and ADR-0005 keep the old wording as historical records.

### Decided, not built yet

Settled with Peter in the milestone lifecycle grilling on 2026-11-26: Portal project decisions 0016 to 0026, in the Ship and deploy grilling the same day (`docs/adr/0007-ship-and-deploy-from-the-portal.md`), and in the Shipped and Deploy to main grilling on 2026-11-27 (`docs/adr/0009-shipped-merges-deploy-to-main.md`), which replaces the Ship and deploy button. The first two are drawn in the FigJam board Warehaus Studio, UserFlows section 4. Until each milestone below ships, the code works as described above.

- On a visual milestone, a Product Design Lead check runs as a runner job at Ready to Ship; Peter's approval Ask opens on pass. Milestone: Product Design Lead check.
- A status change has the same effects whichever path makes it, requested changes always go to Building as top-level iteration tasks, and a milestone's tasks follow its status. Milestone: Same effects on every status path.
- Preview link on the tile (ADR-0009): built in pull request 228: every entry into Ready to Ship starts the Vercel branch preview and its link is written to the production milestone. Still to build: pushing the branch's Convex code to shared dev `graceful-mastiff-960` and saying which branch's backend dev runs, "Backend push failed" with the log link, the Notion warning on the tile, keeping the preview until Shipped then deleting it and pushing dev back to `main`, and Retry on production (it works on shared dev only today). Once those are built Peter approves from that link and the local preview becomes optional; until then he approves from the local preview, as above. Milestone: Preview link on the tile.
- Shipped merges (ADR-0009, amendment of 2026-11-28): one part is not built. There is no one-time cleanup of milestones already Shipped with an open pull request (A13). The record of what is built is in `docs/adr/0007-ship-and-deploy-from-the-portal.md`, "Built, 2026-11-29". Milestone: Shipped merges the pull request.
- Deploy to main (ADR-0009): first version built in the milestone Deploy to main. A counter of Shipped milestones not yet deployed and a Deploy to main button sit on the project page. Only Peter presses it; the GitHub `portal-deploy` workflow deploys Convex then Vercel from one `main` commit and reports each step to the Portal, which stores the deployed commit. Peter set the secrets (`docs/deploy-to-main-setup.md`) and his first run from the button succeeded on 2026-11-27, so it is now the only production deploy path, as the approval rules above say. Still to build: deploy notes, manual-step checkboxes, and clients seeing Ready to Ship until deployed. Warehaus Portal project only, until other projects have a deploy setting.

### Convex

Keep Convex usage low: indexed reads, bounded pagination, no whole-table scans, skip no-op writes, no lingering `convex dev`.

Do not target production `unique-turtle-383`. Do not pass `--prod`. Do not run `npx convex deploy`. Cloud agents do not run `npm run dev:local`, `npm run dev:convex`, or `npx convex dev`.

### Open item

Shared dev still uses the production Notion token. A local preview that writes can touch the real Warehaus Notion. The test Notion spec is coming. Until that exists, treat a preview write as a write to live Notion.

## Clients and platforms

Decided by Peter, 2026-11-25. Full record: `docs/adr/0006-multi-platform-portal.md`.

- Convex is the one API for every client: web, the Mac app, and the later Expo app. Put new product logic in Convex or `packages/*`, never in a Next page. The Next server routes (auth, MCP, Notion sync, webhook) stay server-only.
- New code takes the tenant from the signed-in user, not from host headers alone, so a native client can pass it.
- Pages and components never import `@warehaus/native-bridge` or read the user agent. Ask `useShell()` what the shell can do. Only the shell sync module in `PortalShell` talks to the bridge.
- A change to a bridge message changes the TypeScript copy, the Swift copy and `packages/native-bridge/fixtures/messages.json` in the same pull request.

## Design source

One Figma file holds every Portal design: [Warehaus Studio](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=689-31057) (file key `TS3DcaCgrIdYf0jhvnMy3k`). Read it through the Figma connector before building or changing a screen.

| Portal tab | Figma page | Link |
|---|---|---|
| Dashboard | Portal - Dashboard | [689:31056](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=689-31056) |
| Projects (project, milestone and task pages) | Portal - Projects | [689:31057](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=689-31057) |
| Resources | Portal - Resources | [689:31058](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=689-31058) |
| Activity | Portal - Activity | [689:31059](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=689-31059) |
| Account | Portal - Account | [689:31060](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=689-31060) |
| Core / Components (the component library) | Portal - Component Library | [151:5387](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=151-5387) |

- Sign-up and invite screens are on Portal - Onboarding (`689:31055`). The two Archive pages are history: do not build from them.
- The file follows the Figma protocol in `docs/design/figma-protocol.md` (ADR-0006). Read it before editing the file. In short:
  - The library is Atoms, Molecules and Organisms. An organism only one tab uses lives in that page's Local components until a second tab needs it.
  - Components carry the states. A state is a variant in the component set, never its own screen. One canonical screen per view, built from instances only.
  - Each screen is 1440 Dark and 390 Dark, hand built and made components, plus 1440 Light and 390 Light as instances on the Light variable mode.
  - Each tab page has one section per screen (SCREEN and OVERLAYS rows), then Local components, then Exploration for options and proposals.
- Iterate in place: change the screen or the component and add a line to the section's Changelog. Do not start a new page, a new file, or a parallel copy of a screen, and do not publish the library. Old frames move to Archive, never deleted, and every move goes in `docs/design/figma-id-map.md`.
- A component comes from Portal - Component Library or the page's Local components. If a screen needs one that is not there, Product Design Lead adds it to the right tier first.
- Design comes first (see Work above): Dark and Light at 1440 and 390, approved by Peter before build. The approval request links the changed component sets and the one canonical screen. If a build shows the design is wrong, the component or frame is updated first, then the code.
- Copy in the build matches the frame, character for character. When the two differ, say so on the milestone. Do not pick one quietly.


## Testing Convex handlers

Test a Convex function through its real handler, against the in-memory ctx in `apps/portal/convex/_lib/memoryCtx.testkit.ts`. Do not build a fake `db` in a test file.

```ts
const t = memoryCtx();
const orgId = t.seed('clients', { /* a full, valid row */ });
const result = await t.call(advance, { milestoneId, expectedStatus: 'Building' }, { as: 'staff' });
assert.equal(t.row(milestoneId)?.status, 'Ready to Ship');
```

- `call(fn, args, { as, respond })` runs a query, mutation or action handler. `as` is `'staff'`, `'peter'`, `'client'` or `{ authUserId }`, and seeds that contact. No `as` means signed out. `callHttp(fn, request, { respond })` runs an `httpAction` with an action ctx. Do not reach for `fn._handler`.
- What it enforces, as Convex does:
  - A `withIndex` names an index in `schema.ts`, and its `eq` fields are a leading prefix of that index.
  - Arguments match the function's `args` validator. Every seeded or written row matches its table in `schema.ts`.
  - Ids are table scoped. `unique()` throws on two rows. A write to a missing row throws.
  - A handler that throws leaves no write and no scheduled call behind.
- What it records, without running or refusing:
  - `t.scheduled`: scheduler calls, by function name.
  - `t.runs`: `runQuery`, `runMutation` and `runAction` calls. An action test answers them with `respond`. A call into a component, such as Better Auth's `adapter.findOne`, is named by its reference path.
  - `t.reads`: every query read, with the `limit` of a `take` or a page. `t.reads.unbounded()` lists `.collect()` and async iteration, and `t.reads.unindexed()` lists reads with no index. A test on a path that should be bounded asserts both are empty. `t.reads.gets` lists every id passed to `db.get`, so a test can prove a row was never read.
- Do not loosen the adapter to make a test pass. If a moved test fails because the code breaks a rule, fix the code when the fix is small. Otherwise add an iteration task to the milestone and mark the test `todo` with the reason.
- Source text checks (`readFileSync` plus a regex on a source file): keep one only when it proves something is absent, such as no client read of agent tables, no `notionOutbox` write from a detail mutation, or no direct Notion write outside the Notion client. A check that some call or name is present is a behaviour test waiting to be written. Replace it with one through `call`.
- Convex skips any file whose name has more than one dot, so `*.testkit.ts` never deploys.
