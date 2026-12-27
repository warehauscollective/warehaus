/**
 * Queues one planning run when a milestone enters Planning with no tasks.
 * Idempotent per milestone and iteration. Indexed, bounded reads only.
 * The plan is queued twice over until protocol 10 runners are gone: the
 * milestone's `planning: 'queued'` for the scanning claim, and a planning job
 * in `agentRuns` for the queue (ADR-0015).
 */

import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import {
  PLANNING_RATE_SCAN,
  planningEnqueueDecision,
  recentPlanningRuns,
} from './_lib/agentRun';
import { grillHoldsPlanning } from './_lib/milestoneGrill';
import { currentIteration } from './_lib/milestoneReview';
import { syncPlanningJob } from './_lib/runQueue';

const TASK_SCAN = 100;

export async function liveTaskCount(ctx: MutationCtx, milestone: Doc<'milestones'>): Promise<number> {
  const tasks = await ctx.db
    .query('tasks')
    .withIndex('by_orgId_milestoneId', (q) => q.eq('orgId', milestone.orgId).eq('milestoneId', milestone._id))
    .take(TASK_SCAN);
  return tasks.filter((task) => task.archivedAt == null).length;
}

export async function planningRunsInWindow(ctx: MutationCtx, milestoneId: Id<'milestones'>, now: number): Promise<number> {
  const runs = await ctx.db
    .query('agentRuns')
    .withIndex('by_milestone', (q) => q.eq('milestoneId', milestoneId))
    .order('desc')
    .take(PLANNING_RATE_SCAN);
  return recentPlanningRuns(runs, now);
}

/** Why nothing was queued while the milestone is being grilled. */
export const PLANNING_HELD_FOR_GRILL = 'Planning waits until grilling is finished.';

/**
 * Enqueues a planning run, or writes nothing when one is already queued for
 * this iteration, tasks already exist, the hourly cap is spent, or grilling
 * is open (finishing it queues the plan).
 */
export async function queuePlanning(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  options?: { regenerate?: boolean; now?: number },
): Promise<{ enqueued: boolean; reason?: string }> {
  if (grillHoldsPlanning(milestone)) {
    return { enqueued: false, ...(options?.regenerate ? { reason: PLANNING_HELD_FOR_GRILL } : {}) };
  }
  const now = options?.now ?? Date.now();
  const iteration = currentIteration(milestone.iteration);
  const decision = planningEnqueueDecision({
    status: milestone.status,
    taskCount: await liveTaskCount(ctx, milestone),
    planning: milestone.planning ?? null,
    planningIteration: milestone.planningIteration ?? null,
    iteration,
    regenerate: options?.regenerate === true,
    recentRuns: await planningRunsInWindow(ctx, milestone._id, now),
  });
  if (!decision.enqueue) return { enqueued: false, ...(decision.reason ? { reason: decision.reason } : {}) };
  await ctx.db.patch(milestone._id, {
    planning: 'queued',
    loopChangedAt: now,
    planningIteration: iteration,
    planningBlockedReason: undefined,
    ...(decision.replace ? { planningReplace: true } : { planningReplace: undefined }),
  });
  // The runner job for the plan (ADR-0015).
  await syncPlanningJob(ctx, { ...milestone, planning: 'queued' }, now);
  return { enqueued: true };
}
