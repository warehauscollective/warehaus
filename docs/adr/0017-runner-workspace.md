# ADR-0017: Runner workspace: every job starts at the branch tip

Status: Accepted, Peter, 2026-12-27. Settled in the Milestone workflow architecture review (candidate 5, narrowed). To be built in the Portal milestone "Runner workspace" (Warehaus Portal). Amends ADR-0005.

## Context

The runner reused one worktree per milestone branch and only fast-forwarded it (`syncWithOrigin`, "never force, reset or rebase"). Nothing cleaned it between tasks, so a failed or blocked task's uncommitted edits were in the next task's checkout, and a worktree that was dirty and behind refused to sync. ADR-0015 lets any runner take a requeued job, so a worktree can also fall behind work another Mac pushed. The review's other half, a per-repository recipe instead of Warehaus hardwires, was already built as Runner setup (ADR-0005 amendment of 2026-12-26, protocol 10); its Warehaus shared dev guard stays in runner code by that decision and is not reopened here.

## Decisions

1. **Prepare before every job that reads code** (task, Cursor build, planning, design check, grilling): fetch, then reset the worktree to the milestone branch on GitHub, or `main` when the branch does not exist yet, and remove untracked files git does not ignore. The branch on GitHub is the truth.
2. **Ignored files survive** (`node_modules`, `.env.local`, build caches).
3. **Leftover edits are saved, not lost.** Uncommitted edits found at prepare go to a local ref `refs/warehaus/leftover/<task>-<attempt>` before the reset, are shown in the task's Troubleshoot section, are never pushed, and are pruned after 14 days by the existing `tidy`.
4. **Local commits not on GitHub are pushed first**; only if the push fails are they saved to a leftover ref.
5. **A usage-limit release commits its work** as `WIP: <task>` with the `Portal-Task` trailer and pushes it, so the next attempt continues from it on any Mac. The squash merge keeps WIP commits off `main`. This replaces leaving the work uncommitted in place.
6. **A stopped or failed run** keeps its commits on the branch; its uncommitted edits are saved at the next prepare.

## Consequences

- No task inherits another task's mess, and a job runs the same on any Mac.
- Nothing is silently discarded: work is either on the branch or on a leftover ref staff can see.
