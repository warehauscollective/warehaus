# ADR-0011: Milestone form assist on the runner

Status: Accepted, Peter, 2026-12-20. Built in the Portal milestone "correction to AI Brief and Down when helper" (Warehaus Portal), a correction to PR 274 ("Create Milestone Auto generate Text").

Decisions 3 and 4 are amended by ADR-0015 decision 8 (milestone "Runner job queue"): an assist job is a queued runner job (`agentRuns`, kind `assist`) handed out by the protocol 11 claim ahead of every other kind, still outside the run slots with no checkout, and answered on `POST /agent/report`. The `assistJobs` table, `POST /agent/assist-claim`, `POST /agent/assist-result` and the runner's separate assist loop are gone.

## Context

PR 274 added two staff-only buttons to New milestone and Edit all details: **Improve brief** rewrites the brief, and **Generate from Brief** writes 3 to 5 Done when lines. It called the Anthropic API from a Convex action and needed an `ANTHROPIC_API_KEY` set on the deployment. Peter did not want a new key: the Portal already has runners, and every other model call (planning, builds, grilling, the design check) happens on one (ADR-0010, decision 3).

## Decisions

1. **No Anthropic key.** The Portal makes no direct model call. The Anthropic API action, the `ANTHROPIC_API_KEY` check, the "Ask Peter to add the Anthropic key" error and the setup note are removed. The key is never set on shared dev or production.
2. **Each press queues an assist job.** `milestoneAssist` in Convex builds the prompt (system and user parts) from the milestone name, the brief text and up to 100 glossary terms, with no decisions, and stores an `assistJobs` row. Inputs and output are those of PR 274. Nothing is written to the milestone; the text goes back to the open form and is saved only with the form.
3. **A ready runner runs it with Claude Code.** Any ready runner that serves the project claims the job through `POST /agent/assist-claim` and posts the answer, or why it could not answer, to `POST /agent/assist-result`. It runs `claude -p` under its own sign-in in an empty temp folder: no repository checkout, no tools, no MCP servers, no settings or skills, no saved session, and the job's system prompt in place of Claude Code's own, to keep it fast and low on tokens (`tools/runner/src/assist.mjs`).
4. **Outside the run slots.** The runner polls `assist-claim` on its own loop, apart from `/agent/claim`, so an assist job never waits behind a build and never takes a build's slot. A paused runner gets none.
5. **A protocol flag gates it.** A runner sends `assist: true` with its claim and ping to say it takes assist jobs. When no ready runner sends it, the buttons stay and the field shows "The runner needs updating to use AI assist". When no runner is ready at all, the press queues nothing and the field shows "No runner is ready. Try again when a runner is online."
6. **2-minute expiry and cancel.** A job not answered in 2 minutes (`ASSIST_TIMEOUT_MS`) ends with a try-again error under the field. Cancel beside the working line, and closing the form, cancel the job and discard its result. Errors use FieldError.

## Consequences

- AI assist needs a ready runner, like planning and grilling. With every runner offline or paused the buttons answer at once with the no-runner error.
- The runner app on each Mac has to be updated to send `assist: true` before the buttons work.
- Token use is the job's prompt and answer only, on the runner's own Claude sign-in.
