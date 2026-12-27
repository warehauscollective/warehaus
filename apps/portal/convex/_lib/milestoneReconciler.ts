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
 *   Building, so an open one closes. A Ready to Ship milestone that gains an
 *   open task stays Ready to Ship; staff see Back to Building on the tile.
 * - Building: one bounded read of the task set. Over the cap it leaves the
 *   too-many-tasks note, once, and moves nothing. Otherwise the note closes,
 *   the Approve designs Ask follows the set, and an all-done set moves to
 *   Ready to Ship through the Status change gate (cause `tasks_done`), with a
 *   feed line that credits the writer.
 */

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { closeAsk, openAsk, openAsksOnMilestone } from './askStore';
import { syncDesignAsk } from './designGateStore';
import { changeMilestoneStatus } from './milestoneLifecycle';
import type { MilestoneStatus } from './milestoneStatus';
import { loadMilestoneTaskSet } from './milestoneTaskSet';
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
    // The design Ask is only due while Building: an empty row list closes it without reading the set.
    await syncDesignAsk(ctx, milestone, { addedBy, at: writer.at, rows: [] });
    return milestone.status;
  }
  const loaded = await loadMilestoneTaskSet(ctx, milestone);
  if (!loaded.ok) {
    // Too many tasks to check. It stays in Building and says so, once.
    await tooManyTasksNote(ctx, milestone, { open: true, addedBy, at: writer.at });
    return milestone.status;
  }
  await tooManyTasksNote(ctx, milestone, { open: false });
  // The last design task done on a visual milestone asks Peter to approve the designs.
  await syncDesignAsk(ctx, milestone, { addedBy, at: writer.at, rows: loaded.set.tasks });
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
