/**
 * Reads and writes for a deploy diagnosis on the runner (Troubleshoot & fix):
 * which resolution a claim takes, what the runner is told, and putting one
 * back in the queue when its run is lost. The runner routes in `agent.ts` call
 * these. Nothing here writes a deploy run or starts a deploy.
 */

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { agentRepo } from './agentRun';
import { syncDeployResolveJob } from './runQueue';
import { pullNumberFromUrl, type DeployResolutionView } from './deployClaude';
import { deployFailureLine, deployTargetFor, deployedCommitOf, runTargets, stepsDoneOf, storedFailureReason } from './deploy';

/** Queued resolutions one claim looks at. A deploy run has at most one open. */
const RESOLUTION_SCAN = 5;

export const RESOLUTION_RUN_MOVED_ON = 'The deploy run is no longer failed, so there is nothing to diagnose';
export const RESOLUTION_RUN_GONE = 'The deploy run or its project is gone';

/**
 * What staff read about a failed run's newest resolution, or null. One that
 * ended on an earlier attempt explains an older failure, so it is left out.
 */
export async function deployResolutionView(ctx: QueryCtx, deploy: Doc<'deployRuns'>): Promise<DeployResolutionView | null> {
  const last = await ctx.db
    .query('deployResolutions')
    .withIndex('by_runId', (q) => q.eq('runId', deploy._id))
    .order('desc')
    .first();
  if (!last) return null;
  const open = last.status === 'queued' || last.status === 'running';
  if (!open && last.attempt !== deploy.attempt) return null;
  const run = last.agentRunId ? await ctx.db.get(last.agentRunId) : null;
  const fix = last.fixMilestoneId ? await ctx.db.get(last.fixMilestoneId) : null;
  return {
    status: last.status,
    requestedAt: last.requestedAt,
    runner: run?.runnerId ? { id: run.runnerId, startedAt: run.startedAt } : null,
    tookMs: run?.endedAt != null ? run.endedAt - run.startedAt : null,
    category: last.category ?? null,
    summary: last.summary ?? null,
    nextAction: last.nextAction ?? null,
    plan: last.plan ?? null,
    expectedFiles: last.expectedFiles ?? [],
    manualSteps: last.manualSteps ?? [],
    approvedAt: last.approvedAt ?? null,
    failure: last.failure ?? null,
    fix:
      fix && fix.archivedAt == null
        ? { id: fix._id, name: fix.name, status: fix.status, pr: pullNumberFromUrl(fix.prUrl), merged: fix.mergedAt != null }
        : null,
  };
}

/** Closes a resolution with no diagnosis, so no claim takes it again. Staff can ask again. */
export async function failResolution(ctx: MutationCtx, resolution: Doc<'deployResolutions'>, reason: string, now: number): Promise<void> {
  await ctx.db.patch(resolution._id, { status: 'failed', failure: reason, updatedAt: now });
  // A queued diagnosis that fails here leaves no job behind.
  if (resolution.status === 'queued') await syncDeployResolveJob(ctx, { ...resolution, status: 'failed' }, now);
}

/** The deploy run and project behind a resolution. One that can no longer be diagnosed is failed here and null comes back. */
export async function resolutionRows(ctx: MutationCtx, resolution: Doc<'deployResolutions'>, now: number) {
  const deploy = await ctx.db.get(resolution.runId);
  const project = await ctx.db.get(resolution.projectId);
  const target = project ? deployTargetFor(project.agentRepo) : null;
  if (!deploy || !project || !target) {
    await failResolution(ctx, resolution, RESOLUTION_RUN_GONE, now);
    return null;
  }
  if (deploy.status !== 'failed') {
    await failResolution(ctx, resolution, RESOLUTION_RUN_MOVED_ON, now);
    return null;
  }
  return { deploy, project, target };
}

/** The oldest queued resolution this runner can take, or null. */
export async function nextDeployResolution(
  ctx: MutationCtx,
  served: (projectId: Id<'projects'>) => Promise<boolean>,
  now: number,
): Promise<Doc<'deployResolutions'> | null> {
  const queued = await ctx.db
    .query('deployResolutions')
    .withIndex('by_status', (q) => q.eq('status', 'queued'))
    .take(RESOLUTION_SCAN);
  for (const resolution of queued) {
    if (!(await resolutionRows(ctx, resolution, now))) continue;
    if (await served(resolution.projectId)) return resolution;
  }
  return null;
}

/** The resolution this run is working, or null when it is no longer this run's. */
export async function runResolution(ctx: MutationCtx, run: Doc<'agentRuns'>): Promise<Doc<'deployResolutions'> | null> {
  const resolution = run.deployResolutionId ? await ctx.db.get(run.deployResolutionId) : null;
  return resolution && resolution.status === 'running' && resolution.agentRunId === run._id ? resolution : null;
}

/**
 * What the runner is told: the failed run's step, its failure record (reason,
 * log, whether Convex deployed) and workflow run, and the commit production
 * runs, to compare with `main`. Null when the resolution
 * is no longer this run's to work.
 */
export async function deployResolvePayload(ctx: MutationCtx, run: Doc<'agentRuns'>) {
  const resolution = await runResolution(ctx, run);
  if (!resolution) return null;
  const now = Date.now();
  const rows = await resolutionRows(ctx, resolution, now);
  if (!rows) return null;
  const { deploy, project, target } = rows;
  // Retried and failed again since Peter asked: the newest failure is the one diagnosed.
  if (resolution.attempt !== deploy.attempt) await ctx.db.patch(resolution._id, { attempt: deploy.attempt, updatedAt: now });
  const stepsDone = stepsDoneOf(deploy);
  return {
    kind: 'deploy_resolve' as const,
    driver: 'claude_code' as const,
    runId: run._id,
    resolve: {
      id: resolution._id,
      project: { id: project._id, name: project.name, repo: agentRepo(project.agentRepo) },
      workflow: target.workflow,
      deploy: {
        sha: deploy.sha,
        attempt: deploy.attempt,
        step: deploy.step ?? 'dispatch',
        stepsDone,
        targets: runTargets(deploy.targets),
        macVersion: deploy.macVersion ?? null,
        failure: deployFailureLine(deploy.step, stepsDone.includes('convex'), deploy.targets),
        /** The workflow's own reason, for any step, or the Portal's note. */
        reason: storedFailureReason(deploy),
        workflowUrl: deploy.workflowUrl ?? null,
        /** The failure record: the workflow's own one-line reason, as stored. */
        failureReason: deploy.failureReason ?? null,
        /** The failure record's log: about the last 4 KB of the failed step, tokens masked. */
        failureLog: deploy.failureLog ?? null,
        /** Production Convex already runs this commit (Partly deployed when Vercel failed). */
        convexDone: stepsDone.includes('convex'),
      },
      /** The commit production web runs. */
      deployedSha: deployedCommitOf(project, target),
    },
  };
}

/**
 * A diagnosis ended without a result (handed back, stuck, or its runner
 * revoked): its resolution goes back to the queue for the next claim.
 */
export async function requeueDeployResolution(ctx: MutationCtx, run: Doc<'agentRuns'>, now: number): Promise<boolean> {
  const resolution = await runResolution(ctx, run);
  if (!resolution) return false;
  await ctx.db.patch(resolution._id, { status: 'queued', agentRunId: undefined, updatedAt: now });
  await syncDeployResolveJob(ctx, { ...resolution, status: 'queued' }, now);
  return true;
}
