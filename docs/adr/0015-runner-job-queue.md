# ADR-0015: Runner jobs: one queue, one claim, one report (protocol 11)

Status: Accepted, Peter, 2026-12-27. Settled in the Milestone workflow architecture review (candidate 3). To be built in the Portal milestone "Runner job queue" (Warehaus Portal), after "Milestone reconciler" (ADR-0013) is Shipped. Amends ADR-0005.

## Context

A runner found work by scanning: `claimNext` read up to 25 rows from each of four places (queued grilling, queued planning, Ready to Ship milestones for the design check, Building milestones), oldest created first. Rows that could never be claimed (archived, busy, unserved, held) used up the window, so with enough of them a milestone was never seen. Each job kind had its own branch in the claim and its own report path, assist jobs had a separate table, claim and runner loop, and a stalled task, planning run or Cursor build waited in Blocked for a person while a stalled grilling turn went back to the queue.

## Decisions

1. **`agentRuns` is the queue.** A runner job is a row from the moment its work appears, `queued` then `running` then ended, with an index on queued status and ready time. The claim reads the head of the queue; it never scans milestones.
2. **One build job per Building milestone.** At most one queued or running build job per milestone; the claim picks the next task inside it from the Milestone task set, so the run order and the design gate (ADR-0008) stay where they are.
3. **The Milestone reconciler keeps the queue filled** (ADR-0013): a Building milestone with claimable work has exactly one queued job, and one with none has no job. Planning, grilling, design check, deploy fix and assist jobs are queued where their work starts today.
4. **Claim order**: by kind (assist, deploy fix, grilling, planning, design check, build), then oldest ready time. No per-project cap for now.
5. **Bounded claim**: at most 10 queued jobs per kind are read, jobs this runner cannot take are skipped (build agent, protocol, an unregistered runner's repository, a usage hold), and kinds the runner cannot do are not read.
6. **A stalled run goes back to the queue once.** After 15 minutes without a sign of life, any kind returns to the queue with attempt + 1, claimable by any runner; the branch on GitHub is the truth, since the runner pushes after every task. A second stall goes to Blocked (cause Stalled). A usage-limit release returns the job with the same attempt and does not count (ADR-0012 runner usage limits).
7. **Rerun and Stop go through the queue.** Rerun moves a Blocked task to To Do and the reconciler queues the job; Stop ends the running job as cancelled and its late result is ignored.
8. **Assist jobs join the queue** as kind `assist`: outside the run slots, no checkout, a 2-minute expiry. The `assistJobs` table, its claim route and the runner's assist loop go.
9. **One report route**: job id, attempt and outcome; each kind's handler maps the outcome. Local preview and branch cleanup stay on claim and ping replies.
10. **Protocol 11.** Protocol 10 runners keep the old claim and routes for one release, until the Mac app's self-update has moved every runner; then the scanning claim is deleted. On release the reconciler sweep queues jobs for every Building milestone that has work.

## Consequences

- Claim cost no longer depends on how many milestones exist, and no milestone is starved.
- A sleeping Mac costs one requeue, not a person's attention.
- A new job kind needs only what to run and what its outcome means.
