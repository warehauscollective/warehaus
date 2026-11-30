/**
 * Staff override of the Product Design Lead check (decision 0021). Any staff
 * member marks a visual milestone's check passed or failed by hand, with a
 * reason. Who and when go on the milestone (`designCheckOverride`) and on one
 * staff-only Activity row. The runner's own result stays in `designChecks`.
 *
 * - Pass at Ready to Ship: the check reads pass and Peter's approval Ask
 *   opens. A check still running records nothing when it reports.
 * - Pass in Building after a fail: the milestone goes back to Ready to Ship
 *   through the lifecycle module, then the check reads pass and the Ask
 *   opens. The iteration tasks the fail added are left as they are; the Ask
 *   says how many tasks are still open.
 * - Fail at Ready to Ship: as a runner's fail. One iteration task carries the
 *   reason, the next iteration starts and the milestone goes to Building.
 *
 * `overrideDecision` is pure. `runDesignCheckOverride` writes, and goes
 * through the store and the lifecycle module for the check and the status.
 */

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { eventType } from './agentRun';
import { addOverrideTask, setDesignCheck, type DesignCheckOverride, type DesignCheckValue } from './designCheckStore';
import { isVisualMilestone } from './designGate';
import { changeMilestoneStatus } from './milestoneLifecycle';
import { currentIteration } from './milestoneReview';
import { MILESTONE_ACTIVITY, writeMilestoneActivity } from './milestones';
import { loadMilestoneTaskSet, loadedTask } from './milestoneTaskSet';

export const DESIGN_CHECK_OVERRIDE_REASON_MAX = 500;
export const DESIGN_CHECK_OVERRIDE_STAFF_ONLY = 'Only Warehaus staff can override a design check';
export const DESIGN_CHECK_OVERRIDE_NEEDS_REASON = 'Say why you are overriding the design check';
export const DESIGN_CHECK_OVERRIDE_REASON_TOO_LONG = `Keep the reason to ${DESIGN_CHECK_OVERRIDE_REASON_MAX} characters`;
export const DESIGN_CHECK_OVERRIDE_NOT_VISUAL = 'This milestone has no design task, so it has no design check';
export const DESIGN_CHECK_OVERRIDE_ARCHIVED = 'This milestone is archived';
export const DESIGN_CHECK_OVERRIDE_WRONG_STATUS =
  'A design check can be overridden at Ready to Ship, or in Building after it failed';
export const DESIGN_CHECK_ALREADY_PASSED = 'This design check has already passed';
export const DESIGN_CHECK_ALREADY_FAILED = 'This design check has already failed';

export type OverrideResult = 'pass' | 'fail';

export type OverrideDecision =
  | {
      ok: true;
      /** `reopen` is a pass on a failed check: back to Ready to Ship first. */
      action: 'pass' | 'reopen' | 'fail';
      reason: string;
      was: DesignCheckValue;
    }
  | { ok: false; reason: string };

/** Whether this override may happen, and what it does. */
export function overrideDecision(input: {
  status: string;
  archivedAt?: number | null;
  designCheck?: string | null;
  visual: boolean;
  result: OverrideResult;
  reason: string;
}): OverrideDecision {
  const reason = input.reason.trim().replace(/\s+/g, ' ');
  if (!reason) return { ok: false, reason: DESIGN_CHECK_OVERRIDE_NEEDS_REASON };
  if (reason.length > DESIGN_CHECK_OVERRIDE_REASON_MAX) return { ok: false, reason: DESIGN_CHECK_OVERRIDE_REASON_TOO_LONG };
  if (input.archivedAt != null) return { ok: false, reason: DESIGN_CHECK_OVERRIDE_ARCHIVED };
  if (!input.visual) return { ok: false, reason: DESIGN_CHECK_OVERRIDE_NOT_VISUAL };
  const was: DesignCheckValue = input.designCheck === 'pass' || input.designCheck === 'fixes' ? input.designCheck : 'pending';
  if (input.status === 'Ready to Ship') {
    if (input.result === 'pass') {
      return was === 'pass' ? { ok: false, reason: DESIGN_CHECK_ALREADY_PASSED } : { ok: true, action: 'pass', reason, was };
    }
    return was === 'fixes' ? { ok: false, reason: DESIGN_CHECK_ALREADY_FAILED } : { ok: true, action: 'fail', reason, was };
  }
  if (input.status === 'Building' && was === 'fixes') {
    return input.result === 'pass'
      ? { ok: true, action: 'reopen', reason, was }
      : { ok: false, reason: DESIGN_CHECK_ALREADY_FAILED };
  }
  return { ok: false, reason: DESIGN_CHECK_OVERRIDE_WRONG_STATUS };
}

function when(at: number): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(at);
}

/** The Activity row: who, what, why and when. */
export function overrideActivityLine(input: { name: string; result: OverrideResult; reason: string; at: number }): string {
  const verb = input.result === 'pass' ? 'passed' : 'failed';
  return `${input.name} ${verb} the design check by hand · ${input.reason} · ${when(input.at)} ET`;
}

/** The feed line beside the check's runs. */
export function overrideFeedLine(input: { name: string; result: OverrideResult }): string {
  return `Design check marked as ${input.result} by ${input.name}`;
}

const TASK_TITLE_MAX = 80;

/** The iteration task a check failed by hand adds. */
export function overrideTaskDraft(input: {
  name: string;
  reason: string;
  checkedIteration: number;
  nextIteration: number;
}): { name: string; description: string } {
  const text = input.reason.length > TASK_TITLE_MAX ? `${input.reason.slice(0, TASK_TITLE_MAX - 3)}…` : input.reason;
  return {
    name: `Iteration ${input.nextIteration}: ${text}`,
    description: [
      `${input.name} failed the Product Design Lead check on iteration ${input.checkedIteration} by hand.`,
      '',
      `Reason: ${input.reason}`,
    ].join('\n'),
  };
}

export type OverrideOutcome =
  | {
      ok: true;
      result: OverrideResult;
      designCheck: DesignCheckValue;
      milestoneStatus: string;
      iteration: number;
      taskId: Id<'tasks'> | null;
      overriddenAt: number;
    }
  | { ok: false; reason: string };

/**
 * Runs an override. A refusal writes nothing: every check that can refuse
 * comes before the first write, and the caller throws on `ok: false`.
 */
export async function runDesignCheckOverride(
  ctx: MutationCtx,
  input: {
    milestone: Doc<'milestones'>;
    result: OverrideResult;
    reason: string;
    contactId: Id<'contacts'>;
    name: string;
    email: string;
    at: number;
  },
): Promise<OverrideOutcome> {
  const { milestone, at } = input;
  const loaded = await loadMilestoneTaskSet(ctx, milestone);
  if (!loaded.ok) return { ok: false, reason: loaded.reason };
  const decided = overrideDecision({
    status: milestone.status,
    archivedAt: milestone.archivedAt,
    designCheck: milestone.designCheck,
    visual: isVisualMilestone(loaded.docs.map(loadedTask)),
    result: input.result,
    reason: input.reason,
  });
  if (!decided.ok) return decided;
  const override: DesignCheckOverride = {
    result: input.result,
    reason: decided.reason,
    contactId: input.contactId,
    name: input.name,
    at,
    was: decided.was,
  };
  const ask = { addedBy: input.email, at };
  const status = { actorName: input.name, noteAuthor: input.email, at };
  let taskId: Id<'tasks'> | null = null;

  if (decided.action === 'reopen') {
    // Back to Ready to Ship first. That entry starts a new check; the pass below answers it.
    const moved = await changeMilestoneStatus(ctx, milestone, { ...status, cause: 'set', to: 'Ready to Ship', actor: 'human' });
    if (!moved.ok) return { ok: false, reason: moved.reason };
  }
  if (decided.action === 'fail') {
    const added = await addOverrideTask(ctx, {
      milestone,
      draft: (nextIteration) =>
        overrideTaskDraft({
          name: input.name,
          reason: decided.reason,
          checkedIteration: currentIteration(milestone.iteration),
          nextIteration,
        }),
      at,
    });
    if (!added.ok) return { ok: false, reason: added.reason };
    taskId = added.taskId;
  }

  const current = (await ctx.db.get(milestone._id)) ?? milestone;
  await setDesignCheck(ctx, current, input.result === 'pass' ? 'pass' : 'fixes', ask, override);

  if (decided.action === 'fail') {
    const failed = (await ctx.db.get(milestone._id)) ?? current;
    const moved = await changeMilestoneStatus(ctx, failed, { ...status, cause: 'design_check_fail' });
    // The caller throws on a refusal, so the writes above do not stay.
    if (!moved.ok) return { ok: false, reason: moved.reason };
  }

  await writeMilestoneActivity(
    ctx as unknown as Parameters<typeof writeMilestoneActivity>[0],
    milestone,
    MILESTONE_ACTIVITY.designCheckOverridden,
    at,
    overrideActivityLine({ name: input.name, result: input.result, reason: decided.reason, at }),
  );
  await ctx.db.insert('agentEvents', {
    orgId: milestone.orgId,
    milestoneId: milestone._id,
    type: eventType('note'),
    summary: overrideFeedLine({ name: input.name, result: input.result }),
    at,
  });

  const after = (await ctx.db.get(milestone._id)) ?? current;
  return {
    ok: true,
    result: input.result,
    designCheck: after.designCheck ?? 'pending',
    milestoneStatus: after.status,
    iteration: currentIteration(after.iteration),
    taskId,
    overriddenAt: at,
  };
}
