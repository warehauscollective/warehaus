# ADR-0014: Workflow runs: one module for merge, deploy and preview

Status: Accepted, Peter, 2026-12-27. Settled in the Milestone workflow architecture review (candidate 2). To be built in the Portal milestone "Workflow runs" (Warehaus Portal).

## Context

The Portal starts three GitHub workflows: `portal-merge.yml` (Ship), `portal-deploy.yml` (Deploy to main) and `portal-review-preview.yml` (the review preview). Each had its own dispatch, report route, timeout and retry, and each got them wrong differently:

- The Portal gave up before GitHub did: merge 30 min against 65 min of job limits, deploy 45 against 95, and the preview build had no Portal timeout and no job limit at all (GitHub's default 360 min).
- Timers started at dispatch, so time queued behind another run counted against the run.
- A deploy report carried no attempt, so a late report from attempt N landed on attempt N+1. The preview had no attempt either.
- No GitHub run id was stored, so the Portal could not ask GitHub what happened, and failures read "no report".
- Merge run state lived in 7 milestone fields and preview state in about 20; deploys had their own table.

## Decisions

1. **One Workflow run module and one `workflowRuns` table.** One row per attempt: kind (merge, deploy, preview build, preview backend push), attempt, GitHub run id, status, dispatch time, deadlines, outcome. A milestone keeps a pointer to its current run; `deployRuns` keeps its deploy facts (targets, commit, Mac version) and points at its runs.
2. **The workflow reports its own run id.** Each workflow's first step posts a `started` report with `github.run_id` and the attempt. The Portal never searches GitHub's run list.
3. **Every report carries the attempt.** A report from an older attempt is ignored and logged, except `merged`, which always lands because the merge really happened.
4. **Two deadlines.** A start deadline of 10 min from dispatch with no `started` report ends the run as did_not_start. A run deadline counted from `started` is the workflow's job limits added up plus 10 min (merge 75, deploy 105, preview build about 30).
5. **Ask GitHub before failing.** At a deadline the module reads the run from GitHub by its id, with the token that started it. Still queued or running: extend, up to twice the run deadline. Finished with no report: end as no_report with GitHub's own result.
6. **One sweep checks deadlines**, a cron every 5 minutes over an index of active runs by deadline, 25 per tick, writing nothing when nothing changed. It replaces the scheduled expiry timers.
7. **One set of outcomes**: succeeded, failed (with the workflow's reason), did_not_start, no_report, cancelled. Merge, deploy and preview each map an outcome onto their own result.
8. **Callers keep their rules.** Who may start or retry is a policy each caller passes in; every rule of ADR-0009 stays as it is (only Peter ships; deploy retry as today; Peter does not retry a preview). Each caller also names its concurrency key, one active run per key: merge per repository, deploy per project, preview per milestone.
9. **Secrets stay separate.** Merge and deploy keep `DEPLOY_REPORT_SECRET`, preview keeps `REVIEW_PREVIEW_SECRET`; one shared check function verifies them.
10. **GitHub sits behind a seam with two adapters**, real GitHub and an in-memory fake used by the tests.
11. **The preview job gets a 20-minute limit**, and a test reads the three workflow files and fails when a Portal run deadline is shorter than their job limits.
12. **Out of scope**: the Vercel preview delete keeps its own backoff; cancelling a GitHub run from the Portal is a later question.
13. **Switch-over**: new runs use the table from the day it ships; runs already in flight finish on the old fields, which are dropped once none are active.

## Consequences

- A run is failed only when GitHub says it is over, and the failure names GitHub's result.
- A stale report can no longer change a newer attempt.
- A new Portal-started workflow needs only its inputs, its policy and its outcome mapping.
