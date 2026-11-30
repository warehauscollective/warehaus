/**
 * The one writer of a milestone's design check (decision 0021): the
 * `designCheck` field, the `designChecks` rows, and the approval Ask that
 * waits for a pass on a visual milestone.
 *
 * - `setDesignCheck` is the only write of `designCheck`. A pass at Ready to
 *   Ship opens Peter's approval Ask.
 * - `enterDesignCheck` is what entering Ready to Ship asks for: a visual
 *   milestone gets a new check and no Ask yet; any other milestone gets the
 *   Ask at once, as before.
 * - `saveDesignCheckScreenshot` and `recordDesignCheck` take what the runner
 *   sends. `dropDesignCheckDraft` clears a check that ended without a report.
 *
 * Every read here is indexed and bounded.
 */

import { DESIGN_CHECK_FRAMES, DESIGN_CHECK_MAX_SCREENS, DESIGN_CHECK_SCREEN, type DesignCheckReport } from '@warehaus/runner-protocol';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { LOCAL_PREVIEW_DEFAULT, approvalNote, milestoneBranch } from './agentRun';
import { closeAsksOnMilestone, openAsk } from './askStore';
import { isVisualMilestone } from './designGate';
import { currentIteration } from './milestoneReview';
import { loadMilestoneTaskSet, loadedTask } from './milestoneTaskSet';

/** The stored value. `fixes` is a failed check: the name predates the runner job. */
export type DesignCheckValue = 'pending' | 'pass' | 'fixes';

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
 */
export async function setDesignCheck(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  next: DesignCheckValue,
  input: AskInput,
): Promise<{ wrote: boolean }> {
  const current = milestone.designCheck ?? 'pending';
  const wrote = current !== next || milestone.designCheckNote != null;
  if (wrote) await ctx.db.patch(milestone._id, { designCheck: next, designCheckNote: undefined });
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
      milestoneId: run.milestoneId,
      runId: run._id,
      runnerId: run.runnerId,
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
 * nothing. A screenshot the report does not name is deleted; a storage id in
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
      milestoneId: run.milestoneId,
      runId: run._id,
      runnerId: run.runnerId,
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
