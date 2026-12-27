/**
 * Troubleshoot & fix on a failed Deploy to main run. Any staff member asks,
 * and the queued row is the `deploy_resolve` job a runner takes to diagnose
 * the failure, read only. Staff can stop it. On a `code_fix` diagnosis the
 * second press approves the plan and opens the Deploy fix milestone. Nothing
 * here starts, retries or finishes a deploy.
 */

import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import { STOP_RUNNER_TOO_OLD, runnerOf, stopRunDecision, stoppedReason } from './_lib/agentRun';
import { DEPLOY_NO_TARGET, deployTargetFor } from './_lib/deploy';
import { openDeployFix } from './_lib/deployFix';
import { failResolution } from './_lib/deployResolutionStore';
import { refreshBuildJob } from './_lib/milestoneReconciler';
import { syncDeployResolveJob } from './_lib/runQueue';
import { adminMutation } from './_lib/wrappers';

export const RESOLVE_NO_RUN = 'This deploy run was not found';
export const RESOLVE_NOT_FAILED = 'Only a failed deploy can be troubleshot and fixed';
export const RESOLVE_NOTHING_TO_STOP = 'No diagnosis is going on for this deploy';
export const FIX_NO_PLAN = 'There is no fix plan to approve for this deploy';
export const FIX_STALE_ATTEMPT = 'This plan is for an earlier failure of this deploy. Press Troubleshoot & fix again';
export const FIX_NOT_OPENED = 'The Deploy fix milestone could not be opened';

type RequestResult =
  | { ok: true; resolutionId: Id<'deployResolutions'>; created: boolean }
  | { ok: false; error: string };

/**
 * The run's queued or running resolution, or null. One indexed read: a new
 * row is written only when none is open, so an open one is always the newest.
 */
async function openResolution(ctx: QueryCtx, runId: Id<'deployRuns'>): Promise<Doc<'deployResolutions'> | null> {
  const last = await ctx.db
    .query('deployResolutions')
    .withIndex('by_runId', (q) => q.eq('runId', runId))
    .order('desc')
    .first();
  return last && (last.status === 'queued' || last.status === 'running') ? last : null;
}

/**
 * Queues a diagnosis of a failed run (Troubleshoot & fix). Any staff member.
 * While one is open, asking again returns it and queues nothing.
 */
export const request = adminMutation({
  args: { runId: v.id('deployRuns') },
  handler: async (ctx, args): Promise<RequestResult> => {
    const run = await ctx.db.get(args.runId);
    if (!run) return { ok: false, error: RESOLVE_NO_RUN };
    if (run.status !== 'failed') return { ok: false, error: RESOLVE_NOT_FAILED };
    const project = await ctx.db.get(run.projectId);
    // With no repository to read, no runner could take the job.
    if (!project || !deployTargetFor(project.agentRepo)) return { ok: false, error: DEPLOY_NO_TARGET };
    const now = Date.now();
    const open = await openResolution(ctx, run._id);
    if (open) {
      // Still queued from before a retry that failed again: it diagnoses the newest failure.
      if (open.status === 'queued' && open.attempt !== run.attempt) {
        await ctx.db.patch(open._id, { attempt: run.attempt, updatedAt: now });
      }
      return { ok: true, resolutionId: open._id, created: false };
    }
    const resolutionId = await ctx.db.insert('deployResolutions', {
      orgId: run.orgId,
      projectId: run.projectId,
      runId: run._id,
      attempt: run.attempt,
      kind: 'deploy_resolve',
      status: 'queued',
      requestedBy: ctx.identity.contactId as Id<'contacts'>,
      requestedAt: now,
      updatedAt: now,
    });
    // The runner job for the diagnosis (ADR-0015).
    const resolution = await ctx.db.get(resolutionId);
    if (resolution) await syncDeployResolveJob(ctx, resolution, now);
    return { ok: true, resolutionId, created: true };
  },
});

type StopResult = { ok: true; stopped: boolean } | { ok: false; error: string };

/**
 * Stop run on a diagnosis. Any staff member. A queued one is closed before a
 * runner takes it. A running one is ended through the Stop run path: its run
 * is cancelled and marked stopped, and the runner is told on its next claim
 * or ping and reports nothing further. Either way the resolution fails with
 * "Stopped by <name>", and staff can press Troubleshoot & fix again. A second
 * press writes nothing.
 */
export const stop = adminMutation({
  args: { runId: v.id('deployRuns') },
  handler: async (ctx, args): Promise<StopResult> => {
    const open = await openResolution(ctx, args.runId);
    if (!open) {
      const last = await ctx.db
        .query('deployResolutions')
        .withIndex('by_runId', (q) => q.eq('runId', args.runId))
        .order('desc')
        .first();
      if (last?.stoppedBy != null) return { ok: true, stopped: false };
      return { ok: false, error: RESOLVE_NOTHING_TO_STOP };
    }
    const now = Date.now();
    const why = stoppedReason(ctx.identity.name);
    const run = open.status === 'running' && open.agentRunId ? await ctx.db.get(open.agentRunId) : null;
    if (run && run.status === 'running') {
      const runner = await ctx.db
        .query('agentRunners')
        .withIndex('by_runnerId', (q) => q.eq('runnerId', runnerOf(run)))
        .unique();
      const decision = stopRunDecision({ run, runnerProtocol: runner?.protocolVersion, kind: 'deploy_resolve' });
      // The diagnosis is read only, so an older runner finishing it is harmless, but its result would be lost.
      if (!decision.ok) return { ok: false, error: decision.reason === STOP_RUNNER_TOO_OLD ? STOP_RUNNER_TOO_OLD : RESOLVE_NOTHING_TO_STOP };
      await ctx.db.patch(run._id, { status: 'cancelled', endedAt: now, stoppedAt: now, blockedReason: why });
    }
    await failResolution(ctx, open, why, now);
    await ctx.db.patch(open._id, { stoppedBy: ctx.identity.contactId as Id<'contacts'> });
    return { ok: true, stopped: true };
  },
});

type ApproveResult = { ok: true; milestoneId: Id<'milestones'>; created: boolean } | { ok: false; error: string };

/**
 * Approve fix, the second press of Troubleshoot & fix. Any staff member. Only
 * on the newest resolution of a run that is still failed, when it is a done
 * `code_fix` diagnosis with a plan for the run's current attempt. Stores who
 * approved and when, and opens the Deploy fix milestone (or links the one
 * already open for this run). A second press on the same plan writes nothing.
 * The runner then fixes on a branch and opens a pull request; nothing here
 * merges, deploys or starts a workflow.
 */
export const approveFix = adminMutation({
  args: { runId: v.id('deployRuns') },
  handler: async (ctx, args): Promise<ApproveResult> => {
    const run = await ctx.db.get(args.runId);
    if (!run) return { ok: false, error: RESOLVE_NO_RUN };
    if (run.status !== 'failed') return { ok: false, error: RESOLVE_NOT_FAILED };
    const last = await ctx.db
      .query('deployResolutions')
      .withIndex('by_runId', (q) => q.eq('runId', run._id))
      .order('desc')
      .first();
    if (!last || last.status !== 'done' || last.category !== 'code_fix' || !last.plan || !last.summary) {
      return { ok: false, error: FIX_NO_PLAN };
    }
    if (last.attempt !== run.attempt) return { ok: false, error: FIX_STALE_ATTEMPT };
    if (last.fixMilestoneId) return { ok: true, milestoneId: last.fixMilestoneId, created: false };

    const now = Date.now();
    const approved = { ...last, approvedBy: ctx.identity.contactId as Id<'contacts'>, approvedAt: now };
    const fix = await openDeployFix(ctx, approved, { summary: last.summary, plan: last.plan, expectedFiles: last.expectedFiles ?? [] }, now);
    if (!fix) return { ok: false, error: FIX_NOT_OPENED };
    await ctx.db.patch(last._id, { approvedBy: approved.approvedBy, approvedAt: now, fixMilestoneId: fix.milestoneId, updatedAt: now });
    // The Deploy fix opens at Building: its build job goes in the queue (ADR-0015).
    await refreshBuildJob(ctx, fix.milestoneId, now);
    return { ok: true, milestoneId: fix.milestoneId, created: fix.created };
  },
});
