# Warehaus

One glossary for the Warehaus portal, the website and the shared packages. The portal mirrors the Warehaus Notion workspace and writes some changes back to it.

## Notion

**Notion client**:
The single path between Warehaus and Notion. Every read from Notion and every write to it goes through the Notion client.
_Avoid_: Notion API, Notion service, Notion wrapper

**Write-back**:
A change made in the portal that is written to the matching Notion page, such as a task's stage or a new project.
_Avoid_: push, sync-up, outbox write

**Write kind**:
The category a Notion write belongs to, which decides the rule it must pass. The kinds are write-back, auth mirror and resource URL.
_Avoid_: write type, write mode

**Write policy**:
The rule that decides, for each write kind, whether a write to Notion is allowed on the current deployment. A write the policy refuses is skipped, not failed.
_Avoid_: write gate, write flag, feature flag

**Auth mirror**:
The write kind that copies a contact's Auth User ID and External ID onto their Notion contact page after sign-in.
_Avoid_: auth sync, auth write-back

**Resource URL**:
The write kind that records a Shared Resource's durable file link on its Notion page.
_Avoid_: blob write-back, URL sync

**New resource**:
A link resource staff create from Attach resources or Add resource on the Resources page. It is written to the Notion Resources database first, then copied into the Portal, and is hidden from the client until Visible to client is on.
_Avoid_: Portal draft (a Convex-only resource made in the resource editor)

## Milestones

**Milestone task set**:
The tasks a milestone is judged by: the same rows its roadmap shows, which are the tasks linked to the milestone plus the subtasks under them. Archived tasks are not in it. Whether a milestone is done, can ship, or has work for a runner is always asked of its task set.
_Avoid_: milestone tasks, linked tasks, close set

**Status change**:
A milestone moving from one Status to another. Every status change passes the same gate, writes one activity row, and runs what that status asks for on the way in and out, such as Peter's approval Ask on entering Ready to Ship, or the design check on a visual milestone. The cause says why it moved: set by a person or the staff API, play, Mark complete, a merge, a review asking for changes, a failed design check, or every task done (the milestone reconciler).
_Avoid_: status write, transition, status update

**Milestone reconciler**:
The rule that brings a Building milestone to Ready to Ship once its milestone task set is all done, whoever finished the last task. It runs after every task change and on a backstop sweep. It only moves a milestone forward to review, never back, and never touches any other status.
_Avoid_: markReady, auto-ready, status sync

**Task board**:
The tasks of one milestone or one project as cards in columns. A milestone's task board is its Tasks tab and has four status columns: To Do, In Progress, Blocked and Done. Staff open a task from its card and move a card to another column to change its status. Clients see the board read-only, and a Shipped milestone's board is read-only for everyone.
_Avoid_: checklist, task list, kanban

**Run order**:
The order a milestone's tasks are worked in: the To Do column of its task board, top first. Staff change it by reordering To Do, except while the milestone is Building.
_Avoid_: task order, queue, priority

**Milestone branch**:
The one branch a milestone's code lives on, `milestone/<slug>`. Every task commits straight to it, and it has one pull request into `main`. At Ready to Ship every task is on it, and its previews run from it.
_Avoid_: feature branch, task branch, sub-branch

**Shipped**:
The milestone status that means the code is on `main`, or that staff closed a milestone with no pull request. It never means deployed. A milestone with an open pull request reaches it only through Ship, or through its pull request being merged on GitHub. A merged milestone cannot leave Shipped. Staff see Not deployed on it until a deploy covers its merge.
_Avoid_: released, live, deployed, done

**Ship**:
Peter's move of a milestone to Shipped in the Portal, after a confirm step. For a milestone with an open pull request it starts the merge run that merges that pull request into `main`, counts as his approval, and deploys nothing. Only Peter can do it: other staff, the staff API, MCP and bots are refused with "Only Peter can ship". ADR-0009.
_Avoid_: Ship and deploy (the one-press button from ADR-0007, replaced), release, ship it

**Workflow run**:
One run of a GitHub workflow the Portal starts, with an attempt, its GitHub run id and an outcome: succeeded, failed, did not start, no report, or cancelled. A merge run, a deploy run and a preview run are its kinds. A run is failed for silence only after GitHub says it is over.
_Avoid_: job, pipeline, action run

**Merge run**:
The workflow run that Ship starts (`portal-merge.yml`): merge `main` into the milestone branch, check the merged code, squash-merge, then delete the branch on GitHub. While it runs the milestone stays Ready to Ship and reads Merging. The milestone shows Shipped only when it succeeds; the Portal then posts the deploy instructions as a milestone note, and branch cleanup follows. A merge run that fails on a conflict or a check adds a task and sends the milestone back to Building. One that fails for another reason (the workflow did not start, no report came back) leaves it at Ready to Ship with an Ask on Peter and Retry.
_Avoid_: ship run, release pipeline

**Deploy instructions**:
The line the Portal posts when a merge run lands, as a feed line and a milestone note, and that the workflow comments on the pull request: the pull request number, the merge commit, On main, Not deployed, and that Peter presses Deploy to main on the project page. On a project with no deploy set up it says only that the code is on `main`.
_Avoid_: deploy notes (what a release needs beyond the code), release notes

**Branch cleanup**:
A runner removing its own copies of a milestone branch after the merge: the worktree and the local `milestone/<slug>`. The merge run deletes the branch on GitHub; the runner never does. Nothing is forced, so a worktree with uncommitted changes, an unpushed commit, a branch still on origin or a run in progress keeps everything in place, with the reason in the feed.
_Avoid_: prune, teardown

**Deploy to main**:
The button on a project's page that only Peter can press, after a confirm step. It deploys `main` to production, which releases every Shipped milestone not yet deployed. Next to it a counter shows how many are waiting. It shows only on a project with a deploy set up (Warehaus Portal for now). ADR-0009.
_Avoid_: deploy button, release button, "deploy main" in chat (retired 2026-11-27, when the button went live)

**Deploy run**:
The workflow run that Deploy to main starts: deploy Convex, then Vercel, from one `main` commit. A project has at most one at a time. A failed deploy run opens an Ask on Peter, and Retry runs it again from the same commit.
_Avoid_: deploy job, ship run

**Preview run**:
The workflow run that builds a milestone's review preview on Vercel, or pushes its backend to shared dev. One milestone has at most one at a time.
_Avoid_: preview build job, preview deploy

**Deploy resolution**:
One request for a runner to diagnose a failed deploy run, made with Troubleshoot & fix (a failed web deploy) or Resolve with Claude (a failed Mac app release). It ends with a category (transient, operator or code fix), a summary and the next action. A deploy run has at most one open resolution at a time. It never deploys, retries or merges.
_Avoid_: auto-fix, deploy repair

**Troubleshoot & fix**:
The button on a failed or Partly deployed Deploy to main run that any staff member can press. The project's production runner diagnoses the failure read only, from the failure record and the full workflow log, and shows its plan: a code fix (the plan and the files it expects to change), a transient outage (Retry), or needs Peter (an Ask with exact steps). For a code fix, a second press, Approve fix, opens the Deploy fix milestone. ADR-0009, amendment of 2026-12-20.
_Avoid_: auto-fix, self-heal, Resolve with Claude (kept only for a failed Mac app release)

**Deploy fix**:
The milestone Approve fix opens, named "Deploy fix: <short commit>". It starts at Building with one build task holding the approved plan, has no design task, links back to the failure, and ships like any milestone. One open Deploy fix per failed deploy. When it merges and `main` holds nothing new except the fix, the Portal starts the redeploy by itself on Peter's behalf; otherwise it waits for Peter's Deploy to main press.
_Avoid_: hotfix, fix milestone (older name)

**Partly deployed**:
A deploy run where Convex deployed and Vercel failed. The deployed commit does not move, the Ask on Peter is urgent, and any retry or fix redeploys both from one `main` commit. Nothing rolls back.
_Avoid_: half deployed, partial deploy

**Failure record**:
What a failed deploy run keeps: the commit, the failed step (Convex or Vercel), the workflow run link and about the last 4 KB of the failed step's log, tokens masked, plus the diagnosis once Troubleshoot & fix runs. Staff only. A test failure record is a recorded failed run sent to shared dev only, which never deploys.
_Avoid_: crash report, error log

**Deploy notes**:
What a milestone's release needs beyond its code, such as a new table, a new secret or a one-off migration. The runner writes them at Ready to Ship and staff can edit them. A note can mark a manual step, which Peter must tick in the Deploy to main confirm step before the button works.
_Avoid_: release notes, changelog

**Deployed commit**:
The `main` commit a project's production is running, saved by each successful deploy run. Every milestone merged at or before it counts as deployed.
_Avoid_: release, live version

**Not deployed**:
The mark staff see on a Shipped milestone whose merge is later than the deployed commit. These are what the Deploy to main counter counts. Clients see such a milestone as Ready to Ship until it is deployed.
_Avoid_: pending release, unreleased

**Mogbot**:
The outside app on Peter's Mac, after Ship Studio, that opens a milestone branch's live preview for review and editing and pushes his edits back to the same `milestone/<slug>` branch. The Portal hands it a `mogbot://open` link, staff only, while the milestone is Building or Ready to Ship. The Portal sees Mogbot's pushes through its GitHub webhook, like any other push to the branch. Contract: `docs/mogbot.md`.
_Avoid_: Ship Studio, Mogbot integration, editor app

## Tasks

**Task change**:
An edit to one or more fields of one task, by any writer: staff, the staff API, the runner, the stuck sweep, a Notion pull, a merged pull request, or closeout. Every task change has a task change cause. A task change is saved in the portal at once and holds against any older Notion edit. When the task has a Notion page and write-back is allowed, it is also written back; otherwise it stays in the portal and says so. A task change is checked whole: every field is saved, or none. A status change that takes the task out of Blocked, or to Done, also releases the runner: its claim and blocked reason are cleared and the blocked Asks on that task close.
_Avoid_: task update, field save, task write, move

**Task change cause**:
Who or what made a task change: a person, the runner, the stuck sweep, a Notion pull, or closeout. The cause decides what follows the save, such as whether it is written back to Notion (never for a Notion pull) and whether the runner's claim is released.
_Avoid_: source, origin, writer type

**Task kind**:
Design or Build. A design task works in Figma and never changes code; a build task changes code. A task with no kind reads as Build. ADR-0008.
_Avoid_: task type, design flag

**Visual milestone**:
A milestone with at least one design task that is top level, not archived and not Parked. Its build tasks wait for design approval, and at Ready to Ship it gets a design check before Peter's approval Ask opens.
_Avoid_: design milestone, UI milestone

**Design approval**:
Peter's Approve designs on a visual milestone. It records who and when, unlocks build and closes the Approve designs Ask. It never moves Status, merges or deploys. Request design changes is the other answer: it adds design tasks and keeps build locked.
_Avoid_: design sign-off, design review

**Building phase**:
What Building shows after it on a visual milestone: Designs while a design task is open, Waiting on design approval once they are all done, then plain Build. Derived from the tasks and the approval, never stored.
_Avoid_: build stage, design status

**Iteration task**:
A top-level task added to a milestone after its build was reviewed, named "Iteration N: …". It comes from Peter's requested changes or from a finding of a failed design check, and it can name the task it revises.
_Avoid_: fix task, follow-up task, rework

**Pending stage**:
A task's stage that a task change moved and Notion has not confirmed yet. It stays pending until Notion confirms it, a newer Notion edit replaces it, or a move back onto the stage Notion has settles it. Only a stage can be pending; other fields are protected by their stamp.
_Avoid_: unsynced stage, stage draft

## Clients

**Concealed client**:
A client row that sync has trashed, archived or quarantined. Nobody reads a concealed client's projects, tasks or other rows: not the client, and not staff in the portal or the staff API. A client with portal access Disabled is not concealed; staff still see it.
_Avoid_: hidden client, disabled client, deleted client

**Client visibility**:
Whether a client can see a project, a task, or an item on a project (a doc or a shared resource). A client sees it only when their org has portal access and is not concealed, the row is published, not archived and not hidden by sync, and its project is one the client may see. Warehaus Studio and Internal projects are never visible to clients. An item with no project needs only the org check. Archived tasks still show in history; the board leaves them out.
_Avoid_: published, client-safe, public

## Runner

**Runner**:
The program on a staff Mac that takes milestone work from the Portal and hands it to an agent. A registered runner serves every project that names a repository it can reach, and works only in its own copy of that repository. A project gets no runner work until it names its repository.
_Avoid_: bot, worker, agent

**Runner chip**:
The Runner health chip on the project page (RunnerStatus: Runner ready, Working, offline), which opens the runner modal and shows runner usage on hover. Staff only. At rest it shows no usage; hover or keyboard focus on desktop, or a tap on touch, opens the usage popover: one bar per runner (ADR-0012).
_Avoid_: runner indicator, runner badge

**Runner registration**:
A runner that staff set up for one deployment from the Portal by confirming its pairing code. It has an id and a secret that only its own machine holds, never shown to anyone. A runner is allowed only while it is registered; revoking it stops it at once.
_Avoid_: runner token, runner allowlist

**Runner job**:
One piece of work queued for a runner: a planning run, a task run, a Cursor build, a design check, a grilling turn, a deploy fix diagnosis or an assist job. Runners take jobs from one queue, interactive kinds first and then oldest first. Each try at a job is an attempt.
_Avoid_: task (that is a milestone's work item), ticket, work item

**Agent context**:
What a runner job's prompt is told about its project and milestone: the project brief, glossary, decisions, milestone brief, sources, Figma files and resources, chosen per job kind within a budget. The Context tab and the MCP read the full view.
_Avoid_: prompt context, project context dump, payload

**Runner workspace**:
A runner's working copy of one milestone branch on one Mac. Before every job it is reset to the branch tip on GitHub; edits it finds left over are saved aside where staff can see them, never carried into the next job.
_Avoid_: worktree (the git mechanism), clone, checkout

**Planning run**:
The read-only runner job that reads a milestone and its repository and drafts 3 to 10 tasks for staff to review. It never changes code and always uses Claude Code.
_Avoid_: planner job, auto-plan

**Design check**:
The Product Design Lead check as a runner job. When a visual milestone enters Ready to Ship, a runner screenshots the build's changed screens in Dark and Light at 1440 and 390, compares them with the Figma screens and records pass or fail with the screenshots and findings. A pass opens Peter's approval Ask. A fail adds one iteration task per finding and sends the milestone back to Building. A check that could not run records no result. Nobody does it by hand.
_Avoid_: design review, design QA, visual check, Product Design Lead step

**Design check finding**:
One difference between the build and Figma that a failed design check reports. It names the frame and the screen, and can name the task it revises. Each finding becomes one iteration task.
_Avoid_: fix, issue, defect

**Design check override**:
A staff member marking a milestone's design check passed or failed by hand, with a reason. It acts as the runner's result would, the runner's own result is kept, and who, when and why go on a staff-only Activity row. Any Warehaus staff member can do it; a client cannot.
_Avoid_: manual check, bypass, skip check

**Building indicator**:
The mark beside a Building milestone's status. It pulses while a run is going; otherwise the status reads Building · Queued, Building · Blocked or, for staff, Building · Stalled. Clients see only the pulse.
_Avoid_: spinner, progress light

**Sign of life**:
The runner telling the Portal a run it holds is still going, sent with its claims and pings (protocol 4). The Portal keeps the time of the last one on the run, written at most once a minute.
_Avoid_: heartbeat (that is the runner itself being online), keepalive

**Stalled**:
A run with no sign of life for 5 minutes. The milestone shows Building · Stalled to staff. After 15 minutes the stuck sweep sends the runner job back to the queue once; a second stall blocks it.
_Avoid_: hung, frozen, stuck (stuck is the older 30-minute quiet-runner rule)

**Blocked cause**:
Why the runner left a task Blocked: Needs input, Failed or Stalled. Staff see it on the Blocked card and in the Troubleshoot section, each with one fix. A task a person moved to Blocked has no Blocked cause. A usage-limit release is not one: that task goes back to To Do.
_Avoid_: block reason (the reason is the sentence beside the cause), error type, failure kind

**Needs input**:
The Blocked cause of a task whose run stopped to ask a question. The fix is Answer and rerun: the answer goes into the next run's prompt with the question.
_Avoid_: waiting on Peter, question pending

**Failed**:
The Blocked cause of a task whose run ended without finishing: an error, no new commit, a push that was refused, or a run staff stopped. The end of the run's output is kept for the Troubleshoot section. The fix is Rerun.
_Avoid_: errored, crashed, broken

**Rerun**:
The fix that puts one Blocked task back in To Do so the runner runs it again. It works on any Blocked task, not only the first, and closes the task's blocked Ask. A Done task is never rerun. Answer and rerun is the same fix with an answer, for Needs input only.
_Avoid_: Retry (the older button that reached only the first blocked task), restart, re-queue

**Stop run**:
The fix that ends the run going on a task. The task is left Blocked as Failed and is not started again until it is rerun. Commits already pushed stay on the branch, and anything the run reports afterwards is ignored. Only on a runner that honours stop (protocol 5).
_Avoid_: cancel, kill, abort

**Troubleshoot section**:
The staff-only part of the task modal for a Blocked task or one being run: the Blocked cause and reason, the last run's events, the end of a failed run's output, the branch and last commit, and the fixes. Clients never see it.
_Avoid_: debug panel, logs, error details

**Assist job**:
The runner job one press of Improve brief or Generate from Brief in a staff milestone form queues. A ready runner that serves the project runs Claude Code with no checkout and no tools, outside its run slots, and posts the text back to the open form; nothing is saved until the form is. It expires after 2 minutes, and Cancel or closing the form discards it. The Portal uses no Anthropic key for it (ADR-0011).
_Avoid_: AI call, assist request, helper run

**Build agent**:
The tool a project builds its milestones with: Claude Code or a Cursor cloud agent. Staff choose it per project; planning does not use it.
_Avoid_: driver, agent choice, tool

## Platforms

**Mac app**:
The Warehaus app on a staff Mac, named **Warehaus Portal** (Warehaus Runner before 2026-11-26). It shows the Portal in its own window and runs the runner from the menu bar, showing Ready, Working, Paused or Needs attention. Staff download it from the Portal.
_Avoid_: runner app, desktop app

**Get the apps**:
The staff-only section on the Account page that is the home of the Mac app download. Its Download button and Runner setup use the same Portal link, which always serves the newest release. Clients never see it.
_Avoid_: Download apps, downloads page

**Native bridge**:
The typed set of messages between the web Portal and a native shell such as the Mac app. The page uses it to report the attention feed, and the shell uses it to open a page. It is the only way the two talk.
_Avoid_: JS bridge, postMessage API

**Attention feed**:
What needs the signed-in person right now: the open Asks waiting on them and new alerts, already filtered by their notification preferences and leaving out their own actions. Every client shows the same feed.
_Avoid_: notification list, inbox

**Ask**:
A note that waits on one named staff member to answer it: an approval request or a blocked task. It stays open until that person answers. Approval Asks wait on Peter, the only approver; blocked Asks wait on Peter until milestones or tasks have an owner. The Portal shows it as Needs you.
_Avoid_: needs Peter, needs attention

## Design

**Canonical screen**:
The one Figma screen for a view of a route, in its default populated state. Its 1440 Dark and 390 Dark frames are hand built; its Light frames are instances of them. Rules: `docs/design/figma-protocol.md`.
_Avoid_: screen version, final screen, v2

**Component set**:
A Figma component with all its looks as variants, such as every `State` of a Button. A component state lives here, never as its own screen.
_Avoid_: states frame, state screens

**Local component**:
An organism that only one Portal tab uses, kept in that tab page's Local components section. It moves to the library the second time another tab needs it.
_Avoid_: page component, one-off component

**Exploration**:
The section on a tab page for side-by-side options and proposals waiting on Peter. It is empty when nothing is open; the chosen option is applied to the canonical screen and the rest go to Archive.
_Avoid_: proposal section, iteration copy, sandbox

**Design-system file**:
The Figma file that holds a project's reusable parts, with neutral sample content: its Foundations, Primitives, Patterns and Templates. Peter publishes it as a library; agents never do. Every project needs one, in the Design system slot on Project Details; every other file is built from it. Rules: the design-system protocol (`get_design_system_protocol`), ADR-0018.
_Avoid_: shared library, design file

**App file**:
The Figma file that holds a project's real Screens and overlays, with real copy, built from instances of its Design-system file. It is in an App slot on Project Details. A small one-off project uses one file for both.
_Avoid_: screens file, mockup file, archive

**Built file**:
Any Figma file built from a project's Design-system file: App, Website (a site's pages) or Marketing (campaign artwork). A project may have several of each. A Screens task works in the one it names, or in the App file when it names none.
_Avoid_: output file, child file

**File slot**:
A place for one kind of Figma file in the Figma files section of Project Details: Design system (always required), App, Website or Marketing.
_Avoid_: mark, tag

**Published** (design):
What Peter presses in the Portal after he publishes the changed library parts in Figma. Screens tasks wait for it. Not a deploy, and not a milestone's client visibility.

**Foundations**:
The design tokens (color, type, spacing, radius, elevation and motion), icons and logo of a Design-system file. Token names mirror the CSS token names.
_Avoid_: tokens page, styles

**Primitives**:
The single parts of a Design-system file, such as Button, Input and Chip, each with every variant and state. The Figma variable collection also called `Primitives` holds raw token values and is part of Foundations.
_Avoid_: components (as a layer name), atoms, molecules, elements

**Patterns**:
The self-contained regions, overlays (modals, sheets, toasts, menus) and repeated compositions of a Design-system file, built from Primitives.
_Avoid_: organisms, blocks, sections

**Templates**:
The page layouts of a Design-system file, with slots that a screen fills. Each has a 1440 and a 390 version.
_Avoid_: layouts, page shells, wireframes

**Screens**:
The real pages in a Built file, one per route or tab in an App file, built from library instances. A state gets its own frame only when the page layout really changes; other states are variants in the library.
_Avoid_: pages, mockups, state screens

## Layout

**Page width**:
How wide page content runs and where it sits in the window. Every Portal tab fills the window up to a 1920px cap, then stays centred with equal space on both sides. Side margins are 40px from 1024 up, 24px from 640 to 1023 and 16px under 640. Tables, lists and the task board use the full Page width. Long text and forms (briefs, descriptions, notes, Account forms) keep a **Reading width** of about 720px, aligned left inside the Page width. Pages do not set their own max width. Auth screens and modals keep their own widths. Code: `PageWidth` and `ReadingWidth` in `apps/portal/src/components/layout/PageWidth.tsx`. Design: `docs/design/page-width-and-header.md`.
_Avoid_: wrapper, container, max-width container

**Page header**:
The breadcrumb, title and tabs at the top of a page, pinned while you scroll, full at the top and compact once scrolled on project and milestone pages. Every Portal tab (Dashboard, Projects list, project detail, milestone detail, Resources, Activity, Account) uses it. It has the dock's see-through blurred background (`--nav-bg`), and its thin bottom border shows only after the page has scrolled. On phones it pins under the phone top bar. Pages do not set their own header layout. Code: `PageHeader` in `apps/portal/src/components/layout/PageHeader.tsx`. Design: `docs/design/page-width-and-header.md`.
_Avoid_: sticky nav, header bar
