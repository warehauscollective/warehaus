/**
 * Convex functions of the Workflow run module (ADR-0014). The rules live in
 * `_lib/workflowRun.ts`; GitHub sits behind `_lib/workflowGithub.ts`.
 *
 * - `dispatch` starts the workflow for one attempt. A refusal finishes the
 *   attempt as did not start.
 * - `checkDeadlines` (cron, every five minutes) looks at up to 25 runs past a
 *   deadline. A run that never sent its started report has no GitHub run id
 *   to ask about and is settled at once; a started run gets `checkRun`, which
 *   asks GitHub, with the token that started it, before anything is failed.
 *   With nothing due it writes nothing.
 *
 * Callers start runs and pass reports through the `_lib` functions inside
 * their own mutations, and act on the finished row they get back. A run this
 * file finishes (a refused dispatch or a deadline) is handed to its caller by
 * `handOff`: merge to `merges.workflowRunEnded`, deploy to
 * `deploys.workflowRunEnded`, preview build to `milestones.previewRunEnded`. They replace the old fixed expire timers.
 */

import { v } from 'convex/values';
import type { MutationCtx } from './_generated/server';
import { internalAction, internalMutation, internalQuery } from './_generated/server';
import { internal } from './_generated/api';
import { workflowGithub, type WorkflowTokenEnv } from './_lib/workflowGithub';
import {
  applyDeadlineCheck,
  dueWorkflowRuns,
  failWorkflowDispatch,
  latestWorkflowRun,
  tokenEnvOf,
  type WorkflowRun,
} from './_lib/workflowRun';
import { oldDeployFieldsPatch, oldMilestoneFieldsPlan, type OldRunHold } from './_lib/workflowSwitchOver';

/**
 * Tells the caller that this file finished one of its runs: merge, deploy and
 * the preview build each act on it. The caller checks the attempt is still its
 * current one. `preview_backend` has no caller yet: the backend push rides in
 * the preview build's run.
 */
async function handOff(ctx: MutationCtx, run: WorkflowRun): Promise<void> {
  if (run.status !== 'finished' || !run.outcome) return;
  const ended = {
    subject: run.subject,
    attempt: run.attempt,
    outcome: run.outcome,
    ...(run.reason ? { reason: run.reason } : {}),
    ...(run.workflowUrl ? { workflowUrl: run.workflowUrl } : {}),
  };
  if (run.kind === 'merge') await ctx.scheduler.runAfter(0, internal.merges.workflowRunEnded, ended);
  if (run.kind === 'deploy') await ctx.scheduler.runAfter(0, internal.deploys.workflowRunEnded, ended);
  if (run.kind === 'preview_build') await ctx.scheduler.runAfter(0, internal.milestones.previewRunEnded, ended);
}

const githubView = v.union(
  v.object({ asked: v.literal(false) }),
  v.object({
    asked: v.literal(true),
    ok: v.literal(true),
    run: v.object({
      over: v.boolean(),
      status: v.string(),
      conclusion: v.optional(v.string()),
      url: v.optional(v.string()),
    }),
  }),
  v.object({ asked: v.literal(true), ok: v.literal(false), reason: v.string() }),
);

/** What the dispatch sends. Null when the attempt is no longer waiting to start. */
export const runForDispatch = internalQuery({
  args: { runId: v.id('workflowRuns') },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== 'dispatched' || run.githubRunId !== undefined) return null;
    return { repo: run.repo, workflow: run.workflow, ref: run.ref, inputs: run.inputs, tokenEnv: tokenEnvOf(run) };
  },
});

export const dispatch = internalAction({
  args: { runId: v.id('workflowRuns') },
  handler: async (ctx, args): Promise<{ ok: boolean }> => {
    const request: {
      repo: string;
      workflow: string;
      ref: string;
      inputs: Record<string, string>;
      tokenEnv: WorkflowTokenEnv;
    } | null = await ctx.runQuery(internal.workflowRuns.runForDispatch, args);
    if (!request) return { ok: false };
    const { tokenEnv, ...dispatchRequest } = request;
    const result = await workflowGithub(tokenEnv).dispatch(dispatchRequest);
    if (result.ok) return { ok: true };
    await ctx.runMutation(internal.workflowRuns.failDispatch, { runId: args.runId, reason: result.reason });
    return { ok: false };
  },
});

export const failDispatch = internalMutation({
  args: { runId: v.id('workflowRuns'), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const run = await failWorkflowDispatch(ctx, { ...args, at: Date.now() });
    if (run) await handOff(ctx, run);
    return { finished: run !== null };
  },
});

/** Cron: every run past its deadline. Two bounded indexed reads; writes nothing when none is due. */
export const checkDeadlines = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const due = await dueWorkflowRuns(ctx, now);
    let settled = 0;
    let asking = 0;
    for (const run of due) {
      if (run.githubRunId === undefined) {
        const result = await applyDeadlineCheck(ctx, { runId: run._id, view: { asked: false }, at: now });
        if (result.finished) {
          settled += 1;
          await handOff(ctx, result.run);
        }
      } else {
        await ctx.scheduler.runAfter(0, internal.workflowRuns.checkRun, { runId: run._id });
        asking += 1;
      }
    }
    return { settled, asking };
  },
});

export const runForCheck = internalQuery({
  args: { runId: v.id('workflowRuns') },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status === 'finished' || run.githubRunId === undefined) return null;
    return { repo: run.repo, githubRunId: run.githubRunId, tokenEnv: tokenEnvOf(run) };
  },
});

/** Asks GitHub about one run past its deadline, then settles it. */
export const checkRun = internalAction({
  args: { runId: v.id('workflowRuns') },
  handler: async (ctx, args): Promise<{ checked: boolean }> => {
    const target: { repo: string; githubRunId: number; tokenEnv: WorkflowTokenEnv } | null = await ctx.runQuery(
      internal.workflowRuns.runForCheck,
      args,
    );
    if (!target) return { checked: false };
    const result = await workflowGithub(target.tokenEnv).readRun({ repo: target.repo, runId: target.githubRunId });
    const view = result.ok
      ? { asked: true as const, ok: true as const, run: result.run }
      : { asked: true as const, ok: false as const, reason: result.reason };
    await ctx.runMutation(internal.workflowRuns.applyCheck, { runId: args.runId, view });
    return { checked: true };
  },
});

export const applyCheck = internalMutation({
  args: { runId: v.id('workflowRuns'), view: githubView },
  handler: async (ctx, args) => {
    const result = await applyDeadlineCheck(ctx, { runId: args.runId, view: args.view, at: Date.now() });
    if (result.finished) await handOff(ctx, result.run);
    return result.finished ? { finished: true } : { finished: false, why: result.why };
  },
});

const SWITCH_OVER_PAGE = 50;

/**
 * One-off, the switch-over (ADR-0014 decision 13): clears the old run fields
 * once their runs are over (`_lib/workflowSwitchOver.ts`). Milestones keep
 * the fields of an old merge run that still waits, runs, or failed at Ready
 * to Ship, and of an old preview build the card still shows; they are listed
 * under `held`. Deploy runs move `macFailure` into `failureReason`.
 *
 * One page of the table per call; run again with the returned cursor until
 * `isDone`, for `milestones` and then `deployRuns`. Without `apply` it writes
 * nothing and reports what it would do. Up to two indexed reads per
 * milestone, and only on one that still holds an old field.
 *
 * When a full pass over both tables reports nothing held and nothing left to
 * clear, the old fields can leave the schema in a later release.
 *
 * Shared dev first (graceful-mastiff-960):
 *   npx convex run workflowRuns:clearOldRunFields '{"table":"milestones"}'
 *   npx convex run workflowRuns:clearOldRunFields '{"table":"milestones","apply":true}'
 * Production (unique-turtle-383) only after Peter's Deploy to main, by Peter.
 */
export const clearOldRunFields = internalMutation({
  args: {
    table: v.union(v.literal('milestones'), v.literal('deployRuns')),
    cursor: v.optional(v.union(v.string(), v.null())),
    apply: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const apply = args.apply === true;
    const cursor = args.cursor ?? null;
    const cleared: string[] = [];
    const held: { id: string; holds: OldRunHold[] }[] = [];
    let scanned = 0;
    let isDone: boolean;
    let continueCursor: string;
    if (args.table === 'milestones') {
      const page = await ctx.db.query('milestones').paginate({ cursor, numItems: SWITCH_OVER_PAGE });
      ({ isDone, continueCursor } = page);
      scanned = page.page.length;
      for (const milestone of page.page) {
        const hasOld =
          milestone.mergeRunStatus != null ||
          milestone.mergeRunAttempt != null ||
          milestone.mergeRunStartedAt != null ||
          milestone.mergeRunWorkflowUrl != null ||
          milestone.mergeRunFailureKind != null ||
          milestone.mergeRunFailureReason != null ||
          milestone.previewBuildAttempt != null ||
          milestone.previewBuildAt != null;
        if (!hasOld) continue;
        const plan = oldMilestoneFieldsPlan(milestone, {
          merge: milestone.mergeRunStatus != null ? await latestWorkflowRun(ctx, 'merge', milestone._id) : null,
          previewBuild: milestone.previewBuild ? await latestWorkflowRun(ctx, 'preview_build', milestone._id) : null,
        });
        if (plan.holds.length > 0) held.push({ id: milestone._id, holds: plan.holds });
        if (!plan.patch) continue;
        cleared.push(milestone._id);
        if (apply) await ctx.db.patch(milestone._id, plan.patch);
      }
    } else {
      const page = await ctx.db.query('deployRuns').paginate({ cursor, numItems: SWITCH_OVER_PAGE });
      ({ isDone, continueCursor } = page);
      scanned = page.page.length;
      for (const run of page.page) {
        const patch = oldDeployFieldsPatch(run);
        if (!patch) continue;
        cleared.push(run._id);
        if (apply) await ctx.db.patch(run._id, patch);
      }
    }
    return {
      dryRun: !apply,
      table: args.table,
      scanned,
      cleared,
      held,
      cursor: isDone ? null : continueCursor,
      isDone,
    };
  },
});
