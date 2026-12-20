/**
 * The code fix path of Troubleshoot & fix. A staff member approving a
 * `code_fix` plan (the second press) opens the Deploy fix milestone at
 * Building with one build task. From there it is an ordinary milestone: a
 * runner claims the task, works on the milestone's branch, and opens its pull
 * request. It has no design task, so no design gate and no design check.
 * Nothing here merges, deploys or starts a workflow.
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

/** The approved diagnosis a Deploy fix is opened from. Arrives already masked. */
export type DeployFixPlan = { summary: string; plan: string; expectedFiles: readonly string[] };

type FixDeploy = Pick<Doc<'deployRuns'>, '_id' | 'sha' | 'step' | 'stepsDone' | 'convexDone' | 'targets' | 'workflowUrl' | 'attempt' | 'failureLog'>;

/** The name of the Deploy fix milestone for a failed deploy. Pure. */
export function deployFixName(sha: string): string {
  return `Deploy fix: ${shortSha(sha) ?? sha}`;
}

/** The words of the Deploy fix milestone and its build task. Pure. */
export function deployFixDraft(deploy: FixDeploy, diagnosis: DeployFixPlan) {
  const commit = shortSha(deploy.sha) ?? deploy.sha;
  const failure = deployFailureLine(deploy.step, stepsDoneOf(deploy).includes('convex'), deploy.targets);
  return {
    name: deployFixName(deploy.sha),
    objective: `Deploy to main of ${commit} failed. ${failure} Troubleshoot & fix found that the code has to change: ${diagnosis.summary}`,
    goals: ['The cause of the failed deploy is fixed', 'A test fails without the fix and passes with it'],
    task: {
      name: FIX_TASK,
      description: [
        `Diagnosis: ${diagnosis.summary}`,
        `Approved plan:\n${diagnosis.plan}`,
        ...(diagnosis.expectedFiles.length > 0 ? [`Files the plan expects to change:\n${diagnosis.expectedFiles.map((file) => `- ${file}`).join('\n')}`] : []),
        `Failed step: ${deploy.step ?? 'dispatch'}. ${failure}`,
        `Commit being deployed: ${deploy.sha}`,
        `Failure record: deploy run ${deploy._id}, attempt ${deploy.attempt}, on the Deploys tab of the project page. This milestone links back to it.`,
        ...(deploy.workflowUrl ? [`Workflow run: ${deploy.workflowUrl}`] : []),
        ...(deploy.failureLog ? [`Log tail of the failed step (masked):\n\`\`\`\n${deploy.failureLog}\n\`\`\``] : []),
        'Check the plan against the code first: it was made from a log, without running anything. Make the smallest change that fixes the cause, and add a test that fails without it. If the plan is wrong and no code has to change, stop as blocked and say why.',
        'Work on this milestone\'s branch and open a pull request. Do not push to main, deploy, start or rerun a workflow, or merge, and do not change production settings, secrets or data. Peter ships the pull request and then deploys from the Portal.',
      ].join('\n\n'),
    },
  };
}

/** The fix milestone an earlier approval on this deploy run opened, while it is still being worked or waits to ship. */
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
 * The Deploy fix milestone for an approved `code_fix` plan: the open one for
 * this deploy run (one open Deploy fix per failed deploy), or a new one. The
 * staff approval of the plan is the Go, so it starts at Building (ADR-0009,
 * amendment of 2026-12-15). Null when the deploy run or project is gone, or a
 * retry has since succeeded. `created` is false when an open one was reused.
 */
export async function openDeployFix(
  ctx: MutationCtx,
  resolution: Doc<'deployResolutions'>,
  diagnosis: DeployFixPlan,
  now: number,
): Promise<{ milestoneId: Id<'milestones'>; created: boolean } | null> {
  const deploy = await ctx.db.get(resolution.runId);
  const project = await ctx.db.get(resolution.projectId);
  if (!deploy || !project || deploy.status === 'done') return null;

  const note = (milestoneId: Id<'milestones'>, summary: string, payload?: string) =>
    ctx.db.insert('agentEvents', { orgId: project.orgId, milestoneId, type: eventType('note'), summary, ...(payload ? { payload } : {}), at: now });

  const existing = await openFixMilestone(ctx, deploy._id);
  if (existing) {
    await note(existing._id, 'The same deploy was diagnosed again · a code fix is still needed', diagnosis.plan);
    return { milestoneId: existing._id, created: false };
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
    createdByContactId: resolution.approvedBy ?? resolution.requestedBy,
    branch: await uniqueMilestoneBranch(ctx, draft.name),
    deployRunId: deploy._id,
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
  await note(milestoneId, 'Opened by Troubleshoot & fix on a failed deploy · plan approved');
  return { milestoneId, created: true };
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

/** Posted on the Deploy fix milestone and the failed deploy's Ask when `main` holds more than the fix. */
export const DEPLOY_FIX_WAITS = 'Deploy fix merged · press Deploy to main';

/** Posted on the Deploy fix milestone when its merge starts the redeploy by itself. */
export function deployFixRedeployLine(sha: string): string {
  return `Deploy fix merged · redeploying ${shortSha(sha) ?? sha} to production`;
}

/** Who the Deploys tab names for a run the Portal started after a Deploy fix merged. */
export function deployFixStarter(peterName: string | null): string {
  return `Portal, for ${peterName ?? 'Peter'}`;
}

/**
 * True when `main` holds nothing new except the Deploy fix: the compare from
 * the deployed commit ends with the failed deploy's commit and then the fix's
 * merge commit, and nothing after it. With the failed commit being the
 * deployed one, the fix is the only commit. Pure.
 */
export function deployFixAloneOnMain(input: {
  deployed: string;
  failedSha: string;
  mergeSha: string;
  total: number;
  commits: readonly { sha: string }[];
}): boolean {
  const { commits } = input;
  if (commits.length === 0 || commits[commits.length - 1]!.sha !== input.mergeSha) return false;
  if (commits.length === 1) return input.total === 1 && input.failedSha === input.deployed;
  return commits[commits.length - 2]!.sha === input.failedSha;
}
