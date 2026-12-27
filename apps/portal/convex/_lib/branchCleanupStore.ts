/**
 * Branch cleanup after a merge. The merge workflow deletes the milestone
 * branch on GitHub; each runner that worked the milestone still has a
 * worktree and a local branch. When a merged milestone is Shipped, one
 * `branchCleanups` row is queued per such runner. The runner reads its rows
 * on a claim or a ping, removes its copies and reports back, which deletes
 * the row. A milestone with no merge time never gets a row.
 *
 * Every read here is indexed and bounded.
 */

import { isMilestoneBranch } from '@warehaus/runner-protocol';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { agentRepo, eventSummary, eventType } from './agentRun';

/** Branches one answer to a claim or a ping names. */
export const BRANCH_CLEANUP_LIST = 5;
/** The milestone's newest runs read to find which runners hold a copy. */
const CLEANUP_RUN_SCAN = 50;
/** Runners queued for one milestone. */
const CLEANUP_RUNNERS = 5;

export const BRANCH_CLEANED_LINE = 'Branch cleaned up · code is on main';
export const BRANCH_CLEANUP_NOT_FOUND = 'No branch cleanup is waiting for this runner on that milestone';
export const BRANCH_CLEANUP_STATUS_INVALID = 'status must be cleaned or kept';
export const BRANCH_KEPT_REASON_REQUIRED = 'A kept branch needs its reason';

/** What a runner is asked to clean: its copies of one merged milestone branch. */
export type BranchCleanupItem = { milestoneId: Id<'milestones'>; repo: string; branch: string; mergedAt: number };

/** The feed line for a branch a runner left in place. */
export function branchKeptLine(runnerId: string, reason: string): string {
  return `Branch kept on ${runnerId} · ${reason}`;
}

/**
 * Queues the cleanup for a milestone that is Shipped with a merge time: one
 * row per runner that ran it. Writes nothing for a milestone that is not
 * merged, has no milestone branch or repository, or is already queued.
 * Returns how many rows it added.
 */
export async function queueBranchCleanup(ctx: MutationCtx, milestone: Doc<'milestones'>, at: number): Promise<number> {
  if (milestone.status !== 'Shipped' || milestone.mergedAt == null) return 0;
  if (!isMilestoneBranch(milestone.branch)) return 0;
  const queued = await ctx.db
    .query('branchCleanups')
    .withIndex('by_milestone', (q) => q.eq('milestoneId', milestone._id))
    .first();
  if (queued) return 0;
  const project = await ctx.db.get(milestone.projectId);
  const repo = agentRepo(project?.agentRepo);
  if (!repo) return 0;
  const runs = await ctx.db
    .query('agentRuns')
    .withIndex('by_milestone', (q) => q.eq('milestoneId', milestone._id))
    .order('desc')
    .take(CLEANUP_RUN_SCAN);
  const runners: string[] = [];
  for (const run of runs) {
    // A queued job has no runner and no worktree to clean.
    if (run.runnerId && !runners.includes(run.runnerId)) runners.push(run.runnerId);
    if (runners.length >= CLEANUP_RUNNERS) break;
  }
  for (const runnerId of runners) {
    await ctx.db.insert('branchCleanups', {
      orgId: milestone.orgId,
      milestoneId: milestone._id,
      runnerId,
      repo,
      branch: milestone.branch,
      mergedAt: milestone.mergedAt,
      createdAt: at,
    });
  }
  return runners.length;
}

/** The branches this runner still has to clean, oldest first. At most BRANCH_CLEANUP_LIST. */
export async function pendingBranchCleanups(ctx: MutationCtx, runnerId: string): Promise<BranchCleanupItem[]> {
  const rows = await ctx.db
    .query('branchCleanups')
    .withIndex('by_runner', (q) => q.eq('runnerId', runnerId))
    .take(BRANCH_CLEANUP_LIST);
  return rows.map((row) => ({ milestoneId: row.milestoneId, repo: row.repo, branch: row.branch, mergedAt: row.mergedAt }));
}

export type BranchCleanupReport =
  | { ok: true; wrote: boolean }
  | { ok: false; status: number; error: string };

/**
 * A runner's word on one branch. `cleaned` removes its row; when the runner
 * removed something the feed gets "Branch cleaned up · code is on main".
 * `kept` leaves the row for the next try and puts the reason in the feed,
 * once per reason. A repeat writes nothing.
 */
export async function reportBranchCleanup(
  ctx: MutationCtx,
  input: { runnerId: string; milestoneId: string; status: string; removed: boolean; reason?: unknown; at: number },
): Promise<BranchCleanupReport> {
  if (input.status !== 'cleaned' && input.status !== 'kept') return { ok: false, status: 400, error: BRANCH_CLEANUP_STATUS_INVALID };
  const milestoneId = ctx.db.normalizeId('milestones', input.milestoneId);
  if (!milestoneId) return { ok: false, status: 404, error: BRANCH_CLEANUP_NOT_FOUND };
  // A milestone queues at most CLEANUP_RUNNERS rows, so this reads a handful.
  const rows = await ctx.db
    .query('branchCleanups')
    .withIndex('by_milestone', (q) => q.eq('milestoneId', milestoneId))
    .take(CLEANUP_RUNNERS);
  const row = rows.find((candidate) => candidate.runnerId === input.runnerId);
  // Already cleaned: the second word changes nothing.
  if (!row) return { ok: true, wrote: false };
  if (input.status === 'cleaned') {
    await ctx.db.delete(row._id);
    if (input.removed) {
      await ctx.db.insert('agentEvents', {
        orgId: row.orgId,
        milestoneId,
        type: eventType('note'),
        summary: BRANCH_CLEANED_LINE,
        key: `branch-cleaned:${input.runnerId}`,
        at: input.at,
      });
    }
    return { ok: true, wrote: true };
  }
  const reason = eventSummary(input.reason);
  if (!reason.ok) return { ok: false, status: 400, error: BRANCH_KEPT_REASON_REQUIRED };
  if (row.keptReason === reason.summary) return { ok: true, wrote: false };
  await ctx.db.patch(row._id, { keptReason: reason.summary });
  await ctx.db.insert('agentEvents', {
    orgId: row.orgId,
    milestoneId,
    type: eventType('note'),
    summary: branchKeptLine(input.runnerId, reason.summary),
    key: `branch-kept:${input.runnerId}`,
    at: input.at,
  });
  return { ok: true, wrote: true };
}
