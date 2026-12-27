/**
 * The one writer of a milestone's design check (decision 0021): the
 * `designCheck` field, the `designChecks` rows, and the approval Ask that
 * waits for a pass on a visual milestone.
 *
 * - `setDesignCheck` is the only write of `designCheck`. A pass at Ready to
 *   Ship opens Peter's approval Ask.
 * - `addOverrideTask` is what a fail set by hand asks for: one iteration task
 *   with the reason. `designCheckOverride.ts` decides and runs an override.
 * - `enterDesignCheck` is what entering Ready to Ship asks for: a visual
 *   milestone gets a new check and no Ask yet; any other milestone gets the
 *   Ask at once, as before.
 * - `saveDesignCheckScreenshot` and `recordDesignCheck` take what the runner
 *   sends. `dropDesignCheckDraft` clears a check that ended without a report.
 * - `addFindingTasks` is what a fail asks for: one top-level iteration task
 *   per finding and the next iteration. The caller then moves the milestone
 *   to Building through the lifecycle module.
 *
 * Every read here is indexed and bounded.
 */

import { DESIGN_CHECK_FRAMES, DESIGN_CHECK_MAX_SCREENS, DESIGN_CHECK_SCREEN, type DesignCheckReport } from '@warehaus/runner-protocol';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { LOCAL_PREVIEW_DEFAULT, approvalNote, milestoneBranch, runnerOf } from './agentRun';
import { closeAsksOnMilestone, openAsk } from './askStore';
import { findingTaskDraft, revisedTask } from './designCheckRun';
import { isVisualMilestone } from './designGate';
import { NEW_ITERATION_TASK_DONE, currentIteration } from './milestoneReview';
import { loadLinkedTasks, loadMilestoneTaskSet, loadedTask } from './milestoneTaskSet';
import { PORTAL_REVIEW_TASK_SOURCE } from './milestoneTasks';
import { nextMilestoneOrder } from './milestones';

/** The stored value. `fixes` is a failed check: the name predates the runner job. */
export type DesignCheckValue = 'pending' | 'pass' | 'fixes';

/** A result staff set by hand, as kept on the milestone. */
export type DesignCheckOverride = NonNullable<Doc<'milestones'>['designCheckOverride']>;

export const DESIGN_CHECK_SCREENSHOT_INVALID = 'A screenshot names a screen and one of the four frames';
export const DESIGN_CHECK_TOO_MANY_SCREENS = `A design check covers at most ${DESIGN_CHECK_MAX_SCREENS} screens`;

/** Checks read to find a milestone's newest result. A milestone has one per entry into Ready to Ship. */
const LATEST_CHECK_SCAN = 5;

function openCountLine(open: number): string | null {
  if (open <= 0) return null;
  return `Heads up: ${open === 1 ? '1 task is' : `${open} tasks are`} still open.`;
}

type AskInput = {
  /** Who the Ask is from, such as `runner:studio-mini` or "Peter". */
  addedBy: string;
  at: number;
  /** The pull request for the note, when the caller knows a newer one than the milestone. */
  prUrl?: string | null;
  /** The open task count, when the caller has already loaded the task set. */
  open?: number;
};

/** Closes the old approval Ask and writes a new one. An approval Ask always waits on Peter, the only approver. */
export async function openApprovalAsk(ctx: MutationCtx, milestone: Doc<'milestones'>, input: AskInput) {
  await closeAsksOnMilestone(ctx, milestone._id, (ask) => ask.reason === 'approval');
  let open = input.open;
  if (open == null) {
    const loaded = await loadMilestoneTaskSet(ctx, milestone);
    open = loaded.ok ? loaded.set.open.length : 0;
  }
  const body = approvalNote({
    milestoneName: milestone.name,
    iteration: currentIteration(milestone.iteration),
    branch: milestone.branch ?? milestoneBranch(milestone.name),
    prUrl: input.prUrl ?? milestone.prUrl ?? null,
    prNumber: milestone.previewPrNumber ?? null,
    localPreviewUrl: milestone.localPreviewUrl ?? LOCAL_PREVIEW_DEFAULT,
  });
  const heads = openCountLine(open);
  await openAsk(ctx, milestone, {
    reason: 'approval',
    body: heads ? `${body}\n${heads}` : body,
    addedBy: input.addedBy,
    at: input.at,
  });
}

/**
 * Writes the milestone's design check. Nothing is written when it already
 * holds that value. A change to pass on a milestone at Ready to Ship opens
 * Peter's approval Ask; nothing else here opens it.
 * `override` is the record of a result staff set by hand; any other write
 * clears the one before it.
 */
export async function setDesignCheck(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  next: DesignCheckValue,
  input: AskInput,
  override?: DesignCheckOverride,
): Promise<{ wrote: boolean }> {
  const current = milestone.designCheck ?? 'pending';
  const wrote =
    current !== next || milestone.designCheckNote != null || milestone.designCheckOverride != null || override != null;
  if (wrote) {
    await ctx.db.patch(milestone._id, { designCheck: next, designCheckNote: undefined, designCheckOverride: override });
  }
  if (next === 'pass' && current !== 'pass' && milestone.status === 'Ready to Ship' && milestone.archivedAt == null) {
    await openApprovalAsk(ctx, milestone, input);
  }
  return { wrote };
}

/**
 * Entering Ready to Ship. A visual milestone (one with a design task) gets a
 * new design check and no approval Ask: the Ask opens when the check passes.
 * Any other milestone gets the Ask now. A milestone with too many tasks to
 * read is treated as not visual, as the runner's claim does, so it is never
 * left waiting for a check no runner will take.
 */
export async function enterDesignCheck(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  input: AskInput,
): Promise<{ visual: boolean }> {
  const loaded = await loadMilestoneTaskSet(ctx, milestone);
  const visual = loaded.ok && isVisualMilestone(loaded.docs.map(loadedTask));
  if (visual) {
    await setDesignCheck(ctx, milestone, 'pending', input);
    return { visual };
  }
  await openApprovalAsk(ctx, milestone, { ...input, open: loaded.ok ? loaded.set.open.length : 0 });
  return { visual };
}

async function checkOfRun(ctx: QueryCtx, runId: Id<'agentRuns'>): Promise<Doc<'designChecks'> | null> {
  return ctx.db
    .query('designChecks')
    .withIndex('by_run', (q) => q.eq('runId', runId))
    .unique();
}

export type ScreenshotSave = { ok: true; replaced: Id<'_storage'> | null } | { ok: false; error: string };

/**
 * Keeps one screenshot a running check sent. A second file for the same
 * screen and frame replaces the first, whose id comes back so the caller can
 * delete it.
 */
export async function saveDesignCheckScreenshot(
  ctx: MutationCtx,
  input: { run: Doc<'agentRuns'>; milestone: Doc<'milestones'>; screen: string; frame: string; storageId: Id<'_storage'> },
): Promise<ScreenshotSave> {
  const { run, milestone, screen, frame, storageId } = input;
  if (!DESIGN_CHECK_SCREEN.test(screen) || !DESIGN_CHECK_FRAMES.some((known) => known.id === frame)) {
    return { ok: false, error: DESIGN_CHECK_SCREENSHOT_INVALID };
  }
  const check = await checkOfRun(ctx, run._id);
  if (!check) {
    await ctx.db.insert('designChecks', {
      orgId: run.orgId,
      milestoneId: milestone._id,
      runId: run._id,
      runnerId: runnerOf(run),
      iteration: currentIteration(milestone.iteration),
      screenshots: [{ screen, frame, storageId }],
    });
    return { ok: true, replaced: null };
  }
  const old = check.screenshots.find((shot) => shot.screen === screen && shot.frame === frame) ?? null;
  const kept = check.screenshots.filter((shot) => shot !== old);
  if (new Set([...kept.map((shot) => shot.screen), screen]).size > DESIGN_CHECK_MAX_SCREENS) {
    return { ok: false, error: DESIGN_CHECK_TOO_MANY_SCREENS };
  }
  await ctx.db.patch(check._id, { screenshots: [...kept, { screen, frame, storageId }] });
  return { ok: true, replaced: old && old.storageId !== storageId ? old.storageId : null };
}

/** A check that ended with no report: its row and its screenshots go. */
export async function dropDesignCheckDraft(ctx: MutationCtx, runId: Id<'agentRuns'>): Promise<void> {
  const check = await checkOfRun(ctx, runId);
  if (!check || check.result) return;
  for (const shot of check.screenshots) await ctx.storage.delete(shot.storageId);
  await ctx.db.delete(check._id);
}

/**
 * Records the result of a check that ran: the row with its screens, findings
 * and the screenshots this run sent, then the milestone's design check. A
 * pass opens Peter's approval Ask. A fail is stored as `fixes` and opens
 * nothing; `addFindingTasks` then turns its findings into tasks. A screenshot the report does not name is deleted; a storage id in
 * the report is never trusted, only the files this run sent.
 */
export async function recordDesignCheck(
  ctx: MutationCtx,
  input: { run: Doc<'agentRuns'>; milestone: Doc<'milestones'>; report: DesignCheckReport; at: number },
): Promise<{ checkId: Id<'designChecks'>; stored: number }> {
  const { run, milestone, report, at } = input;
  const draft = await checkOfRun(ctx, run._id);
  const sent = draft?.screenshots ?? [];
  const named = (shot: { screen: string; frame: string }) =>
    report.screenshots.some((row) => row.screen === shot.screen && row.frame === shot.frame);
  const screenshots = sent.filter(named);
  for (const shot of sent) {
    if (!named(shot)) await ctx.storage.delete(shot.storageId);
  }
  const fields = {
    result: report.result,
    checkedAt: at,
    ...(report.commit ? { commit: report.commit } : {}),
    screens: report.screens,
    findings: report.findings,
    screenshots,
  };
  let checkId: Id<'designChecks'>;
  if (draft) {
    checkId = draft._id;
    await ctx.db.patch(draft._id, fields);
  } else {
    checkId = await ctx.db.insert('designChecks', {
      orgId: run.orgId,
      milestoneId: milestone._id,
      runId: run._id,
      runnerId: runnerOf(run),
      iteration: currentIteration(milestone.iteration),
      ...fields,
    });
  }
  await setDesignCheck(ctx, milestone, report.result === 'pass' ? 'pass' : 'fixes', {
    addedBy: `runner:${run.runnerId}`,
    at,
  });
  return { checkId, stored: screenshots.length };
}

/**
 * A failed check's findings become work (decision 0021): one top-level
 * iteration task per finding, in the next iteration, each linked through
 * `revisesTaskId` to the task its finding named. A finding that named no
 * task, or one that is not on the milestone, gets a task with no link. Each
 * finding on the check row then carries its task, for "Open task". The
 * milestone's iteration moves on, as after a change request. Status is not
 * written here: the caller moves the milestone to Building.
 *
 * A milestone with too many tasks to read gets no tasks, and its iteration
 * stays: nothing is decided from part of the list.
 */
export async function addFindingTasks(
  ctx: MutationCtx,
  input: { milestone: Doc<'milestones'>; checkId: Id<'designChecks'>; at: number },
): Promise<{ taskIds: Id<'tasks'>[]; iteration: number }> {
  const { milestone, at } = input;
  const checked = currentIteration(milestone.iteration);
  const check = await ctx.db.get(input.checkId);
  const findings = check?.findings ?? [];
  if (!check || check.result !== 'fail' || findings.length === 0) return { taskIds: [], iteration: checked };
  // A second call for the same check adds nothing.
  if (findings.some((finding) => finding.taskId != null)) return { taskIds: [], iteration: checked };
  const siblings = await loadLinkedTasks(ctx, milestone);
  if (!siblings.ok) return { taskIds: [], iteration: checked };
  const next = checked + 1;
  let order = nextMilestoneOrder(siblings.rows.map((task) => task.milestoneOrder));
  const taskIds: Id<'tasks'>[] = [];
  for (const [index, finding] of findings.entries()) {
    const revises = revisedTask(siblings.rows, finding.task);
    const draft = findingTaskDraft({
      finding: finding as Parameters<typeof findingTaskDraft>[0]['finding'],
      checkedIteration: check.iteration,
      nextIteration: next,
      screens: check.screens ?? [],
      revises,
    });
    const key = `${PORTAL_REVIEW_TASK_SOURCE}:${milestone._id}:${next}:check:${index}`;
    taskIds.push(
      await ctx.db.insert('tasks', {
        orgId: milestone.orgId,
        projectId: milestone.projectId,
        notionPageId: key,
        externalId: key,
        lastSyncedAt: at,
        name: draft.name,
        description: draft.description,
        descriptionSource: 'property',
        status: 'To Do',
        isDone: NEW_ITERATION_TASK_DONE,
        stage: 'Building',
        publishToWarehaus: false,
        source: PORTAL_REVIEW_TASK_SOURCE,
        origin: 'review',
        round: next,
        kind: 'build',
        milestoneId: milestone._id,
        milestoneOrder: order,
        ...(revises ? { revisesTaskId: revises._id } : {}),
        updatedAt: at,
      }),
    );
    order += 1;
  }
  await ctx.db.patch(check._id, { findings: findings.map((finding, index) => ({ ...finding, taskId: taskIds[index] })) });
  await ctx.db.patch(milestone._id, { iteration: next });
  return { taskIds, iteration: next };
}

/**
 * A check failed by hand becomes work, as a runner's fail does: one top-level
 * iteration task that carries the reason, in the next iteration. Status is
 * not written here.
 */
export async function addOverrideTask(
  ctx: MutationCtx,
  input: { milestone: Doc<'milestones'>; draft: (nextIteration: number) => { name: string; description: string }; at: number },
): Promise<{ ok: true; taskId: Id<'tasks'>; iteration: number } | { ok: false; reason: string }> {
  const { milestone, at } = input;
  const siblings = await loadLinkedTasks(ctx, milestone);
  if (!siblings.ok) return { ok: false, reason: siblings.reason };
  const next = currentIteration(milestone.iteration) + 1;
  const draft = input.draft(next);
  const key = `${PORTAL_REVIEW_TASK_SOURCE}:${milestone._id}:${next}:override`;
  const taskId = await ctx.db.insert('tasks', {
    orgId: milestone.orgId,
    projectId: milestone.projectId,
    notionPageId: key,
    externalId: key,
    lastSyncedAt: at,
    name: draft.name,
    description: draft.description,
    descriptionSource: 'property',
    status: 'To Do',
    isDone: NEW_ITERATION_TASK_DONE,
    stage: 'Building',
    publishToWarehaus: false,
    source: PORTAL_REVIEW_TASK_SOURCE,
    origin: 'review',
    round: next,
    kind: 'build',
    milestoneId: milestone._id,
    milestoneOrder: nextMilestoneOrder(siblings.rows.map((task) => task.milestoneOrder)),
    updatedAt: at,
  });
  await ctx.db.patch(milestone._id, { iteration: next });
  return { ok: true, taskId, iteration: next };
}

/** The feed line for a recorded result. */
export function designCheckResultLine(report: Pick<DesignCheckReport, 'result' | 'findings'>): string {
  if (report.result === 'pass') return 'Design check passed · the build matches Figma';
  const count = report.findings.length;
  return `Design check failed · ${count === 1 ? '1 finding' : `${count} findings`}`;
}

/**
 * The newest recorded check on a milestone, with a link to each screenshot.
 * Staff only: the caller checks who is asking.
 */
export async function latestDesignCheck(ctx: QueryCtx, milestoneId: Id<'milestones'>) {
  const rows = await ctx.db
    .query('designChecks')
    .withIndex('by_milestone', (q) => q.eq('milestoneId', milestoneId))
    .order('desc')
    .take(LATEST_CHECK_SCAN);
  const check = rows.find((row) => row.result != null);
  if (!check || !check.result) return null;
  const screenshots = [];
  for (const shot of check.screenshots) {
    screenshots.push({ screen: shot.screen, frame: shot.frame, url: await ctx.storage.getUrl(shot.storageId) });
  }
  return {
    id: check._id,
    runId: check.runId,
    runnerId: check.runnerId,
    iteration: check.iteration,
    result: check.result,
    checkedAt: check.checkedAt ?? check._creationTime,
    commit: check.commit ?? null,
    screens: check.screens ?? [],
    findings: check.findings ?? [],
    screenshots,
  };
}
