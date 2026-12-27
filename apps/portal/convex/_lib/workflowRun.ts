/**
 * The Workflow run module (ADR-0014). One place that starts a GitHub workflow
 * for the Portal, takes its reports and decides when it is over. Callers
 * (merge, deploy, preview) keep their ADR-0009 rules about who may start or
 * retry, name their one-at-a-time key, and act on the finished row this module
 * hands back.
 *
 * - `startWorkflowRun` inserts one `workflowRuns` row per attempt and
 *   schedules the dispatch. The workflow gets `attempt` as an input and sends
 *   it back on every report.
 * - `reportWorkflowRun` takes a `started` report (with the GitHub run id) or a
 *   `finished` one. A report for an attempt that is not the latest, or for a
 *   run already finished, changes nothing.
 * - Deadlines: `startDeadline` counts from dispatch, `runDeadline` from the
 *   started report, so queue time never eats the run's limit.
 *   `dueWorkflowRuns` lists runs past a deadline, and `applyDeadlineCheck`
 *   takes what GitHub says about one. A run with a GitHub run id is failed
 *   only when GitHub says it is over. While GitHub says it is not, the
 *   deadline moves on by `CHECK_GRACE_MS`.
 *
 * GitHub sits behind `workflowGithub.ts`. The Convex functions that call it are
 * in `convex/workflowRuns.ts`.
 */

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { internal } from '../_generated/api';
import type { GithubResult, GithubRunView } from './workflowGithub';

export type WorkflowKind = Doc<'workflowRuns'>['kind'];
export type WorkflowOutcome = NonNullable<Doc<'workflowRuns'>['outcome']>;
export type WorkflowRun = Doc<'workflowRuns'>;

export type WorkflowPolicy = {
  /** How long after dispatch the workflow has to send its started report. */
  startWithinMs: number;
  /** How long after the started report the run has to finish. */
  runWithinMs: number;
};

const MINUTE = 60_000;

/**
 * Defaults per kind. Each run window is the workflow's own job limits added
 * up, plus ten minutes for the report to arrive, so the Portal never gives up
 * before GitHub does: merge 5+20+30+10, deploy 5+30+60, preview backend 15.
 * The preview build job gets its own timeout with this milestone; 20 minutes
 * plus ten.
 */
export const WORKFLOW_POLICIES: Record<WorkflowKind, WorkflowPolicy> = {
  merge: { startWithinMs: 20 * MINUTE, runWithinMs: 75 * MINUTE },
  deploy: { startWithinMs: 20 * MINUTE, runWithinMs: 105 * MINUTE },
  preview_build: { startWithinMs: 20 * MINUTE, runWithinMs: 30 * MINUTE },
  preview_backend: { startWithinMs: 20 * MINUTE, runWithinMs: 25 * MINUTE },
};

/** How far a deadline moves when GitHub says the run is not over, or cannot be asked. */
export const CHECK_GRACE_MS = 10 * MINUTE;
/** Deadline checks in a row where GitHub could not be asked before the run is failed anyway. */
export const MAX_UNANSWERED_CHECKS = 6;
/** Runs one deadline sweep looks at, per deadline. */
export const DUE_BATCH = 25;
/** Longest reason kept. */
export const REASON_MAX = 300;

export const WORKFLOW_DID_NOT_START = 'GitHub did not start the workflow.';
export const WORKFLOW_NEVER_STARTED = 'The workflow never reported that it started.';
export const WORKFLOW_NO_REPORT = 'GitHub says the run is over, but its report never reached the Portal.';
export const WORKFLOW_GITHUB_UNANSWERED = 'GitHub could not be asked whether the run is over.';

export function cleanWorkflowReason(reason: string | undefined): string | undefined {
  const text = reason?.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, REASON_MAX) : undefined;
}

function cleanUrl(url: string | undefined): string | undefined {
  return url && /^https:\/\/github\.com\//.test(url) ? url.slice(0, 300) : undefined;
}

function active(run: WorkflowRun): boolean {
  return run.status !== 'finished';
}

/** The deadline that applies now: start while dispatched, run while running. */
export function currentDeadline(run: WorkflowRun): number | undefined {
  if (run.status === 'dispatched') return run.startDeadline;
  if (run.status === 'running') return run.runDeadline;
  return undefined;
}

// ---------------------------------------------------------------------------
// Reads

export async function workflowRunFor(
  ctx: QueryCtx,
  kind: WorkflowKind,
  subject: string,
  attempt: number,
): Promise<WorkflowRun | null> {
  return ctx.db
    .query('workflowRuns')
    .withIndex('by_kind_and_subject', (q) => q.eq('kind', kind).eq('subject', subject).eq('attempt', attempt))
    .unique();
}

export async function latestWorkflowRun(ctx: QueryCtx, kind: WorkflowKind, subject: string): Promise<WorkflowRun | null> {
  return ctx.db
    .query('workflowRuns')
    .withIndex('by_kind_and_subject', (q) => q.eq('kind', kind).eq('subject', subject))
    .order('desc')
    .first();
}

/** The active run holding a one-at-a-time key, if any. Two indexed reads. */
export async function activeRunFor(ctx: QueryCtx, concurrencyKey: string): Promise<WorkflowRun | null> {
  for (const status of ['running', 'dispatched'] as const) {
    const run = await ctx.db
      .query('workflowRuns')
      .withIndex('by_concurrency_key_and_status', (q) => q.eq('concurrencyKey', concurrencyKey).eq('status', status))
      .first();
    if (run) return run;
  }
  return null;
}

/** Runs past their current deadline, oldest deadline first. Two bounded indexed reads. */
export async function dueWorkflowRuns(ctx: QueryCtx, now: number, limit = DUE_BATCH): Promise<WorkflowRun[]> {
  const starting = await ctx.db
    .query('workflowRuns')
    .withIndex('by_status_and_start_deadline', (q) => q.eq('status', 'dispatched').lte('startDeadline', now))
    .take(limit);
  const running = await ctx.db
    .query('workflowRuns')
    .withIndex('by_status_and_run_deadline', (q) => q.eq('status', 'running').lte('runDeadline', now))
    .take(limit);
  return [...starting, ...running];
}

// ---------------------------------------------------------------------------
// Start

export type StartInput = {
  kind: WorkflowKind;
  /** What the run is for, such as a milestone or deploy id. Attempts count per kind and subject. */
  subject: string;
  /** The caller's one-at-a-time key. No second active run starts under it. */
  concurrencyKey: string;
  repo: string;
  workflow: string;
  ref: string;
  inputs: Record<string, string>;
  policy?: Partial<WorkflowPolicy>;
  at: number;
};

export type StartResult =
  | { ok: true; runId: Id<'workflowRuns'>; attempt: number }
  | { ok: false; reason: 'busy'; activeRun: WorkflowRun };

/**
 * Inserts the attempt and schedules its dispatch. Refused while another run
 * holds the same one-at-a-time key. The workflow receives `attempt` beside
 * the caller's inputs.
 */
export async function startWorkflowRun(ctx: MutationCtx, input: StartInput): Promise<StartResult> {
  const holder = await activeRunFor(ctx, input.concurrencyKey);
  if (holder) return { ok: false, reason: 'busy', activeRun: holder };
  const latest = await latestWorkflowRun(ctx, input.kind, input.subject);
  if (latest && active(latest)) return { ok: false, reason: 'busy', activeRun: latest };
  const attempt = (latest?.attempt ?? 0) + 1;
  const policy = { ...WORKFLOW_POLICIES[input.kind], ...input.policy };
  const runId = await ctx.db.insert('workflowRuns', {
    kind: input.kind,
    subject: input.subject,
    attempt,
    concurrencyKey: input.concurrencyKey,
    repo: input.repo,
    workflow: input.workflow,
    ref: input.ref,
    inputs: { ...input.inputs, attempt: String(attempt) },
    runWithinMs: policy.runWithinMs,
    status: 'dispatched',
    dispatchedAt: input.at,
    startDeadline: input.at + policy.startWithinMs,
  });
  await ctx.scheduler.runAfter(0, internal.workflowRuns.dispatch, { runId });
  return { ok: true, runId, attempt };
}

// ---------------------------------------------------------------------------
// Finish

async function finish(
  ctx: MutationCtx,
  run: WorkflowRun,
  input: { outcome: WorkflowOutcome; reason?: string; workflowUrl?: string; githubRunId?: number; at: number },
): Promise<WorkflowRun> {
  const reason = cleanWorkflowReason(input.reason);
  const workflowUrl = cleanUrl(input.workflowUrl);
  await ctx.db.patch(run._id, {
    status: 'finished',
    outcome: input.outcome,
    finishedAt: input.at,
    ...(reason ? { reason } : {}),
    ...(workflowUrl && workflowUrl !== run.workflowUrl ? { workflowUrl } : {}),
    ...(input.githubRunId !== undefined && run.githubRunId === undefined ? { githubRunId: input.githubRunId } : {}),
  });
  return (await ctx.db.get(run._id)) ?? run;
}

/** The dispatch was refused. Only an attempt still waiting to start is finished. */
export async function failWorkflowDispatch(
  ctx: MutationCtx,
  input: { runId: Id<'workflowRuns'>; reason?: string; at: number },
): Promise<WorkflowRun | null> {
  const run = await ctx.db.get(input.runId);
  if (!run || run.status !== 'dispatched' || run.githubRunId !== undefined) return null;
  return finish(ctx, run, {
    outcome: 'did_not_start',
    reason: input.reason ? `${WORKFLOW_DID_NOT_START} ${input.reason}` : WORKFLOW_DID_NOT_START,
    at: input.at,
  });
}

// ---------------------------------------------------------------------------
// Reports

export type WorkflowReport =
  | {
      kind: WorkflowKind;
      subject: string;
      attempt: number;
      event: 'started';
      githubRunId: number;
      workflowUrl?: string;
      at: number;
    }
  | {
      kind: WorkflowKind;
      subject: string;
      attempt: number;
      event: 'finished';
      outcome: 'succeeded' | 'failed' | 'cancelled';
      reason?: string;
      githubRunId?: number;
      workflowUrl?: string;
      at: number;
    };

export type ReportResult =
  | { applied: true; run: WorkflowRun }
  | { applied: false; why: 'unknown' | 'stale' | 'finished' | 'no_change' };

/**
 * Applies one report. Changes nothing for an unknown attempt, an attempt
 * that is not the latest for its subject, or a run already finished.
 */
export async function reportWorkflowRun(ctx: MutationCtx, report: WorkflowReport): Promise<ReportResult> {
  const run = await workflowRunFor(ctx, report.kind, report.subject, report.attempt);
  if (!run) return { applied: false, why: 'unknown' };
  const latest = await latestWorkflowRun(ctx, report.kind, report.subject);
  if (latest && latest._id !== run._id) return { applied: false, why: 'stale' };
  if (run.status === 'finished') return { applied: false, why: 'finished' };

  if (report.event === 'started') {
    const workflowUrl = cleanUrl(report.workflowUrl);
    if (run.status === 'running') {
      // A repeated started report fills in what is missing and moves nothing.
      const patch = {
        ...(run.githubRunId === undefined ? { githubRunId: report.githubRunId } : {}),
        ...(workflowUrl && !run.workflowUrl ? { workflowUrl } : {}),
      };
      if (Object.keys(patch).length === 0) return { applied: false, why: 'no_change' };
      await ctx.db.patch(run._id, patch);
      return { applied: true, run: (await ctx.db.get(run._id)) ?? run };
    }
    await ctx.db.patch(run._id, {
      status: 'running',
      githubRunId: report.githubRunId,
      startedAt: report.at,
      runDeadline: report.at + run.runWithinMs,
      ...(workflowUrl ? { workflowUrl } : {}),
    });
    return { applied: true, run: (await ctx.db.get(run._id)) ?? run };
  }

  const finished = await finish(ctx, run, {
    outcome: report.outcome,
    reason: report.reason,
    workflowUrl: report.workflowUrl,
    githubRunId: report.githubRunId,
    at: report.at,
  });
  return { applied: true, run: finished };
}

// ---------------------------------------------------------------------------
// Deadlines

/** What the deadline check learned. `asked: false` means there was no GitHub run id to ask about. */
export type DeadlineView = { asked: false } | ({ asked: true } & GithubResult<{ run: GithubRunView }>);

export type DeadlineResult =
  | { finished: true; run: WorkflowRun }
  | { finished: false; why: 'gone' | 'not_due' | 'extended' };

function minutes(ms: number): number {
  return Math.round(ms / MINUTE);
}

/**
 * Settles one run past its deadline with what GitHub said. A run that
 * finished, or whose deadline moved, since the check was scheduled is left
 * alone.
 *
 * - No GitHub run id (the started report never came): did not start.
 * - GitHub says over: failed (cancelled when GitHub says cancelled), with
 *   GitHub's conclusion in the reason.
 * - GitHub says not over: the deadline moves on by `CHECK_GRACE_MS`.
 * - GitHub could not be asked: the deadline moves on, up to
 *   `MAX_UNANSWERED_CHECKS` times in a row, then the run times out.
 */
export async function applyDeadlineCheck(
  ctx: MutationCtx,
  input: { runId: Id<'workflowRuns'>; view: DeadlineView; at: number },
): Promise<DeadlineResult> {
  const run = await ctx.db.get(input.runId);
  if (!run || run.status === 'finished') return { finished: false, why: 'gone' };
  const deadline = currentDeadline(run);
  if (deadline === undefined || deadline > input.at) return { finished: false, why: 'not_due' };

  if (run.githubRunId === undefined) {
    const waited = minutes(input.at - run.dispatchedAt);
    return {
      finished: true,
      run: await finish(ctx, run, {
        outcome: 'did_not_start',
        reason: `${WORKFLOW_NEVER_STARTED} Waited ${waited} min.`,
        at: input.at,
      }),
    };
  }

  const view = input.view;
  if (view.asked && view.ok && view.run.over) {
    const conclusion = view.run.conclusion ?? 'unknown';
    return {
      finished: true,
      run: await finish(ctx, run, {
        outcome: conclusion === 'cancelled' ? 'cancelled' : 'failed',
        reason: `${WORKFLOW_NO_REPORT} GitHub's conclusion: ${conclusion}.`,
        workflowUrl: view.run.url,
        at: input.at,
      }),
    };
  }

  const answered = view.asked && view.ok;
  const unanswered = answered ? 0 : (run.checks ?? 0) + 1;
  if (!answered && unanswered >= MAX_UNANSWERED_CHECKS) {
    const why = view.asked && !view.ok ? ` ${view.reason}.` : '';
    return {
      finished: true,
      run: await finish(ctx, run, { outcome: 'timed_out', reason: `${WORKFLOW_GITHUB_UNANSWERED}${why}`, at: input.at }),
    };
  }
  const next = input.at + CHECK_GRACE_MS;
  await ctx.db.patch(run._id, {
    ...(run.status === 'running' ? { runDeadline: next } : { startDeadline: next }),
    checks: unanswered,
    ...(answered && view.run.url && !run.workflowUrl ? { workflowUrl: cleanUrl(view.run.url) } : {}),
  });
  return { finished: false, why: 'extended' };
}
