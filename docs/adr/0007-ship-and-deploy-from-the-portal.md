# ADR-0007: Ship and deploy from the Portal

Status: Partly replaced by ADR-0009 (Peter, 2026-11-27). The Ship and deploy button and decisions 2, 3 and 12 are replaced: moving a milestone to Shipped merges it, and a separate Deploy to main button deploys. Decisions 8 to 11, 13, 14 and 16 are reused there. Originally: Accepted, Peter, 2026-11-26. Settled in a grilling session in Claude Code on 2026-11-26: Peter answered "yes to all" to three rounds (Q1 to Q20), then confirmed the summary with "Yes, record it". The work is tracked in the Portal milestone "Ship and deploy" (Warehaus Portal). No build until his go.

## Context

Milestones in the Warehaus Portal project reach Ready to Ship and then show no next step. Today nothing in the Portal merges or deploys: Peter approves, someone merges the milestone pull request, and production goes out only when Peter says "deploy main" in chat (ADR-0001). Peter asked for one button at Ready to Ship that merges the milestone and deploys it.

The milestone "Clear next step at Ready to Ship" (Building) already designs the one next-step slot at Ready to Ship. This ADR fills that slot for code milestones.

Facts checked on 2026-11-26: GitHub deletes a branch when its pull request merges; `main` has no branch protection; Portal CI runs on pull requests and on pushes to `main` and never deploys; `apps/portal/vercel.json` turns Vercel git deploys off.

## Decisions

### The milestone branch

1. **One milestone branch, one pull request, no pull request per task.** ADR-0001 decision 2 stands. Every task commits straight to `milestone/<slug>`; the milestone has one pull request into `main`. Ready to Ship already means every task is on the milestone branch, and the local preview (`npm run preview:pr -- milestone/<slug>`) runs from it.

### The button

2. **Ship and deploy is Peter's "deploy main" for that milestone.** Only Peter sees it, only in the Portal, and it asks him to confirm. Pressing it is his approval, the merge and the production deploy in one deliberate act. Grok Bot and the staff API cannot press it. This is the one path where approval to merge is also approval to deploy.
3. **Approve stays.** Approve still means "reviewed, not deployed yet" (Grok Bot, or batching a release). Ship and deploy does not need an earlier Approve. Once a milestone is approved, Ship and deploy is its one main action. Placement (Peter, 2026-11-26, design review): the Ship and deploy card (NextStepCard `State=ship`) shows under the ReviewCard whenever every task is done and the milestone has an open pull request into `main`, whether or not a review is still waiting; Approve stays on the ReviewCard.
4. **Only when the milestone has an open pull request into `main`.** A milestone with no pull request, such as Figma-only work, keeps Mark shipped.
5. **Warehaus Portal project only, for now.** Its deploy is production Convex `unique-turtle-383` and the Vercel project `warehaus-portal`. Other projects get the button once they have a deploy setting, in a later milestone.
6. **The confirm step lists what else goes out.** Deploying `main` releases everything merged since the last production deploy. The Portal keeps the deployed commit; the confirm step shows "Also goes out:" with the other merged milestones and loose commits since it, and those milestones are marked deployed with this one.
7. **One ship at a time per project.** While a ship run is going, every other Ship and deploy button in the project is disabled with "Another ship is running".

### The ship run

8. **A GitHub Actions `ship` workflow does the work.** Convex holds only a fine-grained token that can dispatch workflows on this repository. Convex never holds GitHub write access or deploy keys. The runner on Peter's Mac is not used, so a ship does not depend on his Mac being on.
9. **Check the merged code before anything touches `main`.** In order:
   1. Merge `main` into the milestone branch in the workflow. A conflict stops the run.
   2. Run Portal CI's checks on that merged code. A failure stops the run.
   3. Squash-merge the pull request, titled `<milestone name> (Portal milestone: <name>)`. GitHub deletes the branch.
   4. `convex deploy`, then the Vercel production deploy, both from that one `main` commit.
10. **Secrets live in a protected GitHub `production` environment**, locked to the `ship` workflow running from `main`, with no required reviewer. Pressing the button is the approval; there is no second gate in GitHub.
11. **Peter enters the secrets.** The production Convex deploy key and a Vercel token go in the GitHub `production` environment; the dispatch-only token goes in production Convex. The milestone has a setup task with exact steps for him. The button stays hidden until the Portal sees the dispatch token.

### Results

12. **Shipped means deployed on this path.** A ship run moves the milestone to Shipped only after the deploy succeeds, and records the deployed commit. A merge by hand still moves a milestone to Shipped as today, and shows "Not deployed" until a later deploy covers its commit. No new Status.
13. **A failure is visible and Retry resumes.**
    - Before the merge (conflict, failed check): the milestone stays Ready to Ship and shows "Ship failed · <step>" with the workflow log link. Retry runs again from the start.
    - Merged, deploy failed: the milestone shows "Merged · not deployed". Retry runs only the deploy.
    - Convex deployed, Vercel failed: Retry runs the deploy again from the same commit; both deploys are safe to repeat.
    - Each failure opens an Ask on Peter. It closes when a retry succeeds.
14. **Success posts a feed line, not an Ask.** An Activity row and an attention feed line, "Shipped and deployed · <commit>", so Grok Bot and the Mac app see it.
15. **Clients see only Shipped.** Ship progress, failures and Retry are staff only.
16. **No rollback button.** To undo a release, revert the squash commit and ship again, or use Vercel's instant rollback by hand. Convex functions have no clean rollback.

## Out of scope

- One-click local preview from the Mac app: its own milestone (Idea).
- Deploy settings for projects other than Warehaus Portal.
- The two milestones at Ready to Ship on 2026-11-26 (Iconsax icons across the Portal; Runner waits out Claude's usage limit) go out the current way, on Peter's "deploy main". Nothing waits on this button.

## Consequences

- ADR-0001's "Merging does not deploy. Production still needs Peter's explicit 'deploy main'" still holds for every path except Ship and deploy, where the button press is that instruction.
- Agents still never run `npx convex deploy` or `--prod` themselves. Only the `ship` workflow deploys, and only when Peter presses the button.
- The Portal stores the last deployed commit per project, which also gives the "Not deployed" mark for milestones merged by hand.

## Built, 2026-11-29

Checked against the code on the branch `milestone/ship-and-deploy` (Portal milestone "Shipped merges the pull request", task 07). The Ship and deploy button was never built. What this ADR decided is built as two acts, under ADR-0009: the merge in the Portal milestones "Shipped status trigger" (pull request 235) and "Shipped merges the pull request", and the deploy in "Deploy to main" (pull request 226).

| Decision | Built as | Where |
|---|---|---|
| 1. One milestone branch, one pull request | As decided. The merge workflow refuses a head that is not `milestone/<slug>`, a fork, or a base that is not `main`. | `tools/runner/src/repo.mjs`, `.github/workflows/portal-merge.yml` |
| 2. One button that approves, merges and deploys | Not built. Replaced by ADR-0009 decisions 7, 8 and 14: Peter's Shipped merges, Deploy to main deploys. | |
| 3. Approve stays; the Ship and deploy card under the ReviewCard | Approve stays. The card is not built: Ship is the Shipped option of the status control and its confirm step (ADR-0009 A1). | `apps/portal/src/components/projects/MilestoneStatusControl.tsx` |
| 4. Only with an open pull request; no pull request keeps the plain move | As decided (ADR-0009 decision 12). An open pull request is a stored link with no merge time. | `hasOpenPull()` in `apps/portal/convex/_lib/shipMerge.ts`, `changeMilestoneStatus()` in `_lib/milestoneLifecycle.ts` |
| 5. Warehaus Portal project only | As decided, by repository. Deploy to main has one deploy target, this repository. Ship reads a pull request link in this repository only; a milestone whose link points elsewhere has nothing to merge. | `DEPLOY_TARGETS` in `_lib/deploy.ts`, `parsePullRequestRef()` in `_lib/githubPull.ts` |
| 6. The confirm step lists what else goes out | In the Deploy to main confirm step, not the Ship one: each waiting milestone and the commits on `main` that belong to none. | `deployDialogCopy()` in `_lib/deploy.ts` |
| 7. One ship at a time per project | One deploy at a time per project ("A deploy is already running"). Merges are one run per pull request; two milestones can merge at once. | `apps/portal/convex/deploys.ts`, `concurrency` in `portal-merge.yml` |
| 8. A GitHub Actions workflow does the work; Convex holds only a dispatch token | Two workflows. Convex holds `DEPLOY_GITHUB_TOKEN`, which starts both, and never a token that writes to the repository or a deploy key. | `portal-merge.yml`, `portal-deploy.yml`, `apps/portal/convex/merges.ts`, `deploys.ts` |
| 9. Check the merged code before anything touches `main` | Steps 1 to 3 are `portal-merge.yml`; step 4 is `portal-deploy.yml`. The workflow deletes the branch itself, and only a milestone branch. The job that runs branch code holds no secret; a second job merges through the GitHub API and holds the branch to the tree that was checked (ADR-0009 A2). | `.github/workflows/portal-merge.yml` |
| 10. Secrets in the protected `production` environment | The two jobs that hold `DEPLOY_REPORT_SECRET` name `environment: production` and run only when the workflow runs from `main`. The environment's own protection is set on GitHub, not in the repository. | `portal-merge.yml`, `portal-deploy.yml` |
| 11. Peter enters the secrets; hidden until the dispatch token is set | As decided, with no new secret for the merge (ADR-0009 A2). Until both `DEPLOY_GITHUB_TOKEN` and `DEPLOY_REPORT_SECRET` are set the view carries `shipNotSetUp` and Peter's Shipped option is disabled with "Shipping from the Portal is not set up yet". | `shipSetUp()` in `_lib/shipMergeStore.ts`, `docs/deploy-to-main-setup.md` |
| 12. Shipped means deployed | Not built. Replaced by ADR-0009 decision 7: Shipped means merged. The Not deployed mark is built. | `deployMark()` in `_lib/deploy.ts` |
| 13. A failure is visible and Retry resumes | Changed by ADR-0009 decision 10 and A5. A conflict or a failed check adds the task "Bring the branch up to date with main" and moves the milestone to Building, with no Ask. A workflow that did not start, did not report in 30 minutes or broke stays at Ready to Ship with one Ask on Peter and Retry. A failed deploy has its own Ask and Retry. | `merges.ts` (`report`, `failDispatch`, `expire`, `retryShip`), `deploys.ts` (`retry`) |
| 14. Success posts a feed line, not an Ask | One feed line and one milestone note: "Pull request #N merged · <commit> · On main · Not deployed · Peter presses Deploy to main on the project page". The workflow comments the same line on the pull request. | `mergedByPortalLine()` in `_lib/shipMerge.ts` |
| 15. Clients see only Shipped | The merge run (`mergeRun`, `shipNotSetUp`) reaches staff only. ADR-0009 decision 23, clients seeing Ready to Ship until deployed, is not built. | `apps/portal/convex/_lib/milestones.ts` |
| 16. No rollback button | None. A merged milestone cannot leave Shipped. | `_lib/milestoneLifecycle.ts` |

Tests:

- The Portal side runs through the real handlers on the in-memory ctx: `shipGate.test.ts` (who may ship), `mergeRun.test.ts` (each report, the timeout, Retry, the signed route), `shipLifecycle.test.ts` (one milestone from Ship to the end, through a failed merge and back) and `shipView.test.ts` (what staff and clients are sent), all in `apps/portal/convex/_lib/`.
- The workflow has a dry run, `scripts/portal-merge-workflow.test.mjs`, in `npm run test:merge-report`. It reads the step scripts from `portal-merge.yml` and runs them as GitHub does: the merge of `main` into the branch in a throwaway git repository, and the start and merge jobs against a stand-in `gh` that records every call and a local server in place of `/merge-run`. It proves that a conflict, a failed check, a branch or `main` that moved, or a refused squash writes nothing to `main`, and that only a conflict or a failed check is blamed on the branch. It reaches neither GitHub nor Convex.
- The dry run is not a real run. No agent starts `portal-merge.yml`, so the first real merge is still Peter's, on a throwaway docs-only milestone, with the check in ADR-0009 amendment B5. `actionlint` passes on the workflow file.

Found and fixed while testing: a pull request merged on GitHub after a merge run had failed left the failed run's Ask open on Peter, with nothing to retry. Entering Shipped now closes it.

Found and fixed in task 05's check of the results: a pull request merged on GitHub while a task was still open stored the merge but left the merge run in place. A failed run kept its Ask and a Retry that could only be refused, and a running one kept the status locked until the timeout opened an Ask. The webhook now clears the run and closes the Ask (`applyMilestoneInbound()` in `apps/portal/convex/sync/inbound.ts`).

Built in task 08, A7: a pull request whose title ends "(Portal milestone: <name>)" links to the milestone of that name when no milestone owns its branch (`milestoneForInbound()` in `apps/portal/convex/sync/inbound.ts`, `milestoneNameFromTitle()` and `pickTitleMilestone()` in `apps/portal/convex/_lib/inboundWebhook.ts`, the `by_name` index on milestones). Tests: `apps/portal/convex/_lib/milestoneWebhook.test.ts`, "a pull request titled for its milestone".

- The branch decides first. The title is read only when no milestone on the repository owns the head branch.
- The milestone has to be on a project whose repository is the one the delivery came from, and the head branch has to be in that repository: a pull request from a fork links nothing.
- A milestone that already has another pull request is never taken over. Two milestones of the same name on the repository, both without a pull request, link nothing.
- It links when the pull request is opened, pushed to, merged, or retitled while open. One closed without a merge links nothing new.
- The first link adds the feed line "Pull request #N linked by its title". The milestone's own `milestone/<slug>` branch is unchanged; the pull request's branch is stored as the preview branch.
- From there it is the milestone's pull request: Peter ships it from the Portal, and a merge on GitHub ships it as "Merged on GitHub".

Not built, from ADR-0009's amendment of 2026-11-28:

- A13. No one-time cleanup of milestones already Shipped with an open pull request. Such a milestone is not locked and is not counted for Deploy to main until its pull request merges.

