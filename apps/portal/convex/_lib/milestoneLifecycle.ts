/**
 * Status change (see GLOSSARY.md, ADR-0001 amendment 2026-11-24). The one
 * writer of a milestone's Status. It decides the move, checks the Shipped
 * gate itself from the milestone task set, writes the status and one
 * activity row, and runs what each status asks for on the way in and out.
 * No caller tells it the tasks are ready.
 *
 * Causes:
 * - `set`: a person, the staff API or AI names a status. Shipped needs the
 *   task set's `canShip`, and is refused with "Only Peter can ship" while the
 *   milestone has an open pull request: Peter's Ship starts the merge and the
 *   merge writes Shipped (ADR-0009 decision 8).
 * - `advance`: the play button. One step, never Shipped.
 * - `complete`: Mark complete, after its leftover writes, and an undo back to
 *   Shipped. Needs no open task; an empty milestone may complete. Refused on
 *   an open pull request, as `set` is.
 * - `merge`: a merged pull request. Ships only when `canShip`.
 * - `request_changes`: a review asking for changes. Ready to Ship to Building.
 * - `design_check_fail`: the Product Design Lead check failed (decision 0021).
 *   Ready to Ship to Building, after its findings became iteration tasks.
 * - `tasks_done`: the Milestone reconciler (ADR-0013). Building to Ready to
 *   Ship, only when the task set is all done. From any other status it moves
 *   nothing: a Ready to Ship milestone that gains an open task stays there.
 *
 * Locks (ADR-0009 decision 13 and amendment A4):
 * - A milestone with a merge time cannot leave Shipped.
 * - While a merge run is active only `merge` changes the status.
 *
 * Effects:
 * - Entering Shipped: clear the merge run. With a merge time, queue the
 *   branch cleanup for each runner that ran the milestone.
 * - Entering Ready to Ship from an earlier status: store the local preview
 *   link if missing, close the old approval Ask, write a new approval Ask
 *   waiting on Peter, add a feed line, and start the Vercel branch preview
 *   once per iteration. A visual milestone (one with a design task) gets a
 *   new design check instead of the Ask, which opens when the check passes
 *   (`designCheckStore`, decision 0021). Coming back from Shipped is a
 *   reopen: none of it.
 * - Leaving Ready to Ship: close the open approval Ask.
 * - Entering Shipped: the preview ends (ADR-0009 decision 6). The link and the
 *   backend fields leave the milestone. Shared dev also deletes the Vercel
 *   build; production makes no Vercel call and leaves that to the workflow's
 *   `cleanup` job when the pull request closes.
 * - Entering Planning: queue planning. Leaving it: drop a queued plan.
 * - Entering any status but Building and Ready to Ship: a Starting or Live
 *   automatic local preview goes to Stopped with the reason, so its runner
 *   drops it. The default-link write on entering Ready to Ship stays for
 *   older runners.
 */

import { internal } from '../_generated/api';
import { syncDesignAsk } from './designGateStore';
import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { queuePlanning } from '../planningQueue';
import { closeAsksOnMilestone } from './askStore';
import { queueBranchCleanup } from './branchCleanupStore';
import { enterDesignCheck } from './designCheckStore';
import { refreshBuildJob } from './milestoneReconciler';
import { syncDesignCheckJob, syncPlanningJob } from './runQueue';
import { LOCAL_PREVIEW_DEFAULT, eventType } from './agentRun';
import { parsePullRequestRef } from './githubPull';
import { detailActivitySummary } from './milestoneDetails';
import { currentIteration } from './milestoneReview';
import { writeMilestoneActivity } from './milestones';
import { startPreviewRun } from './previewRun';
import { mergeInHand } from './shipMergeStore';
import { assertReviewConvexUrl, previewCleanupAtShipped } from './reviewPreview';
import { SHIPPED_NEEDS_DONE, STATUS_ACTIVITY, transitionMilestone, type MilestoneStatus, type TransitionFailure } from './milestoneStatus';
import { loadMilestoneTaskSet } from './milestoneTaskSet';
import { localPreviewStopPatch, localPreviewStopReason } from './localPreview';
import { SHIP_MERGED_LOCKED, SHIP_ONLY_PETER, SHIP_RUNNING, hasOpenPull } from './shipMerge';

export type StatusChangeCause = 'set' | 'advance' | 'complete' | 'merge' | 'request_changes' | 'design_check_fail' | 'tasks_done';

export type StatusChangeInput = {
  cause: StatusChangeCause;
  /** Required for `set`. Optional check for `advance`. */
  to?: string | null;
  /** The status the caller last saw. */
  expected?: string | null;
  /** AI is locked out of an approved milestone and never sets Shipped. */
  actor?: 'human' | 'ai';
  /** Name on the activity row and the notes, such as "Peter", "Staff API", "Runner studio-mini", "GitHub". */
  actorName: string;
  /** Who a note is from, when it differs from the name, such as `runner:studio-mini`. */
  noteAuthor?: string;
  at: number;
  /** The feed line on entering Ready to Ship. Default: "Moved to Ready to Ship by {actorName}". */
  readyLine?: string;
  /** The pull request for Peter's note, when the caller knows a newer one than the milestone. */
  prUrl?: string | null;
  /** A feed line only this cause knows, such as the merged pull request. */
  event?: { type: string; summary: string; key?: string };
};

export type StatusChange =
  | { ok: true; from: MilestoneStatus; status: MilestoneStatus; wrote: boolean }
  | { ok: false; reason: string; code: TransitionFailure; open?: number };

const TRANSITION_CAUSE = {
  set: 'set',
  advance: 'advance',
  complete: 'set',
  merge: 'merge',
  request_changes: 'request_changes',
  design_check_fail: 'request_changes',
  tasks_done: 'set',
} as const;

/** `tasks_done` refused: a task in the set is still open. */
export const TASKS_NOT_DONE = 'Every task that is not Parked has to be done first.';

/** The Shipped gate for this cause, from the task set. Null when it passes. */
async function shippedGate(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  cause: StatusChangeCause,
): Promise<{ reason: string; open?: number } | null> {
  const loaded = await loadMilestoneTaskSet(ctx, milestone);
  if (!loaded.ok) return { reason: loaded.reason };
  if (cause === 'complete') {
    const open = loaded.set.open.length;
    return open === 0 ? null : { reason: SHIPPED_NEEDS_DONE, open };
  }
  const ship = loaded.set.canShip;
  return ship.ok ? null : { reason: ship.reason, open: ship.open };
}

async function closeApprovalNotes(ctx: MutationCtx, milestone: Doc<'milestones'>) {
  await closeAsksOnMilestone(ctx, milestone._id, (ask) => ask.reason === 'approval');
}

/**
 * Start the Vercel branch preview for this iteration (ADR-0009 decision 2).
 * Every path into Ready to Ship comes through here, so the runner's
 * ready-for-review label is no longer the only start. Once per iteration: a
 * second entry in the same iteration starts nothing, and Retry covers a failed
 * build. Nothing is written or scheduled when the milestone has no pull
 * request in this repository, or while the dispatch token is not set. The
 * run starts through the Workflow run module (`startPreviewRun`).
 */
async function startReviewPreview(ctx: MutationCtx, milestone: Doc<'milestones'>, input: StatusChangeInput) {
  const iteration = currentIteration(milestone.iteration);
  if (milestone.previewDispatchIteration === iteration) return;
  const prNumber =
    parsePullRequestRef(input.prUrl ?? milestone.prUrl ?? '')?.number ?? milestone.previewPrNumber ?? null;
  if (!prNumber) return;
  if (!process.env.REVIEW_PREVIEW_GITHUB_TOKEN?.trim()) return;
  // Through the Workflow run module (ADR-0014). While this milestone's last
  // preview run is still active nothing starts, and the iteration stays open.
  const started = await startPreviewRun(ctx, { milestoneId: milestone._id, prNumber, at: input.at });
  if (!started.ok) return;
  await ctx.db.patch(milestone._id, { previewDispatchIteration: iteration });
}

async function enterReadyToShip(ctx: MutationCtx, milestone: Doc<'milestones'>, input: StatusChangeInput) {
  const localPreviewUrl = milestone.localPreviewUrl ?? LOCAL_PREVIEW_DEFAULT;
  if (!milestone.localPreviewUrl) await ctx.db.patch(milestone._id, { localPreviewUrl });
  await closeApprovalNotes(ctx, milestone);
  // A visual milestone waits for its design check: the approval Ask opens on a pass (decision 0021).
  const check = await enterDesignCheck(
    ctx,
    { ...milestone, localPreviewUrl },
    { addedBy: input.noteAuthor ?? input.actorName, at: input.at, prUrl: input.prUrl },
  );
  // The runner job for the check (ADR-0015). Read back: enterDesignCheck set it pending.
  const pending = (await ctx.db.get(milestone._id)) ?? milestone;
  await syncDesignCheckJob(ctx, pending, { visual: check.visual, at: input.at });
  await ctx.db.insert('agentEvents', {
    orgId: milestone.orgId,
    milestoneId: milestone._id,
    type: eventType('ready'),
    summary: input.readyLine ?? `Moved to Ready to Ship by ${input.actorName}`,
    at: input.at + 1,
  });
  await startReviewPreview(ctx, milestone, input);
}

/**
 * The preview lives until Shipped, not until approval (ADR-0009 decision 6).
 * A milestone with nothing to drop is not written. Only shared dev holds
 * VERCEL_TOKEN, so only there is the delete scheduled; `deleteReviewPreview`
 * refuses to run anywhere else.
 */
async function endPreviewAtShipped(ctx: MutationCtx, milestone: Doc<'milestones'>) {
  const sharedDev = assertReviewConvexUrl(process.env.CONVEX_CLOUD_URL).ok;
  const cleanup = previewCleanupAtShipped(milestone, { sharedDev });
  if (cleanup.patch) await ctx.db.patch(milestone._id, cleanup.patch as Partial<Doc<'milestones'>>);
  if (cleanup.deploymentId) {
    await ctx.scheduler.runAfter(0, internal.milestones.deleteReviewPreview, {
      milestoneId: milestone._id,
      deploymentId: cleanup.deploymentId,
      sha: milestone.previewCommit ?? '',
      scheduledAttempt: 0,
    });
  }
}

/**
 * Change a milestone's Status. `wrote: false` means nothing changed and
 * nothing was written. A refusal writes nothing.
 */
export async function changeMilestoneStatus(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  input: StatusChangeInput,
): Promise<StatusChange> {
  // All tasks done only moves forward, and only out of Building.
  if (input.cause === 'tasks_done' && milestone.status !== 'Building') {
    return { ok: true, from: milestone.status, status: milestone.status, wrote: false };
  }
  // The gate is checked below, from the task set. Here only the move itself is decided.
  const moved = transitionMilestone({
    from: milestone.status,
    cause: TRANSITION_CAUSE[input.cause],
    to:
      input.cause === 'complete'
        ? 'Shipped'
        : input.cause === 'design_check_fail'
          ? 'Building'
          : input.cause === 'tasks_done'
            ? 'Ready to Ship'
            : input.to,
    expected: input.expected,
    actor: input.actor,
    approval: milestone.approval,
    tasksReady: true,
  });
  // Shipped on an open pull request is the merge, whatever else is wrong with the move.
  const plainShip =
    (input.cause === 'set' && input.to === 'Shipped') || input.cause === 'complete';
  if (plainShip && milestone.status !== 'Shipped' && hasOpenPull(milestone)) {
    if (!moved.ok && moved.code !== 'shipped') return moved;
    return { ok: false, code: 'shipped', reason: SHIP_ONLY_PETER };
  }
  if (!moved.ok) return moved;
  if (!moved.wrote) return moved;
  if (input.cause !== 'merge' && (await mergeInHand(ctx, milestone))) {
    return { ok: false, code: 'locked', reason: SHIP_RUNNING };
  }
  if (moved.from === 'Shipped' && milestone.mergedAt != null) {
    return { ok: false, code: 'locked', reason: SHIP_MERGED_LOCKED };
  }
  if (moved.status === 'Shipped') {
    const refused = await shippedGate(ctx, milestone, input.cause);
    if (refused) return { ok: false, code: 'shipped', ...refused };
  }
  if (input.cause === 'tasks_done') {
    const loaded = await loadMilestoneTaskSet(ctx, milestone);
    if (!loaded.ok) return { ok: false, code: 'not_ready', reason: loaded.reason };
    if (!loaded.set.allDone) return { ok: false, code: 'not_ready', reason: TASKS_NOT_DONE, open: loaded.set.open.length };
  }

  const from = moved.from;
  const to = moved.status;
  await ctx.db.patch(milestone._id, {
    status: to,
    statusChangedAt: input.at,
    // The merge is over once the milestone is Shipped.
    ...(to === 'Shipped' && milestone.mergeRunStatus != null ? { mergeRunStatus: undefined, mergeRunStartedAt: undefined } : {}),
  });
  await writeMilestoneActivity(
    ctx as unknown as Parameters<typeof writeMilestoneActivity>[0],
    milestone,
    STATUS_ACTIVITY,
    input.at,
    detailActivitySummary({ actor: input.actorName, from, to, at: input.at }),
  );

  const current = (await ctx.db.get(milestone._id)) ?? { ...milestone, status: to };
  if (from === 'Ready to Ship') await closeApprovalNotes(ctx, current);
  // Approve designs is only asked while Building: open it on the way in, close it on the way out.
  if (from === 'Building' || to === 'Building') {
    await syncDesignAsk(ctx, current, { addedBy: input.noteAuthor ?? input.actorName, at: input.at });
  }
  // The automatic local preview runs only at Building and Ready to Ship. Leaving them stops it.
  const previewStop = localPreviewStopReason(to);
  const stopPatch = previewStop ? localPreviewStopPatch(current, previewStop) : null;
  if (stopPatch) await ctx.db.patch(current._id, stopPatch);
  if (to === 'Ready to Ship' && from !== 'Shipped') await enterReadyToShip(ctx, current, input);
  if (to === 'Shipped') await endPreviewAtShipped(ctx, current);
  // Merged and Shipped: the runners that worked it remove their copies of the branch.
  if (to === 'Shipped') await queueBranchCleanup(ctx, current, input.at);
  if (to === 'Planning') await queuePlanning(ctx, current);
  else if (current.planning === 'queued') {
    await ctx.db.patch(current._id, { planning: undefined, planningReplace: undefined });
  }
  // Runner jobs follow the status (ADR-0015): planning leaves with Planning, the design check with Ready to Ship,
  // and the build job comes and goes with Building.
  if (from === 'Planning' && to !== 'Planning') await syncPlanningJob(ctx, { ...current, status: to }, input.at);
  if (from === 'Ready to Ship' && to !== 'Ready to Ship') {
    await syncDesignCheckJob(ctx, { ...current, status: to }, { visual: false, at: input.at });
  }
  if (from === 'Building' || to === 'Building') await refreshBuildJob(ctx, current._id, input.at);
  if (input.event) {
    await ctx.db.insert('agentEvents', {
      orgId: milestone.orgId,
      milestoneId: milestone._id,
      type: eventType(input.event.type),
      summary: input.event.summary,
      ...(input.event.key ? { key: input.event.key } : {}),
      at: input.at,
    });
  }
  return moved;
}
