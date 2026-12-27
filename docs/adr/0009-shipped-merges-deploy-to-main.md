# ADR-0009: Shipped merges, Deploy to main deploys

Status: Accepted, Peter, 2026-11-27. Settled in a grilling session in Claude Code on 2026-11-27: Peter answered "yes to all" to three rounds (Q1 to Q29), then confirmed the summary with "Yes, record it". Portal project decision 0027. Replaces decisions 2, 3 and 12 of ADR-0007 and the Ship and deploy button; the rest of ADR-0007 is reused as noted below. Tracked in three Portal milestones (Warehaus Portal): "Preview link on the tile", "Shipped merges the pull request" and "Deploy to main". No build until his go.

## Context

On 2026-11-27 Peter found milestones marked Shipped whose work was not live. "Add filters in the project list" had been set to Shipped by hand on 2026-11-26 while its pull request was still open: the Shipped gate checks only that tasks are Done, and no path to Shipped checks the pull request or approval. Its branch had also drifted into a conflict with `main`. It was merged and deployed by hand that day.

ADR-0007 answered this with one Ship and deploy button per milestone, where one press approved, merged and deployed. Peter asked instead for two steps: moving a milestone to Shipped merges it, and one Deploy to main button on the project page releases everything merged and not yet deployed. He also asked for the Ready to Ship tile to carry a clickable link to the branch's preview.

Facts checked on 2026-11-27:

- Building already works as he described. The runner takes the lowest-ordered To do task, pushes the milestone branch and opens the pull request before it reports each task Done, and moves the milestone to Ready to Ship when the last task finishes.
- At Ready to Ship the runner labels the pull request `ready-for-review`, which starts a Vercel build of the branch against shared dev Convex `graceful-mastiff-960`. The build reports its link to shared dev only, so a milestone in production never receives it.
- A merged milestone pull request already moves the milestone to Shipped through the GitHub webhook, with no approval check.
- The milestone field `deployFinishedAt` exists and nothing writes it. There is no per-project deploy setting; the Vercel project, the Convex deployments and the repository name are hardcoded for Warehaus Portal.

## Decisions

### Building

1. **Building stays as built.** No change to how the runner claims tasks, pushes, opens the pull request or moves the milestone to Ready to Ship.

### Ready to Ship: the preview link

2. **The Vercel branch preview is the link on the tile, and Peter approves from it.** It starts on every entry into Ready to Ship and its link is written to the production milestone. The local preview on his Mac (`npm run preview:pr -- <branch>`) becomes optional; its command stays in the Ready to Ship note. This replaces "Peter always approves from the local preview" once the milestone ships.
3. **The preview build pushes the branch's Convex code to shared dev.** The preview workflow uses a deploy key that works on `graceful-mastiff-960` only. One branch's backend runs on shared dev at a time, and the tile says which. Turned down: leaving the backend alone and marking the tile, and a separate Convex backend per branch.
4. **A failed backend push does not stop the preview.** The preview still builds and the tile says "Backend push failed" with the log link.
5. **The Notion risk is accepted for now.** Shared dev still uses the production Notion token, so a write in a preview can reach the real Warehaus Notion. The tile shows that warning next to the preview link until the test Notion setup exists.
6. **The preview lives until Shipped.** It is deleted when the milestone is Shipped, not when Peter approves. At that point shared dev is pushed back to `main`'s backend.

### Shipped: the merge

7. **Shipped means merged to `main`, not deployed.** Deploying is its own act (decisions 14 to 22).
8. **Only Peter moves a milestone with an open pull request to Shipped.** In the Portal, after a confirm step. The move counts as his approval, so no earlier Approve is needed. The staff API, Grok Bot and other staff are refused.
9. **A GitHub Actions workflow does the merge.** As ADR-0007 decisions 8 and 9, without the deploy step: merge `main` into the milestone branch, run Portal CI's checks on that merged code, then squash-merge the pull request, titled `<milestone name> (Portal milestone: <name>)`. Convex holds only a token that can dispatch workflows on this repository. The milestone shows Shipped only after the merge succeeds.
10. **A failed merge goes back to the runner.** On a conflict or a failed check the Portal adds a task "Bring the branch up to date with main" and moves the milestone to Building. It returns to Ready to Ship for Peter to ship again. Turned down: staying at Ready to Ship with an Ask on Peter, since a conflict cannot be resolved from the Portal.
11. **A pull request merged directly on GitHub still ships the milestone.** The code is on `main`, so the milestone moves to Shipped, recorded as "Merged on GitHub", and counts as waiting for deploy.
12. **A milestone with no pull request keeps the plain move to Shipped.** Figma-only work never merges and never counts as waiting for deploy. It can still be reopened as today.
13. **A merged milestone cannot leave Shipped.** The merge cannot be undone from the Portal. A fix is a new milestone; undoing a release is a revert commit and another deploy. No rollback button (ADR-0007 decision 16).

### Deploy to main

14. **A counter and a Deploy to main button sit on the project page**, between the runner indicator and New milestone. The counter is that project's Shipped milestones not yet deployed. Both show only on a project with a deploy set up, which is Warehaus Portal for now (production Convex `unique-turtle-383`, Vercel project `warehaus-portal`).
15. **Staff see the counter; only Peter sees and presses the button.** It asks him to confirm. The confirm step lists each waiting milestone, its deploy notes, and any commits on `main` that belong to no milestone.
16. **The button shows whenever `main` is ahead of the deployed commit.** With undeployed commits and no waiting milestone the counter reads 0 and the button still shows. With nothing to deploy it hides.
17. **Deploy notes say what a release needs beyond the code.** For example a new Convex table or index, a new environment variable or secret, or a one-off migration. The runner writes them from the diff at Ready to Ship and staff can edit them.
18. **Manual steps are checkboxes in the confirm step.** A deploy note can mark a step a person must do first. The button stays disabled until every manual step is ticked. The workflow never runs migrations or sets secrets.
19. **A GitHub Actions workflow deploys.** `convex deploy`, then the Vercel production deploy, both from one `main` commit, as ADR-0007 decision 9 step 4. Secrets live in a protected GitHub `production` environment as ADR-0007 decision 10.
20. **One deploy at a time per project.** The deploy takes the `main` commit as it was when Peter pressed the button; a milestone merged during the run waits for the next one. If Convex deploys and Vercel fails, Retry runs the deploy again from the same commit. A failure opens an Ask on Peter; success posts an Activity row and an attention feed line.
21. **The Portal stores the deployed commit per project.** A Shipped milestone whose merge commit is at or before it shows Deployed; otherwise Not deployed, and those are what the counter counts. Not a new Status. The first deployed commit recorded is `37c0fcf`, the deploy of 2026-11-27, so the counter starts at 0.
22. **Deploy to main is the only production deploy path once it is built.** "deploy main" in chat is retired and agents never deploy, with no exception.

### Clients

23. **Clients see Shipped only once it is deployed.** On a project with a deploy set up, a client keeps seeing Ready to Ship until the deploy covers the milestone. Staff see Shipped with Not deployed in between. Merge and deploy progress, failures and Retry are staff only.

### Secrets

24. **Peter enters each secret once, and each button stays hidden until its secret is in place.** Each milestone has a setup task with exact steps for him. For the merge: a dispatch-only token in production Convex. For Deploy to main: the production Convex deploy key and a Vercel token in the GitHub `production` environment. For the preview backend push: a dev-only Convex deploy key in GitHub. No value goes in the repo, a doc or chat, and no agent creates or sees one.

### Getting there

25. **Three milestones, in this order**, each design first where it has screens:
    1. Preview link on the tile (was "Staff preview on every Ready to Ship"): decisions 2 to 6.
    2. Shipped merges the pull request (was "Ship and deploy", with "Approval gates Shipped" folded in): decisions 7 to 13.
    3. Deploy to main: decisions 14 to 23.
26. **The old flow fills the gaps.** Until milestone 2 ships, a milestone pull request is merged by hand on Peter's word. Until milestone 3 ships, production goes out on his "deploy main" in chat.
27. **Work in flight does not wait.** Iconsax icons across the Portal and Runner waits out Claude's usage limit (Ready to Ship), and Mac app: Portal window and Clear next step at Ready to Ship (Building), go out the current way.
28. **Clear next step at Ready to Ship finishes as designed.** Milestone 2 then changes its next-step slot: for a milestone with a pull request the next step becomes Ship, which merges.

## Out of scope

- Deploy settings for projects other than Warehaus Portal.
- One-click local preview from the Mac app: its own milestone (Idea).
- The test Notion setup that removes the risk in decision 5.

## Consequences

- ADR-0007's Ship and deploy button is not built. Its ship run splits into a merge run and a deploy run.
- "Approval gates Shipped" (decisions 0017 and 0022) is covered by decision 8 and folded into milestone 2. Its Ask for an unapproved merge is replaced by decision 11: a merge on GitHub ships.
- Three standing rules change when their milestone ships, not before: Peter approves from the Vercel preview (milestone 1); only Peter sets Shipped on a milestone with a pull request (milestone 2); "deploy main" in chat is retired (milestone 3). Until then `AGENTS.md`, `CLAUDE.md` and the Cursor rule keep today's rules.
- The preview workflow gains write access to shared dev Convex. It still never targets production.

## Amendment, 2026-11-28: how Shipped merges is built

Settled with Peter in a grilling session in Claude Code on 2026-11-28: "Yes to all" to Q1 to Q8 and Q9 to Q15, then "Yes, record it" to Q16, Q17 and the summary. It adds to decisions 7 to 13 and changes none of them. It replaces the merge token in decision 24 and the order in decision 28, as noted. Tracked in the Portal milestone "Shipped merges the pull request".

Why now: on 2026-11-27 Peter moved "Preview link on the tile" and "Mac app: Portal window" to Shipped in the Portal while their pull requests were still open, so the Deploy to main counter did not count them. Both were merged by hand on his word on 2026-11-28 (pull requests 228 and 219).

Facts checked on 2026-11-28:

- The Shipped gate still checks only that tasks are Done. Any staff member or the staff API can set Shipped with the pull request open.
- The token set for Deploy to main (`DEPLOY_GITHUB_TOKEN`, Actions read and write) can start any workflow in the repository.
- `main` has no branch protection or ruleset, so a workflow's own GitHub token can merge.
- The Portal links a pull request to a milestone by branch name only. A pull request opened outside the runner on another branch name is never linked (pull request 229).

Decisions:

A1. **It does not wait for Clear next step at Ready to Ship.** Ship is the Shipped option of the status control plus the confirm step. The next-step slot shows Ship when that milestone lands. Replaces the order in decision 28.

A2. **No new secret.** The Portal starts the merge workflow with `DEPLOY_GITHUB_TOKEN`, and the workflow reports with `DEPLOY_REPORT_SECRET`. Peter has no setup step. Replaces the merge token in decision 24. The workflow has two jobs: the job that checks out and runs branch code receives no secret; a separate job that never checks out the branch reports to the Portal. The merge itself uses the workflow's own GitHub token.

A3. **The checks that gate the merge are Portal CI's: type check, lint and tests, on the branch merged with `main`.** The merge does not wait for Chromatic or UI Tests.

A4. **While the merge runs the milestone stays Ready to Ship, reads "Merging…", and its status is locked.**

A5. **A failure that is not the branch's fault stays at Ready to Ship.** When the workflow does not start, GitHub is down or the report is lost, the Portal opens an Ask on Peter with Retry, as a failed deploy does. Only a conflict or a failed check adds the task and moves the milestone to Building (decision 10).

A6. **Other staff see the Shipped option disabled with "Only Peter can ship"** on a milestone with an open pull request. The staff API and bots are refused with the same words. A milestone with no pull request keeps the plain move for all staff (decision 12).

A7. **A pull request whose title ends "(Portal milestone: <name>)" links to that milestone when no branch matches.** Work built outside the runner can then be shipped from the Portal and counted for deploy.

A8. **Design is three states on existing components, with no new screen:** the confirm step (milestone name, pull request link, "This merges into main. It does not deploy. It cannot be undone."), Merging, and a failed merge with its reason and the workflow log link. 1440 and 390 Dark, Light as instances, approved by Peter before build.

A9. **The runner builds it from the milestone's tasks.** An agent outside the runner reviews the merge workflow file and the secrets split before Peter ships the milestone.

A10. **The first real merge is a throwaway docs-only milestone** (the Runner trial pull request, 156), before Ship is used on real work.

A11. **The standing rules change only after the first successful merge from the Portal.** Until then a milestone pull request merges on Peter's word in chat or the Portal. The rule then reads: "Peter moving a milestone to Shipped in the Portal is the only way a milestone pull request merges. Agents never merge one, even when asked. A pull request that belongs to no milestone still merges on Peter's word in chat."

A12. **There is a fallback, unlike Deploy to main.** If the Portal merge is broken, Peter can lift the rule in chat for one named pull request. The agent then merges it by hand after running the same checks on the branch merged with `main`.

A13. **Milestones already Shipped with an open pull request get a one-time cleanup, not a screen.** After this ships that state cannot be created again.

## Amendment, 2026-11-29: deploy instructions, branch cleanup, and the first-run check

Recorded when the Portal milestone "Shipped status trigger" built the merge. Peter set its goal in the Portal: moving the milestone to Shipped merges the pull request "with instructions for how to deploy to main", and "the runner should clean up the branch after the merge with the milestone's code on main". It adds to decisions 7 to 13 and to A1 to A13 and changes none of them.

B1. **The merge leaves the deploy instructions.** When a merge run lands, the Portal posts one line as a feed line and as a milestone note: "Pull request #N merged · <commit> · On main · Not deployed · Peter presses Deploy to main on the project page". The workflow comments the same line on the merged pull request. On a project with no deploy set up the line ends "On main". It is written once, whichever of the workflow's report and the GitHub webhook arrives first. It is an instruction to Peter and starts nothing: Deploy to main stays the only production deploy path (decision 22).

B2. **The workflow deletes the branch on GitHub; the runner removes its own copies.** `portal-merge.yml` deletes `milestone/<slug>` on GitHub after the squash merge, and only ever a milestone branch. Each runner that ran the milestone then removes its worktree and its local branch. The Portal queues that only for a Shipped milestone with a merge recorded, and lists it on the runner's next claim or ping.

B3. **Cleanup never drops work.** The runner forces nothing and deletes nothing on GitHub. A worktree with uncommitted changes, a commit that never reached origin, a branch still on origin, or a run in progress keeps everything in place, and the feed says why ("Branch kept on <runner> · <reason>"). It tries again later. A clean removal posts "Branch cleaned up · code is on main". Turned down: forcing the removal, since a squash merge leaves no way to prove from `main` that a local commit was included.

B4. **A branch kept is not a failed ship.** The milestone is Shipped once the merge lands. Cleanup runs after and never changes Status, reopens the milestone or opens an Ask.

B5. **The first-run check (A10) is a milestone note Peter fills in.** Peter ships a throwaway docs-only milestone from the Portal. No agent merges, starts the workflow or deploys to run it. The note records each of these, with what was seen:

1. The pull request squash-merged into `main` as one commit titled `<milestone name> (Portal milestone: <milestone name>)`.
2. The milestone reads Shipped, with Not deployed.
3. The Deploy to main counter on the project page went up by one.
4. The deploy instructions note appeared on the milestone, and the same line is a comment on the pull request.
5. The branch is gone from GitHub.
6. The runner removed its worktree and local branch, and the feed reads "Branch cleaned up · code is on main".

When all six hold, that is the first successful merge from the Portal, and the rule in A11 takes effect from that date. `AGENTS.md`, `CLAUDE.md` and the Cursor rule are then edited to state it without the "until then" clause. If any fails, the rule does not change and the failure becomes a task on the milestone.

## Amendment, 2026-11-29: Preview backend on shared dev is built

Decisions 3, 4 and 6 were left out of "Preview link on the tile" (pull request 228) and split into the Portal milestone "Preview backend on shared dev" on Peter's "Yes to all" (Q9) on 2026-11-28. This records what that milestone built. It changes no decision.

C1. **The preview workflow pushes the branch's Convex code to shared dev** (decision 3). `.github/workflows/portal-review-preview.yml` has a `backend` job that checks out the pull request head and runs `convex deploy` with `CONVEX_DEV_DEPLOY_KEY`, a GitHub repository secret. The job refuses any key that is not a dev key for `graceful-mastiff-960`, never passes `--prod`, and holds no other secret. Pushes run one at a time across every pull request.

C2. **One branch's backend runs on shared dev at a time, and the review card says which** (decision 3). The milestone stores the push state. The card reads "Pushing this branch's backend to shared dev…", "Shared dev is running this branch's backend", or "Shared dev is now running <branch>'s backend" once a later preview replaces it. Staff only.

C3. **A failed push does not stop the preview** (decision 4). The Vercel preview is still built against whatever backend shared dev runs, and the card says "Backend push failed" with View log, a link to the workflow run.

C4. **The preview lives until Shipped** (decision 6). Approve no longer removes it. A move to Shipped drops the link and deletes the Vercel preview. When the pull request closes, the workflow's `restore-main` job asks the Portal whether shared dev still runs that branch, and only then pushes `main`'s Convex code to shared dev and clears the record.

C5. **Without the key nothing changes.** Until Peter sets `CONVEX_DEV_DEPLOY_KEY` (`LOCAL_DEV.md`, "Set `CONVEX_DEV_DEPLOY_KEY`"), both jobs skip cleanly and the preview builds as it did after pull request 228.

C6. **The approval rule does not change in this milestone.** Decision 5's Notion warning on the tile and Retry of a failed preview on production are still unbuilt. Until both are built Peter approves from the local preview, as `AGENTS.md` says.

## Amendment, 2026-12-07: deploy targets, the Mac app steps and the detailed Deploy modal

Built in the Portal milestone "More deploy options". Peter approved its design on 2026-12-07. It extends the Deploy to main decisions. It does not change who deploys: Deploy to main is still the only production deploy path, and only Peter presses it.

D1. **Targets.** A deploy run has targets: Web (Convex then Vercel) and the Mac app (build, sign, notarize, publish). Peter can deploy any mix, including the Mac app on its own. When the commits since the last deploy change the runner or the Mac app (`apps/mac/**` or `tools/runner/**`), both are ticked when the modal opens. When they do not, the Mac app box is greyed out with "No Mac app changes" and the server refuses it. A run with no target is refused. A run stored before targets existed counts as Web.

D2. **The exact target rules are still open.** The rule lives in one place, `deployTargetsAllowed()` in `apps/portal/convex/_lib/deploy.ts`, so it can change without touching the modal or the workflow. Open with Peter: whether a Convex schema change should force Web on, and how the next Mac app version is worked out before a run starts.

D3. **The Mac app steps.** `portal-deploy.yml` runs the Mac app on a macOS job after the web job, or alone for a Mac-app-only run, from the same `main` commit. Each step reports to the Portal, as Convex and Vercel do. The secrets it reads are in `docs/deploy-to-main-setup.md`.

D4. **Retry skips steps that succeeded.** A failed run keeps the steps that passed. Retry runs again from the same commit and tells the workflow to skip them. The Mac app build is redone unless publish succeeded, because build output does not outlive a workflow run.

D5. **The detailed Deploy modal replaces the simple confirm.** Deploy to main and the counter open it. Before a run it shows the targets, the Shipped milestones with their pull request links, the commit range from the deployed commit to `main` with a count, which parts change (Convex functions, Convex schema, Portal web, Runner / Mac app), and the Mac app version current → new. During a run it shows each step live and links the GitHub run. On failure it names the step and offers Retry (Peter only). It covers only the deploy about to run or running; history stays in the Deploys tab. Staff other than Peter open it read-only with "Only Peter can deploy to main". Clients never see it (`deploys.summary` is staff only). Spec: `docs/design/deploy-modal.md`.

## Amendment, 2026-12-08: the Mac app releases on its own, after web, with automatic versions

Built in the Portal milestone "Mac App Updates" (task 3, server side). It settles D2 of the amendment of 2026-12-07 and replaces D1's Mac app rule. Who deploys does not change: only Peter, only from `main`, only through Deploy to main.

Why: on 2026-12-08 a Mac app change (#260) went out web only, and the next deploy measured Mac app changes from that web deploy, so the box read "No Mac app changes" and the Mac app could never be released until another commit touched `apps/mac` or `tools/runner` (task 1's finding).

M1. **Target rules** (`deployTargetsAllowed()` in `apps/portal/convex/_lib/deploy.ts`). Web needs `main` ahead of production. The Mac app is allowed whether or not it changed: Peter's tick forces a release. While `main` is ahead the web always goes, so a Mac app release alone ("Mac app only") is only for a `main` production already runs; it builds from the deployed commit. Anything else is refused: no target, an unknown target, the web with nothing new ("Nothing to deploy"), or the Mac app alone while `main` is ahead ("The web deploys first, then the Mac app"). A Convex schema change does not need its own rule: the web always goes with it.

M2. **Mac app changes are measured from the last Mac app release.** Each release stores the `main` commit it was built from (`runnerAppReleases.sha`, sent by `publish-release.sh`). `deploys.refreshMain` makes one more bounded GitHub compare from that commit to `main` when it differs from the deployed commit. `summary.parts.macApp` and the default tick read that answer, so a Mac change that went out web only still ticks the box. A release with no commit recorded (every one before this amendment) counts as changed.

M3. **The modal opens at 0 waiting.** `summary` returns the parts, the Mac app tick and the commit to send even when nothing waits. With nothing new on `main` the Mac app starts ticked, and Deploy to main releases only the Mac app from the deployed commit.

M4. **Release order.** The Mac app job runs only after the web job succeeded, or alone when the run has no web step. If Convex or Vercel fails, no Mac app is released.

M5. **A failed Mac app release leaves the web deploy standing.** The Portal records the web as deployed (deployed commit, milestones deployed) as soon as Vercel reports, not when the whole run ends. A Mac app failure marks the run failed at its step with the reason from the workflow (`deployRuns.macFailure`), and nothing is rolled back. Peter's **Retry Mac release** (`deploys.retryMac`) rebuilds the Mac app from the same commit with the web steps skipped. The generic Retry stays for a web failure.

M6. **Versions are automatic.** No one types a version. A run with the Mac app takes `nextMacVersion(latest)`: the minor version after the newest release (1.4 to 1.5, 1.9 to 1.10), and 1.0 for the first release or after a version below 1.0 (the app on Peter's Mac was 0.1.0). Numbers never go back. The Portal stores it on the run and passes it to the workflow as `mac_version`; `build-release.sh` takes it as `MARKETING_VERSION` and refuses an empty or malformed one on a release build.

## Amendment, 2026-12-15: a code fix from Resolve with Claude

Built in the Portal milestone "Resolve deployment issue with Claude". Who merges and who deploys does not change.

R1. **A `code_fix` diagnosis opens a fix milestone at Building.** Peter pressing Resolve with Claude is the Go for it. It has one build task that carries the diagnosis, and the resolution links it (`deployResolutions.fixMilestoneId`). The other two categories open nothing.

R2. **The fix is an ordinary milestone.** The runner claims its task, works on its branch and opens its pull request, under the same rules as any other. Peter reviews and ships it, then presses Retry or Deploy to main. Nothing in this path merges, deploys or starts a workflow.

R3. **One open fix milestone per deploy run.** Asking again links the one still open and adds the new diagnosis to its feed. Once it is Shipped, Parked or archived, a new code fix opens a new one.

## Amendment, 2026-12-20: Troubleshoot & fix

Built in the Portal milestone "Deployment Troubleshooting Flow", whose brief staff grilled before planning; Peter approved its design in the Portal on 2026-12-20. For a failed web deploy it replaces Resolve with Claude (amendment of 2026-12-15) with Troubleshoot & fix and widens who may press it; a failed Mac app release keeps Resolve with Claude. Scope is Deploy to main only: the `portal-deploy` workflow, Convex then Vercel from one `main` commit. Shipped merge failures keep decision 10 and A5, and the staff Vercel preview and the Mac app release are out of scope.

T1. **Failure record.** A failed deploy run keeps the commit, the failed step (Convex or Vercel), the workflow run link and about the last 4 KB of the failed step's log, tokens masked (`deployRuns.failureReason`, `failureLog`). The workflow reports it with the existing `DEPLOY_REPORT_SECRET`. Staff only.

T2. **Partly deployed.** When Convex deployed and Vercel failed, the deployed commit does not move and the run reads Partly deployed, urgent, on Peter. Any retry or fix redeploys both from one `main` commit. There is no automatic rollback.

T3. **Every failed deploy opens an Ask on Peter** in the Attention feed, urgent when Partly deployed. The project page's Deploy to main area shows the cause, the run link and Troubleshoot & fix.

T4. **Two presses.** Any staff member presses Troubleshoot & fix. The runner first diagnoses, on the project's production runner, shown on the failed deploy as a run with the Building indicator and Stop run. It reads the failure record and the full workflow log from GitHub, read only, and makes no branch, commit or settings change. The diagnosis is kept on the failure record, staff only. Its outcome is one of: a code fix (the plan and the files it expects to change), a transient outage (Retry shown, no runner needed), or needs Peter by hand (a missing secret, a setting or a limit: an Ask on Peter with the exact steps). With no code fix the runner names the cause and changes nothing. A second press by any staff member, Approve fix, approves the plan.

T5. **Deploy fix milestone.** Approve fix opens "Deploy fix: <short commit>" at Building with one Build task holding the approved plan; that approval is its Go. It has no design task, so no design gate and no Product Design Lead check. It goes through Ready to Ship, Peter's approval and the Shipped merge like any milestone, and links back to the failure (`milestones.deployRunId`). One open Deploy fix per failed deploy. A new failure after the fix is a new record that needs a new press. Nothing loops automatically.

T6. **Runner permissions.** The runner reads the failure, fixes code or config on the milestone's branch and opens a pull request. It never pushes to `main` and never changes production settings, secrets or data. Claude never runs `vercel` or `convex deploy` and never starts the deploy workflow directly.

T7. **Redeploy after a Deploy fix merges.** When a Deploy fix milestone's merge lands (`merges.ts`, the merged report), and the failed run it fixes is still failed and still the newest run, the Portal compares the deployed commit with `main` once, through the bounded compare `refreshMain` uses (`deploys.redeployAfterFix`). Only when the sole commit after the failed deploy's commit is this merge does it start a new web run from that commit, recorded as started by the Portal on Peter's behalf (`deployRuns.startedVia = 'deploy_fix'`, `startedBy` Peter), and the failed run's Ask closes. Otherwise it posts "Deploy fix merged · press Deploy to main" on the milestone and the Ask, and waits for Peter's press. It runs once per merge and never on a later failure: a redeploy that fails is a new failure record with its own Ask.

T8. **Proof on shared dev only.** A test failure record (a recorded failed run, `scripts/deploy-test-failure.mjs` with the fixture log in `scripts/fixtures/`) is sent to `graceful-mastiff-960` against a run seeded by `deploys.seedTestFailureRun`, which is refused on production. The seeded run is marked `testFailure`: nothing dispatches it, and Retry and the automatic redeploy refuse it. Diagnosis, plan approval and the Deploy fix milestone must each work there end to end, short of the redeploy. The first real production failure fixed this way confirms the redeploy step. No failure is staged on production.

Still open after round 3 of the grilling:

- Staff Retry on a transient outage and the automatic redeploy against the Peter-only deploy rule: whether this amendment, or a further one, makes them exceptions to "only Peter presses Deploy to main".
- Which commit Retry deploys when `main` has moved on since the failure.
- What a Deploy to main press does while a failure record is open.
- Rejecting a plan: what a staff member does with a code fix plan they do not approve.
- No runner available: what Troubleshoot & fix shows when no production runner can take the diagnosis.
- Who is told the outcome of a diagnosis, a Deploy fix or a redeploy, and where.
- The names of the new terms (Troubleshoot & fix, Deploy fix, Partly deployed, failure record).

## Amendment, 2026-12-26: merges run one at a time

Built in the Portal milestone "Merge workflow runs one at a time". It adds to decision 10, A3 and A5 and changes none of them. Workflow and Portal reporting only: nothing in it deploys, and agents still never start `portal-merge.yml`.

Why now: on 2026-12-26 Peter's ship of "Figma files live on Project Details" (pull request 289) failed three times for reasons that had nothing to do with its code. (1) "Runner setup per project" (pull request 288) merged mid-run, so the Linux check tested `main` d869447 and the Mac job f706a9f, and the merge refused with "The branch or main changed between the checks". (2) GitHub never gave the Mac job a macOS machine ("not acquired by Runner of type hosted even after multiple attempts"), so the run failed with "The Mac supervisor tests did not finish". (3) "Figma Design file clean up" (pull request 287) merged while the run waited for a Mac machine, so it was bound to fail again and was cancelled. The causes were in `portal-merge.yml`: concurrency was per pull request, so two milestones raced; `check` and `mac-check` each fetched `origin/main` on their own; and `mac-check` needed a macOS machine even to find that a branch did not touch the Mac app or the runner.

E1. **One merge at a time across every pull request.** The workflow has one concurrency group, `portal-merge`, without cancel-in-progress, so a merge never runs while another milestone's merge moves `main`. GitHub keeps only one waiting run in a group and cancels an older waiting run with no report, so the Portal refuses Ship with "Another merge is waiting to start. Ship this one once it starts." while another milestone's merge on the same repository has not started yet.

E2. **Both checks test the same commits.** `check` picks the branch head and the `main` commit and reports them with the merged tree. `mac-check` checks out exactly those commits and refuses unless its merged tree matches. The merge job still refuses if the branch or `main` moved before it pushes.

E3. **The Mac supervisor tests run only for Mac app or runner changes.** `check`, on Linux, decides whether the branch changes `apps/mac`, `tools/runner` or `packages/native-bridge/swift` in the commits it tested. If not, `mac-check` is skipped, no macOS machine is asked for, and the merge counts the Mac result as passed for those commits.

E4. **A Mac job that never got a machine says so.** `mac-check`'s first step marks it started. When it ends cancelled or failed without starting, the failure kind is `capacity` and the line reads "GitHub did not give the Mac tests a machine. Nothing merged. Press Retry later." It is not the branch's fault, so under A5 the milestone stays at Ready to Ship with an Ask on Peter.

E5. **What each failure line means and when to press Retry.** Only a conflict or a failed check, Mac supervisor tests included, is the branch's fault: the milestone gets "Bring the branch up to date with main" and goes back to Building, with no Retry. Every other line leaves it at Ready to Ship with an Ask on Peter and Retry (Peter only): "GitHub did not give the Mac tests a machine" (Retry later, when macOS capacity is back), "The merge workflow did not start" (Retry once GitHub is up), "The workflow did not report back" (open the log first; a pull request that did merge ships the milestone as "Merged on GitHub" by itself), and "The merge workflow failed" with the workflow's detail, such as `main` or the branch changing while the checks ran or GitHub refusing the squash merge (Retry; if the same detail comes back twice, read the log before trying again). `AGENTS.md`, "Merge failure notes and Retry", keeps the full list.

## Amendment, 2026-12-27: workflow runs (ADR-0014)

Built in the Portal milestone "Workflow runs". ADR-0014 replaces how the Portal starts and times the three workflows this ADR uses (`portal-merge.yml`, `portal-deploy.yml`, `portal-review-preview.yml`). It changes no rule about who may ship, deploy or retry: only Peter ships (decision 8, A6), deploy Retry stays as D4 and M5 say, and nothing here merges, deploys or starts a workflow by hand.

W1. **One Workflow run module.** Ship, Deploy to main, Retry and the review preview start their workflow through `apps/portal/convex/_lib/workflowRun.ts`, one `workflowRuns` row per attempt. Each caller names its one-at-a-time key: merge per repository (E1's "Another merge is waiting to start" refusal still applies), deploy per project (decision 20), preview per milestone. Runs started before the module finish on the old milestone and deploy fields (ADR-0014 decision 13).

W2. **Every report carries the attempt, and the first one the GitHub run id.** Each workflow's first report is `started`, with `github.run_id`. A report from an older attempt changes nothing and is logged, except a merged report, which always lands because the merge happened (decision 11 still ships a pull request merged on GitHub).

W3. **The Portal fails a run only when GitHub says it is over.** The fixed expiry timers (merge 30 minutes and deploy 45 from dispatch, none for the preview build) are gone. A start deadline of ten minutes from dispatch (forty for the preview, whose started report follows the backend job) ends a run with no started report as did not start. A run deadline counted from the started report is the workflow's job limits plus ten minutes: merge 75, deploy 105, preview build 30, the preview job now limited to 20 minutes. Past it the Portal reads the run from GitHub with the token that started it: still queued or running moves the deadline on, up to twice the run window; over with no report ends the run as no report, with GitHub's result in the line. One cron, every five minutes, checks the deadlines. A test reads the three workflow files and fails when a Portal deadline is shorter than their job limits.

W4. **The failure lines keep their meaning (A5, E5).** "The merge workflow did not start" now also covers a run that never sent its started report; "The workflow did not report back" now always names what GitHub said ("GitHub says the run is over, but its report never reached the Portal. GitHub's result: …", or "The run went past twice its time limit."). Both leave the milestone at Ready to Ship with an Ask on Peter and Retry, as before. A deploy run fails the same way at the step it had reached; a preview run shows Failed.
