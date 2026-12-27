/**
 * Writes the setup Ask from a runner's setup check (protocol 10). See
 * `runnerSetupAsk.ts` for what it says and when it opens. Every read is
 * indexed and bounded, and a report that changes nothing writes nothing.
 */

import { runnerSetupReport } from '@warehaus/runner-protocol';
import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { agentRepo } from './agentRun';
import { closeAsk, openAsk, runnerOwnerContactId } from './askStore';
import { isVisualMilestone } from './designGate';
import { loadMilestoneTaskSet, loadedTask } from './milestoneTaskSet';
import { linkMilestone, setupAskBody, setupNeedsAsk } from './runnerSetupAsk';

export const RUNNER_SETUP_BAD_REPORT = 'The setup report is not well formed';
export const RUNNER_SETUP_WRONG_REPO = "The setup report names another repository than the milestone's project";

type Result =
  | { ok: true; ask: 'opened' | 'linked' | 'kept' | 'closed' | 'none' }
  | { ok: false; status: number; error: string };

/** The open setup Ask for one runner and repository, or null. One indexed read. */
async function openSetupAsk(ctx: MutationCtx, runnerId: string, repo: string): Promise<Doc<'milestoneNotes'> | null> {
  return ctx.db
    .query('milestoneNotes')
    .withIndex('by_setup_open', (q) => q.eq('setupRunnerId', runnerId).eq('setupRepo', repo).eq('open', true))
    .first();
}

/**
 * One setup check from `runnerId` about the run `run`. Opens the setup Ask,
 * links this milestone to the one already open, updates its text when the
 * setup changed, or closes it when the setup passes.
 */
export async function recordRunnerSetup(
  ctx: MutationCtx,
  input: { runnerId: string; run: Doc<'agentRuns'>; body: unknown; at: number },
): Promise<Result> {
  const checked = runnerSetupReport(input.body);
  if (!checked.ok) return { ok: false, status: 400, error: `${RUNNER_SETUP_BAD_REPORT}: ${checked.error}` };
  const report = checked.report;
  const milestone = input.run.milestoneId ? await ctx.db.get(input.run.milestoneId) : null;
  if (!milestone) return { ok: false, status: 404, error: 'Milestone not found' };
  const project = await ctx.db.get(milestone.projectId);
  if (agentRepo(project?.agentRepo) !== report.repo) return { ok: false, status: 400, error: RUNNER_SETUP_WRONG_REPO };

  const open = await openSetupAsk(ctx, input.runnerId, report.repo);
  // A milestone with too many tasks to read is treated as not visual, as the design check claim does.
  const loaded = await loadMilestoneTaskSet(ctx, milestone);
  const visual = loaded.ok && isVisualMilestone(loaded.docs.map(loadedTask));

  if (!setupNeedsAsk(report, visual)) {
    if (!open) return { ok: true, ask: 'none' };
    await closeAsk(ctx, open);
    return { ok: true, ask: 'closed' };
  }

  const body = setupAskBody(report, input.runnerId);
  if (open) {
    const linked = linkMilestone(open.setupMilestoneIds, milestone._id);
    if (!linked && open.body === body) return { ok: true, ask: 'kept' };
    await ctx.db.patch(open._id, { ...(open.body !== body ? { body } : {}), ...(linked ? { setupMilestoneIds: linked } : {}) });
    return { ok: true, ask: linked ? 'linked' : 'kept' };
  }

  // Only the runner's host can fill in its Mac's files, so the Ask waits on whoever paired it (else Peter).
  const host = await runnerOwnerContactId(ctx, input.runnerId);
  await openAsk(ctx, milestone, {
    reason: 'setup',
    body,
    addedBy: `runner:${input.runnerId}`,
    at: input.at,
    setup: { runnerId: input.runnerId, repo: report.repo },
    ...(host ? { waitingOn: host } : {}),
  });
  return { ok: true, ask: 'opened' };
}
