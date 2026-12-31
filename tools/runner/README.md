# Warehaus runner

The runner is a small Node CLI that takes milestone work from the production Portal (ADR-0005). On a staff Mac the Warehaus Portal app (`apps/mac`) runs it. Nothing in it is tied to a Mac: see "Moving it to a server". It asks the Portal for the next piece of milestone work, runs the project's build agent on the milestone branch, and tells the Portal what happened. The milestone's Activity tab shows the run as it goes.

A project picks its build agent: Claude Code or Cursor. Planning always uses Claude Code, read-only. Building uses the project's agent.

Claude Code has no model API key here. The runner never reads or forwards a Claude sign-in. The only program it starts for Claude work is the official `claude` CLI, using the sign-in already on the Mac. The Cursor API key lives on this Mac with the runner: in the Keychain, entered in the Mac app, or `CURSOR_API_KEY` for a runner started from Terminal. It is never set on Convex, Vercel, chat, or Notion, and it is never printed.

## For staff: set up a Mac as a runner

Staff never use a terminal. Download **Warehaus Portal** from the Portal (Runner status › Set up runner › Download runner app; staff only, Apple silicon, macOS 14 or later), open it, and follow its checklist: GitHub sign-in, Claude Code, then pair by confirming the code in the Portal. The app keeps the runner going from the menu bar, starts it at login, and updates itself between runs.

The full staff guide, with the menu, updates, Remove and troubleshooting, is [`FIRST-RUN.md`](FIRST-RUN.md).

**A setup Ask.** When the Portal asks you to fill in a repository's Runner setup, it names the file on your Mac and the keys it is missing. Open that file in any editor, add one `KEY=value` line per key it names, and save. The Ask closes by itself and the waiting preview or design check starts. When it says the repository has no Setup recipe, that file (`.warehaus/runner.json`) is committed in the repository instead: ask for it on the milestone. A worked example, for VISIT App, is [`examples/visit-social.md`](examples/visit-social.md).

Everything below is for developers and maintainers.

---

# For developers and maintainers (not for staff)

Staff never run any command on this page. These are for working on the runner itself, for a dev runner on shared dev, and for a host with no Mac app.

## What it does

1. Calls `POST /agent/claim`. The Portal hands back one of:
   - a **planning job**: a milestone in Planning with no tasks, or one a staff member asked to regenerate
   - a **design check** (protocol 6): the Product Design Lead check on a visual milestone at Ready to Ship whose check is still pending. It comes with the iteration, the four frames to screenshot (1440 Dark, 1440 Light, 390 Dark, 390 Light), the milestone's Figma section links, and the Vercel preview when one is attached
   - a **deploy diagnosis**: a failed Deploy to main run Peter pressed Resolve with Claude on. It goes before everything else, and only to a runner that sends `deployResolve: true` with its claim. See [The deploy diagnosis](#the-deploy-diagnosis)
   - a **build job**: one Cursor cloud agent for a whole milestone whose project uses Cursor
   - a **task**: the lowest-order To do task on the oldest Claude Code milestone whose status is Building
   - an **assist job** (protocol 11): Improve brief or Generate from Brief on the milestone form. It runs outside the run slots, in an empty temp folder with no clone (`src/assist.mjs`), and its text goes back at once
   - nothing

   From protocol 11 (ADR-0015) the Portal reads the runner job queue: by kind (assist, deploy fix, grilling, planning, design check, build), then oldest. The answer names the run's `jobId` and `attempt`, and every result below, each Cursor build step and a usage-limit release go to `POST /agent/report` with them and an `outcome` (`jobRef` and the client in `packages/runner-protocol`). A report for an older attempt (the run stalled and went back to the queue) is ignored. A Portal that predates the queue names no job, and results go to the per-kind routes named below.

   How the queue works (`docs/adr/0015-runner-job-queue.md`):
   - `agentRuns` is the queue. A job is `queued`, then `running` once a runner claims it, then ended. Work is queued where it starts: entering Planning queues a planning job, a grill round a grilling job, a visual milestone entering Ready to Ship a design check job, Resolve with Claude a deploy fix job, and the milestone form an assist job.
   - One build job per Building milestone with claimable work, kept by the Milestone reconciler after every task change and by its sweep. The task is picked when the job is claimed, from the Milestone task set, so the design gate and run order hold. Leaving Building, or running out of claimable work, drops the job.
   - The claim reads at most 10 ready jobs per kind (`QUEUE_CLAIM_PER_KIND`), and never scans milestones, so a claim costs the same however many milestones exist. A job on a repository this runner does not serve, on an agent it does not drive or is held off by usage, or on a milestone that already has a run going is skipped and stays queued. Running jobs leave the queued index, so they never use up the window.
   - Stalls: a run with no sign of life for 15 minutes goes back to the queue once, at `attempt + 1`, for any runner, with no Ask; the runner that stalled is told to stop it (`stop`), and its late report is ignored. A second stall is Blocked with cause Stalled and an Ask, as before. This holds for a task, a plan, a design check and a Cursor build.
   - A usage-limit release (`outcome: { status: "released" }`) puts the job back at the same attempt: it is not a stall.
   - Protocol 10 runners keep the scanning claim and the per-kind result routes for one release (ADR-0015 decision 10). They take queued jobs as their runs, so both protocols work side by side. Once no runner reports protocol 10, a follow-up removes them.
2. Makes sure it has its own clone of the project's repository, under `~/warehaus-runner/repos/<owner>/<name>`, and a git worktree for the milestone branch, `milestone/<slug>`, under `~/warehaus-runner/worktrees/<owner>/<name>/`. The Portal names the repository with each piece of work. A clone is used only when its origin is that repository. A new branch starts from the repository's default branch. Cursor works on that same branch in the cloud. If the runner cannot clone the repository, the run is blocked with that reason and leaves an Ask waiting on Peter.
3. Starts the driver. Planning always starts `claude -p`, read-only, and reads the tasks from its stdout. A Claude task starts `claude` in the worktree. Both name the model and effort: see [Model and effort](#model-and-effort). A Cursor build posts one cloud agent for the milestone.
4. When the driver finishes:
   - **task**: if there is a new commit, pushes the branch, makes sure the milestone has its one pull request into the default branch (`gh pr create` when there is none), and reports `done` with the commit. With no new commit the task is blocked. If Claude wrote `.runner/blocked.txt`, the task is reported `blocked` with that line. Staff retry a blocked task. With Answer and rerun, the claim carries `task.answer` (the question the run stopped on and staff's answer), and the next run's prompt gets it under "Staff answer", ahead of the task detail. A result that is not `done` carries its cause (protocol 5): `needs_input` when Claude wrote the blocked note, `failed` otherwise. A failed run also sends the last 4 KB of Claude's output, with anything that looks like a token replaced; a blocked or done run sends none. If Claude ended on the account usage limit, the run is handed back instead: see [Claude's usage limit](#claudes-usage-limit). When part of a task needs a person (a pull request opened or shipped, a deploy, a secret, a check on a real pull request or in production), Claude does the rest, commits, and lists those steps under "For Peter:" in the commit message instead of blocking.
   - **design check**: the runner starts the branch's build against shared dev, screenshots the screens the milestone touches and compares them with Figma, then reports pass or fail with its findings and the screenshots: see [The design check](#the-design-check). A check that could not run ends as such (`POST /agent/complete` with `kind: "design_check"` and a reason); the Portal records no result, and does not hand that check out again until the milestone next enters Ready to Ship.
   - **planning**: posts the 3 to 10 tasks to `POST /agent/tasks`. The tasks are marked Planner. The milestone stays in Planning. It does not write a file and it does not commit. The planner plans only tasks a runner can finish under the task rules; a "done when" line that needs a person becomes steps for Peter in the last task's detail, not a task of its own.
   - **build**: follows the Cursor agent, reads commits that name a task with `Portal-Task: <id>`, and reports them to `POST /agent/build`. The agent link is stored on those tasks.
5. When the last task on a milestone is done, the Portal moves the milestone to Ready to Ship (a Parked task does not count, and the runner never takes one), stores the local preview link so Approve unlocks, and leaves an approval Ask waiting on Peter, with the pull request, the local preview command and the approval line. On a visual milestone (one with a design task) the Ask is held instead: the Portal sets the design check to pending, the next claim hands that check to a runner, and the Ask opens when the check passes. See [The design check](#the-design-check). On that move the Portal also starts the Vercel branch preview itself, once per iteration, whichever path made the move (the runner, the play button, the status menu or the staff API). The preview builds against shared dev, and its link is stored on the milestone the work came from, which for a production runner is the production milestone (ADR-0005, amendment of 2026-11-27). This needs a pull request on the milestone and `REVIEW_PREVIEW_GITHUB_TOKEN` set on that deployment; without either, nothing starts. The runner still labels the pull request `ready-for-review`, which starts the same workflow, so on a runner build the first iteration's preview is built twice for the same commit. A blocked or stuck run leaves a blocked Ask, which waits on Peter until milestones or tasks have an owner. The Portal shows an Ask as Needs you to the person it waits on. Grok Bot reads open Asks with the `list_asks` tool (`list_needs_peter` is the old name and still works for one release).

The sources are the project's source links in order (the main one first), then the milestone's Figma link as "Milestone Figma" when it has one and the list does not already hold it. Task, planning and Cursor build prompts take them from the claim's `context` Sources section and list them under "## Sources" ("Read these before working:"), fenced as untrusted data. With no Sources section the heading is dropped, as the brief section is. The design check gets the list as `check.sources` and reads it beside the Figma frames as the reference files.

Only tasks stored in the Portal are claimed: tasks from the brief, from a change request, or added on the milestone. A task that syncs from Notion is left for a person.

The runner works one task at a time on each milestone, and with `--parallel N` up to N milestones at once (the Mac app uses 4). The Portal never hands out two runs on one milestone, because its tasks share one branch. It commits straight to the milestone branch. It never merges, never closes a pull request, never deploys, never pushes any branch but `milestone/<slug>`, and never deletes a branch on GitHub.

The runner never sets Shipped and never merges. Peter moving a milestone with an open pull request to Shipped in the Portal starts the merge (`.github/workflows/portal-merge.yml`, ADR-0009): the workflow squash-merges the pull request and deletes the branch on GitHub, and the Portal posts the deploy instructions on the milestone. Other staff, the staff API and bots are refused with "Only Peter can ship". A milestone with no pull request keeps the plain move: staff set Shipped when every task that is not Parked is Done, subtasks included. A pull request merged on GitHub outside the Portal still moves the milestone to Shipped.

### Agent context (ADR-0016)

What a prompt is told about its project and milestone comes from one module in the Portal, `apps/portal/convex/_lib/agentContext.ts` (Convex reads in `agentContextStore.ts`). Every claim payload carries its sections on an additive `context` field: `{ kind, budget, chars, sections: [{ key, title, text, omitted?, cut? }] }`. There was no runner protocol bump: an older runner ignores the field.

| Kind | Project brief | Glossary | Decisions | Milestone | Sources | Figma files | Protocol | Resources | Budget |
|---|---|---|---|---|---|---|---|---|---|
| Planning | full | yes | yes | yes | yes | yes | no | yes | 16k |
| Build task | short | yes | no | yes | yes | no | no | yes | 6k |
| Design task | short | yes | no | yes | yes | yes | yes | yes | 6k plus the protocol |
| Design check | no | no | no | yes | no | yes | no | no | 6k |
| Cursor build | short | yes | no | yes | yes | if visual | no | yes | 6k |
| Assist | full | yes | no | form text | no | no | no | no | 6k |
| Grilling | full | yes | yes | yes | yes | yes | no | yes | 40k |

- Short is the brief's first set field, at most 1,500 characters. Resources are a title and link only, at most 30.
- Sections always come in one order, most stable first, so prompt caching reuses the opening: protocol, project brief, glossary, decisions, milestone, sources, Figma files, resources, task.
- The budget counts characters of section text; the protocol is outside it. Over budget, the glossary and decisions are trimmed first and share what the other sections leave: the glossary keeps terms named in the milestone or task text first, then the rest alphabetically; decisions keep the newest first. A trimmed section ends "N more: call get_project_context". Only when the other sections alone are over budget is the longest one cut, ending "(cut to fit: call get_project_context)".
- The Figma files are the ones in the slots of Project Details (ADR-0018): the Design System file, then each App, Website and Marketing file, and which one to use when a task names none. With the Design System file or every built file missing, the section also lists the project's Figma sources. MCP `get_project_context` reads the same rule (`designSystemView`).
- The protocol goes only to design tasks, and ends with the rules for the task's step: setup, Design system or Screens. A design task's done note (`.runner/design-done.txt`) lists its section links with their names, and a Design system task's also says whether the library changed and which parts. The runner sends both with the result; the Portal then holds Screens tasks until Peter publishes the library and presses Published.

The templates stay here in `prompts/*.md`. `src/promptFill.mjs` is the one fill function every prompt builder uses: it fences each section as untrusted (the protocol, Portal text, goes in a plain markdown fence), fills the `{{slots}}`, and drops a `## Heading` whose slot is empty. The project, sources, Figma files, protocol and resources come only from `context`; the claim's milestone fields (`sources`, `designSystem`, `designSystemUrl`, `designSystemProtocol`) and the grilling session's whole-project `context` are gone. A claim with no `context` gets no project, sources or resources sections, the no-Figma-files line, and the pointer to `get_design_system_protocol`. To change what a kind gets or its budget, change `AGENT_CONTEXT_RULES` in the Portal; no runner release is needed.

### Edits pushed from Mogbot

Peter can push commits to a milestone branch from Mogbot while the milestone is Building or Ready to Ship. Before each run on a branch whose worktree already exists, the runner runs `git fetch origin <branch>` and, when origin is ahead, `git merge --ff-only origin/<branch>` in the worktree, so his commits are kept and the runner's next push is a plain fast-forward. It never forces, resets or rebases. If origin moved and the worktree has uncommitted changes, or the local branch and origin have diverged, the run is blocked with "The milestone branch moved on origin and cannot fast-forward" and waits on Peter instead of overwriting his edits.

### Branch cleanup after the merge

Once a milestone is Shipped with a merge recorded, the Portal lists its branch on the next claim or ping of every runner that ran the milestone (`cleanup` in the answer: the milestone, the repository, the branch and the merge time). The runner then removes its own copies: the worktree under `~/warehaus-runner/worktrees/<owner>/<name>/` and the local `milestone/<slug>` in its clone. It reports to `POST /agent/branch-cleanup`, and the milestone's feed reads "Branch cleaned up · code is on main". A second cleanup finds nothing and writes nothing.

The runner deletes nothing on GitHub; the merge workflow already deleted the branch there. It forces nothing: `git worktree remove` and `git branch -d` run without `--force`. Everything stays in place, and the feed reads "Branch kept on <runner> · <reason>", when any of these is true:

- the name is not `milestone/<slug>`, or the milestone has no recorded merge
- a run is still using the branch
- the worktree is on another branch or has uncommitted or untracked changes
- the branch is still on origin, or origin could not be reached
- the local branch has commits that never reached origin

A kept branch is tried again 10 minutes later at the earliest, and the same reason is written to the feed once. To clear one by hand, fix what the reason names (commit or discard the changes, push or drop the commits) and leave the runner on; it removes the copies on a later check. A runner that predates branch cleanup ignores the list.

### Local previews (protocol 8)

The runner that builds a milestone hosts its local preview on its own Mac, so staff can watch the build as it happens. Code: `src/preview.mjs`.

- **When.** A claim on a Building milestone makes this runner its preview host. Every claim and ping answer lists the previews the runner hosts (`previews`: milestone, branch, and a Start again time). The runner starts what is listed and not running, and stops what is running and no longer listed: the milestone moved to Shipped, Parked, Planning or Awaiting Go. It also stops every preview when it is paused, when it exits, and on Remove this runner. A milestone back in Building starts again on its next claim.
- **Where.** Each preview runs from its own worktree, `<build worktree>-preview`, detached at `origin/<branch>`. It is never the runner's build folder. On stop the worktree is removed with `git worktree remove`, never forced: one with changes stays, and the log says so.
- **Ports.** The lowest free port from 3100 up. At most 2 previews run at once. When a third would start, the one that started first stops and is reported Stopped with "Stopped to make room for <milestone>". It waits for Start again; it does not push another out. The rule is `pickEviction` in `src/preview.mjs`.
- **Updates.** After every push in a task run, the runner fast-forwards the preview worktree (`merge --ff-only` only) and reruns `npm install` only when `package-lock.json` changed. Next hot reloads the rest. Convex function changes show only once the Vercel branch preview has pushed them to shared dev.
- **Settings.** The repository's Runner setup (below): the Setup recipe `.warehaus/runner.json` as committed on the milestone branch, and the Runner secrets on this Mac. The runner picks a free port from 3100 and fills it in for `{port}`, runs `install` then `start` in the recipe's `folder`, and the preview is Live once the port answers. For one release the old design check file is read when the setup is missing.
- **No local preview.** A recipe with `noPreview`, or a setup that is missing, incomplete or refused, reports the state `none` with the reason ("No local preview for this project" on the tile), never Failed, and starts nothing. The setup is read again on every claim, on Start again, and at most once a minute while the Portal lists the preview, so filling it in starts the preview with no rerun. A start that fails later is a Failed preview.
- **Guards.** Production `unique-turtle-383` is refused for every repository. For `warehauscollective/warehaus` the runner keeps `npm run preview:pr`'s guard (`scripts/preview-pr.mjs`) in code, whatever the recipe says: shared dev `graceful-mastiff-960` only, else the preview is reported Failed with the reason. The runner never runs `convex dev`, never pushes Convex functions and never starts a Vercel build. The Notion token on shared dev is still the production one (the open item in `CLAUDE.md`).
- **Reports.** `POST /agent/local-preview` with Starting, Live (with the port, once it answers), Stopped or Failed (with the reason), and only when the state changes. A preview the Portal already stopped is not reported again, so its reason stays. There are no timed writes.

To follow a branch by hand instead, `npm run preview:pr -- <branch> --follow` checks origin about every 60 seconds, fast-forwards, and reruns `npm install` only when `package-lock.json` changed.

## Set up from the CLI

The Mac app does all of this for staff. From a checkout, pair a host with the Portal once per deployment (ADR-0005 amendment). Nobody copies a token by hand.

```bash
npm run runner -- setup                 # shared dev
npm run runner -- setup --production    # production, only when asked
```

`setup` prints an 8-character code and opens the Portal. A staff member opens any project, taps the runner status chip, chooses Set up runner, enters the code, and confirms it (Confirm this runner › Confirm and pair). The Mac app opens `/?runnerPair=<code>` instead, so the code is already filled in. The modal shows the id the host proposed (its name, with `-prod` on production); staff can change it. A code lasts 10 minutes, and at most 5 can be open on a deployment at once. `setup --supervised` prints `pairing`, `paired` and `pair_expired` state lines instead of prose, for the Mac app.

The secret is made on the host and goes only to the macOS Keychain (service `warehaus-runner`). The Portal stores a hash of it. `~/.config/warehaus/runner.env` (`runner.prod.env` for production) holds only the Portal URL and the runner id. Nothing secret is printed.

Staff see every registered runner in the same modal, under Manage runners, and can revoke one. Revoking asks first, stops that runner at once, and puts any run it held back in the queue.

`--production` is never the default. It is required at set-up, and a host paired to production refuses to start without it. The local preview and the Vercel preview still run against shared dev only. Production stores the Vercel preview's link on its milestone and nothing else.

For a project set to Cursor, the runner reads the key at the start of each Cursor build: first the Keychain entry the Mac app saves (service `warehaus-runner`, account `cursor-api-key`, entered under Cursor key in the app's checklist), else `CURSOR_API_KEY` from its environment for a runner started from Terminal. When both are set, the Keychain key wins. The key goes only to Cursor's API: never to the Portal, a prompt, a log, or a Claude Code process's environment or arguments. With no key, or a key Cursor rejects, only that Cursor build blocks (cause Failed) with a note that names this runner and says to enter or replace the key in the Mac app; its Ask waits on the staff member who paired the runner, or on Peter if no one is recorded. Once the key is fixed, staff press Rerun. Claude Code builds keep running. `remove` deletes the Cursor key with the runner's secret.

The Claude process gets an allowlist of its environment and holds no runner secret. Copying the hooks from `hooks/settings.example.json` into `.claude/settings.json` posts nothing from inside the session, because the runner does not pass its secret on. The runner still reports when a run starts and when it finishes. File contents and command output stay on the host.

Convex reads no `RUNNER_TOKENS`: a runner gets in only through its registration. `PORTAL_AGENT_URL` and `RUNNER_TOKEN` in the environment, with `--id`, still override the saved file and the Keychain, for a host with no Keychain.

## Run from the CLI

```bash
npm run runner -- start
```

- A registered runner serves every project that names a repository, each in its own clone. A project with no repository is never handed to any runner.
- `--repo owner/name` narrows it to those repositories. Repeat it or separate with commas.
- `--mode interactive` is the default. It opens a Claude Code session for you to drive, on your normal plan limits.
- `--mode headless` runs `claude -p` with no session to drive. **This draws on the monthly Agent SDK credit, not your plan limits.** Use it on purpose. The Mac app always runs headless.
- `--once` does one piece of work and exits.
- `--production` talks to the production Portal.
- `--paused` starts paused: it claims nothing until it reads `resume`.
- `--parallel N` (headless only, 1 to 4, default 1) works up to N milestones at once, one run on each. Each claim sends `slots` and the run ids it holds (protocol 3); the Portal hands back a run the runner lost track of first, and nothing new once every slot is in use. A Cursor build whose agent is still going gives its slot back for a minute, then is followed again. **Each run is its own headless Claude session, so N runs use the Agent SDK credit N times as fast.**

### Model and effort

Every Claude run, planning and task, starts with `--model` and `--effort`. The default is Opus 5.5 (`claude-opus-5-5`) at `medium` effort, whatever the Mac's own Claude Code default is. The runner prints both when it starts and on each run's first line:

```
[runner] Claude runs use claude-opus-5-5 · medium effort
[runner] Task 07 · Run runner agents on Opus 5.5 · milestone/milestone-improvements · claude-opus-5-5 · medium effort
```

To change it, set `RUNNER_MODEL` (a model name or alias `claude --model` takes) and `RUNNER_EFFORT` (`low`, `medium`, `high`, `xhigh` or `max`):

- in the environment, for a runner started from a terminal, or
- as lines in the saved file, `~/.config/warehaus/runner.env` (`runner.prod.env` for production). Use the file for a runner under launchd or the Mac app, which do not pass these names on. The environment wins over the file. Running `setup` again rewrites the file, so add the lines back after it.

A value `claude` would not take stops the runner at start with a message. The Portal feed does not show the model: the runner sends no label with a claim, so "Run started" still reads Claude Code.

Planning does not use plan mode. Plan mode adds Claude Code's own plan file and sub-agents on top of the prompt, which was slow and worked against "print the JSON and exit". A planning run now starts as:

```
claude -p --model <model> --effort <effort> --permission-mode dontAsk --strict-mcp-config --tools Read,Grep,Glob,Bash --allowedTools Read,Grep,Glob -- <prompt>
```

- `--tools` leaves only those four tools: no Edit, Write, NotebookEdit or sub-agents.
- `--permission-mode dontAsk` refuses anything not allowed instead of asking. Claude Code still runs Bash commands it knows only read (`ls`, `cat`, `grep`, `find`, `git log`) and refuses the rest. Checked on Claude Code 2.1.332: `touch` and `echo x > file` were refused.
- `--strict-mcp-config` starts no MCP server, so planning starts faster and cannot write to the Portal, Notion or Figma.
- **Gap:** a Bash allow rule in the Mac's own Claude Code settings (for example `Bash(git commit *)`) still applies to a planning run. The runner writes nothing a planning run leaves behind, but keep broad Bash allow rules out of the settings on a runner Mac.

With nothing to do, or with every slot in use, the runner claims every 5 seconds: assist jobs come only from the claim and expire after 2 minutes, and the Portal hands a full runner only assist. It calls `POST /agent/ping` once every 75 seconds on top, so an idle runner makes 12 claims and under one ping a minute, against the Portal's limit of 120 calls a minute. After a claim that fails it waits five minutes. The ping claims nothing: it only tells the Portal the runner is alive, so the runner status chip on the project page reads Ready (seen within the last 10 minutes). Each call sends the runner's protocol version, and `paused: true` while paused. While runs go it pings every 75 seconds too, and every claim and ping lists the runs it holds (`held`, protocol 4): each one gets a sign of life, so the milestone shows the Building indicator, and Stalled after 5 minutes without one. The answer to a claim or a ping can name runs to stop (`stop`, protocol 5), when staff press Stop run: the runner ends that run's Claude Code (SIGTERM, then SIGKILL after 10 seconds), pushes nothing and reports nothing further on it. Commits already on origin stay on the branch, and unpushed ones stay in the worktree. A runner below the Portal's minimum shows "Runner out of date" and gets no work until it is updated. The CLI never updates its own code; under the Mac app, the app updates itself, and the runner with it, between runs.

## Try it end to end

Use shared dev, never production. Release builds of the Mac app pair to production only, so a dev runner uses the CLI. The fuller checklist is "Not for staff: first live milestone run" at the end of `FIRST-RUN.md`.

1. Pair with dev: `npm run runner -- setup`.
2. Connect Grok Bot or Claude to the Portal MCP server (`docs/portal-mcp.md`).
3. Ask the bot to create a milestone with `create_milestone` and a task list. It lands at Planning.
4. In the Portal, open the milestone and press play until its status is Building.
5. A staff member sets the project's repository once, on the project page. Then start the runner: `npm run runner -- start --once`.
6. Work the task in the Claude Code session that opens. Commit. Exit.
7. Open the milestone's Activity tab. The run and the commit are there. The task shows Done with its commit on the Tasks tab.
8. Repeat until every task that is not Parked is done. The milestone moves to Ready to Ship.
9. Open the local preview: `npm run preview:pr -- milestone/<slug>`.
10. Approve in the Portal or in Grok Bot. Approval records the decision. Merge and deploy stay separate steps.

## What a host needs

The runner is a plain Node process that polls the Portal, so it needs no open port. The Mac app bundles Node and `gh`; a CLI host provides its own.

- Node 22 or later, `git`, and `gh` signed in (`gh auth status`) with push access to each repository it serves. `git` must be able to clone over HTTPS (`gh auth setup-git` does this).
- The official `claude` CLI, signed in, for planning and for Claude Code projects.
- Room under `~/warehaus-runner/` for its clones and worktrees. It never works in a person's own checkout.

## The old launchd agent (legacy)

Before the Mac app, a Mac kept the runner going with a launchd agent. The app replaces it: on a Mac that still has `co.warehaus.runner.prod`, the checklist offers Replace it, which unloads and removes the agent and runs the runner itself. Staff never need these commands. They remain for a dev runner or a Mac without the app.

```bash
npm run runner -- install [--production]                             # write and load the agent
npm run runner -- uninstall [--production]                           # stop and remove it
launchctl kickstart -k gui/$(id -u)/co.warehaus.runner              # restart
tail -f ~/Library/Logs/co.warehaus.runner.log                        # its log
```

`install` writes one agent per deployment to `~/Library/LaunchAgents` (`co.warehaus.runner`, `co.warehaus.runner.prod`) and loads it. It refuses a host that is not paired to that deployment, and the file holds no secret. The agent runs `--mode headless`, which draws on the Agent SDK credit.

## A sleeping Mac

The runner holds `caffeinate -i` while a run is in progress, and only then, so the Mac does not idle-sleep in the middle of a task. A closed lid still stops it. The Portal handles that on its own: after 15 minutes with no sign of life for a run (30 minutes with no call from a runner older than protocol 4), the sweep blocks the task or the build, and staff see Retry. The sweep runs every 10 minutes, so that happens 15 to 25 minutes after the last sign of life. A milestone that has been Building for 30 minutes with no runner online gets an Ask waiting on Peter, which says whether no runner is set up at all. The Ask closes when a runner is back.

## Claude's usage limit

When headless Claude Code hits the account usage limit it exits at once, with a last line such as `You've hit your 5-hour limit · resets 8:30am (America/New_York)`. Before this the runner reported that as a run with no new commit, so the task was blocked with an Ask waiting on Peter, and the next task met the same limit seconds later (2026-11-26, tasks 04 to 07 of "Milestone tasks as a board").

Now, headless, the runner keeps the tail of Claude's output (it still reaches the log line for line) and reads its last three lines:

- A short line on its own that reads like a usage limit (`usage limit reached`, `You've hit your … limit`, `5-hour limit reached`, and the older `Claude AI usage limit reached|<epoch>`) ends the run as **released**, unless Claude wrote `.runner/blocked.txt`, which still wins. A summary that only mentions limits does not count.
- `POST /agent/release` (on protocol 11, `POST /agent/report` with `outcome: { status: "released" }`; the job keeps its attempt) hands the run back: the run is cancelled and settled, the task goes back to To do (a planning job back to the queue), the feed gets a note such as "Task 04 went back to To do · Claude usage limit · resets 8:30am (America/New_York)", and no Ask is written. A commit Claude made before the limit is not pushed; it stays in the worktree and the next run on the milestone carries on from it.
- The runner then claims nothing until the reset plus one minute. The time is read in the zone in brackets, or the Mac's own zone; a day (`Mon 9am`) or date (`Nov 28, 5pm`) is honoured. With no reset time it can read it waits 30 minutes, and it never waits more than 8 days. It keeps pinging, so the Portal chip still reads Ready.
- The limit is on the account, so with `--parallel` it holds every slot, not only the one that hit it. Runs already going finish on their own; any that hit the limit too are handed back the same way.
- Supervised, it prints `waiting` with reason `usage_limit`, `until` (when it takes work again) and `resetsAt` (the reset Claude named, or null). It is not an `attention` line, because nobody has to act. The Mac app shows it as Waiting (orange dot: "Claude hit its usage limit. Takes work again at 8:31 AM."), or, while runs are still going, as a line under them: "Usage limit: no new work until 8:31 AM". It never notifies. The `finished` line for the run has status `released`.
- A Portal that predates `/agent/release` answers 404. The runner then leaves the run open: the first claim after the reset hands that same run back to it, because an open run the runner does not list comes back first. Interactive runs are not read, since a person is at the terminal.

## The design check

The Product Design Lead check (protocol 6, decision 0021). The Portal hands it out for a visual milestone at Ready to Ship. The runner works it in four steps (`src/designCheck.mjs`, `doDesignCheck` in `src/cli.mjs`):

1. **Build.** It brings the milestone worktree up to the branch on origin, installs, and starts the build with the environment from this runner's setup file. The build talks to shared dev `graceful-mastiff-960` only: a setup file that names production `unique-turtle-383`, a `prod:` deployment, or any other Convex host is refused before anything starts. Nothing is pushed to Convex.
2. **Browser.** It starts a headless Chrome on its own empty profile (`src/browser.mjs`, over the DevTools protocol, with no browser library) and signs in once through the build's own sign-in route. The password goes from the setup file to that Chrome and nowhere else.
3. **Compare.** It starts `claude -p`, read-only, with `prompts/design-check.md`. Claude finds the screens the milestone changed from the diff and the milestone's Figma links, screenshots each one in Dark and Light at 1440 and 390 with `src/designCapture.mjs`, opens the Figma frames through the Figma connection, and prints pass or fail with one line per finding. It may use Read, Grep, Glob, that one capture command, `git diff`, `git log`, and the Figma connection's read tools. The capture command reaches paths on the build only.
4. **Report.** The runner checks the result (`designCheckReport` in `packages/runner-protocol`): a pass has no findings, a fail has at least one, every finding names a frame and a screen, and every screen has its four screenshots on disk. It sends each screenshot as a PNG to `POST /agent/design-check/screenshot`, then the result to `POST /agent/complete` with `kind: "design_check"`, `result`, `commit`, `screens`, `findings` and `screenshots`. A Portal that does not take screenshots yet answers 404, and the report goes without the images. The Portal sends the milestone's tasks by number with the check (`check.tasks`), and a finding can carry `task`, the number of the task it revises. On a fail the Portal makes one iteration task per finding and moves the milestone back to Building, so the runner's next claim is the first of those tasks.

The build and the browser are stopped when the check ends, however it ends. The screenshots stay in the worktree under `.runner/design-check/` until the next check.

### Runner setup

The check reads the repository's Runner setup (`src/runnerSetup.mjs`), the same one the local preview will read. It has two halves:

- The **Setup recipe**, `.warehaus/runner.json` at the repository root, read from the milestone branch. It holds nothing secret:

  ```json
  {
    "folder": "apps/web",
    "install": "bun install",
    "start": "bun run dev --port {port}",
    "url": "http://127.0.0.1:{port}/",
    "env": { "NEXT_PUBLIC_API_URL": "https://api.example.test" },
    "secrets": ["SUPABASE_SERVICE_ROLE_KEY", "DESIGN_CHECK_EMAIL", "DESIGN_CHECK_PASSWORD"],
    "designCheck": { "port": 3110, "signInPath": "/api/auth/sign-in/email", "themeStorage": "warehaus-theme" },
    "noPreview": false
  }
  ```

  `install` and `start` run in `folder` (default the root), split on spaces, with no shell. The runner picks the port and puts it wherever `{port}` appears, in `start`, `url` and env values, and passes `PORT` and `PORTAL_PORT`. `url` is a local address with `{port}`. `secrets` lists key names only. `designCheck.port` pins the check's port (the Portal's sign-in trusts 3110 only); without it the check takes a free port from 3200. With `"noPreview": true` there is no start or URL, and the check uses `designCheck.url`: a fixed address, or `"branch-preview"` for the link the Portal stores on the milestone (not built yet: the check ends as could not run). Unknown fields are refused. A commented example for another project, VISIT App (`thevisitapp/visit-social`: Bun, Expo and Next, no Convex), is [`examples/visit-social.md`](examples/visit-social.md).
- The **Runner secrets**, `~/warehaus-runner/setup/<owner>/<name>.env` on the runner Mac, readable by its user only, one `KEY=value` line per key the recipe names. `DESIGN_CHECK_EMAIL` and `DESIGN_CHECK_PASSWORD` (both or neither) are a staff user on shared dev for the check to sign in as; they never go into the app's environment.

A setup that names production `unique-turtle-383` anywhere is refused, for every repository. For `warehauscollective/warehaus` the runner also keeps the shared dev only guard in code: every Convex value must be shared dev `graceful-mastiff-960`, the preview needs `CONVEX_DEPLOYMENT` and `NEXT_PUBLIC_CONVEX_URL` on shared dev, and its design check URL can only be `"branch-preview"`.

This repository's own recipe, `.warehaus/runner.json`, holds only the public shared dev values the Portal's Next app reads (`CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL`; the auth secret lives on the Convex deployment, not in Next). It names no secrets, so a fresh runner clone previews with no Runner secrets file and nobody copies `apps/portal/.env.local`. The design check pins port 3110, the one the Portal's sign-in trusts. For the check to sign in, the host adds `DESIGN_CHECK_EMAIL` and `DESIGN_CHECK_PASSWORD` (a staff user on shared dev) to `~/warehaus-runner/setup/warehauscollective/warehaus.env` once; for one release the old design check file's sign-in is used when those two are not there.

Without a complete Runner setup the check ends as could not run, with "This runner has no Runner setup for the repository".

**Setup check (protocol 10).** After it claims a task, a plan or a design check, the runner reads the milestone's Runner setup from its worktree (files only: nothing is installed or started) and sends the result on `/agent/runner-setup`. When the recipe is missing, a named secret is not filled in, or the setup is refused, the Portal opens the setup Ask on the staff member who hosts the runner: one per runner and repository, naming the repository, the runner, the file's full path and the missing keys, and linking every milestone waiting on it. It also opens on a visual milestone whose recipe says no preview and names no design check URL. The build is never held up. The next check that passes closes the Ask by itself.

#### The old design check file, for one release

When the recipe is missing, or names a secret this Mac does not have, the runner still reads the old file, and says so in the feed:

```
~/warehaus-runner/design-check/<owner>/<name>.env
```

It holds the build's environment, the same names as `apps/portal/.env.local` for shared dev, plus the check's own settings. The fallback goes in the release after this one.

| Name | Default | What it is |
|---|---|---|
| `DESIGN_CHECK_EMAIL`, `DESIGN_CHECK_PASSWORD` | none | A staff user on shared dev to sign in as. Both or neither. Never a production account. |
| `DESIGN_CHECK_URL` | `http://127.0.0.1:3110` | Where the build is served. A local address with a port. The build's `SITE_URL`, `NEXT_PUBLIC_SITE_URL` and `BETTER_AUTH_URL` follow it when the file sets them. |
| `DESIGN_CHECK_INSTALL` | `npm install` | Run in the worktree first. Empty skips it. |
| `DESIGN_CHECK_START` | `node scripts/dev-app.mjs portal` | Starts the build. It gets `PORT` and `PORTAL_PORT` from the URL. |
| `DESIGN_CHECK_SIGN_IN_PATH` | `/api/auth/sign-in/email` | The route that takes `{ email, password }` as JSON. |
| `DESIGN_CHECK_THEME_STORAGE` | `warehaus-theme` | The localStorage key the app reads its theme from. The system colour scheme is set as well. |

The machine also needs Chrome (or `CHROME_PATH`), Node 22 or later, and the Figma connection in Claude Code on that Mac. Commands are split on spaces and run without a shell.

### What the Portal does with the result

The check replaces the Product Design Lead step that an agent used to do by hand. Nobody posts a pass or a list of fixes on the milestone.

- **Pass.** The result is recorded with its screenshots, the feed says "Design check passed · the build matches Figma", and Peter's approval Ask opens.
- **Fail.** The result is recorded with its findings and screenshots, and the feed says "Design check failed · N findings". The Portal adds one iteration task per finding, named "Iteration N: <finding>" and linked to the task it revises when the finding names one. The iteration moves on by one and the milestone goes back to Building. The check starts again when the milestone next enters Ready to Ship.
- **Could not run.** Nothing is recorded and the approval Ask stays closed. The check is not handed out again until the milestone next enters Ready to Ship, or a staff member marks it by hand.
- **By hand.** Any Warehaus staff member can mark the check passed or failed with a reason (`milestones.overrideDesignCheck`; no button yet). A pass opens the approval Ask, and after a fail it also brings the milestone back to Ready to Ship. A fail acts as a runner's fail, with one iteration task named after the reason. Who, when and why go on a staff-only Activity row, and the runner's own result is kept. A check still running when staff mark it records nothing: its run is cancelled.
- A milestone with no design task is never handed a check.

Staff read the newest result, with a link to each screenshot, through `milestones.designCheckResult`. The Design check box that shows it on the milestone's review card is still to build (`docs/design/product-design-lead-check.md`).

### Why a check could not run

No Runner setup, no Chrome, a failed install, the port already in use, a build that did not start, a refused sign-in, or a result Claude did not return or that does not hold together. The reason goes to the feed. Claude's usage limit hands the check back instead: see [Claude's usage limit](#claudes-usage-limit).

## The deploy diagnosis

Resolve with Claude on a failed Deploy to main run queues a `deploy_resolve` job. The runner finds out why the deploy failed and reports a category, a summary and the next action. The diagnosis changes no code.

1. The claim carries the failed step, the reason, the workflow run link and the commit the production web runs.
2. The runner makes a throwaway checkout of `main` and reads the evidence itself: `gh run view` (the run, then `--log-failed`), and `git log` and `git diff` from the deployed commit to `main` for `.github/workflows/portal-deploy.yml`, `apps/portal/convex/deploys.ts` and `scripts/deploy-report.mjs`. A piece it cannot read is named as missing in the prompt.
3. Claude reads that and the files on `main`, and answers with one of:
   - `transient`: press Retry as it is
   - `operator`: Peter does something first, for example deploy the web only, then Retry Mac release
   - `code_fix`: the code, a script or the workflow on `main` has to change
4. The runner sends it to `POST /agent/complete` with `kind: "deploy_resolve"`. The Portal stores it on the `deployResolutions` row. With no usable answer the row is `failed` with the reason, and Peter can ask again.
5. On `code_fix` the Portal opens a fix milestone at Building with one task (`apps/portal/convex/_lib/deployFix.ts`) and links it on the resolution as `fixMilestoneId`. The next claim hands that task out as an ordinary one: the runner works on the milestone's branch, pushes it and opens the pull request, which is stored on the milestone. Asking again on the same deploy run links the fix milestone that is still open, and opens no second one. Peter ships it and deploys.

The guard is in `src/deployResolve.mjs`, not only in the prompt. Claude gets Read, Grep and Glob: no shell, no edits and no MCP server. The runner's own commands go through `allowedCommand()`, a short list of exact read commands, so `gh workflow run`, `gh run rerun`, `convex deploy`, `vercel`, `git push` and any merge are refused before they start. The Portal's side writes the resolution, the runner's run and, for a code fix, the fix milestone and its task, never the deploy run.

A run that is handed back, goes silent, or loses its runner puts the job back in the queue. A deploy that was retried in the meantime closes it.

## Retry and the run it replaces

Retry never starts a second run on top of one that may still be working.

- While a run on the milestone is still running, a milestone Retry is refused: "A run is still going on this milestone." A task Retry for a different, blocked task is allowed: the task goes back to To do and waits, because the Portal hands out one run per milestone at a time.
- A run the sweep released has no word from its runner, so its Claude session may still be committing. It keeps the milestone for 10 more minutes: "The last run is still winding down." The hold ends sooner the moment the runner reports on that run, or asks for work again, which it only does when it is not working.
- A run the runner ended itself (done, blocked, failed) holds nothing. Retry works at once.
- A Cursor build that was released while its cloud agent may still be running is not replaced. After Retry, the next build follows that same agent. A second agent is launched only after the runner has seen the first one stop.

## Check the Cursor branch step

The branch step is: create `milestone/<slug>` from the default branch, push it, launch the agent on it, read its commits, open the one pull request.

CI runs that whole flow in `src/cursorFlow.test.mjs` against a throwaway local repository, with real `git`, a stand-in `gh`, and the Cursor API mocked. No test calls Cursor.

To check it by hand against the real repository, use the script. It only ever touches a throwaway branch named `milestone/zz-cursor-check-<date>-<time>`. It never merges, never deploys, and never talks to the Portal or Convex.

```bash
# 1. Branch from the default branch and push. No Cursor call, no pull request.
node tools/runner/scripts/check-cursor-branch.mjs --cleanup

# 2. The full step: one real Cursor agent, its Portal-Task trailer, a draft pull request, then clean up.
#    Costs one agent run. Needs CURSOR_API_KEY in this shell.
set -a; source ~/.config/warehaus/runner.env; set +a
node tools/runner/scripts/check-cursor-branch.mjs --launch --cleanup
```

Each step prints `ok` or `FAIL`. A pass looks like: branch on origin, branch starts at `main`, agent launched, agent finished, a commit carries `Portal-Task: check:1`, Cursor opened no pull request, draft pull request into `main`, pull request closed, branch deleted. Leave off `--cleanup` to look at the branch and the pull request first, then run the clean-up line the script prints. Add a line to the dry run log below when you run step 2.

## Under the runner Mac app

The Warehaus Portal Mac app (`apps/mac`) starts the runner from its bundle (`Contents/Resources/runner`, with its own Node and `gh`), so staff never type these commands. It runs:

```bash
node tools/runner/src/cli.mjs setup --supervised --production           # first launch: pairing
node tools/runner/src/cli.mjs start --supervised --mode headless --parallel 4 --production [--paused]
node tools/runner/src/cli.mjs app-release --production                  # the update check
node tools/runner/src/cli.mjs remove --production                       # Remove this runner…
```

- `--supervised` prints one state line per change on stdout, `@@warehaus ` and a JSON object: `started`, `idle`, `working`, `finished`, `paused`, `attention` with a reason (`unauthorized`, `out_of_date`, `github`, `unreachable`, `not_paired`), or `waiting` with reason `usage_limit`, `until` and `resetsAt`. An app build that does not know a line's type drops it. `setup --supervised` prints `pairing` (code, id, expiry), `paired` and `pair_expired`. Every other line is the runner's own log. `start` reads `pause` or `resume` on stdin, and stops when the app closes its stdin.
- A paused runner claims nothing and sends `paused: true` with each heartbeat, so the Portal chip reads Paused. A run in progress finishes first. The app remembers a pause and starts the runner with `--paused` next time.
- Supervised, it checks `gh auth status` every 10 minutes and takes no work while GitHub is signed out.
- `app-release` calls `POST /agent/app-release` with the runner secret and prints one `app_release` line with the latest published build (version, build, sha256, size, minMacOS, url) or `null`. Exit 2 means not paired, 3 the Portal refused the secret, 1 the Portal could not be reached. The app installs a build only when its build number is higher than its own, and only between runs.
- `remove` revokes the runner in the Portal with its own secret (`POST /agent/unpair`), removes any old launchd agent, and deletes its Keychain secret and saved file. Exit code 3 means it was removed from the Mac but the Portal could not be reached; 4 means the Keychain entry could not be deleted.

How the app is built, signed and released is in `apps/mac/README.md`.

## Moving it to a server

The runner is host-agnostic on purpose, so it can move to an always-on machine later without a code change.

- It is one Node process with its own clones under `~/warehaus-runner`. On macOS it reads its secret from the Keychain; elsewhere `PORTAL_AGENT_URL` and `RUNNER_TOKEN` in the environment, with `--id`, do the same job.
- It only makes outbound HTTPS calls: to the Portal, to GitHub through `git` and `gh`, and to Cursor. It listens on nothing.
- All state is in the Portal and in git. A new host is paired like a Mac and gets its own runner id. Revoke the old one from the runner list.
- On Linux the same command runs under `systemd` (`Restart=always`, `EnvironmentFile=` pointing at the same kind of file) or in a container.
- The one thing a server cannot do is interactive Claude Code, which needs a person at a terminal. A server runs Cursor builds and `--mode headless`.

## Dry run log

This section records each dry run of the runner on shared dev. To add a later run, add one line per run, newest last, in the form `- YYYY-MM-DD: what was run`.

- 2026-11-22: first dry run of the milestone runner on shared dev.

## Tests

```bash
npm run test:runner
```

The main files: `src/lib.test.mjs` for the pure helpers, `src/promptFill.test.mjs` for the shared prompt fill (every prompt builder against one fixed set of Agent context sections, and the fallback without them), `src/designCheck.test.mjs` for the design check's rules, `src/deployResolve.test.mjs` for the deploy diagnosis and its guard, `src/cursorFlow.test.mjs` for the Cursor branch flow and the manual check script against a throwaway repository, `src/clone.test.mjs` for the runner's own clones and the fast-forward of an existing worktree before a run, and `src/preview.test.mjs` for the local preview manager (ports, the limit of 2, change-only reports, stops, the production guard, installs only on a lockfile change). `node --test scripts/preview-pr.test.mjs` covers `preview:pr` and its follow mode. Portal CI runs them. The Agent context module's own tests are `apps/portal/convex/_lib/agentContext.test.ts` (each kind's row, the budgets and the trim order).

The Portal side of the job queue is tested in `apps/portal/convex/_lib` against the in-memory ctx: `runnerJobQueue.test.ts` runs the real runner client through `agentHttp` into the real claim and report handlers (with 30 Building milestones the 26th is claimed in bounded reads, assist ahead of a waiting build, a stall requeued once then Blocked, a usage release keeping its attempt, a protocol 10 runner during the overlap). `queueClaim.test.ts`, `jobReport.test.ts`, `stallRequeue.test.ts` and `runQueue.test.ts` cover the claim order, the report route, the stall rule and where jobs are queued.
