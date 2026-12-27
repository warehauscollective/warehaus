/**
 * Task change (see GLOSSARY.md, ADR-0003, ADR-0013). The one way a task's
 * fields are edited by staff, the staff API, a merged pull request, the
 * runner, a sweep, a Notion pull, or closeout.
 *
 * Every change carries a task change cause (`person`, `runner`, `sweep`,
 * `notion_pull`, `closeout`). The cause, not the caller, decides the effects
 * (`taskChangeEffects`): Notion write-back (never for `notion_pull`), whether
 * the runner's claim is released, and whether the task's blocked Asks close.
 *
 * `applyTaskChanges(ctx, task, changes, options)`:
 * - checks every change first: archived, stale, portal-owned rules, field
 *   rules, a dead or conflicting earlier write. A refusal writes nothing.
 * - then saves the row once: every changed field, its stamp, and for a stage
 *   move the pending stage.
 * - a status change that releases the runner (see `taskChangeEffects`) puts the
 *   cleared claim and blocked reason in the same write; one that takes the task
 *   out of Blocked, or to Done, closes the blocked Asks on the task, as Retry
 *   does. Any other move keeps the claim, so a task a run still holds is not
 *   handed out twice.
 * - then, when the task has a Notion page, the cause writes back and the write
 *   policy allows write-back, queues one outbox row per write kind.
 *
 * `applyTaskChangeBatch(ctx, items, options)` is the same for several tasks
 * under one cause, so a Cursor build that finishes many tasks is one change:
 * every task is checked before any is written, and a refusal writes nothing.
 *
 * A `run` change carries the runner's bookkeeping (claim, blocked reason and
 * cause, last commit, the spent Rerun answer). It is Portal-only, never
 * stamped or written back, and what it names overrides what the status move's
 * effects would leave, so a claim and the status that goes with it are one write.
 *
 * `applyPulledTaskChange(ctx, task, patch, at)` writes a Notion pull's merged
 * row (the pull owns the merge and its stamps) and applies what the status move
 * does under cause `notion_pull`.
 *
 * At the end of a change that moved a task's status or stage, the Milestone
 * reconciler runs once for each affected milestone (the task's own and the one
 * its parent task is linked to): it keeps the Approve designs Ask in step and
 * moves a Building milestone whose tasks are all done to Ready to Ship
 * (`milestoneReconciler`, ADR-0013).
 *
 * It never returns `ok: false` after a write. Anything unexpected after the
 * first write throws, so Convex undoes the whole change.
 */

import {
  NEXT_ACTION_MAX,
  isTaskStage,
  notionStage,
  stageMoved,
  type StageMoveResult,
  notionOnlyStageReason,
  planTaskDescriptionWrite,
  planTaskLiveFieldsWrite,
  planTaskResourceWrite,
  planTaskStageWrite,
  taskStatusIdempotencyKey,
  unstagedMoveAllowed,
  validatePropertyPatch,
  validateTaskStatusUpdate,
  type OutboxKind,
  type TaskFieldStamps,
  type TaskStampedField,
  type WriteProperties,
} from '@warehaus/portal-sync';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { findOutboxRow, insertOutboxRow } from '../sync/outbox';
import { writebackAllowed } from '../sync/notion';
import { closeAsksOnMilestone } from './askStore';
import { affectedMilestones, reconcileMilestone } from './milestoneReconciler';
import { isBlockedTask, isPortalOwnedTask } from './milestoneTasks';
import { isTaskDone } from './milestoneTaskSet';

export type TaskChange =
  | { field: 'status'; status: string }
  | {
      field: 'stage';
      stage: string;
      pullRequestLink?: string;
      /** Set only after GitHub confirmed the pull request is merged. */
      verifiedMerge?: boolean;
      /** The merge webhook: Shipped from a merged pull request. */
      allowReviewStage?: boolean;
    }
  | { field: 'date'; date: string | null }
  | { field: 'estimate'; estimate: string | null }
  | { field: 'priority'; priority: string | null }
  | { field: 'source'; source: string | null }
  | { field: 'publishToWarehaus'; publishToWarehaus: boolean }
  | { field: 'nextAction'; nextAction: string | null }
  | { field: 'description'; description: string }
  | { field: 'resources'; resourceNotionIds: string[] }
  | { field: 'assignee'; assigneeContactId: Id<'contacts'> | null }
  | ({ field: 'run' } & TaskRunFields);

/**
 * The runner's bookkeeping on a task. A field left out is left to the status
 * move's effects; a field given is written as given (null clears it).
 */
export type TaskRunFields = {
  /** The runner holding the task. Null hands it back. */
  claimedBy?: string | null;
  /** When the claim was taken. Defaults to the change time when `claimedBy` is set. */
  claimedAt?: number | null;
  blockedReason?: string | null;
  blockedCause?: BlockedCause | null;
  /** The commit the run pushed. */
  lastCommitSha?: string;
  /** The Rerun answer is spent. */
  clearRerunAnswer?: boolean;
};

type BlockedCause = NonNullable<Doc<'tasks'>['blockedCause']>;

export type TaskChangeField = TaskChange['field'];

/** Who made the change. Closeout may change archived and portal-owned tasks' status. */
export type TaskChangeActor = 'staff' | 'api' | 'webhook' | 'closeout' | 'runner';

/**
 * Why the task changed (ADR-0013). `person`: staff, the staff API, MCP, or a
 * merged pull request. `runner`: a runner's task report. `sweep`: a cron sweep,
 * such as a stuck run. `notion_pull`: a Notion edit pulled in. `closeout`: a
 * milestone closing out its tasks.
 */
export type TaskChangeCause = 'person' | 'runner' | 'sweep' | 'notion_pull' | 'closeout';

export const TASK_CHANGE_CAUSES: readonly TaskChangeCause[] = ['person', 'runner', 'sweep', 'notion_pull', 'closeout'];

export type TaskChangeEffects = {
  /** Queue the change for Notion, when the task has a page and the write policy allows it. */
  writeBack: boolean;
  /** Clear the runner's claim and the blocked reason and cause. */
  releaseClaim: boolean;
  /** Close the blocked Asks on this task. */
  closeBlockedAsks: boolean;
};

type StatusState = { status: string; isDone: boolean };

/**
 * What a status change does beyond the row, decided by its cause.
 *
 * - Write-back: every cause but `notion_pull`, which came from Notion.
 * - Blocked Asks close when the task leaves Blocked or reaches Done.
 * - The claim: a run that ends (`runner`, `sweep`) hands the task back unless
 *   it leaves it Blocked, where the claim stays for Rerun. Anyone else
 *   releases it only on Done or leaving Blocked, so a task a run still holds
 *   is not handed out twice.
 */
export function taskChangeEffects(cause: TaskChangeCause, from: StatusState, to: StatusState): TaskChangeEffects {
  const writeBack = cause !== 'notion_pull';
  const toDone = isTaskDone(to);
  const fromBlocked = isBlockedTask(from);
  const toBlocked = isBlockedTask(to);
  const closeBlockedAsks = toDone || (fromBlocked && !toBlocked);
  const releaseClaim = cause === 'runner' || cause === 'sweep' ? !toBlocked : closeBlockedAsks;
  return { writeBack, releaseClaim, closeBlockedAsks };
}

export type TaskChangeOptions = {
  actor: TaskChangeActor;
  /** Why the task changed. Decides write-back, claim release and blocked Asks. */
  cause: TaskChangeCause;
  /** Contact id or token name. Stamped on each field and kept on the outbox row. */
  actorId?: string;
  /** The task's `lastEditedTime` the caller last saw. A different value refuses the change. */
  expectedLastEditedTime?: string;
  at?: number;
};

export type TaskChangeNotion = 'queued' | 'portal' | 'off';

export type TaskChangeResult =
  | {
      ok: true;
      /** False when every field already held the new value. Nothing was written. */
      wrote: boolean;
      /** `queued`: written back. `off`: the write policy refused write-back. `portal`: nothing for Notion. */
      notion: TaskChangeNotion;
      outboxIds: Id<'notionOutbox'>[];
      /** The assignee's name after an assignee change. */
      assigneeName?: string | null;
    }
  | { ok: false; code: TaskChangeRefusal; error: string };

export type TaskChangeBatchItem = { task: Doc<'tasks'>; changes: readonly TaskChange[] };

export type TaskChangeBatchResult =
  | { ok: true; results: Extract<TaskChangeResult, { ok: true }>[] }
  | { ok: false; code: TaskChangeRefusal; error: string; taskId?: Id<'tasks'> };

export type TaskChangeRefusal = 'stale' | 'refused' | 'conflict' | 'invalid';

export const RESTORE_FIRST = 'Restore the task first.';
export const TASK_CHANGED_IN_NOTION = 'This task changed in Notion. Check it and try again.';
export const PORTAL_TASK_STATUS = "Notion can't set this task's status. It lives in the portal.";
export const PORTAL_TASK_DETAIL = "Edit this task's detail on its milestone.";
export const EDIT_IN_NOTION = 'Edit in Notion';
export const EARLIER_WRITE_FAILED = 'Notion refused this change earlier. Check the task in Notion.';
export const CHOOSE_ASSIGNEE = 'Choose someone on this client';
export const USE_CALENDAR_DAY = 'Use a calendar day';

const OUTBOX_ROWS_PER_PAGE = 50;

type Refusal = Extract<TaskChangeResult, { ok: false }>;
const refuse = (code: TaskChangeRefusal, error: string): Refusal => ({ ok: false, code, error });

/** One outbox row the change will queue. */
type PlannedWrite = { kind: OutboxKind; properties: WriteProperties; idempotencyKey: string };

/** A real UTC calendar day, or null to clear. */
export function calendarDay(value: string | null): string | null | 'bad' {
  if (value == null) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'bad';
  const [year, month, day] = value.split('-').map(Number);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return 'bad';
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return 'bad';
  return value;
}

function text(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

function sameIds(a: readonly string[] | null | undefined, b: readonly string[]): boolean {
  const left = [...new Set(a ?? [])].sort();
  const right = [...new Set(b)].sort();
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/** The newest outbox rows for one page, bounded. Stage moves look here for inflight and unsent rows. */
async function recentPageRows(ctx: MutationCtx, notionPageId: string) {
  return ctx.db
    .query('notionOutbox')
    .withIndex('by_notionPageId', (q) => q.eq('notionPageId', notionPageId))
    .order('desc')
    .take(OUTBOX_ROWS_PER_PAGE);
}

/** Queued or failed task-stage rows for a page, other than `keepKey`. Inflight, done and conflict stay. */
export async function deleteUnsentStageRows(ctx: MutationCtx, notionPageId: string, keepKey?: string): Promise<number> {
  let deleted = 0;
  for (const row of await recentPageRows(ctx, notionPageId)) {
    if (row.kind !== 'task-stage') continue;
    if (row.status !== 'queued' && row.status !== 'failed') continue;
    if (keepKey && row.idempotencyKey === keepKey) continue;
    await ctx.db.delete(row._id);
    deleted += 1;
  }
  return deleted;
}

/** A checked task change, ready to write. Built by `planTaskChange`, written by `commitTaskChange`. */
type TaskChangePlan = {
  task: Doc<'tasks'>;
  options: TaskChangeOptions;
  at: number;
  patch: Partial<Doc<'tasks'>>;
  stagePatch: Partial<Doc<'tasks'>>;
  stamped: TaskStampedField[];
  /** A `run` change wrote at least one field. Not stamped. */
  runChanged: boolean;
  queued: PlannedWrite[];
  stageMove: { stage: string; pullRequestLink: string | null; key: string } | null;
  stageResult: StageMoveResult | null;
  closesBlockedAsks: boolean;
  writeBack: boolean;
  allowed: boolean;
  assigneeName: string | null | undefined;
};

/**
 * Apply one task change. Every change in `changes` names a different field.
 * See the module comment for the order of checks and writes.
 */
export async function applyTaskChanges(
  ctx: MutationCtx,
  task: Doc<'tasks'>,
  changes: readonly TaskChange[],
  options: TaskChangeOptions,
): Promise<TaskChangeResult> {
  const plan = await planTaskChange(ctx, task, changes, options);
  if (!plan.ok) return plan;
  if (!plan.plan.stamped.length && !plan.plan.runChanged) return unchanged(plan.plan);
  const result = await commitTaskChange(ctx, plan.plan);
  if (touchesMilestone(plan.plan)) {
    await reconcileMilestones(ctx, await affectedMilestones(ctx, plan.plan.task), options, plan.plan.at);
  }
  return result;
}

/**
 * Apply task changes to several tasks under one cause, as one change: every
 * task is checked before any is written, so a refusal writes nothing. Each task
 * appears once. Each affected milestone is reconciled once, after every write.
 */
export async function applyTaskChangeBatch(
  ctx: MutationCtx,
  items: readonly TaskChangeBatchItem[],
  options: TaskChangeOptions,
): Promise<TaskChangeBatchResult> {
  if (items.length === 0) return refuse('invalid', 'At least one task is required');
  const ids = new Set(items.map((item) => item.task._id));
  if (ids.size !== items.length) return refuse('invalid', 'Each task can change once');
  const at = options.at ?? Date.now();
  const plans: TaskChangePlan[] = [];
  for (const item of items) {
    const plan = await planTaskChange(ctx, item.task, item.changes, { ...options, at });
    if (!plan.ok) return { ...plan, taskId: item.task._id };
    plans.push(plan.plan);
  }
  // Writes start here. Nothing below returns a refusal.
  const results: Extract<TaskChangeResult, { ok: true }>[] = [];
  const milestones = new Set<Id<'milestones'>>();
  for (const plan of plans) {
    if (!plan.stamped.length && !plan.runChanged) {
      results.push(unchanged(plan));
      continue;
    }
    results.push(await commitTaskChange(ctx, plan));
    if (!touchesMilestone(plan)) continue;
    for (const milestoneId of await affectedMilestones(ctx, plan.task)) milestones.add(milestoneId);
  }
  await reconcileMilestones(ctx, [...milestones], options, at);
  return { ok: true, results };
}

function unchanged(plan: TaskChangePlan): Extract<TaskChangeResult, { ok: true }> {
  const withName = plan.assigneeName !== undefined ? { assigneeName: plan.assigneeName } : {};
  return { ok: true, wrote: false, notion: 'portal', outboxIds: [], ...withName };
}

/** A task finished, reopened or moved can finish its milestone or move the Approve designs Ask. */
function touchesMilestone(plan: TaskChangePlan): boolean {
  return 'status' in plan.patch || 'isDone' in plan.patch || 'stage' in plan.stagePatch;
}

/** The Milestone reconciler, once per milestone, credited to the change's writer. */
async function reconcileMilestones(
  ctx: MutationCtx,
  milestoneIds: readonly Id<'milestones'>[],
  options: Pick<TaskChangeOptions, 'actor' | 'actorId' | 'cause'>,
  at: number,
) {
  for (const milestoneId of milestoneIds) {
    await reconcileMilestone(ctx, milestoneId, { cause: options.cause, actorId: options.actorId ?? options.actor, at });
  }
}

/** Every check for one task's change. Reads only; a refusal here writes nothing. */
async function planTaskChange(
  ctx: MutationCtx,
  task: Doc<'tasks'>,
  changes: readonly TaskChange[],
  options: TaskChangeOptions,
): Promise<{ ok: true; plan: TaskChangePlan } | Refusal> {
  if (changes.length === 0) return refuse('invalid', 'At least one field is required');
  const fields = new Set(changes.map((change) => change.field));
  if (fields.size !== changes.length) return refuse('invalid', 'Each field can change once');
  if (task.archivedAt != null && options.actor !== 'closeout') return refuse('refused', RESTORE_FIRST);
  const base = typeof task.lastEditedTime === 'string' ? task.lastEditedTime : '';
  // A Portal-only task has no Notion page, so there is no Notion edit time to
  // compare. Callers often send one anyway (blank, updatedAt, a dummy); ignore it.
  const portalOwned = isPortalOwnedTask(task);
  if (!portalOwned && options.expectedLastEditedTime !== undefined && options.expectedLastEditedTime !== base) {
    return refuse('stale', TASK_CHANGED_IN_NOTION);
  }

  const notionBacked = !portalOwned && Boolean(task.notionPageId) && Boolean(base);
  const at = options.at ?? Date.now();

  const patch: Partial<Doc<'tasks'>> = {};
  const stamped: TaskStampedField[] = [];
  const writes: PlannedWrite[] = [];
  const liveFields: { estimate?: string | null; priority?: string | null; source?: string | null; publishToWarehaus?: boolean; nextAction?: string | null } = {};
  let stageMove: { stage: string; pullRequestLink: string | null; key: string } | null = null;
  let assigneeName: string | null | undefined;
  let closesBlockedAsks = false;
  let causeWritesBack = options.cause !== 'notion_pull';
  let runFields: TaskRunFields | null = null;

  for (const change of changes) {
    switch (change.field) {
      case 'status': {
        // Staff, the staff API, closeout and the runner set a Portal-only task's status. Notion never does: it has no page.
        if (portalOwned && (options.actor === 'webhook' || options.cause === 'notion_pull')) return refuse('refused', PORTAL_TASK_STATUS);
        const valid = validateTaskStatusUpdate(change.status);
        if (!valid.ok) return refuse('invalid', valid.errors.join('; '));
        const isDone = change.status === 'Done';
        if (task.status === change.status && task.isDone === isDone) break;
        patch.status = change.status;
        patch.isDone = isDone;
        stamped.push('status');
        // The cause decides whether the runner still holds this task.
        const effects = taskChangeEffects(options.cause, task, { status: change.status, isDone });
        causeWritesBack = effects.writeBack;
        closesBlockedAsks = effects.closeBlockedAsks;
        if (effects.releaseClaim) {
          patch.claimedBy = undefined;
          patch.claimedAt = undefined;
          patch.blockedReason = undefined;
          patch.blockedCause = undefined;
        }
        writes.push({
          kind: 'task-status',
          properties: { Status: change.status },
          idempotencyKey: taskStatusIdempotencyKey(task.notionPageId, change.status, base),
        });
        break;
      }
      case 'stage': {
        const current = typeof task.stage === 'string' ? task.stage : '';
        if (current === change.stage) break;
        if (options.actor === 'closeout') {
          // Closeout parks a leftover or puts a task back as Undo had it, so
          // the staff move rules (unstaged, Shipped) do not apply.
          if (change.stage === '') {
            // Undo back to no stage clears it in the portal only: Notion has no empty stage to write.
            patch.stage = undefined;
            stamped.push('stage');
            break;
          }
          if (!isTaskStage(change.stage)) return refuse('invalid', 'Unknown stage');
          const key = `task-stage:${task.notionPageId}:${change.stage}::${base || 'portal'}`;
          patch.stage = change.stage;
          stamped.push('stage');
          stageMove = { stage: change.stage, pullRequestLink: null, key };
          writes.push({ kind: 'task-stage', properties: { Stage: change.stage }, idempotencyKey: key });
          break;
        }
        const leaving = notionOnlyStageReason(current);
        if (leaving) return refuse('refused', leaving);
        if (!isTaskStage(current) && !unstagedMoveAllowed(change.stage)) {
          return refuse('refused', 'Tasks with no stage can move to Idea or Planning.');
        }
        // The planner holds the stage rules. A portal-owned task has no real
        // base time, so its key is unused.
        const planned = planTaskStageWrite({
          actor: 'staff',
          stage: change.stage,
          pullRequestLink: change.pullRequestLink,
          notionPageId: task.notionPageId,
          expectedLastEditedTime: base || 'portal',
          verifiedMerge: change.verifiedMerge === true,
          allowReviewStage: change.allowReviewStage === true,
        });
        if (!planned.ok) return refuse(isTaskStage(change.stage) ? 'refused' : 'invalid', planned.error);
        const link = planned.properties['GitHub Issue/PR'];
        patch.stage = change.stage;
        stamped.push('stage');
        stageMove = { stage: change.stage, pullRequestLink: typeof link === 'string' ? link : null, key: planned.idempotencyKey };
        writes.push({ kind: 'task-stage', properties: planned.properties, idempotencyKey: planned.idempotencyKey });
        break;
      }
      case 'date': {
        const day = calendarDay(change.date);
        if (day === 'bad') return refuse('invalid', USE_CALENDAR_DAY);
        if ((task.date ?? null) === day) break;
        patch.date = day ?? undefined;
        stamped.push('date');
        const properties: WriteProperties = { Date: day };
        const valid = validatePropertyPatch({ database: 'tasks', properties });
        if (!valid.ok) return refuse('invalid', valid.errors.join('; '));
        writes.push({ kind: 'task-date', properties, idempotencyKey: `task-date:${task.notionPageId}:${day ?? ''}:${base}` });
        break;
      }
      case 'estimate':
      case 'priority':
      case 'source': {
        const raw = change.field === 'estimate' ? change.estimate : change.field === 'priority' ? change.priority : change.source;
        const value = text(raw);
        if ((task[change.field] ?? null) === value) break;
        patch[change.field] = value ?? undefined;
        stamped.push(change.field);
        liveFields[change.field] = value;
        break;
      }
      case 'nextAction': {
        const value = text(change.nextAction);
        if (value && value.length > NEXT_ACTION_MAX) return refuse('invalid', 'Next action is too long');
        if ((task.nextAction ?? null) === value) break;
        patch.nextAction = value;
        stamped.push('nextAction');
        liveFields.nextAction = value;
        break;
      }
      case 'publishToWarehaus': {
        if (task.publishToWarehaus === change.publishToWarehaus) break;
        patch.publishToWarehaus = change.publishToWarehaus;
        stamped.push('publishToWarehaus');
        liveFields.publishToWarehaus = change.publishToWarehaus;
        break;
      }
      case 'description': {
        if (portalOwned) return refuse('refused', PORTAL_TASK_DETAIL);
        if (task.descriptionSource === 'body') return refuse('refused', EDIT_IN_NOTION);
        const planned = planTaskDescriptionWrite({
          actor: 'staff',
          description: change.description,
          notionPageId: task.notionPageId,
          expectedLastEditedTime: base || 'portal',
        });
        if (!planned.ok) return refuse('invalid', planned.error);
        const value = planned.properties.Description;
        if ((task.description ?? '') === value) break;
        patch.description = value.length > 0 ? value : undefined;
        patch.descriptionSource = value.length > 0 ? 'property' : 'none';
        stamped.push('description');
        writes.push({ kind: 'task-description', properties: planned.properties, idempotencyKey: planned.idempotencyKey });
        break;
      }
      case 'resources': {
        const planned = planTaskResourceWrite({
          actor: 'staff',
          resourceNotionIds: change.resourceNotionIds,
          notionPageId: task.notionPageId,
          expectedLastEditedTime: base || 'portal',
        });
        if (!planned.ok) return refuse('invalid', planned.error);
        const ids = planned.properties.Resources as string[];
        if (sameIds(task.resourceNotionIds, ids)) break;
        patch.resourceNotionIds = ids;
        stamped.push('resources');
        writes.push({ kind: 'task-resources', properties: planned.properties, idempotencyKey: planned.idempotencyKey });
        break;
      }
      case 'assignee': {
        if (!change.assigneeContactId) {
          assigneeName = null;
          if (task.assigneeContactId == null && !task.assigneeName) break;
          patch.assigneeContactId = undefined;
          patch.assigneeName = undefined;
          stamped.push('assignee');
          break;
        }
        const contact = await ctx.db.get(change.assigneeContactId);
        const name = contact?.name.trim() ?? '';
        if (
          !contact ||
          contact.orgId !== task.orgId ||
          contact.role !== 'Warehaus Staff' ||
          contact.portalAccess !== 'Enabled' ||
          contact.syncHiddenAt != null ||
          !name
        ) {
          return refuse('invalid', CHOOSE_ASSIGNEE);
        }
        assigneeName = name;
        if (task.assigneeContactId === contact._id && task.assigneeName === name) break;
        patch.assigneeContactId = contact._id;
        patch.assigneeName = name;
        stamped.push('assignee');
        break;
      }
      case 'run': {
        if (options.actor === 'webhook' || options.actor === 'api' || options.cause === 'notion_pull') {
          return refuse('refused', 'Only the runner and staff actions change run fields');
        }
        runFields = change;
        break;
      }
    }
  }

  // Run bookkeeping goes on top of the status move's effects. Only fields that change are written.
  let runChanged = false;
  if (runFields) {
    const run = runFields;
    const runPatch: Partial<Doc<'tasks'>> = {};
    if (run.claimedBy !== undefined) {
      runPatch.claimedBy = run.claimedBy ?? undefined;
      runPatch.claimedAt = run.claimedBy == null ? undefined : (run.claimedAt ?? at);
    } else if (run.claimedAt !== undefined) {
      runPatch.claimedAt = run.claimedAt ?? undefined;
    }
    if (run.blockedReason !== undefined) runPatch.blockedReason = run.blockedReason ?? undefined;
    if (run.blockedCause !== undefined) runPatch.blockedCause = run.blockedCause ?? undefined;
    if (run.lastCommitSha) runPatch.lastCommitSha = run.lastCommitSha;
    if (run.clearRerunAnswer && task.rerunAnswer) runPatch.rerunAnswer = undefined;
    for (const [key, value] of Object.entries(runPatch) as [keyof Doc<'tasks'>, unknown][]) {
      if (task[key] !== value) runChanged = true;
    }
    Object.assign(patch, runPatch);
  }

  if (Object.keys(liveFields).length > 0) {
    const planned = planTaskLiveFieldsWrite({
      actor: 'staff',
      notionPageId: task.notionPageId,
      expectedLastEditedTime: base || 'portal',
      ...liveFields,
    });
    if (!planned.ok) return refuse('invalid', planned.error);
    writes.push({ kind: 'task-fields', properties: planned.properties, idempotencyKey: planned.idempotencyKey });
  }

  if (stamped.length === 0) {
    return {
      ok: true,
      plan: {
        task, options, at, patch, stagePatch: {}, stamped, runChanged, queued: [], stageMove: null, stageResult: null,
        closesBlockedAsks: false, writeBack: false, allowed: false, assigneeName,
      },
    };
  }

  // Only fields with a Notion property are written back. Assignee is portal only.
  // A Notion pull never writes back: the change came from Notion.
  const writeBack = notionBacked && causeWritesBack && writes.length > 0;
  const allowed = writeBack && writebackAllowed();

  // Stage sync decides the pending stage: a move back onto Notion's own stage settles instead of writing.
  let stageResult: StageMoveResult | null = null;
  if (stageMove) {
    const inflight =
      allowed && stageMove.stage === notionStage(task)
        ? (await recentPageRows(ctx, task.notionPageId)).some((row) => row.kind === 'task-stage' && row.status === 'inflight')
        : false;
    stageResult = stageMoved(task, {
      stage: stageMove.stage,
      pullRequestLink: stageMove.pullRequestLink,
      base,
      at,
      actorId: options.actorId,
      writesBack: allowed,
      inflight,
    });
  }
  const stageSettles = stageResult?.settles === true;
  const queued = allowed ? writes.filter((write) => !(stageSettles && write.kind === 'task-stage')) : [];

  // Last check before writing: an earlier write under the same key that Notion refused.
  for (const write of queued) {
    const existing = await findOutboxRow(ctx, write.idempotencyKey);
    if (existing.found && (existing.status === 'dead' || existing.status === 'conflict')) {
      return refuse('conflict', EARLIER_WRITE_FAILED);
    }
  }

  return {
    ok: true,
    plan: {
      task,
      options,
      at,
      patch,
      stagePatch: stageResult?.patch ?? {},
      stamped,
      runChanged,
      queued,
      stageMove,
      stageResult,
      closesBlockedAsks,
      writeBack,
      allowed,
      assigneeName,
    },
  };
}

/** Write one checked task change. Never refuses; anything unexpected throws and Convex undoes the change. */
async function commitTaskChange(ctx: MutationCtx, plan: TaskChangePlan): Promise<Extract<TaskChangeResult, { ok: true }>> {
  const { task, options, at, patch, stagePatch, stageMove, stageResult } = plan;
  const stamp = { updatedAt: at, updatedBy: options.actorId ?? options.actor };
  const fieldStamps: TaskFieldStamps = { ...(task.fieldStamps ?? {}) };
  for (const field of plan.stamped) fieldStamps[field] = stamp;
  await ctx.db.patch(task._id, { ...patch, ...stagePatch, fieldStamps, updatedAt: at });

  const stageSettles = stageResult?.settles === true;
  const outboxIds: Id<'notionOutbox'>[] = [];
  if (stageMove && stageResult?.deleteUnsent) {
    await deleteUnsentStageRows(ctx, task.notionPageId, stageSettles ? undefined : stageMove.key);
  }
  for (const write of plan.queued) {
    const row = await insertOutboxRow(ctx, {
      idempotencyKey: write.idempotencyKey,
      kind: write.kind,
      orgId: task.orgId,
      database: 'tasks',
      notionPageId: task.notionPageId,
      expectedLastEditedTime: typeof task.lastEditedTime === 'string' ? task.lastEditedTime : '',
      properties: write.properties,
      actor: 'staff',
      actorId: options.actorId,
    });
    outboxIds.push(row.outboxId);
  }

  if (plan.closesBlockedAsks && task.milestoneId) {
    await closeAsksOnMilestone(ctx, task.milestoneId, (ask) => ask.reason === 'blocked' && ask.taskId === task._id);
  }

  // A stage that settles back onto Notion's own value queues nothing and needs no note.
  const notion: TaskChangeNotion = !plan.writeBack ? 'portal' : !plan.allowed ? 'off' : outboxIds.length > 0 ? 'queued' : 'portal';
  const withName = plan.assigneeName !== undefined ? { assigneeName: plan.assigneeName } : {};
  return { ok: true, wrote: true, notion, outboxIds, ...withName };
}

/**
 * Write a Notion pull's merged row onto an existing task (cause `notion_pull`).
 * The pull owns the merge and its field stamps (`mergePulledTask`), so the
 * patch is written as merged. A status move in it does what any task change
 * does under that cause (`taskChangeEffects`): no write-back, the runner's claim
 * released and the blocked Asks closed on Done or leaving Blocked, and each
 * affected milestone reconciled.
 */
export async function applyPulledTaskChange(
  ctx: MutationCtx,
  task: Doc<'tasks'>,
  patch: Partial<Doc<'tasks'>>,
  at: number,
): Promise<void> {
  const status = patch.status ?? task.status;
  // Status and isDone are written together, and a Done status always carries isDone.
  const isDone = isTaskDone({ status, isDone: patch.isDone ?? task.isDone });
  const moved = status !== task.status || isDone !== task.isDone;
  const effects = moved ? taskChangeEffects('notion_pull', task, { status, isDone }) : null;
  const release: Partial<Doc<'tasks'>> = effects?.releaseClaim
    ? { claimedBy: undefined, claimedAt: undefined, blockedReason: undefined, blockedCause: undefined }
    : {};
  const statusPair: Partial<Doc<'tasks'>> = moved ? { status, isDone } : {};
  await ctx.db.patch(task._id, { ...patch, ...statusPair, ...release });
  if (!moved) return;
  if (effects?.closeBlockedAsks && task.milestoneId) {
    await closeAsksOnMilestone(ctx, task.milestoneId, (ask) => ask.reason === 'blocked' && ask.taskId === task._id);
  }
  // The pull may have relinked the task: the milestones before and after are both affected.
  const affected = new Set([...(await affectedMilestones(ctx, task)), ...(await affectedMilestones(ctx, { ...task, ...patch }))]);
  await reconcileMilestones(ctx, [...affected], { actor: 'webhook', cause: 'notion_pull', actorId: 'notion' }, at);
}
