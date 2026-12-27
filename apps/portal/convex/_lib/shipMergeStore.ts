/**
 * The merge run's writes that more than one function shares (ADR-0009
 * decisions 8 to 10, amendment A2, A4 and A5): starting a run, for Ship and
 * for Retry, and the Ask a failed run leaves on Peter.
 *
 * Every read here is indexed and bounded.
 */

import { internal } from '../_generated/api';
import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { closeAsksOnMilestone, openAsk, openAsksOnMilestone } from './askStore';
import { MILESTONE_ARCHIVED, shippedLockedReason } from './closeout';
import { DEPLOY_GITHUB_TOKEN_ENV, DEPLOY_REPORT_SECRET_ENV } from './deploy';
import { loadMilestoneTaskSet } from './milestoneTaskSet';
import {
  MERGE_ASK_AUTHOR,
  MERGE_NOTE_AUTHOR,
  MERGE_RUN_TIMEOUT_MS,
  SHIP_NEEDS_PULL,
  SHIP_NOT_READY,
  SHIP_NOT_SET_UP,
  SHIP_ANOTHER_WAITING,
  SHIP_ONLY_PETER,
  anotherMergeWaiting,
  hasOpenPull,
  mergeAskBody,
  mergeRunActive,
  shipActorError,
  shipPullRef,
  type MergeFailureKind,
} from './shipMerge';

/** Both secrets are in place, so a merge run can start and report back (A2). */
export function shipSetUp(): boolean {
  return Boolean(process.env[DEPLOY_GITHUB_TOKEN_ENV]?.trim()) && Boolean(process.env[DEPLOY_REPORT_SECRET_ENV]?.trim());
}

function isMergeAsk(ask: Doc<'milestoneNotes'>): boolean {
  return ask.reason === 'blocked' && ask.addedBy === MERGE_ASK_AUTHOR;
}

/** Closes the Ask a failed merge left on Peter. Returns how many. */
export async function closeMergeAsks(ctx: MutationCtx, milestone: Doc<'milestones'>): Promise<number> {
  return closeAsksOnMilestone(ctx, milestone._id, isMergeAsk);
}

/** One open Ask on Peter for a failed merge. A second failure adds no second Ask. */
export async function openMergeAsk(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  input: { kind: MergeFailureKind; detail?: string | null; workflowUrl?: string | null; at: number },
): Promise<void> {
  const open = await openAsksOnMilestone(ctx, milestone._id);
  if (open.some(isMergeAsk)) return;
  await openAsk(ctx, milestone, {
    reason: 'blocked',
    body: mergeAskBody(input.kind, input.detail, input.workflowUrl),
    addedBy: MERGE_ASK_AUTHOR,
    at: input.at,
  });
}

/**
 * The note the merge leaves on the milestone: the pull request is on `main`
 * and how it reaches production. Call it once, from the write that first
 * stores the merge time.
 */
export async function postMergedNote(ctx: MutationCtx, milestone: Doc<'milestones'>, body: string, at: number): Promise<void> {
  await ctx.db.insert('milestoneNotes', {
    orgId: milestone.orgId,
    milestoneId: milestone._id,
    body,
    addedBy: MERGE_NOTE_AUTHOR,
    createdAt: at,
  });
}

/** Merge runs waiting to start that one Ship reads. Only one per repository can wait, so a few is plenty. */
const WAITING_READ_LIMIT = 20;

export type MergeRunStart = { ok: true; wrote: boolean; attempt: number } | { ok: false; reason: string };

/**
 * Starts a merge run: Peter only, Ready to Ship, an open pull request, every
 * task that is not Parked Done, and both secrets set. Status stays Ready to
 * Ship. It schedules the workflow dispatch and the timeout, and closes the Ask
 * of the failed run it replaces. A press while a merge runs writes nothing.
 * It is refused while another milestone's merge on the same repository waits
 * to start (`SHIP_ANOTHER_WAITING`): the workflow's one concurrency group
 * keeps only one waiting run, and a second would cancel the first unreported.
 */
export async function startMergeRun(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  identity: { role: string; email: string },
): Promise<MergeRunStart> {
  if (identity.role !== 'Warehaus Staff' || shipActorError(identity.email)) return { ok: false, reason: SHIP_ONLY_PETER };
  if (milestone.archivedAt != null) return { ok: false, reason: MILESTONE_ARCHIVED };
  if (mergeRunActive(milestone.mergeRunStatus)) return { ok: true, wrote: false, attempt: milestone.mergeRunAttempt ?? 1 };
  if (milestone.status !== 'Ready to Ship') return { ok: false, reason: SHIP_NOT_READY };
  const pull = hasOpenPull(milestone) ? shipPullRef(milestone.prUrl) : null;
  if (!pull) return { ok: false, reason: SHIP_NEEDS_PULL };
  const loaded = await loadMilestoneTaskSet(ctx, milestone);
  if (!loaded.ok) return { ok: false, reason: loaded.reason };
  const canShip = loaded.set.canShip;
  if (!canShip.ok) return { ok: false, reason: canShip.open != null ? shippedLockedReason(canShip.open) : canShip.reason };
  if (!shipSetUp()) return { ok: false, reason: SHIP_NOT_SET_UP };
  const waiting = await ctx.db
    .query('milestones')
    .withIndex('by_mergeRunStatus', (q) => q.eq('mergeRunStatus', 'dispatching'))
    .take(WAITING_READ_LIMIT);
  if (anotherMergeWaiting(pull, waiting.filter((other) => other._id !== milestone._id))) {
    return { ok: false, reason: SHIP_ANOTHER_WAITING };
  }
  const attempt = (milestone.mergeRunAttempt ?? 0) + 1;
  await ctx.db.patch(milestone._id, {
    mergeRunStatus: 'dispatching',
    mergeRunAttempt: attempt,
    mergeRunStartedAt: Date.now(),
    mergeRunWorkflowUrl: undefined,
    mergeRunFailureKind: undefined,
    mergeRunFailureReason: undefined,
  });
  await closeMergeAsks(ctx, milestone);
  await ctx.scheduler.runAfter(0, internal.merges.dispatch, { milestoneId: milestone._id, attempt });
  await ctx.scheduler.runAfter(MERGE_RUN_TIMEOUT_MS, internal.merges.expire, { milestoneId: milestone._id, attempt });
  return { ok: true, wrote: true, attempt };
}
