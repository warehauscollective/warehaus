/**
 * The code fix path of Resolve with Claude. A `code_fix` diagnosis opens a fix
 * milestone at Building with one task. From there it is an ordinary milestone:
 * a runner claims the task, works on the milestone's branch, and opens its
 * pull request. Nothing here merges, deploys or starts a workflow.
 */

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { eventType, shortSha } from './agentRun';
import { closeAsk, openAsk, projectAskMilestone } from './askStore';
import { deployFailureLine, deployPartlyDeployed, stepsDoneOf } from './deploy';
import { uniqueMilestoneBranch } from './milestoneBranchStore';
import { PORTAL_MILESTONE_TASK_SOURCE } from './milestoneTasks';

/** Earlier resolutions of one deploy run looked at for a fix milestone that is still open. */
const EARLIER_SCAN = 10;

export const FIX_TASK = 'Fix the cause of the failed deploy, with a test';

/** The words of the fix milestone and its task. Pure. The diagnosis arrives already masked. */
export function deployFixDraft(deploy: Pick<Doc<'deployRuns'>, 'sha' | 'step' | 'stepsDone' | 'convexDone' | 'targets' | 'workflowUrl'>, diagnosis: { summary: string }) {
  const commit = shortSha(deploy.sha) ?? deploy.sha;
  const failure = deployFailureLine(deploy.step, stepsDoneOf(deploy).includes('convex'), deploy.targets);
  return {
    name: `Fix the failed deploy of ${commit}`,
    objective: `Deploy to main of ${commit} failed. ${failure} Resolve with Claude found that the code has to change: ${diagnosis.summary}`,
    goals: ['The cause of the failed deploy is fixed', 'A test fails without the fix and passes with it'],
    task: {
      name: FIX_TASK,
      description: [
        `Diagnosis: ${diagnosis.summary}`,
        `Failed step: ${deploy.step ?? 'dispatch'}. ${failure}`,
        `Commit being deployed: ${deploy.sha}`,
        ...(deploy.workflowUrl ? [`Workflow run: ${deploy.workflowUrl}`] : []),
        'Check the diagnosis against the code first: it was made from a log, without running anything. Make the smallest change that fixes the cause, and add a test that fails without it. If the diagnosis is wrong and no code has to change, stop as blocked and say why.',
        'Do not deploy, start or rerun a workflow, or merge. Peter ships the pull request and then deploys from the Portal.',
      ].join('\n\n'),
    },
  };
}

/** The fix milestone an earlier diagnosis of this deploy run opened, while it is still being worked or waits to ship. */
async function openFixMilestone(ctx: MutationCtx, runId: Id<'deployRuns'>): Promise<Doc<'milestones'> | null> {
  const earlier = await ctx.db
    .query('deployResolutions')
    .withIndex('by_runId', (q) => q.eq('runId', runId))
    .order('desc')
    .take(EARLIER_SCAN);
  for (const row of earlier) {
    const milestone = row.fixMilestoneId ? await ctx.db.get(row.fixMilestoneId) : null;
    if (milestone && milestone.archivedAt == null && milestone.status !== 'Shipped' && milestone.status !== 'Parked') return milestone;
  }
  return null;
}

/**
 * The fix milestone for a `code_fix` diagnosis: the open one for this deploy
 * run, or a new one. Peter pressing Resolve with Claude is the Go, so it
 * starts at Building (ADR-0009, amendment of 2026-12-15). Null when the deploy
 * run or project is gone, or a retry has since succeeded.
 */
export async function openDeployFix(
  ctx: MutationCtx,
  resolution: Doc<'deployResolutions'>,
  diagnosis: { summary: string },
  now: number,
): Promise<Id<'milestones'> | null> {
  const deploy = await ctx.db.get(resolution.runId);
  const project = await ctx.db.get(resolution.projectId);
  if (!deploy || !project || deploy.status === 'done') return null;

  const note = (milestoneId: Id<'milestones'>, summary: string, payload?: string) =>
    ctx.db.insert('agentEvents', { orgId: project.orgId, milestoneId, type: eventType('note'), summary, ...(payload ? { payload } : {}), at: now });

  const existing = await openFixMilestone(ctx, deploy._id);
  if (existing) {
    await note(existing._id, 'The same deploy was diagnosed again · a code fix is still needed', diagnosis.summary);
    return existing._id;
  }

  const draft = deployFixDraft(deploy, diagnosis);
  const milestoneId = await ctx.db.insert('milestones', {
    orgId: project.orgId,
    projectId: project._id,
    name: draft.name,
    objective: draft.objective,
    goals: draft.goals,
    status: 'Building',
    statusChangedAt: now,
    approval: 'unreviewed',
    publishToWarehaus: false,
    createdVia: 'claude',
    createdByContactId: resolution.requestedBy,
    branch: await uniqueMilestoneBranch(ctx, draft.name),
  });
  // Portal only, as every milestone task is: no Notion page and no outbox row.
  const key = `${PORTAL_MILESTONE_TASK_SOURCE}:${milestoneId}:deploy-fix`;
  await ctx.db.insert('tasks', {
    orgId: project.orgId,
    projectId: project._id,
    notionPageId: key,
    externalId: key,
    lastSyncedAt: now,
    name: draft.task.name,
    description: draft.task.description,
    descriptionSource: 'property',
    status: 'To Do',
    isDone: false,
    stage: 'Building',
    publishToWarehaus: false,
    source: PORTAL_MILESTONE_TASK_SOURCE,
    origin: 'brief',
    kind: 'build',
    milestoneId,
    milestoneOrder: 0,
    updatedAt: now,
  });
  await note(milestoneId, 'Opened by Resolve with Claude on a failed deploy');
  return milestoneId;
}

/** The Ask body for a diagnosis that needs Peter: what failed, then the steps, numbered. Pure. */
export function deployStepsAskBody(deploy: Pick<Doc<'deployRuns'>, 'sha' | 'workflowUrl'>, diagnosis: { summary: string; manualSteps: readonly string[] }): string {
  const commit = shortSha(deploy.sha) ?? deploy.sha;
  return [
    `Deploy to main of ${commit} needs you. ${diagnosis.summary}`,
    'Steps to take by hand:',
    ...diagnosis.manualSteps.map((step, index) => `${index + 1}. ${step}`),
    'Then press Retry on the project page.',
    ...(deploy.workflowUrl ? [`Workflow log: ${deploy.workflowUrl}`] : []),
  ].join('\n');
}

/**
 * The Ask on Peter for an `operator` diagnosis: its body is the manual steps,
 * numbered. It goes on the milestone the failed deploy releases, else the
 * project's newest one, and is urgent when the deploy is Partly deployed. An
 * open steps Ask from an earlier diagnosis of the same deploy is closed, so
 * Peter reads only the newest steps. Null when the deploy run or a milestone
 * to hold the Ask is gone.
 */
export async function openDeployStepsAsk(
  ctx: MutationCtx,
  resolution: Doc<'deployResolutions'>,
  diagnosis: { summary: string; manualSteps: readonly string[] },
  now: number,
): Promise<Id<'milestoneNotes'> | null> {
  const deploy = await ctx.db.get(resolution.runId);
  if (!deploy || deploy.status === 'done') return null;
  const earlier = await ctx.db
    .query('deployResolutions')
    .withIndex('by_runId', (q) => q.eq('runId', deploy._id))
    .order('desc')
    .take(EARLIER_SCAN);
  for (const row of earlier) {
    const ask = row._id !== resolution._id && row.askId ? await ctx.db.get(row.askId) : null;
    if (ask && ask.open === true) await closeAsk(ctx, ask);
  }
  const first = deploy.milestoneIds[0] ? await ctx.db.get(deploy.milestoneIds[0]) : null;
  const milestone = first && first.archivedAt == null ? first : await projectAskMilestone(ctx, deploy.projectId);
  if (!milestone) return null;
  return openAsk(ctx, milestone, {
    reason: 'blocked',
    body: deployStepsAskBody(deploy, diagnosis),
    addedBy: 'Troubleshoot & fix',
    at: now,
    urgent: deployPartlyDeployed(deploy),
  });
}
