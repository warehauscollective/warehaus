# ADR-0005: The runner takes its work from production

Status: Accepted, Peter, 2026-11-24. Peter answered "Yes to all" to both grilling rounds on the Auto-planning and agent choice milestone, then confirmed the summary with "Yes, set it up". The work is tracked in the Portal milestone "Runner on production".

Later decisions: Portal project decisions 0016 to 0026 (milestone lifecycle grilling, 2026-11-26) change parts of this record once their milestones ship. `AGENTS.md`, "Decided, not built yet", lists them.

## Context

ADR-0001 kept the runner on shared dev `graceful-mastiff-960`. The runner refuses any `unique-turtle-383` URL, and only dev has `RUNNER_TOKENS`. Staff, Grok Bot and Peter all track milestones in the production Portal. So on production a milestone that enters Planning is queued and never planned, and a milestone in Building never moves. Whatever a runner does on dev stays in dev's data.

## Decision

The runner claims milestone work from production, with a production-only runner token. Everything the work produces for review stays on dev: the local preview (`npm run preview:pr`) and the staff Vercel preview still point at `graceful-mastiff-960` and never at production (ADR-0001, decision 1).

## Considered options

- **Keep the runner dev-only.** Rejected: the feature then does nothing where Peter works, and production pages claim a runner that never comes.
- **Track agent milestones on dev.** Rejected: it splits milestones across two Portals and the bots and the staff API already write to production.

## Details

1. **Opt in, never by default.** The runner still refuses the production URL unless it is started with `--production`. Production settings live in their own file, `~/.config/warehaus/runner.prod.env`, apart from `runner.env` for dev.
2. **One runner per deployment.** A dev runner stays for testing runner changes on shared dev. Runner ids differ per deployment, for example `peter-mbp` on dev and `peter-mbp-prod` on production.
3. **Start from an empty queue.** When production is switched on, the planning flags already set there are cleared once, so no old milestone starts planning by surprise. On 2026-11-24 that was Double Booking Awareness (project with no repository) and Figma library cleanup (already has tasks).
4. **Runner health on the project page.** Staff see the existing `RunnerStatus` chip in the project heading, and tapping it opens the Runner status modal (a bottom sheet on a phone). The modal names the runner by its id and says when it was last seen. When no runner is online it also gives the start command. Online means a runner serving the project's repository was seen in the last 10 minutes. Staff only. Peter chose on 2026-11-24 to rework the chip and modal from the Auto-planning milestone (open PR 157) instead of adding a card next to the repository and build agent settings. The design is reworked first and approved before PR 157 is changed to match.

## Related changes decided in the same review

- A Grok Bot "request changes" on a milestone at Ready to Ship leaves a note and moves it to Awaiting Go, not Building. Only staff start a build.
- The drafted-tasks card gets Regenerate: it archives the planner's drafts and plans again.
- A milestone has at most one active Cursor agent. A Cursor build still running after 2 hours is blocked with a "needs Peter" note. No money budget for now.
- ADR-0001's "Not built" list, its "stubs" line, and the `failPlanning` docstring are brought in line with the code.

## Consequences

- The runner's hard refusal of the production URL becomes an explicit opt-in.
- Production gets its own `RUNNER_TOKENS`. Dev keeps its own for testing.
- The Claude child process still inherits no tokens, so a build never holds a production credential.

## Amendment, 2026-11-24: runner registry and set-up from the Portal

Peter answered "Yes to all" to three grilling rounds after production showed "No runner allowed", then confirmed the summary with "Yes, set it up". These points replace the matching lines above where they differ. The work is tracked in the same Portal milestone, "Runner on production".

Production showed "No runner allowed" because it had no `RUNNER_TOKENS`, and the runner refused the production URL. Adding a token by hand on each deployment is the step this amendment removes.

1. **Runner registrations replace `RUNNER_TOKENS`.** Runners are registered per deployment in Convex, with only a hash of each secret stored. Staff see, add and revoke them in the RunnerStatus modal. There is no new page. `RUNNER_TOKENS` is read only as a fallback until the dev runner is re-paired, then the fallback and the dev env var are removed in this milestone.
2. **Any project with a repository is served.** A registered runner serves every project that names a repository it can reach. Runners no longer list repositories. The runner keeps its own clone of each repository under `~/warehaus-runner/repos/<owner>/<name>` and works only in a clone whose remote matches the project. A repository it cannot clone blocks the run with a "needs Peter" note.
3. **Pairing, not copy-paste.** `npm run runner -- setup` (with `--production` for production) prints an 8-character code and opens the Portal. Staff confirm the code in the RunnerStatus modal. The CLI proposes the id from the hostname, with `-prod` on production, and staff confirm it. The secret goes only to the CLI that started the pairing and is stored in the macOS Keychain, never on screen or in a plain file. A code lasts 10 minutes, at most 5 pairings are open per deployment, and expired ones are swept by the existing bounded cron. Copy-paste stays as a fallback when the CLI cannot open a browser.
4. **Staff only.** Set-up, the runner list and Revoke are staff only. Revoking asks for confirmation.
5. **Kept running.** `npm run runner -- install` writes a launchd agent, one per deployment, that starts the runner at login and restarts it if it stops. The runner holds `caffeinate -i` only while a run is in progress. `--production` stays an explicit opt-in: it is required at set-up, written into the launchd agent, and a runner paired to production refuses to start without it.
6. **Alerts.** The Portal writes a "needs Peter" note when production has no registered runner, and when a milestone has been Building for 30 minutes with no runner online (one open note per milestone, closed when a runner returns, from the existing stuck-run cron).
7. **Version check.** The runner sends its protocol version with each heartbeat. The Portal shows "Runner out of date" when it is behind and refuses claims below the minimum. The runner never updates its own code.
   - **Chip state (designed 2026-11-25, Runner status follow-ups task 02, awaiting Peter's approval before build).** When the latest runner is registered and below the minimum protocol, the chip reads Out of date instead of Ready or Offline, the same rule that already swaps the modal body. It uses the warning treatment of Offline Building: amber outline, amber dot, amber label. Compact: `Out of date`. Expanded: `Runner out of date` then the meta `<runner id> · protocol <n>`. Figma: `RunnerStatus` variants `state=Out of date` in Portal - Component Library ([1063:7524](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1063-7524)), with the documentation sheets in Dark and Light, and the project page frames "Project details · Milestones · Runner out of date" in Dark and Light at 1440 and 390 on Portal - Projects ([1101:40567](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1101-40567)).
8. **Design first.** The RunnerStatus modal gets six states, in Dark and Light at 1440 and 390, on the existing frames: not set up with the pairing field, confirm pairing, paired, runner list with Revoke, revoke confirmation, and out of date. Peter approves them before any build.

A hosted runner on a server is a later milestone.

### Built, 2026-11-24

Built on the branch `milestone/runner-on-production`, awaiting Peter's approval:

- Registrations, pairing, the six RunnerStatus states, revoke, and the protocol version check (points 1, 3, 4, 7, 8).
- The runner's own clones under `~/warehaus-runner/repos/<owner>/<name>`; a clone that fails blocks the run with a "needs Peter" note (point 2). `--dir` is gone and `--repo` is an optional filter.
- `npm run runner -- install`, and `caffeinate -i` held only during a run (point 5).
- The no-runner notes from the stuck-run cron (point 6). Production having no registered runner is reported on each Building milestone that waits, since a note belongs to a milestone.
- The internal mutation `runners:clearQueuedPlanning`, run once by hand on production after the deploy, for detail 3.
- Request changes from Grok Bot moves to Awaiting Go; Regenerate on the drafted tasks card; a Cursor build is blocked after 2 hours.

Done (task 13): the `RUNNER_TOKENS` fallback is removed from Convex, and the dev env var with it. Peter decided dev needs no runner, so dev was not re-paired. Runners serve production only, and every runner gets in only through its registration.

## Amendment, 2026-11-26: staff set up the runner with the Mac app

Portal decision 0005 made the runner a native Swift menu bar app, and ADR-0006 (decisions 3 and 8) put it in `apps/mac`, signed and notarized, downloaded only from the Portal. This amendment records what that changes here. The work is tracked in the Portal milestone "Runner Mac app, set up from the Portal". These points replace the matching lines above where they differ.

1. **Staff set up a runner with the app, never the CLI.** Staff download the Mac app (named Warehaus Portal since 2026-11-26, Warehaus Runner before) from the Runner status modal (Set up runner › Download runner app; staff only, Apple silicon, macOS 14 or later) and follow its first-launch checklist: GitHub sign-in, Claude Code (Install, then sign in), then pairing. The app runs `setup --supervised --production`, shows the code, and opens the Portal at `/?runnerPair=<code>`, where staff confirm it. No staff step uses a terminal. The CLI's `setup` stays for developers and for a host with no app (point 3 of the 2026-11-24 amendment).
2. **The app keeps the runner running, not launchd.** The app starts the bundled runner (`start --supervised --mode headless --production`) with its own Node and `gh`, restarts it if it stops, and starts at login through the macOS login item, on from the first launch. It replaces point 5's launchd agent for staff. On a Mac that already has the production agent, the app adopts the existing pairing and offers Replace it, which unloads and removes `co.warehaus.runner.prod`; until then the app does not start a second runner. `install` stays for a dev runner. Release builds use production only and debug builds refuse it, as before.
3. **Registry, pairing and revoke, plus unpair.** Registrations, the pairing code (10 minutes, at most 5 open) and Revoke in the Portal are unchanged. Remove this runner… in the app adds the runner's own revoke: `remove` calls `POST /agent/unpair` with the runner's secret, hands any run in progress back for Retry, removes the login item and any old agent, and deletes the Keychain secret. If the Portal cannot be reached, the app asks staff to revoke the runner in the Portal.
4. **Paused.** Pause in the app sends `pause` to the runner, which claims nothing and sends `paused: true` with each heartbeat, so the Portal shows Paused instead of Offline. A run in progress finishes first. The app remembers a pause across restarts.
5. **Release check and self-update.** Point 7's "The runner never updates its own code" now holds for the CLI only. The app updates itself, and the runner bundled in it, between runs:
   - A maintainer runs the release workflow by hand, from `main` only, after a production deploy that changes `apps/mac` or `tools/runner`. It publishes a signed, notarized zip to production Convex (`/runner-app/upload-url`, then `/runner-app/release`). The build number is the commit count on `main`.
   - The app asks for the latest release on launch, every 6 hours and on Check for update, through the runner (`app-release`, `POST /agent/app-release` with the runner secret). A release is newer when its build number is higher.
   - Before installing, it checks the zip's size and SHA-256, the signature, the team (7XQWUC33C7), the bundle id, that the build is the one the Portal named, and Gatekeeper.
   - It installs only while the runner is idle, paused or stopped, never during a run. It keeps a rollback copy, and puts the old app back if the new one does not check in within 45 seconds.
   - The protocol version check stays: a runner below the minimum shows "Runner out of date" and gets no work.

What stays the same: the runner claims work from production with its registration; the local preview and the staff Vercel preview point at shared dev only; the Claude child process inherits no secret; headless Claude draws on the Agent SDK credit; the no-runner notes and the stuck-run sweep are unchanged; merging still deploys nothing.

## Amendment, 2026-11-26: one runner works several milestones at once

Peter asked on 2026-11-26 for the runner to work every Building milestone instead of one at a time, as a priority. The work is tracked in the Portal milestone "Runner works several Building milestones at once".

- A runner holds up to N open runs (the claim's `slots`, 1 to 4; the Mac app uses 4), each on a different milestone. Inside a milestone nothing changes: one task run at a time, in order, on the one `milestone/<slug>` branch.
- Each claim lists the runs the runner holds. An open run it does not list comes back to it first; with every slot in use it gets nothing new. A runner that sends no slots (protocol 2) works one run at a time as before.
- Each run is its own headless Claude session, so N runs use the Agent SDK credit N times as fast.

## Amendment, 2026-11-26: a usage limit hands the run back

On 2026-11-26 the production runner `peteroqs-laptop-prod` blocked tasks 04 to 07 of "Milestone tasks as a board" twice, about 8 seconds apart, each with "The run ended with no new commit". Every Claude transcript ended "You've hit your 5-hour limit · resets 8:30am (America/New_York)". A usage limit is not a task problem, so it should not block the task or ask Peter for anything.

- Headless, the runner reads the last lines of Claude's output. A usage-limit line ends the run as released, not failed. A blocked note from Claude still wins.
- A new route, `POST /agent/release`, takes a task or planning run back: the run is cancelled and settled, the task goes back to To do (a plan back to the queue), the feed gets a note, and there is no "needs Peter" note. It is its own route, not a fourth complete status, because a Portal that predates it must refuse it plainly (404); an older `failPlanning` would have ignored a status and blocked the plan. On a 404 the runner leaves the run open, and the claim after the reset hands it back.
- The runner claims nothing until the reset Claude named plus a minute, or 30 minutes when it names none, at most 8 days. The limit is the account's, so one run that hits it holds every slot.
- Supervised, the runner prints a `waiting` line with reason `usage_limit` and the time it takes work again. It is not an `attention` reason: nobody has to act, and the wait ends on its own. The Mac app shows it as a fifth menu state, Waiting, with an orange dot and the time it takes work again (approved by Peter in the Claude Code session on 2026-11-26); while runs are still going it adds one line under them. It never notifies.


## Amendment, 2026-11-26: signs of life (protocol 4)

Portal decisions 0011 and 0014, milestone "Building indicator". Peter wants the Portal to show when a Building milestone has a run going, and to catch a run that went silent sooner than 30 minutes.

- `RUNNER_PROTOCOL_VERSION` is 4. Parallel runs already used 3, so signs of life are 4, not the 3 that decision 0014 names.
- Each claim and each ping lists the runs the runner holds (`held`). The runner pings every 75 seconds (`HEARTBEAT_MS`) while runs go and through a long idle wait. For each held run that is this runner's and still running, the Portal stamps `agentRuns.aliveAt`, at most once a minute per run: one point read per held id, capped at 8, and no write inside the minute. There is no new route.
- A claim from a protocol 4 runner starts its run with `aliveAt` set. A run from an older runner never gets one and keeps the 30-minute rule.
- A run with no sign of life for 5 minutes shows **Stalled** on the milestone (worked out in the browser from `aliveAt`, since queries do not rerun as time passes). After 15 minutes the stuck sweep blocks it with "Stalled: no sign of life from the runner for 15 minutes", even while the runner itself still pings. The sweep stays every 10 minutes to keep Convex usage low, so a stalled run is blocked 15 to 25 minutes after its last sign of life.

## Amendment, 2026-11-28: cause, failure output and stop (protocol 5)

Portal decisions 0012 to 0014, milestone "Run troubleshooting", task 02. This is the runner's side and the wire in `packages/runner-protocol`; the Portal's side is built in the milestone's later tasks.

- `RUNNER_PROTOCOL_VERSION` is 5, and `STOP_RUN_PROTOCOL` is 5. The milestone says Stop run is for "protocol 3 runners", meaning runners that send signs of life, which are 4. A protocol 4 runner in the field ignores a stop, so honouring it is a new version, and the Portal offers Stop run only on a run from a protocol 5 runner.
- A task result that is not `done` carries `cause`: `needs_input` when Claude wrote `.runner/blocked.txt`, `failed` for a run with no new commit, a failed push or a runner error (a failed clone still reports `blocked`, with cause `failed`). `stalled` is the Portal's own cause and is never sent. A release for the usage limit has no cause.
- A `failed` result also carries `output`: the last 4 KB (4096 UTF-8 bytes, `outputTail`) of Claude's output, with tokens replaced and terminal colour codes removed. A blocked or done result never carries it; the client drops it. An interactive run has no output to send.
- The answer to a claim or a ping may carry `stop: [<runId>]` (`stopRequests`). The runner ends Claude Code for each run it holds (SIGTERM, then SIGKILL after 10 seconds), pushes nothing and makes no further call for that run. The Portal closes the run when staff press Stop run and ignores anything that arrives late. The Portal may repeat the id until the runner stops listing the run in `held`.
- An older Portal ignores `cause` and `output` and never answers `stop`, so a protocol 5 runner works against it unchanged.

The Portal's side, task 03 (`convex/agent.ts`):

- A Blocked task carries `blockedCause` with its reason: the runner's `cause`, or by status for an older runner (`blocked` is Needs input, `failed` is Failed). The stuck sweep sets Stalled. A failed run keeps `failureOutput` on the run, cut to 4 KB and masked again before it is stored.
- Staff mutations `rerunTask`, `answerAndRerun` and `stopRun` take the task. Rerun puts any Blocked task back in To Do and closes its Ask; it is refused on a Done task and while the task's last run is still winding down.
- Answer and rerun stores the answer with the question on the task (`rerunAnswer`). A task claim carries it as `task.answer: { question, answer }`, or `null`. It is cleared when the task is Done or blocks again with Needs input. The runner does not put it in the prompt yet: that is still to build.
- Stop run closes the run at once (`cancelled`, `stoppedAt`) and leaves the task Blocked with cause Failed and the reason "Stopped by <name>", so the next claim does not start it again. It opens no Ask: staff stopped it themselves. The run is not settled, so Rerun waits until the runner stops listing it in `held`, or 10 minutes. A result that arrives after the stop finds the run ended and writes nothing.

## Amendment, 2026-11-27: production starts the preview and stores its link

ADR-0009 decision 2, first part of the Portal milestone "Preview link on the tile" (pull request 228). The Decision above says everything the work produces for review stays on dev. That still holds for where a preview runs. It no longer holds for where its link is stored: real milestones live on production, and until now their tile never got the link.

- **The Portal starts the preview, on every path.** Entering Ready to Ship from an earlier status schedules `milestones:startReviewPreview`, which asks GitHub to run `portal-review-preview.yml` from `main`. The start lives in `changeMilestoneStatus()`, so the runner, the play button, the status menu and the staff API all get it. It starts once per iteration: leaving and coming back in the same iteration starts nothing, and a reopen from Shipped starts nothing. With no pull request in this repository, or while `REVIEW_PREVIEW_GITHUB_TOKEN` is unset on the deployment, nothing is written or scheduled, and a later entry can still start it.
- **The dispatch carries no Convex URL.** Its inputs are the pull request number and the milestone id. Shared dev adds `store: dev` so its own test milestones get the link back; production adds nothing, and the workflow's default is production. If GitHub refuses the dispatch, the preview is marked failed on the milestone.
- **The build is still shared dev only.** The workflow script fixes the build's Convex URL to `graceful-mastiff-960` and refuses a production URL. `--production` on the runner changes nothing here, and the Claude child process still holds no secret.
- **Production stores the link and nothing else.** The signed `/review-preview` route on production takes the build state (building, ready with its URL, failed) for the milestone's current iteration. It refuses the local preview, the close and `removed` with 403, and a link built for another iteration with 400. Shared dev takes every write. Any other deployment answers 403 before the secret is read. While `REVIEW_PREVIEW_SECRET` is unset on a deployment the route answers 503.
- **Secrets.** Peter sets `REVIEW_PREVIEW_SECRET` and `REVIEW_PREVIEW_GITHUB_TOKEN` in production Convex (`LOCAL_DEV.md`, "Review preview secrets"). `VERCEL_TOKEN` is never set there. No agent creates or sees a value.
- **The label still works.** The runner still labels the pull request `ready-for-review`, and that label still starts the same workflow, so a Portal that predates this change keeps its staff preview. On a runner build both starts fire for the first iteration and the workflow runs twice for the same commit; the later link replaces the earlier one. Dropping the label is left for a follow-up.

Not built yet, from the same milestone's goals: the backend push to shared dev and "Backend push failed" (decisions 3 and 4), the Notion warning on the tile (decision 5), deleting the preview at Shipped and pushing shared dev back to `main` (decision 6), and Retry on production. A failed preview can be retried on shared dev only: `retryReviewPreview` and `dispatchReviewPreview` still refuse any other deployment. Until those are built, Peter still approves from the local preview.

Tests: `apps/portal/convex/_lib/milestoneFlow.test.ts` (the start on each path, once per iteration), `apps/portal/convex/_lib/previewLinkRoute.test.ts` (the route on each deployment, where the workflow stores the link, and the shared-dev guard on the dispatch and the build).

## Amendment, 2026-11-29: design check job (protocol 6)

Portal decision 0021, milestone "Product Design Lead check", task 02. This is the job kind and the wire. Recording pass or fail, the screenshots and findings, the approval Ask waiting for a pass, and the override are the milestone's later tasks.

- `RUNNER_PROTOCOL_VERSION` is 6, and `DESIGN_CHECK_PROTOCOL` is 6. A claim can now answer with a fourth job kind, `design_check`, beside `planning`, `task` and `build` (`RUN_KINDS`). The claim request is unchanged; the answer is new, so the version is. The Portal offers a design check only to a claim from a protocol 6 runner. An older runner never gets one, and otherwise works as before.
- A milestone is due a check when it is at Ready to Ship, not archived, its `designCheck` is pending (or not set), it is visual (it has a design task that is not Parked or archived), and no run is going on it. The claim decides this each time from the milestone row, its newest 5 runs and its linked tasks; nothing is queued on entering Ready to Ship. A milestone that already has a result costs no read beyond the row.
- Order in one claim: a planning job, then a design check, then build work. The check is short and Peter's approval waits on it.
- The answer is `{ kind: 'design_check', driver: 'claude_code', runId, milestone, check }`. `check` has the `iteration`, the four `frames` (`DESIGN_CHECK_FRAMES`: 1440 Dark, 1440 Light, 390 Dark, 390 Light), the milestone's `figmaFrameUrls`, and the Vercel `previewUrl` and `commit` when a preview is attached. The run is an `agentRuns` row with kind `design_check` and no task, and the feed gets "Design check started on <runner>". It gets signs of life and resumes like any other run.
- A check that could not run ends through `POST /agent/complete` with `kind: 'design_check'` and a reason (`failDesignCheck`), the way a failed plan does. The run is failed, the feed says "Design check could not run · <reason>", and no result is recorded: `designCheck` stays pending. It opens no Ask. The check is not handed out again until the milestone next enters Ready to Ship, so a check that cannot run does not start over on every claim.
- `POST /agent/release` takes a design check back for the usage limit. The stuck sweep closes a silent one. Both leave the run cancelled, with no Ask, and the next claim starts the check again.
- A lost check whose milestone has left Ready to Ship, or has since got a result, is closed instead of resumed.
- The runner (`tools/runner`) accepts the kind and the Mac app shows "<milestone> · design check". At task 02 the step that takes the screenshots and compares them with Figma was still to build, and the runner ended each check as could not run. See the next amendment.
- Not settled: whether a check that could not run should open an Ask. The design leaves the card on Running until a staff member presses Mark as pass (`docs/design/product-design-lead-check.md`, open question 4).

## Amendment, 2026-11-29: the design check's steps and its report

Portal decision 0021, milestone "Product Design Lead check", task 03. This is the runner's side. The Portal recording the result and storing the screenshots is task 04.

- The step that was still to build is built: the runner starts the branch's build against shared dev, screenshots it in a headless Chrome, and has Claude Code compare the screenshots with Figma, read-only. `tools/runner/README.md`, "The design check", has the steps and the setup file.
- The build's environment comes from a file on the runner's machine, `~/warehaus-runner/design-check/<owner>/<name>.env`, never from the Portal. A file that points at production is refused. A runner with no file ends the check as could not run.
- The report is `POST /agent/complete` with `kind: 'design_check'` and a `result` of `pass` or `fail`, with `commit`, `screens` (`{ screen, path, figma }`), `findings` (`{ frame, screen, text }`, at most 20, one line of at most 200 characters each) and `screenshots` (`{ screen, frame, storageId }`, four per screen, at most 6 screens). `designCheckReport` in `packages/runner-protocol` checks it on both sides. Without `result` the call is still "could not run".
- Each screenshot is sent first, as the raw PNG, to `POST /agent/design-check/screenshot?runId=…&screen=…&frame=…` (`DESIGN_CHECK_SCREENSHOT_PATH`), which answers `{ storageId }`. The route was built in task 04 (next amendment); a Portal that predates it answers 404 and the runner reports without the images.
- Not settled: a check that could not run for a reason on the runner (no setup file, port in use) is not started again until the milestone next enters Ready to Ship, as above. Whether those should be handed back instead is open.


## Amendment, 2026-11-29: the Portal records the design check and the approval Ask waits for it

Portal decision 0021, milestone "Product Design Lead check", task 04. This is the Portal's side of the amendment above.

- **One writer.** `apps/portal/convex/_lib/designCheckStore.ts` is the only code that writes a milestone's `designCheck`. The staff mutation `setReviewBuild`, which no caller used, is removed. The stored values stay `pending`, `pass` and `fixes`; a failed check is stored as `fixes`.
- **The Ask waits.** On entering Ready to Ship, a visual milestone (one with a design task) has its design check set back to `pending` and gets no approval Ask. The Ask opens when the check is written as `pass`. A milestone with no design task gets the Ask on entry, as before, and its design check is not touched. A milestone with too many tasks to read is treated as not visual, the same as the runner's claim.
- **The screenshot route is built.** `POST /agent/design-check/screenshot` takes a PNG of at most 5 MB for a running design check of the calling runner, stores it in Convex file storage and answers `{ storageId }`. A second file for the same screen and frame replaces the first.
- **The result.** A report with a `result` lands on `agent.reportDesignCheck`. It is checked with `designCheckReport`, stored as one row in the new `designChecks` table (iteration, result, commit, screens, findings, screenshots), the run ends as succeeded, and the feed says "Design check passed · the build matches Figma" or "Design check failed · N findings". Only files the run itself sent are named in the row: a `storageId` in the report is ignored.
- **A late result.** If the milestone left Ready to Ship, or already has a result, nothing is recorded: the run is cancelled and its screenshots are deleted. Screenshots of a check that could not run, was handed back, or was closed by the stuck sweep are deleted too.
- **Staff read.** `milestones.designCheckResult` returns the newest recorded check with a link to each screenshot. Staff only.
- Not in this task: a fail adds no iteration tasks and does not move the milestone yet (task 05), there is no override yet (task 06), and Approve itself is not refused while the check is pending. Until the override is built, a visual milestone whose check cannot run has no approval Ask.


## Amendment, 2026-11-29: a failed design check adds iteration tasks and goes back to Building

Portal decision 0021, milestone "Product Design Lead check", task 05.

- **One task per finding.** A fail adds one iteration task per finding: top level, a build task, origin review, in the next iteration, named "Iteration N: <finding>". Its detail has the finding, the frame, the screen with its path and Figma link, and the task it revises. `addFindingTasks` in `apps/portal/convex/_lib/designCheckStore.ts` writes them. Each finding on the `designChecks` row then carries `taskId`, the task made from it, for the "Open task" link.
- **Linked, not nested.** The new task field `revisesTaskId` names the task the iteration task revises. The task stays top level: it has no parent.
- **Which task.** The Portal cannot tell from a finding which task built the thing, so the runner says. The check's payload has `check.tasks`, the milestone's top-level tasks that are not archived or Parked (`{ number, title, kind, commit }`, at most 40), and the prompt shows them. A finding can carry `task`, a task number. `designCheckReport` keeps a whole number from 1 to 999 and drops anything else. The Portal links the one task with that number. A finding with no number, a number no task has, or a number two tasks share gets a task with no link. The Portal never guesses.
- **Next iteration.** The milestone's iteration moves on by one, as after a change request, so the fail card reads the new iteration and the Vercel branch preview starts again on the next entry into Ready to Ship. The `designChecks` row keeps the iteration it checked. Approval is not touched: Peter reviewed nothing.
- **Back to Building.** `reportDesignCheck` moves the milestone through `changeMilestoneStatus()` with the new cause `design_check_fail` (Ready to Ship to Building). The activity row names "Product Design Lead check". The design check stays `fixes` while the milestone builds and goes back to `pending` when it next enters Ready to Ship, which starts a new check.
- **No protocol bump.** `task` and `check.tasks` are optional. An older runner sends findings with no task, and an older Portal drops the field.
- A milestone with too many tasks to read gets no iteration tasks and keeps its iteration, and still goes back to Building. Such a milestone is not handed a check in the first place.
- Not in this task: there is no override yet (task 06), no screen shows the result or the link yet, and nothing is decided about the iteration tasks when a fail is overridden (open question 2 in `docs/design/product-design-lead-check.md`).

## Amendment, 2026-11-29: staff override of the design check

Portal decision 0021, milestone "Product Design Lead check", task 06.

- **The mutation.** `milestones.overrideDesignCheck` takes a milestone, `pass` or `fail`, and a reason (required, 500 characters at most). Any Warehaus staff member can call it; a client cannot. The rules are `overrideDecision` in `apps/portal/convex/_lib/designCheckOverride.ts`, and the writes go through `designCheckStore` and `changeMilestoneStatus()`.
- **Who and when.** The milestone keeps `designCheckOverride` (`result`, `reason`, `contactId`, `name`, `at`, and `was`, the value it replaced) until the check is written again: the next entry into Ready to Ship or a change request clears it. The lasting record is one staff-only Activity row, type `milestone.design_check_overridden`: "<name> passed the design check by hand · <reason> · <date and time> ET". The run feed gets "Design check marked as pass by <name>". The runner's own result stays in `designChecks`.
- **Pass at Ready to Ship.** The check reads `pass` and Peter's approval Ask opens. A check still running records nothing when it reports: its run is cancelled, as for any result that is no longer wanted.
- **Pass after a fail.** The milestone is in Building with the check at `fixes`. It goes back to Ready to Ship through the lifecycle module, then the check reads `pass` and the Ask opens. The iteration tasks the fail added are left as they are, open, and the Ask says how many tasks are still open. Open tasks still block Shipped, so staff park or finish them. This is the position the design frames take on open question 2; Peter has not answered it.
- **Fail at Ready to Ship.** As a runner's fail: one top-level iteration task named "Iteration N: <reason>", the next iteration, and back to Building with the cause `design_check_fail`. It can take back a pass, which closes the approval Ask.
- **Refused.** No reason, a milestone with no design task, an archived milestone, a pass on a check that already passed, a fail on one that already failed, and any other status. A refusal writes nothing.
- **Differs from the design note.** `docs/design/product-design-lead-check.md` draws the override one way, to pass, with no reason field (open question 1). The task asks for pass or fail with a reason, so the mutation takes both. The confirm frame needs a reason field, and a "Mark as fail" control if staff are to fail a check from the card, before the button is built.
- Not in this task: no button, confirm or card state in the Portal, and nothing in the staff API or MCP. Not run against shared dev: the new milestone field needs a Convex push, which this task does not do.

## Amendment, 2026-12-26: Runner setup per repository (protocol 10)

Portal milestone "Runner setup per project", brief accepted by Peter in two grilling rounds, designs approved by Peter in the Portal on 2026-12-27. Found 2026-12-21: the local preview was built for the Portal only and read `apps/portal/.env.local` from the runner's clone. That file is gitignored, so a fresh clone failed every preview, and other projects (VISIT App, `thevisitapp/visit-social`) could not be previewed or design-checked at all. This amendment replaces "The build's environment comes from a file on the runner's machine" in the design check amendment of 2026-11-29.

- **Runner setup.** Everything a runner needs to preview and design-check one repository. Two halves, read by both the local preview and the Product Design Lead check (`tools/runner/src/runnerSetup.mjs`):
  - the **Setup recipe**, `.warehaus/runner.json` at the repository root, read from the milestone branch so a milestone can add or fix it. Nothing secret: `folder`, `install`, `start`, `url` (with the `{port}` placeholder), `env` (public values, such as the shared dev Convex URL), `secrets` (key names only), `designCheck` (`port`, `signInPath`, `themeStorage`, and `url`: a fixed address or `"branch-preview"`), and `noPreview`. Unknown fields are refused. Filling in a recipe counts as setup, not a code change.
  - the **Runner secrets**, `~/warehaus-runner/setup/<owner>/<repo>.env` on one runner Mac, one `KEY=value` line per key the recipe names. Nothing secret is committed or stored in Convex.
- **Old file, one release.** `~/warehaus-runner/design-check/<owner>/<repo>.env` is still read when the recipe is missing or names a secret the Mac does not have. The fallback goes in the release after this one.
- **Ports.** The runner picks a free port for each preview (from 3100) and each design check (from 3200, unless `designCheck.port` pins one) and puts it wherever `{port}` appears, so parallel previews never collide.
- **Setup check.** After every claim, and before each preview and design check, the runner reads the files only (nothing is installed or started): the recipe is present and valid, every named secret is filled in, no value names production `unique-turtle-383`, and the Portal guard holds. It reports on `/agent/runner-setup`. A start that fails later is a Failed preview, not a setup problem.
- **Setup Ask.** When the check does not pass, the Portal opens one Ask per runner and repository on the staff member who hosts the runner. It names the repository, the runner, the full file path and the missing keys, and links every milestone waiting on it. The host fills the file in with any editor; the Mac app does not change. The next check that passes closes the Ask, and the waiting preview or design check starts with no code change or rerun. A missing setup never holds up the build.
- **No local preview.** A recipe with `noPreview`, or a setup that is missing, incomplete or refused, shows "No local preview for this project" on the tile, never Failed. `noPreview` raises no Ask. The design check then uses `designCheck.url`: a fixed address, or the branch preview link the Portal stores on the milestone, waiting (not failing) while that link does not exist. With neither a preview nor a URL, a visual milestone's check raises the setup Ask instead of recording Fail.
- **Guards.** Every repository's setup is refused if it names production `unique-turtle-383`. For `warehauscollective/warehaus` the shared dev only guard stays in runner code and no recipe loosens it: every Convex value is shared dev `graceful-mastiff-960`, and its design check URL can only be `"branch-preview"`. The Portal's own recipe holds only public shared dev values and names no secret, so a fresh clone previews with no Runner secrets file and nobody copies `.env.local`.
- **One preview per repository.** A web app the recipe chooses. For VISIT App that is a Next app (`website`; `tools/runner/examples/visit-social.md` is the commented example for staff to fill in). Expo apps get no local preview.

Docs: `tools/runner/README.md` ("Local previews" and "Runner setup") and `tools/runner/examples/visit-social.md`.

## Amendment, 2026-12-27: runner job queue (protocol 11)

Decided, not built yet: runners take work from one queue of runner jobs, with one claim and one report route, and a stalled run goes back to the queue once before Blocked. Protocol 10 runners keep the old routes for one release. See ADR-0015.

## Amendment, 2026-12-27: runner workspace

Decided, not built yet: before every job that reads code the runner resets its worktree to the milestone branch on GitHub, saving any leftover edits to a local ref, and a usage-limit release pushes a WIP commit instead of leaving work uncommitted. See ADR-0017.
