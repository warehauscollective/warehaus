# ADR-0010: Grilling in the Portal

Status: Accepted, Peter, 2026-12-05. Designs approved by Peter in the Portal on 2026-12-05. Built in the Portal milestone "Better Grill-to-docs UX" (Warehaus Portal).

## Context

Grilling settles what a milestone or a project is before the runner plans it. Until now staff pressed Grill first or Start grilling, copied a prompt, pasted it into Grok or Claude, and answered there; the bot saved the answers through the Portal MCP. That meant leaving the Portal, a prompt to keep in step with the MCP tools, and no record in the Portal of the questions asked.

## Decisions

1. **The runner's Claude Code CLI asks the questions.** A grilling session (`grillSessions`) is a queue of rounds. Each runner turn reads the target, the project context and the earlier rounds and writes the next round of questions, or finishes with a summary and the settled points to save (`tools/runner/prompts/grill.md`). The turn is read only: no file edits, no commits, no MCP writes. The Portal applies the saves.
2. **Staff answer in the Portal.** Grill first on a milestone and Start grilling on a project start a session (`grillSessions.start`, which on a milestone also opens milestone grilling so planning waits) and open the grilling modal. Each question shows its recommended answer; staff accept it or type their own, then Send answers (`grillSessions.answer`) and the session goes back to the runner. Close only closes: the session keeps going and staff can come back. A failed or cancelled session shows its reason and Try again, which starts a new one.
3. **The Portal runs no model.** It stores sessions, rounds and answers and shows them. Every model call happens on a runner.
4. **A protocol flag gates it.** A runner sends `grilling: true` with its claim to say it can work a grilling turn. Only such a runner is handed one, so an older runner never sees a kind it does not know. Until the runner app on a Mac is updated, sessions stay queued and the modal says it is waiting for a runner.
5. **Done grilling, plan now still ends milestone grilling.** It cancels the open session, then calls `milestones.finishGrilling`, which releases planning. The settled answers are in the milestone Brief, which the runner reads when it plans and builds each task.
6. **The copy-prompt modal is gone.** The MCP grilling tools (`get_grilling_instructions`, `save_project_brief`, `save_milestone_brief` and the rest) stay, because bots still use them.

## Amendment, 2026-12-05: why a session is waiting

Built in the Portal milestone "Grill me Feature". Sessions sat at "Waiting for a runner" with no reason given, and some never left the queue.

- **Wait reasons.** `grillSessions.forTarget` returns `wait: { reason, onlineRunners }` for a queued or running session (null otherwise), from `grillWaitReason` in `convex/_lib/grillSession.ts`. A queued session is `no_runner_online` (no registered runner seen in the last 10 minutes, the runner status chip's window), `runners_paused` (every online runner paused), `runner_update_needed` (no awake online runner on protocol 7, `GRILLING_PROTOCOL`, or later), `picking_up` (in its first 2 minutes) or `runners_busy` (after that). A running session is `stalled` once the stuck sweep would block its run (15 minutes without a sign of life, or 30 minutes when the run sends none) and `working` before. It costs at most 10 indexed runner reads and the session's run.
- **Repository check.** A new session on a project with no repository, or on a milestone whose project has none, is refused with "This project has no repository for a runner, so grilling cannot start." No runner is ever handed such a session, so it sat queued forever. An open session is still returned so staff can cancel it.
- **Try again keeps the answers.** After a failed or cancelled session, the new session starts with that session's answered rounds. A round still waiting on answers is dropped and the runner asks again.

## Consequences

- Staff never leave the Portal to grill, and every round and answer is kept on the session.
- Grilling needs a runner. With no runner online a session waits in the queue, the same as planning.
- A project session has no Done button: it ends when the runner has no more questions.
- Fixture previews: `/preview?grill=open&details=grill&grillSession=queued|thinking|questions|history|done|failed` for a milestone; the same `grillSession` value on a project's Context tab for a project.
