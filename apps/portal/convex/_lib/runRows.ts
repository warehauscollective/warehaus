import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { runTitle, type RunRow } from './agentRun';

/**
 * Run rows for staff, titled from their task or milestone. One `db.get` per
 * distinct task and milestone, so a page of runs reads at most twice its own
 * length. Staff only: callers are admin queries.
 */
export async function runRows(ctx: QueryCtx, runs: Doc<'agentRuns'>[]): Promise<RunRow[]> {
  const tasks = new Map<Id<'tasks'>, Doc<'tasks'> | null>();
  const milestones = new Map<Id<'milestones'>, Doc<'milestones'> | null>();
  for (const run of runs) {
    if (run.taskId && !tasks.has(run.taskId)) tasks.set(run.taskId, await ctx.db.get(run.taskId));
    // A project grilling run has no milestone.
    if (!run.taskId && run.milestoneId && !milestones.has(run.milestoneId)) milestones.set(run.milestoneId, await ctx.db.get(run.milestoneId));
  }
  return runs.map((run) => {
    const task = run.taskId ? tasks.get(run.taskId) ?? null : null;
    return {
      runId: run._id,
      milestoneId: run.milestoneId ?? null,
      kind: run.kind,
      status: run.status,
      title: runTitle({ kind: run.kind, task, milestoneName: run.milestoneId ? (milestones.get(run.milestoneId)?.name ?? null) : null }),
      startedAt: run.startedAt,
      endedAt: run.endedAt ?? null,
      model: run.model ?? null,
      effort: run.effort ?? null,
      usage: run.usage ?? null,
    };
  });
}
