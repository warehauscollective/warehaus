/**
 * Milestone reconciler (see GLOSSARY.md, ADR-0013). A milestone whose tasks
 * are all done reaches Ready to Ship, whoever finished the last task.
 *
 * The Task change module calls it once per affected milestone at the end of a
 * change: the task's milestone and the milestone its parent task is linked to.
 * The cron sweep is the backstop and calls it the same way.
 *
 * For one milestone:
 * - nothing while a merge run is active.
 * - not Building: nothing moves. The Approve designs Ask is only asked while
 *   Building, so an open one closes. A Ready to Ship milestone whose library
 *   change is not published keeps its publish Ask. A Ready to Ship milestone that gains an
 *   open task stays Ready to Ship; staff see Back to Building on the tile.
 * - Building: one bounded read of the task set. Over the cap it leaves the
 *   too-many-tasks note, once, and moves nothing. Otherwise the note closes,
 *   the Approve designs Ask follows the set, and an all-done set moves to
 *   Ready to Ship through the Status change gate (cause `tasks_done`), with a
 *   feed line that credits the writer.
 * - the runner job queue (ADR-0015): a Building milestone with claimable work
 *   keeps exactly one queued or running build job, and any other milestone
 *   has no queued one (`syncBuildJob`).
 */

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { closeAsk, openAsk, openAsksOnMilestone } from './askStore';
import { syncDesignAsk } from './designGateStore';
import { changeMilestoneStatus } from './milestoneLifecycle';
import type { MilestoneStatus } from './milestoneStatus';
import { loadMilestoneTaskSet } from './milestoneTaskSet';
import { syncBuildJob } from './runQueue';
import { mergeRunActive } from './shipMerge';
import type { TaskChangeCause } from './taskChange';

export const TOO_MANY_TASKS_NOTE = 'This milestone has too many tasks to check. Close or split some.';

/** Who wrote the change the milestone is reconciled after. */
export type ReconcileWriter = {
  cause: TaskChangeCause;
  /** Contact id, token name, `runner:<id>`, `github-webhook`, or `notion`. */
  actorId?: string;
  at: number;
};

/** The feed line on reaching Ready to Ship. */
export function readyLine(credit: string): string {
  return `All tasks done · Ready to Ship (${credit})`;
}

/**
 * The name the feed line credits: a person by name (or the token, or GitHub),
 * `Runner <id>`, Notion, or Sweep.
 */
export async function writerCredit(ctx: MutationCtx, writer: ReconcileWriter): Promise<string> {
  const actorId = writer.actorId?.trim() ?? '';
  switch (writer.cause) {
    case 'runner':
      return actorId.startsWith('runner:') ? `Runner ${actorId.slice('runner:'.length)}` : 'Runner';
    case 'sweep':
      return 'Sweep';
    case 'notion_pull':
      return 'Notion';
    case 'closeout':
      return 'Closeout';
    case 'person': {
      if (!actorId) return 'Staff';
      if (actorId === 'github-webhook') return 'GitHub';
      const contactId = ctx.db.normalizeId('contacts', actorId);
      if (contactId) {
        const contact = await ctx.db.get(contactId);
        const name = contact?.name.trim();
        if (name) return name;
        return 'Staff';
      }
      return actorId;
    }
  }
}

/**
 * The note left when the task set is over the cap. Open: one note, never a
 * second. Closed: the note goes once the set can be read again.
 */
async function tooManyTasksNote(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  input: { open: true; addedBy: string; at: number } | { open: false },
) {
  const notes = await openAsksOnMilestone(ctx, milestone._id);
  const existing = notes.filter((note) => note.reason === 'blocked' && note.body === TOO_MANY_TASKS_NOTE);
  if (!input.open) {
    for (const note of existing) await closeAsk(ctx, note);
    return;
  }
  if (existing.length > 0) return;
  await openAsk(ctx, milestone, { reason: 'blocked', body: TOO_MANY_TASKS_NOTE, addedBy: input.addedBy, at: input.at });
}

/**
 * Reconcile one milestone after a task change. Returns its status after, or
 * null when it does not exist. Closeout decides its milestone's status itself
 * (Mark complete), so a closeout change keeps the Asks in step and moves nothing.
 */
export async function reconcileMilestone(
  ctx: MutationCtx,
  milestoneId: Id<'milestones'>,
  writer: ReconcileWriter,
): Promise<MilestoneStatus | null> {
  const milestone = await ctx.db.get(milestoneId);
  if (!milestone) return null;
  if (mergeRunActive(milestone.mergeRunStatus)) return milestone.status;
  const addedBy = writer.actorId ?? writer.cause;
  if (milestone.status !== 'Building') {
    // Off Building only the publish Ask can be due, and it needs no row: an empty list closes any other without reading the set.
    await syncDesignAsk(ctx, milestone, { addedBy, at: writer.at, rows: [] });
    await syncBuildJob(ctx, milestone, null, writer.at);
    return milestone.status;
  }
  const loaded = await loadMilestoneTaskSet(ctx, milestone);
  if (!loaded.ok) {
    // Too many tasks to check. It stays in Building and says so, once.
    await tooManyTasksNote(ctx, milestone, { open: true, addedBy, at: writer.at });
    await syncBuildJob(ctx, milestone, null, writer.at);
    return milestone.status;
  }
  await tooManyTasksNote(ctx, milestone, { open: false });
  // The last design task done on a visual milestone asks Peter to approve the designs.
  await syncDesignAsk(ctx, milestone, { addedBy, at: writer.at, rows: loaded.set.tasks });
  // Claimable work keeps one build job queued or running; an all-done set has none, so it drops here.
  await syncBuildJob(ctx, milestone, loaded.set.tasks, writer.at);
  if (!loaded.set.allDone || writer.cause === 'closeout') return milestone.status;
  const credit = await writerCredit(ctx, writer);
  const moved = await changeMilestoneStatus(ctx, milestone, {
    cause: 'tasks_done',
    actorName: credit,
    noteAuthor: addedBy,
    at: writer.at,
    readyLine: readyLine(credit),
    prUrl: milestone.prUrl ?? null,
  });
  return moved.ok && moved.wrote ? moved.status : milestone.status;
}

/**
 * The milestones a change to `task` can finish: its own, and the one its
 * parent task is linked to. Each once.
 */
export async function affectedMilestones(ctx: MutationCtx, task: Doc<'tasks'>): Promise<Id<'milestones'>[]> {
  const ids = new Set<Id<'milestones'>>();
  if (task.milestoneId) ids.add(task.milestoneId);
  if (task.parentTaskId) {
    const parent = await ctx.db.get(task.parentTaskId);
    if (parent?.milestoneId && parent.orgId === task.orgId) ids.add(parent.milestoneId);
  }
  return [...ids];
}

/**
 * The build job of one milestone, outside a task change: a run ended, the
 * designs were approved, the milestone was archived or restored, or it
 * entered or left Building. Reads the task set only while Building.
 */
export async function refreshBuildJob(ctx: MutationCtx, milestoneId: Id<'milestones'>, at: number): Promise<void> {
  const milestone = await ctx.db.get(milestoneId);
  if (!milestone) return;
  if (milestone.status !== 'Building' || milestone.archivedAt != null) {
    await syncBuildJob(ctx, milestone, null, at);
    return;
  }
  const loaded = await loadMilestoneTaskSet(ctx, milestone);
  await syncBuildJob(ctx, milestone, loaded.ok ? loaded.set.tasks : null, at);
}

/** Back to Building refused: the milestone is not Ready to Ship. */
export const BACK_TO_BUILDING_NOT_READY = 'Back to Building needs a Ready to Ship milestone.';
/** Back to Building refused: nothing is open, so the milestone belongs in Ready to Ship. */
export const BACK_TO_BUILDING_NONE_OPEN = 'Every task is done. Nothing to build.';

/**
 * Staff's Back to Building on the Ready to Ship tile (ADR-0013). The
 * reconciler only moves forward, so a Ready to Ship milestone that gains an
 * open task waits for staff. This moves it back to Building through the
 * Status change gate (cause `request_changes`), which closes the approval
 * Ask. No review is recorded and no Ask opens on Peter. Refused when the
 * milestone is not Ready to Ship or has no open task.
 */
export async function backToBuilding(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  input: { actorName: string; at: number },
): Promise<{ ok: true; from: MilestoneStatus; status: MilestoneStatus; wrote: boolean } | { ok: false; reason: string }> {
  if (milestone.status !== 'Ready to Ship') return { ok: false, reason: BACK_TO_BUILDING_NOT_READY };
  const loaded = await loadMilestoneTaskSet(ctx, milestone);
  if (!loaded.ok) return { ok: false, reason: loaded.reason };
  if (loaded.set.open.length === 0) return { ok: false, reason: BACK_TO_BUILDING_NONE_OPEN };
  const moved = await changeMilestoneStatus(ctx, milestone, {
    cause: 'request_changes',
    to: 'Building',
    expected: 'Ready to Ship',
    actorName: input.actorName,
    at: input.at,
  });
  if (!moved.ok) return { ok: false, reason: moved.reason };
  return moved;
}

/** The syncMeta row that holds the sweep's cursor over Building milestones. */
export const RECONCILE_SWEEP_KEY = 'milestone-reconcile-sweep';
/** Building milestones the sweep reconciles per cron tick. */
export const RECONCILE_SWEEP_BATCH = 25;

/**
 * The backstop sweep (ADR-0013), run on the 10-minute stuck-runs cron. It
 * reconciles the next 25 Building milestones in `by_status` order, credited
 * to Sweep, and keeps its place in a syncMeta cursor. At the end of the index
 * the cursor resets, so the next tick starts over. Indexed reads only, and no
 * write when no milestone moves and the cursor stays where it was.
 */
export async function sweepBuildingMilestones(
  ctx: MutationCtx,
  at: number,
): Promise<{ checked: number; moved: number }> {
  const meta = await ctx.db
    .query('syncMeta')
    .withIndex('by_key', (q) => q.eq('key', RECONCILE_SWEEP_KEY))
    .unique();
  const cursor = meta?.details ?? null;
  const building = () => ctx.db.query('milestones').withIndex('by_status', (q) => q.eq('status', 'Building'));
  let page;
  try {
    page = await building().paginate({ numItems: RECONCILE_SWEEP_BATCH, cursor });
  } catch {
    // A cursor Convex no longer accepts: start over rather than stall the backstop.
    page = await building().paginate({ numItems: RECONCILE_SWEEP_BATCH, cursor: null });
  }
  let moved = 0;
  for (const milestone of page.page) {
    const status = await reconcileMilestone(ctx, milestone._id, { cause: 'sweep', at });
    if (status !== null && status !== 'Building') moved += 1;
  }
  const next = page.isDone ? null : page.continueCursor;
  if (next !== cursor) {
    if (meta) await ctx.db.patch(meta._id, { details: next ?? undefined });
    else await ctx.db.insert('syncMeta', { key: RECONCILE_SWEEP_KEY, details: next ?? undefined });
  }
  return { checked: page.page.length, moved };
}
