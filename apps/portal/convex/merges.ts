/**
 * Shipped merges the pull request (ADR-0009 decisions 7 to 13, amendment of
 * 2026-11-28). Peter's Ship (`milestones.ship`) starts a merge run; this file
 * starts the GitHub merge workflow for it and handles what the workflow
 * reports to `MERGE_RUN_PATH`. The Portal never merges and never deploys:
 * Convex holds a token that can start workflows, never one that can write to
 * the repository.
 *
 * - merged: the merge time and commit are stored, the run is cleared and the
 *   milestone moves to Shipped. One feed line and one milestone note say the
 *   code is on `main` and how it reaches production. Deploy to main then
 *   counts it. Nothing here starts a deploy, with one exception: a Deploy
 *   fix milestone's merge schedules `deploys.redeployAfterFix`, which starts
 *   the redeploy only when `main` holds nothing new except the fix.
 * - a conflict or a failed check: a task is added and the milestone goes back
 *   to Building (decision 10).
 * - did not start, no report, or the workflow itself failed: the milestone
 *   stays Ready to Ship with an Ask on Peter and Retry (A5).
 */

import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { httpAction, internalAction, internalMutation, internalQuery } from './_generated/server';
import { internal } from './_generated/api';
import { DEPLOY_GITHUB_TOKEN_ENV, DEPLOY_REPORT_SECRET_ENV, cleanCommitSha, deployTargetFor } from './_lib/deploy';
import { PortalAuthError } from './_lib/identity';
import { changeMilestoneStatus } from './_lib/milestoneLifecycle';
import { insertMilestoneTask } from './_lib/milestoneTaskCreate';
import { authorizeWorkflowReport, passWorkflowReport, reportWhole, workflowReportGate } from './_lib/workflowReport';
import {
  MERGE_ACTOR,
  MERGE_FAILED,
  MERGE_FIX_TASK,
  MERGE_WORKFLOW,
  SHIP_NO_RETRY,
  SHIP_ONLY_PETER,
  applyMergeReport,
  hasOpenPull,
  isMergeReportEvent,
  mergeFailureLine,
  mergeRunActive,
  mergeSquashTitle,
  mergedByPortalLine,
  shipActorError,
  shipPullRef,
  type MergeFailureKind,
} from './_lib/shipMerge';
import { closeMergeAsks, openMergeAsk, postMergedNote, startMergeRun } from './_lib/shipMergeStore';
import { workflowRunEndedArgs } from './_lib/workflowRun';
import { adminMutation } from './_lib/wrappers';

/** Longest failure reason kept from a report. The report script cuts at the same length. */
const REASON_MAX = 300;

function fail(reason: string): never {
  throw new PortalAuthError(reason, 'FORBIDDEN');
}

function cleanWorkflowUrl(url: string | undefined): string | undefined {
  return url && /^https:\/\/github\.com\//.test(url) ? url.slice(0, 300) : undefined;
}

function cleanReason(reason: string | undefined): string | undefined {
  const text = reason?.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, REASON_MAX) : undefined;
}

/** What the dispatch sends, read when it runs. Null when this attempt is no longer the one waiting to start. */
export const runForDispatch = internalQuery({
  args: { milestoneId: v.id('milestones'), attempt: v.number() },
  handler: async (ctx, args) => {
    const milestone = await ctx.db.get(args.milestoneId);
    if (!milestone || milestone.mergeRunStatus !== 'dispatching' || milestone.mergeRunAttempt !== args.attempt) return null;
    const pull = hasOpenPull(milestone) ? shipPullRef(milestone.prUrl) : null;
    if (!pull) return null;
    return { repo: `${pull.owner}/${pull.repo}`, prNumber: pull.number, title: mergeSquashTitle(milestone.name, pull.number) };
  },
});

/**
 * Starts the GitHub merge workflow on `main` for one attempt, with
 * `DEPLOY_GITHUB_TOKEN` (A2). Anything but 204 fails the run as "did not start".
 */
export const dispatch = internalAction({
  args: { milestoneId: v.id('milestones'), attempt: v.number() },
  handler: async (ctx, args): Promise<{ ok: boolean }> => {
    const run: { repo: string; prNumber: number; title: string } | null = await ctx.runQuery(
      internal.merges.runForDispatch,
      args,
    );
    if (!run) return { ok: false };
    const token = process.env[DEPLOY_GITHUB_TOKEN_ENV]?.trim();
    let started = false;
    if (token) {
      try {
        const response = await fetch(`https://api.github.com/repos/${run.repo}/actions/workflows/${MERGE_WORKFLOW}/dispatches`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ref: 'main',
            inputs: {
              pr_number: String(run.prNumber),
              milestone_id: args.milestoneId,
              attempt: String(args.attempt),
              title: run.title,
            },
          }),
          signal: AbortSignal.timeout(10000),
        });
        started = response.status === 204;
      } catch {
        started = false;
      }
    }
    if (started) return { ok: true };
    await ctx.runMutation(internal.merges.failDispatch, args);
    return { ok: false };
  },
});

/**
 * A failure that is not the branch's fault (A5): the run is marked failed, the
 * milestone stays Ready to Ship and one Ask opens on Peter with Retry.
 */
async function failRun(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  input: { kind: MergeFailureKind; detail?: string; workflowUrl?: string; at: number },
) {
  const workflowUrl = input.workflowUrl ?? milestone.mergeRunWorkflowUrl;
  await ctx.db.patch(milestone._id, {
    mergeRunStatus: 'failed',
    mergeRunFailureKind: input.kind,
    mergeRunFailureReason: mergeFailureLine(input.kind),
    ...(workflowUrl && workflowUrl !== milestone.mergeRunWorkflowUrl ? { mergeRunWorkflowUrl: workflowUrl } : {}),
  });
  await openMergeAsk(ctx, milestone, { kind: input.kind, detail: input.detail, workflowUrl, at: input.at });
}

/**
 * A conflict or a failed check (decision 10): the run is marked failed, the
 * milestone goes back to Building and gets the task that brings the branch up
 * to date. It returns to Ready to Ship for Peter to ship again.
 */
async function sendBackToBuilding(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  input: { kind: MergeFailureKind; attempt: number; detail?: string; workflowUrl?: string; at: number },
) {
  const line = mergeFailureLine(input.kind);
  const workflowUrl = input.workflowUrl ?? milestone.mergeRunWorkflowUrl;
  await ctx.db.patch(milestone._id, {
    mergeRunStatus: 'failed',
    mergeRunFailureKind: input.kind,
    mergeRunFailureReason: line,
    ...(workflowUrl && workflowUrl !== milestone.mergeRunWorkflowUrl ? { mergeRunWorkflowUrl: workflowUrl } : {}),
  });
  await closeMergeAsks(ctx, milestone);
  const failed = (await ctx.db.get(milestone._id)) ?? milestone;
  await changeMilestoneStatus(ctx, failed, {
    cause: 'set',
    to: 'Building',
    actorName: MERGE_ACTOR,
    at: input.at,
    event: {
      type: 'note',
      summary: `${MERGE_FAILED} · ${line} Added the task "${MERGE_FIX_TASK}" and moved back to Building.`,
      key: `merge-failed:${input.attempt}`,
    },
  });
  const project = await ctx.db.get(milestone.projectId);
  const building = await ctx.db.get(milestone._id);
  if (!project || !building) return;
  const inserted = await insertMilestoneTask(ctx, {
    project,
    milestone: building,
    name: MERGE_FIX_TASK,
    status: 'To Do',
    stage: 'Building',
    via: 'api',
    ref: `merge-${input.attempt}`,
  });
  if (!inserted.ok || inserted.duplicate) return;
  await ctx.db.patch(inserted.taskId, {
    description: [
      `${line}${input.detail ? ` ${input.detail}` : ''}`,
      'Merge main into the milestone branch, fix what fails, and push. Peter ships again from Ready to Ship.',
      ...(workflowUrl ? [`Workflow log: ${workflowUrl}`] : []),
    ].join('\n'),
  });
}

/** The dispatch did not start the workflow. Nothing merged; Peter gets an Ask with Retry. */
export const failDispatch = internalMutation({
  args: { milestoneId: v.id('milestones'), attempt: v.number() },
  handler: async (ctx, args) => {
    const milestone = await ctx.db.get(args.milestoneId);
    if (!milestone?.mergeRunStatus) return { wrote: false };
    const result = applyMergeReport(
      { status: milestone.mergeRunStatus, attempt: milestone.mergeRunAttempt ?? 1 },
      { event: 'failed', attempt: args.attempt, kind: 'dispatch' },
    );
    if (!result.changed || result.outcome !== 'failed') return { wrote: false };
    await failRun(ctx, milestone, { kind: result.kind, at: Date.now() });
    return { wrote: true };
  },
});

/**
 * The Workflow run module finished this merge's run itself (ADR-0014): the
 * dispatch was refused, the workflow never reported that it started, or
 * GitHub says the run is over (or past twice its limit) with no report. Only
 * the milestone's current, active attempt is failed, as did not start or no
 * report, with the module's reason. Peter gets the Ask with Retry (A5).
 */
export const workflowRunEnded = internalMutation({
  args: workflowRunEndedArgs,
  handler: async (ctx, args) => {
    const milestoneId = ctx.db.normalizeId('milestones', args.subject);
    const milestone = milestoneId ? await ctx.db.get(milestoneId) : null;
    if (!milestone || milestone.mergeRunAttempt !== args.attempt || !mergeRunActive(milestone.mergeRunStatus)) {
      return { wrote: false };
    }
    const kind: MergeFailureKind = args.outcome === 'did_not_start' ? 'dispatch' : 'no_report';
    await failRun(ctx, milestone, {
      kind,
      detail: cleanReason(args.reason),
      workflowUrl: cleanWorkflowUrl(args.workflowUrl),
      at: Date.now(),
    });
    return { wrote: true };
  },
});

/**
 * The old fixed timer. Nothing schedules it any more: the Workflow run
 * module's deadline sweep ends a run (`workflowRunEnded`). It stays so timers
 * scheduled before the change still find a function, and does what it did.
 */
export const expire = internalMutation({
  args: { milestoneId: v.id('milestones'), attempt: v.number() },
  handler: async (ctx, args) => {
    const milestone = await ctx.db.get(args.milestoneId);
    if (!milestone || milestone.mergeRunAttempt !== args.attempt || !mergeRunActive(milestone.mergeRunStatus)) {
      return { wrote: false };
    }
    await failRun(ctx, milestone, { kind: 'no_report', at: Date.now() });
    return { wrote: true };
  },
});

/**
 * The pull request is on `main`. Stores the merge time and commit, clears the
 * run and moves the milestone to Shipped in Peter's name: Ship was his move.
 * It lands whatever the stored run says, and a repeat writes nothing.
 */
async function landMerge(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  input: { prNumber: number; sha: string; workflowUrl?: string; at: number },
): Promise<boolean> {
  if (milestone.mergedAt != null && milestone.mergeCommit != null && milestone.mergeRunStatus == null) return false;
  await ctx.db.patch(milestone._id, {
    ...(milestone.mergedAt == null ? { mergedAt: input.at } : {}),
    ...(milestone.mergeCommit == null ? { mergeCommit: input.sha } : {}),
    ...(input.workflowUrl && !milestone.mergeRunWorkflowUrl ? { mergeRunWorkflowUrl: input.workflowUrl } : {}),
    mergeRunStatus: undefined,
    mergeRunStartedAt: undefined,
    mergeRunFailureKind: undefined,
    mergeRunFailureReason: undefined,
  });
  await closeMergeAsks(ctx, milestone);
  const merged = (await ctx.db.get(milestone._id)) ?? milestone;
  const project = await ctx.db.get(milestone.projectId);
  // With no deploy target there is no Deploy to main to point at: the line says only "On main".
  const deployable = deployTargetFor(project?.agentRepo) != null;
  const line = mergedByPortalLine(input.prNumber, input.sha, deployable);
  // Already Shipped: the webhook landed the merge first, and this report only adds the commit.
  if (merged.status !== 'Shipped') {
    const moved = await changeMilestoneStatus(ctx, merged, {
      cause: 'merge',
      actorName: 'Peter',
      at: input.at,
      event: { type: 'note', summary: line, key: `merged:${input.prNumber}` },
    });
    // Merged with a task still open: the code is on `main` all the same, and the feed says so.
    if (!moved.ok) {
      await ctx.db.insert('agentEvents', {
        orgId: milestone.orgId,
        milestoneId: milestone._id,
        type: 'note',
        summary: `${line}. Status stays ${merged.status}: ${moved.reason}`,
        key: `merged:${input.prNumber}`,
        at: input.at,
      });
    }
  }
  // A Deploy fix merged: the first report with its merge commit asks whether `main`
  // holds only the fix (Troubleshoot & fix). That compare also lists what waits for
  // Deploy to main, so it stands in for refreshMain.
  const fixMerged = deployable && milestone.deployRunId != null && milestone.mergeCommit == null;
  if (fixMerged) {
    await ctx.scheduler.runAfter(0, internal.deploys.redeployAfterFix, { milestoneId: milestone._id, sha: input.sha });
  }
  // First word of the merge (the webhook did not land it): leave the how-to-deploy
  // note, and list what now waits for Deploy to main. Listing is not deploying.
  if (milestone.mergedAt == null) {
    await postMergedNote(ctx, milestone, line, input.at);
    if (deployable && !fixMerged) {
      await ctx.scheduler.runAfter(0, internal.deploys.refreshMain, { projectId: milestone.projectId });
    }
  }
  return true;
}

/**
 * One report from the merge workflow. A report for another pull request is
 * refused. A repeat, or a report for an older attempt, writes nothing.
 */
export const report = internalMutation({
  args: {
    milestoneId: v.string(),
    attempt: v.number(),
    event: v.union(v.literal('started'), v.literal('merged'), v.literal('failed')),
    prNumber: v.number(),
    sha: v.optional(v.string()),
    kind: v.optional(v.string()),
    reason: v.optional(v.string()),
    url: v.optional(v.string()),
    githubRunId: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<{ ok: boolean; wrote: boolean }> => {
    const refused = { ok: false, wrote: false };
    const milestoneId = ctx.db.normalizeId('milestones', args.milestoneId);
    const milestone = milestoneId ? await ctx.db.get(milestoneId) : null;
    if (!milestone) return refused;
    const pull = shipPullRef(milestone.prUrl);
    if (!pull || pull.number !== args.prNumber) return refused;
    const workflowUrl = cleanWorkflowUrl(args.url);
    const now = Date.now();
    // The Workflow run module (ADR-0014): a report from an older attempt is
    // logged and ignored, except merged, which always lands.
    const run = { kind: 'merge' as const, subject: milestone._id, attempt: args.attempt };
    const gate = await workflowReportGate(ctx, { ...run, event: args.event });
    const pass = (event: 'started' | 'succeeded' | 'failed', reason?: string) =>
      passWorkflowReport(ctx, {
        ...run,
        event,
        at: now,
        ...(args.githubRunId !== undefined ? { githubRunId: args.githubRunId } : {}),
        ...(workflowUrl ? { workflowUrl } : {}),
        ...(reason ? { reason } : {}),
      });

    if (args.event === 'merged') {
      const sha = cleanCommitSha(args.sha);
      if (!sha) return refused;
      const wrote = await landMerge(ctx, milestone, { prNumber: pull.number, sha, workflowUrl, at: now });
      await pass('succeeded');
      return { ok: true, wrote };
    }
    if (!gate.take) return { ok: true, wrote: false };
    await pass(args.event === 'started' ? 'started' : 'failed', args.event === 'failed' ? cleanReason(args.reason) : undefined);

    const result = applyMergeReport(
      milestone.mergeRunStatus ? { status: milestone.mergeRunStatus, attempt: milestone.mergeRunAttempt ?? 1 } : null,
      { event: args.event, attempt: args.attempt, kind: args.kind },
    );
    if (!result.changed) return { ok: true, wrote: false };
    if (result.outcome === 'running') {
      await ctx.db.patch(milestone._id, {
        mergeRunStatus: 'running',
        ...(workflowUrl ? { mergeRunWorkflowUrl: workflowUrl } : {}),
      });
      return { ok: true, wrote: true };
    }
    if (result.outcome !== 'failed') return { ok: true, wrote: false };
    const detail = cleanReason(args.reason);
    if (result.fault === 'branch') {
      await sendBackToBuilding(ctx, milestone, { kind: result.kind, attempt: args.attempt, detail, workflowUrl, at: now });
    } else {
      await failRun(ctx, milestone, { kind: result.kind, detail, workflowUrl, at: now });
    }
    return { ok: true, wrote: true };
  },
});

/** The merge workflow's reports. Signed with `DEPLOY_REPORT_SECRET` (A2). */
export const mergeRunHttp = httpAction(async (ctx, request) => {
  const auth = authorizeWorkflowReport({
    configuredSecret: process.env[DEPLOY_REPORT_SECRET_ENV],
    authorizationHeader: request.headers.get('authorization'),
  });
  if (auth === 'unconfigured') return new Response('Shipping from the Portal is not configured', { status: 503 });
  if (auth === 'unauthorized') return new Response('Unauthorized', { status: 401 });
  let body: {
    milestoneId?: unknown;
    attempt?: unknown;
    event?: unknown;
    prNumber?: unknown;
    sha?: unknown;
    kind?: unknown;
    reason?: unknown;
    url?: unknown;
    githubRunId?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }
  const whole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0;
  const sha = cleanCommitSha(body.sha);
  if (
    typeof body.milestoneId !== 'string' ||
    !body.milestoneId ||
    !whole(body.attempt) ||
    !whole(body.prNumber) ||
    !isMergeReportEvent(body.event) ||
    (body.event === 'merged' && !sha)
  ) {
    return new Response('Invalid report', { status: 400 });
  }
  const result: { ok: boolean; wrote: boolean } = await ctx.runMutation(internal.merges.report, {
    milestoneId: body.milestoneId,
    attempt: body.attempt,
    event: body.event,
    prNumber: body.prNumber,
    ...(body.event === 'merged' && sha ? { sha } : {}),
    ...(body.event === 'failed' && typeof body.kind === 'string' ? { kind: body.kind } : {}),
    ...(body.event === 'failed' && typeof body.reason === 'string' ? { reason: body.reason } : {}),
    ...(typeof body.url === 'string' ? { url: body.url } : {}),
    ...(reportWhole(body.githubRunId) !== undefined ? { githubRunId: reportWhole(body.githubRunId) } : {}),
  });
  return new Response(JSON.stringify(result), {
    status: result.ok ? 200 : 404,
    headers: { 'Content-Type': 'application/json' },
  });
});

/**
 * Retry after a merge that failed for a reason that was not the branch's
 * (A5). Peter only. It starts the next attempt under the same rules as Ship
 * and closes the Ask. A press while a merge runs writes nothing.
 */
export const retryShip = adminMutation({
  args: { milestoneId: v.id('milestones') },
  handler: async (ctx, args) => {
    if (ctx.identity.role !== 'Warehaus Staff' || shipActorError(ctx.identity.email)) fail(SHIP_ONLY_PETER);
    const milestone = await ctx.db.get(args.milestoneId);
    if (!milestone) fail('Milestone not found');
    if (milestone.mergeRunStatus == null) fail(SHIP_NO_RETRY);
    const started = await startMergeRun(ctx, milestone, ctx.identity);
    if (!started.ok) fail(started.reason);
    return { ok: true as const, wrote: started.wrote, status: milestone.status, attempt: started.attempt };
  },
});
