/**
 * Convex functions of the Workflow run module (ADR-0014). The rules live in
 * `_lib/workflowRun.ts`; GitHub sits behind `_lib/workflowGithub.ts`.
 *
 * - `dispatch` starts the workflow for one attempt. A refusal finishes the
 *   attempt as did not start.
 * - `checkDeadlines` (cron) looks at runs past a deadline. A run that never
 *   sent its started report has no GitHub run id to ask about and is settled
 *   at once; a started run gets `checkRun`, which asks GitHub before anything
 *   is failed.
 *
 * Callers start runs and pass reports through the `_lib` functions inside
 * their own mutations, and act on the finished row they get back.
 */

import { v } from 'convex/values';
import { internalAction, internalMutation, internalQuery } from './_generated/server';
import { internal } from './_generated/api';
import { workflowGithub } from './_lib/workflowGithub';
import { applyDeadlineCheck, dueWorkflowRuns, failWorkflowDispatch } from './_lib/workflowRun';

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
    return { repo: run.repo, workflow: run.workflow, ref: run.ref, inputs: run.inputs };
  },
});

export const dispatch = internalAction({
  args: { runId: v.id('workflowRuns') },
  handler: async (ctx, args): Promise<{ ok: boolean }> => {
    const request: { repo: string; workflow: string; ref: string; inputs: Record<string, string> } | null =
      await ctx.runQuery(internal.workflowRuns.runForDispatch, args);
    if (!request) return { ok: false };
    const result = await workflowGithub().dispatch(request);
    if (result.ok) return { ok: true };
    await ctx.runMutation(internal.workflowRuns.failDispatch, { runId: args.runId, reason: result.reason });
    return { ok: false };
  },
});

export const failDispatch = internalMutation({
  args: { runId: v.id('workflowRuns'), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const run = await failWorkflowDispatch(ctx, { ...args, at: Date.now() });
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
        if (result.finished) settled += 1;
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
    return { repo: run.repo, githubRunId: run.githubRunId };
  },
});

/** Asks GitHub about one run past its deadline, then settles it. */
export const checkRun = internalAction({
  args: { runId: v.id('workflowRuns') },
  handler: async (ctx, args): Promise<{ checked: boolean }> => {
    const target: { repo: string; githubRunId: number } | null = await ctx.runQuery(internal.workflowRuns.runForCheck, args);
    if (!target) return { checked: false };
    const result = await workflowGithub().readRun({ repo: target.repo, runId: target.githubRunId });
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
    return result.finished ? { finished: true } : { finished: false, why: result.why };
  },
});
