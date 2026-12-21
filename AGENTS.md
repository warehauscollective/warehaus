# Warehaus agent instructions

Heading font: **Eurostile**. The brand block in `CLAUDE.md` stays as written.

## Milestone Build Protocol

Standing rule. Approved by Peter in Grok Bot (Portal room), 2026-11-17, 11:46 AM ET. Source: Notion task "Protocol: milestone-first builds with local Mac preview" and the Milestone Build Protocol SOP under Build Protocol - Idea to Shipped.

Every plan or feature follows this. Cursor agents, Claude agents, and Grok bots use the same rule.

### Work

- Every change belongs to a Portal milestone, or a task inside one. Nothing is coded without that link.
- One pull request per milestone. It names the milestone and its `Milestone-Id`, and carries every task's commits. The runner opens it this way, and an agent working outside the runner does the same.
- Design tasks come first, in Dark and Light at 1440 and 390. The Figma screens and the spec are tasks before any build task. Peter approves the plan and the design in Grok Bot or the Portal before build starts. Every task has a kind, Design or Build (ADR-0008). A milestone with a design task is a visual milestone: the runner works only its design tasks until Peter approves the designs, and Building shows its phase (Designs, Waiting on design approval, Build). When the last design task is done, an Approve designs Ask opens on Peter. In the Portal he presses Approve designs or Request design changes in the milestone tile's Status box (Idea to Building only). Both buttons show only on a visual milestone with at least one design task done; a milestone with no design task, or with none done yet, has no Approve designs button and the Portal refuses the approval. Approve designs saves who and when, unlocks build and closes the Ask. Request design changes adds design tasks that name what they revise and keeps build locked. Neither changes Status, merges or deploys. Setup gate: when a milestone has a design task whose title starts 'Set up design system', the runner works only that task until Peter approves it; his Approve designs press then approves the design system (`designSystemApprovedAt`), the screen design tasks run, and build stays locked until he approves the designs as usual.
- Dev updates: when the runner builds, its feed events (run, commit, blocked, Ready to Ship) are the dev updates, and the pull request link is stored on the milestone. Do not post them by hand. An agent working outside the runner posts a milestone note with the next action and the pull request link.
- The Product Design Lead check is a runner job, not a step anyone does by hand (decision 0021). When a visual milestone enters Ready to Ship, the Portal sets its design check to pending and holds Peter's approval Ask. The runner starts the branch's build against shared dev, screenshots the screens the milestone changed in Dark and Light at 1440 and 390, compares them with the Figma screens and reports pass or fail with its findings and the screenshots. No agent posts a pass or a list of fixes on the milestone by hand.
  - Pass: Peter's approval Ask opens. Then Peter opens the build.
  - Fail: the Portal adds one iteration task per finding ("Iteration N: …"), moves the iteration on by one and sends the milestone back to Building. The check runs again when the milestone next enters Ready to Ship.
  - Could not run: no result is recorded, the reason goes to the feed, and the Ask stays closed until a staff member marks the check by hand or the milestone next enters Ready to Ship.
  - By hand: any Warehaus staff member can mark the check passed or failed with a reason, through `milestones.overrideDesignCheck`. Who, when and why go on a staff-only Activity row. There is no button for it yet.
  - A milestone with no design task gets no check; its approval Ask opens on entering Ready to Ship.
  - How the runner works it: `tools/runner/README.md`, "The design check". Record: `docs/adr/0005-runner-takes-work-from-production.md`, amendments of 2026-11-29.
- Grilling happens in the Portal (ADR-0010): Grill first on a milestone and Start grilling on a project open the grilling modal, the runner's Claude Code CLI writes each round of questions (only a runner that claims with `grilling: true`), and staff answer there. The Portal runs no model. The MCP grilling tools stay for bots.
- Peter's feedback becomes iteration tasks in the same milestone ("Iteration N: …"). If the design changes, Product Design Lead updates Figma first so Figma and the build match. Rebuild and preview again on his Mac.

### Milestone status

- A milestone has one field, Status: Idea, Planning, Awaiting Go, Building, Ready to Ship, Shipped, Parked.
- Every status write goes through `changeMilestoneStatus()` in `apps/portal/convex/_lib/milestoneLifecycle.ts`. It applies the rules in `transitionMilestone()` (`apps/portal/convex/_lib/milestoneStatus.ts`), writes one activity row and runs the entry and exit effects.
- Awaiting Go means the plan is ready and waits for staff to press Go. Only staff in the Portal can move a milestone to Building. One exception: when a staff member approves the code fix plan of Troubleshoot & fix on a failed deploy (the second press), the Portal opens the Deploy fix milestone at Building, since that approval is the Go (ADR-0009, amendments of 2026-12-15 and 2026-12-20). From there a Deploy fix moves through Ready to Ship, Peter's approval and the Shipped merge like any milestone; when its merge lands and `main` holds nothing new except the fix, the Portal starts the redeploy by itself (see Deploy to main below).
- Shipped means merged to `main`, or closed by staff with Mark complete. It never means deployed.
- Staff can set Shipped when every task that is not Parked is Done. The server play (`milestones.advance`, `nextStatus()`) never moves to Shipped. In the Portal, play on Ready to Ship is the Shipped pick: it calls the same path as picking Shipped in the status menu and follows the same rules.
- A milestone with an open pull request (a link stored, not merged) is the exception (ADR-0009 decisions 8 and 13): the status menu, Mark complete, the staff API, MCP and AI are refused with "Only Peter can ship". Peter's `milestones.ship` starts a merge run and Status stays Ready to Ship; while it runs every other status change is refused. A merged milestone cannot leave Shipped. The merge runs in `.github/workflows/portal-merge.yml`: the job that runs branch code holds no secret, and a separate job merges through the GitHub API, deletes the branch and reports with `scripts/merge-report.mjs`. It never deploys, and no agent starts it by hand. The Portal side is `apps/portal/convex/merges.ts`: `dispatch` starts the workflow, the signed `/merge-run` route takes its reports, and a run with no report in 30 minutes is failed. On merged the milestone moves to Shipped in Peter's name with the merge commit stored, and Deploy to main counts it. A conflict or a failed check adds the task "Bring the branch up to date with main" and moves the milestone to Building. Any other failure stays at Ready to Ship with an Ask on Peter, and his `merges.retryShip` starts the next attempt. A pull request merged on GitHub outside the Portal still ships the milestone, recorded as "Merged on GitHub". After the merge each runner that ran the milestone removes its own copies of the branch (the worktree and the local `milestone/<slug>`): the Portal lists them on the runner's claim and ping (`cleanup`, from `branchCleanups`, queued only for a Shipped milestone with a merge time), `cleanupMilestoneBranch()` in `tools/runner/src/repo.mjs` removes them without forcing, and the runner's `/agent/branch-cleanup` report posts "Branch cleaned up · code is on main". A dirty worktree, an unpushed commit, a branch still on origin or a run in progress keeps everything in place, with the reason in the feed. In the Portal, Peter picking Shipped on such a milestone opens the confirm step and calls `milestones.ship`; other staff see the option disabled with "Only Peter can ship". While the merge runs the status control itself reads "Merging…" (on the tile and the milestone page, no note below it) and stays locked; staff see a failed merge with its reason, the log link and Retry (Peter only), and after the merge the on-main, not-deployed line. The merge run reaches staff as `mergeRun` in the milestone view and never reaches clients. Fixture states: `/preview?ship=confirm|locked|merging|failed|shipped`, with `-staff` for other staff and `&details=ship` for the milestone page.
- The play button moves one step: Idea, Planning, Awaiting Go, Building, Ready to Ship. No play on Shipped or Parked. On Ready to Ship the play replaces the status chevron, on the tile and on the milestone page, and is the Shipped pick, not a server advance: it reads "Move to Shipped", is disabled with the open tasks while the milestone cannot close, is disabled with "Only Peter can ship" for other staff on an open pull request, opens Peter's ship confirm step on an open pull request, and is hidden while a merge runs.
- Approval is not a status. It is the review result. Approve unlocks when Status is Ready to Ship and a preview is attached. On a visual milestone the approval Ask also waits for the design check to pass. Request changes from the Portal moves Status back to Building. From chat it moves to Awaiting Go today; decision 0018 sends both to Building.
- A commit pushed to the branch after approval (from Mogbot or anywhere) sends approval back to unreviewed at Ready to Ship. At Ready to Ship every new commit on the branch posts "Branch updated · <sha7>" in the feed, from GitHub's pull request event or the Vercel build, whichever lands first (`apps/portal/convex/sync/inbound.ts`). When the milestone was approved and the approved review names another commit, approval goes back to unreviewed, the feed says "New commit after approval · approve again", and Peter's approval Ask reopens. He approves the same iteration again, and that review replaces the reset one.
- The staff API and MCP return and accept `status`. `stage` and `workStatus` are aliases for one release.

### Preview

- There are two previews. Peter always approves from the local one. Decided by Peter, 2026-11-20 and 2026-11-21.
- Local: a build on his Mac against shared dev Convex `graceful-mastiff-960`. This is the link in every approval request.
- Vercel: a branch preview for staff only. It is never the link Peter is asked to approve from. It also runs against shared dev Convex, and its workflow first pushes the branch's Convex code there (ADR-0009 decisions 3, 4 and 6, built in the milestone Preview backend on shared dev). One branch's backend runs on shared dev at a time, and the review card says which: "Shared dev is running this branch's backend", or "Shared dev is now running the backend from <branch>" once another branch has replaced it. A failed push does not stop the preview: the card says "Backend push failed" with View log, in every build phase, and a failed push never holds shared dev. If the stored log link is not an Actions run of this repository, the card says "Backend push failed · log unavailable" with no link. The preview lives until Shipped, not until approval. At Shipped it is deleted, and when the pull request closes the workflow pushes `main`'s backend back to shared dev if that branch still held it. The push needs Peter's dev-only key `CONVEX_DEV_DEPLOY_KEY` in GitHub (`LOCAL_DEV.md`, "Set `CONVEX_DEV_DEPLOY_KEY`"); without it the push is skipped and the preview still builds. The Portal starts it on every entry into Ready to Ship from an earlier status, once per iteration, by any path (runner, play, status menu, staff API), and the workflow stores its link on the production milestone through the signed `/review-preview` route, which takes the link and nothing else (ADR-0005, amendment of 2026-11-27). It needs a pull request on the milestone and Peter's two secrets in production Convex (`LOCAL_DEV.md`, "Review preview secrets").
- Never production Convex `unique-turtle-383`, for either preview.
- The runner starts and stops the local preview by itself (milestone Local Preview, runner protocol 8). Nobody types a command. The runner that builds the milestone hosts its preview on its own Mac: it starts when the runner first claims a task on the milestone in Building, runs through Ready to Ship, and stops when the milestone moves to Shipped, Parked, Planning or Awaiting Go, or when the runner is paused or removed. It starts again if the milestone returns to Building.
- Each preview runs from its own git worktree of the milestone branch, apart from the build folder, on its own port from 3100 up. A runner hosts at most 2 at once; when a third would start, the one that started first stops with "Stopped to make room for <milestone>". After every push the runner fast-forwards the preview worktree, reruns `npm install` only when `package-lock.json` changed, and Next hot reloads. During Building it shows UI changes; Convex function changes show from Ready to Ship, once the Vercel preview has pushed them to shared dev.
- The runner reports the state only when it changes: Starting, Live, Stopped or Failed. No timed writes. On the tile (staff only, `apps/portal/src/components/projects/LocalPreview.tsx`) the button belongs to Building and Ready to Ship and is dimmed at every other status. It opens the link only at Live; Starting… is not clickable; Stopped and Failed show the reason and Start again (`milestones.startLocalPreviewAgain`). The Details button opens the Local preview panel: the hosting Mac (the link opens only there), the Convex-from-Ready-to-Ship line and the shared dev Notion warning. Staff can still set, edit or clear the link by hand there; a hand link is never overwritten by the runner. Clients see none of it.
- Older runners (before protocol 8): in Building and Ready to Ship the button opens the default http://localhost:3100/, and the panel says the runner needs updating and shows `npm run preview:pr -- <branch>` to copy.
- By hand, on any Mac, from the repo root: `npm run preview:pr -- <branch>`. It fetches and checks out the branch, installs dependencies, and starts the portal dev server. It prints the localhost URL (port 3100 unless `PORTAL_PORT` is set). With `--follow` it checks origin about every 60 seconds, fast-forwards, reruns `npm install` only when `package-lock.json` changed, and lets Next hot reload.
- The automatic preview and `preview:pr` share the same guards. Both refuse to start if the Convex URL is production: `unique-turtle-383`, a `prod:` deployment, a Vercel host, or any other Convex host that is not shared dev `graceful-mastiff-960`.
- Neither starts `convex dev` or pushes Convex functions, and the local preview starts no Vercel builds. Only the Vercel preview workflow pushes a branch's backend to shared dev, so a local preview runs against whichever branch's backend shared dev holds at that moment. Do not leave a `convex dev` process running for a preview.
- Fixture states for the tile, on `/preview` with fixtures on: `?localPreview=dimmed`, `starting`, `live`, `live-other-mac`, `stopped`, `failed`, `legacy` (older runner) and `manual` (a link set by hand). Each puts the first milestone in that state.
- Send the localhost link and the approval request in Grok Bot chat. He can approve or request changes there or in the Portal.

### Approval

- Nothing merges, and nothing goes live, until Peter approves in Grok Bot chat or the Portal.
- Shipped merges (ADR-0009, built in the milestone Shipped status trigger). Peter moving a milestone with an open pull request to Shipped in the Portal is his approval and the merge: `.github/workflows/portal-merge.yml` merges `main` into the branch, runs type check, lint and tests, runs the Mac supervisor tests (`swift test` in `apps/mac`, job `mac-check` on macOS, no secret) when the branch changes `apps/mac`, `tools/runner` or `packages/native-bridge/swift`, squash-merges the pull request as `<milestone name> (Portal milestone: <name>)` and deletes the branch on GitHub. The Portal then posts the deploy instructions as a feed line and a milestone note ("Pull request #N merged · <commit> · On main · Not deployed · Peter presses Deploy to main on the project page"), and the workflow comments the same line on the pull request. Each runner that ran the milestone then removes its worktree and its local branch. Nothing in this deploys. A failed Mac supervisor test is a failed check ("Mac supervisor tests failed on the branch merged with main." plus the first failing line): the milestone gets the up-to-date task and goes back to Building. The same tests run on pull requests that touch the Mac app, the runner, the Swift native bridge or `portal-deploy.yml` (`runner-app-release.yml`, dry-run), and Deploy to main keeps them as the final guard.
- Who merges (ADR-0009, amendment A11). The standing rule changes only after the first successful merge from the Portal, which is Peter shipping a throwaway docs-only milestone (A10; the check is in the ADR's amendment of 2026-11-29). Until then a milestone pull request merges on Peter's word in chat or the Portal. The rule then reads: "Peter moving a milestone to Shipped in the Portal is the only way a milestone pull request merges. Agents never merge one, even when asked. A pull request that belongs to no milestone still merges on Peter's word in chat." If the Portal merge is broken, Peter can lift the rule in chat for one named pull request (A12). An agent never starts `portal-merge.yml` by hand, before or after.
- An approval covers one commit. A commit pushed to the branch after approval (from Mogbot or anywhere) sends approval back to unreviewed at Ready to Ship, and Peter approves again (see Milestone status).
- Peter never approves in Notion. He does not give the OK in Notion, and he does not interact with Notion directly.
- Agents record his decision in the Portal on his behalf, with the date and where he said it: a milestone review, an Ask answer, or a project decision. Never in Notion.
- After that approval, the code can merge and the milestone can close: Peter ships it in the Portal, as above. Merging does not deploy. Production deploys only when Peter presses Deploy to main on the Warehaus Portal project page (ADR-0009, live since 2026-11-27): the GitHub `portal-deploy` workflow deploys Convex then Vercel from one `main` commit. One exception (ADR-0009, amendment of 2026-12-20, T7): when a Deploy fix milestone merges, the failed deploy it fixes is still the newest run, and `main` holds nothing new except the fix, the Portal starts the redeploy by itself, recorded as started by the Portal on Peter's behalf. Otherwise it posts "Deploy fix merged · press Deploy to main" on the milestone and the Ask and waits for Peter's press. It never retries on a later failure. Whether this and staff Retry on a transient outage stand against the Peter-only rule is still open (ADR-0009, amendment of 2026-12-20). "deploy main" in chat is retired and agents never deploy, even when asked: no `vercel`, no `convex deploy` to production, and no starting the workflow by hand.

### Asks

Decided by Peter, 2026-11-25. Full record: `docs/adr/0006-multi-platform-portal.md`.

- An Ask is a milestone note that waits on one named staff member: an approval request or a blocked task. See `GLOSSARY.md`.
- The Portal shows an open Ask as Needs you to the person it waits on.
- Approval Asks wait on Peter, the only approver. Blocked Asks wait on Peter until milestones or tasks have an owner.
- Agents read open Asks with `list_asks`, with an optional `person` (`docs/portal-mcp.md`). `list_needs_peter` is the old name and answers for one release.
- Say Ask in code, notes and docs. ADR-0001 and ADR-0005 keep the old wording as historical records.

### Decided, not built yet

Settled with Peter in the milestone lifecycle grilling on 2026-11-26: Portal project decisions 0016 to 0026, in the Ship and deploy grilling the same day (`docs/adr/0007-ship-and-deploy-from-the-portal.md`), and in the Shipped and Deploy to main grilling on 2026-11-27 (`docs/adr/0009-shipped-merges-deploy-to-main.md`), which replaces the Ship and deploy button. The first two are drawn in the FigJam board Warehaus Studio, UserFlows section 4. Until each milestone below ships, the code works as described above.

- Product Design Lead check: the runner job, the recorded result, the approval Ask waiting for a pass, the iteration tasks on a fail and the staff override are built, as Work says above. Still to build: the Design check box on the milestone's review card, with the result, the screenshots, the findings and the override button (`docs/design/product-design-lead-check.md`). Milestone: Product Design Lead check.
- A status change has the same effects whichever path makes it, requested changes always go to Building as top-level iteration tasks, and a milestone's tasks follow its status. Milestone: Same effects on every status path.
- Preview link on the tile (ADR-0009): built in pull request 228: every entry into Ready to Ship starts the Vercel branch preview and its link is written to the production milestone. Built in the milestone Preview backend on shared dev: the preview workflow pushes the branch's Convex code to shared dev `graceful-mastiff-960`, the review card says which branch's backend shared dev runs and shows "Backend push failed" with the log link, and the preview is kept until Shipped, then deleted, with shared dev pushed back to `main`. Still to build: the Notion warning on the tile, and Retry on production (it works on shared dev only today). Once those are built Peter approves from that link and the local preview becomes optional; until then he approves from the local preview, as above. Milestones: Preview link on the tile, Preview backend on shared dev.
- Deploy to main (ADR-0009): first version built in the milestone Deploy to main. A counter of Shipped milestones not yet deployed and a Deploy to main button sit on the project page. Only Peter presses it; the GitHub `portal-deploy` workflow deploys Convex then Vercel from one `main` commit and reports each step to the Portal, which stores the deployed commit. Peter set the secrets (`docs/deploy-to-main-setup.md`) and his first run from the button succeeded on 2026-11-27, so it is now the only production deploy path, as the approval rules above say. Since the milestone More deploy options (ADR-0009 amendment of 2026-12-07), the button and the counter open the detailed Deploy modal (`apps/portal/src/components/projects/DeployModal.tsx`, spec `docs/design/deploy-modal.md`) in place of the simple confirm. A run has targets, Web (Convex then Vercel) and the Mac app (build, sign, notarize, publish on a macOS job), in any mix including the Mac app alone; both are ticked when the commits change `apps/mac` or `tools/runner`, otherwise the Mac app is greyed out with "No Mac app changes". The exact target rules are still open and live only in `deployTargetsAllowed()`. Before a run the modal shows the Shipped milestones with their pull request links, the commit range and count, the parts that change and the Mac app version current → new; during a run each step live with the GitHub run link; on failure the failed step and Retry (Peter only), which reruns the same commit and skips steps that already succeeded. History stays in the Deploys tab. Other staff open the modal read-only. Since the milestone Mac App Updates the two target boxes are one "Also release the Mac app" checkbox: web always goes while `main` is ahead, the box is ticked when Mac app or runner code changed since the last Mac app release and Peter can tick it to force one; at "0 to deploy" the button stays enabled and releases only the Mac app from the deployed commit. A failed Mac app release keeps the web deployed and offers Retry Mac release (Peter only, `deploys.retryMac`), in the modal and on the Deploys tab row. Fixture states: `/preview?deploy=ready|mac-off|mac-forced|mac-only|mac-only-zero|running|running-mac|failed|partly|failed-mac|failed-mac-web-done|resolve-queued|resolving|plan-ready|diagnosed|needs-peter|diagnosed-transient|fix-pr|resolve-failed|read-only&deployModal=open` (any state with `-staff` is the same state for staff other than Peter; `failed` is a Convex failure, `partly` Convex deployed and Vercel failed, and the Troubleshoot & fix states sit on the Partly deployed run), and `&details=deploy-fix` (or `deploy-fix-partly`) for a Deploy fix milestone's back-link, and `?deployLog=mac-failed`. On the Warehaus Portal project the counter and the button always show, even with nothing waiting (Idle reads "0 to deploy" with the button disabled), and the staff-only Deploys tab on the project page lists every run with its released milestones, its steps and its workflow link. Since the milestone Deployment Troubleshooting Flow (ADR-0009, amendment of 2026-12-20), a failed or Partly deployed run keeps a failure record (commit, failed step, run link, about the last 4 KB of the step's log, staff only) and opens an Ask on Peter, urgent when Partly deployed. Any staff member can press Troubleshoot & fix: the project's production runner diagnoses it read only (code fix with plan and expected files, transient outage with Retry, or needs Peter with exact steps), and a second press, Approve fix, opens the Deploy fix milestone. The Deploy fix's merge starts the redeploy by itself only when `main` holds just the fix (`deploys.redeployAfterFix`). Proof runs on shared dev only: `deploys.seedTestFailureRun` (refused on production) seeds a run marked `testFailure` that never dispatches, and `node scripts/deploy-test-failure.mjs` sends the recorded failed run (fixture `scripts/fixtures/deploy-failed-vercel.log`) to `graceful-mastiff-960` only. Still to build: deploy notes, manual-step checkboxes, and clients seeing Ready to Ship until deployed. Warehaus Portal project only, until other projects have a deploy setting.

### Convex

Keep Convex usage low: indexed reads, bounded pagination, no whole-table scans, skip no-op writes, no lingering `convex dev`.

Do not target production `unique-turtle-383`. Do not pass `--prod`. Do not run `npx convex deploy`. Cloud agents do not run `npm run dev:local`, `npm run dev:convex`, or `npx convex dev`.

### Open item

Shared dev still uses the production Notion token. A local preview that writes can touch the real Warehaus Notion. The test Notion spec is coming. Until that exists, treat a preview write as a write to live Notion.

### Resources

New resources need only a link or a file (Title is optional). Files go to Convex storage through the upload intent, never to Vercel Blob or Notion.

## Clients and platforms

Decided by Peter, 2026-11-25. Full record: `docs/adr/0006-multi-platform-portal.md`.

- Convex is the one API for every client: web, the Mac app, and the later Expo app. Put new product logic in Convex or `packages/*`, never in a Next page. The Next server routes (auth, MCP, Notion sync, webhook) stay server-only.
- New code takes the tenant from the signed-in user, not from host headers alone, so a native client can pass it.
- Pages and components never import `@warehaus/native-bridge` or read the user agent. Ask `useShell()` what the shell can do. Only the shell sync module in `PortalShell` talks to the bridge.
- A change to a bridge message changes the TypeScript copy, the Swift copy and `packages/native-bridge/fixtures/messages.json` in the same pull request.

## Design source

Every Warehaus project is designed in its own Figma **design-system file**, laid out and changed by the **design-system protocol** the Portal serves. Read it before any design task or Figma edit: MCP `get_design_system_protocol`, or `GET /api/v1/context/design-system`. Source: `apps/portal/convex/_lib/designSystemProtocol.ts`. Decision: ADR-0012 (amends ADR-0006). Do not restate the protocol here.

The Portal's design-system file is **[Warehaus Portal Design System](https://www.figma.com/design/E9GFLqViSvJOhiykGlZP62/Warehaus-Portal-Design-System?node-id=1-14)** (file key `E9GFLqViSvJOhiykGlZP62`), set up from the Warehaus starter template. Design all Portal work there.

| Page | Page ID | What is there |
|---|---|---|
| Read me | `0:1` | Cover, file map, rules and token map (section `1:14`), Documentation kit (`1:15`) |
| Primitives | `1:2` | Variable collections `Primitives` (mode Value) and `Theme` (modes Dark, Light) as swatches and scales: Color `1:72`, Type `1:73`, Spacing `1:74`, Radius `1:75`, Elevation `1:76`, Motion `1:77` (durations 120/180/280ms, `--ease`, `--ease-exit`, the modal spring, `--scrim`, `--scrim-blur`) |
| Components | `1:3` | Atoms, then molecules |
| Patterns | `1:4` | Organisms, overlays and repeated compositions |
| Templates | `1:5` | Page layouts with slots, 1440 and 390 |
| Screens | `1:6` | Unique screens, one section per screen |
| Exploration | `1:7` | Options waiting on Peter |
| Archive | `1:8` | Retired frames, including the copied Portal - Component Library |

Warehaus Studio's Portal pages below are a read-only archive: nobody edits or builds from them. They stay for history:

| Portal tab | Warehaus Studio page | Link |
|---|---|---|
| Dashboard | Portal - Dashboard | [689:31056](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=689-31056) |
| Projects (project, milestone and task pages) | Portal - Projects | [689:31057](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=689-31057) |
| Resources | Portal - Resources | [689:31058](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=689-31058) |
| Activity | Portal - Activity | [689:31059](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=689-31059) |
| Account | Portal - Account | [689:31060](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=689-31060) |
| Core / Components (the component library) | Portal - Component Library | [151:5387](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=151-5387) |

Warehaus Studio file key: `TS3DcaCgrIdYf0jhvnMy3k`. Sign-up and invite screens are on Portal - Onboarding (`689:31055`). The two Archive pages are history.

- No new Figma file outside the project's own design-system file, and nothing is published.
- Design comes first (see Work above): Dark and Light at 1440 and 390, approved by Peter before build. If a build shows the design is wrong, the component or frame is updated first, then the code.
- Copy in the build matches the frame, character for character. When the two differ, say so on the milestone. Do not pick one quietly.
- Moves out of Warehaus Studio go in `docs/design/figma-id-map.md`.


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
