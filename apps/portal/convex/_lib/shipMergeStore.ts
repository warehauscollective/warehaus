/**
 * The merge run's writes that more than one function shares (ADR-0009
 * decisions 8 to 10, amendment A2, A4 and A5): starting a run, for Ship and
 * for Retry, and the Ask a failed run leaves on Peter.
 *
 * Every read here is indexed and bounded.
 */

import type { Doc } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { closeAsksOnMilestone, openAsk, openAsksOnMilestone } from './askStore';
import { MILESTONE_ARCHIVED, shippedLockedReason } from './closeout';
import { DEPLOY_GITHUB_TOKEN_ENV, DEPLOY_REPORT_SECRET_ENV } from './deploy';
import { loadMilestoneTaskSet } from './milestoneTaskSet';
import {
  MERGE_ASK_AUTHOR,
  MERGE_NOTE_AUTHOR,
  SHIP_NEEDS_PULL,
  SHIP_NOT_READY,
  SHIP_NOT_SET_UP,
  SHIP_ANOTHER_RUNNING,
  SHIP_ANOTHER_WAITING,
  SHIP_ONLY_PETER,
  anotherMergeWaiting,
  clearedLegacyMergeFields,
  currentMergeRun,
  hasOpenPull,
  mergeAskBody,
  MERGE_WORKFLOW,
  mergeRunActive,
  mergeSquashTitle,
  shipActorError,
  shipPullRef,
  type MergeFailureKind,
  type MergeRunNow,
} from './shipMerge';
import { latestWorkflowRun, mergeConcurrencyKey, startWorkflowRun } from './workflowRun';

/**
 * The milestone's merge run now (ADR-0014): its latest Workflow run row, or
 * the old `mergeRun*` fields for a run dispatched before the module. One
 * indexed read; none on a merged milestone.
 */
export async function loadMergeRun(ctx: QueryCtx, milestone: Doc<'milestones'>): Promise<MergeRunNow | null> {
  if (milestone.mergedAt != null) return null;
  const row = await latestWorkflowRun(ctx, 'merge', milestone._id);
  return currentMergeRun(milestone, row);
}

/** True while a merge run is waiting to start or running. No read on a milestone with no open pull request. */
export async function mergeInHand(ctx: QueryCtx, milestone: Doc<'milestones'>): Promise<boolean> {
  if (!hasOpenPull(milestone) && milestone.mergeRunStatus == null) return false;
  const run = await loadMergeRun(ctx, milestone);
  return run != null && mergeRunActive(run.status);
}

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

/** One open Ask on Peter for a failed merge. A second failure adds no second Ask. True when it opened one. */
export async function openMergeAsk(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  input: { kind: MergeFailureKind; detail?: string | null; workflowUrl?: string | null; at: number },
): Promise<boolean> {
  const open = await openAsksOnMilestone(ctx, milestone._id);
  if (open.some(isMergeAsk)) return false;
  await openAsk(ctx, milestone, {
    reason: 'blocked',
    body: mergeAskBody(input.kind, input.detail, input.workflowUrl),
    addedBy: MERGE_ASK_AUTHOR,
    at: input.at,
  });
  return true;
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
 * Ship. The run starts through the Workflow run module (ADR-0014), which
 * dispatches portal-merge.yml on `main` and owns its deadlines; this closes
 * the Ask of the failed run it replaces. A press while a merge runs writes
 * nothing. One merge per repository at a time: Ship is refused while another
 * milestone's merge on the same repository waits to start
 * (`SHIP_ANOTHER_WAITING`) or runs (`SHIP_ANOTHER_RUNNING`), so the
 * workflow's one concurrency group never cancels a waiting run unreported.
 */
export async function startMergeRun(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  identity: { role: string; email: string },
): Promise<MergeRunStart> {
  if (identity.role !== 'Warehaus Staff' || shipActorError(identity.email)) return { ok: false, reason: SHIP_ONLY_PETER };
  if (milestone.archivedAt != null) return { ok: false, reason: MILESTONE_ARCHIVED };
  const current = await loadMergeRun(ctx, milestone);
  if (current && mergeRunActive(current.status)) return { ok: true, wrote: false, attempt: current.attempt };
  if (milestone.status !== 'Ready to Ship') return { ok: false, reason: SHIP_NOT_READY };
  const pull = hasOpenPull(milestone) ? shipPullRef(milestone.prUrl) : null;
  if (!pull) return { ok: false, reason: SHIP_NEEDS_PULL };
  const loaded = await loadMilestoneTaskSet(ctx, milestone);
  if (!loaded.ok) return { ok: false, reason: loaded.reason };
  const canShip = loaded.set.canShip;
  if (!canShip.ok) return { ok: false, reason: canShip.open != null ? shippedLockedReason(canShip.open) : canShip.reason };
  if (!shipSetUp()) return { ok: false, reason: SHIP_NOT_SET_UP };
  // Merge runs dispatched before the Workflow run module have no module row.
  const waiting = await ctx.db
    .query('milestones')
    .withIndex('by_mergeRunStatus', (q) => q.eq('mergeRunStatus', 'dispatching'))
    .take(WAITING_READ_LIMIT);
  if (anotherMergeWaiting(pull, waiting.filter((other) => other._id !== milestone._id))) {
    return { ok: false, reason: SHIP_ANOTHER_WAITING };
  }
  const repo = `${pull.owner}/${pull.repo}`;
  const now = Date.now();
  const started = await startWorkflowRun(ctx, {
    kind: 'merge',
    subject: milestone._id,
    concurrencyKey: mergeConcurrencyKey(repo),
    repo,
    workflow: MERGE_WORKFLOW,
    ref: 'main',
    inputs: {
      pr_number: String(pull.number),
      milestone_id: milestone._id,
      title: mergeSquashTitle(milestone.name, pull.number),
    },
    attempt: (current?.attempt ?? milestone.mergeRunAttempt ?? 0) + 1,
    at: now,
  });
  if (!started.ok) {
    return { ok: false, reason: started.activeRun.status === 'dispatched' ? SHIP_ANOTHER_WAITING : SHIP_ANOTHER_RUNNING };
  }
  const attempt = started.attempt;
  // The run lives on its Workflow run row. A failed run from before the
  // module leaves its old fields, which this new attempt replaces.
  const cleared = clearedLegacyMergeFields(milestone);
  if (cleared) await ctx.db.patch(milestone._id, cleared);
  await closeMergeAsks(ctx, milestone);
  return { ok: true, wrote: true, attempt };
}
