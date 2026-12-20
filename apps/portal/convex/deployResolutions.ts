/**
 * Resolve with Claude on a failed Deploy to main run. Peter asks, and the
 * queued row is the `deploy_resolve` job a runner takes to diagnose the
 * failure. Nothing here starts, retries or finishes a deploy.
 */

import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import { DEPLOY_NO_TARGET, deployTargetFor } from './_lib/deploy';
import { isPeterEmail } from './_lib/milestoneReview';
import { adminMutation } from './_lib/wrappers';

export const RESOLVE_ONLY_PETER = 'Only Peter can resolve a deploy with Claude';
export const RESOLVE_NO_RUN = 'This deploy run was not found';
export const RESOLVE_NOT_FAILED = 'Only a failed deploy can be resolved with Claude';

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
 * Queues a diagnosis of a failed run. Peter only. While one is open, asking
 * again returns it and queues nothing.
 */
export const request = adminMutation({
  args: { runId: v.id('deployRuns') },
  handler: async (ctx, args): Promise<RequestResult> => {
    if (ctx.identity.role !== 'Warehaus Staff' || !isPeterEmail(ctx.identity.email)) {
      return { ok: false, error: RESOLVE_ONLY_PETER };
    }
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
    return { ok: true, resolutionId, created: true };
  },
});
