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
 * - Deadlines: `startDeadline` is ten minutes from dispatch, `runDeadline`
 *   counts from the started report, so queue time never eats the run's limit.
 *   `dueWorkflowRuns` lists up to 25 runs past a deadline, and
 *   `applyDeadlineCheck` takes what GitHub says about one, read with the token
 *   that started it. A run with a GitHub run id ends only when GitHub says it
 *   is over (`no_report`, with GitHub's conclusion). While GitHub says it is
 *   still queued or running, or cannot be asked, the deadline moves on by
 *   `CHECK_GRACE_MS`, up to twice the run window; then it is `timed_out`.
 *
 * GitHub sits behind `workflowGithub.ts`. The Convex functions that call it are
 * in `convex/workflowRuns.ts`.
 */

import { v } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { internal } from '../_generated/api';
import { DEPLOY_GITHUB_TOKEN_ENV } from './deploy';
import { REVIEW_PREVIEW_GITHUB_TOKEN_ENV, type GithubResult, type GithubRunView, type WorkflowTokenEnv } from './workflowGithub';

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

/** The workflow has this long after dispatch to send its started report. */
export const START_WITHIN_MS = 10 * MINUTE;

/**
 * Defaults per kind. Each run window is the workflow's own job limits added
 * up, plus ten minutes for the report to arrive, so the Portal never gives up
 * before GitHub does: merge 5+20+30+10, deploy 5+30+60, preview backend 15.
 * The preview build job gets its own timeout with this milestone; 20 minutes
 * plus ten.
 */
export const WORKFLOW_POLICIES: Record<WorkflowKind, WorkflowPolicy> = {
  merge: { startWithinMs: START_WITHIN_MS, runWithinMs: 75 * MINUTE },
  deploy: { startWithinMs: START_WITHIN_MS, runWithinMs: 105 * MINUTE },
  preview_build: { startWithinMs: START_WITHIN_MS, runWithinMs: 30 * MINUTE },
  preview_backend: { startWithinMs: START_WITHIN_MS, runWithinMs: 25 * MINUTE },
};

/**
 * The callers' one-at-a-time keys: one merge per repository (names compare
 * without case, as GitHub's do), one deploy per project, one preview run per
 * milestone.
 */
export function mergeConcurrencyKey(repo: string): string {
  return `merge:${repo.toLowerCase()}`;
}
export function deployConcurrencyKey(projectId: string): string {
  return `deploy:${projectId}`;
}
export function previewConcurrencyKey(milestoneId: string): string {
  return `preview:${milestoneId}`;
}

/** The token each kind dispatches with, unless the caller names another. */
export const WORKFLOW_TOKENS: Record<WorkflowKind, WorkflowTokenEnv> = {
  merge: DEPLOY_GITHUB_TOKEN_ENV,
  deploy: DEPLOY_GITHUB_TOKEN_ENV,
  preview_build: REVIEW_PREVIEW_GITHUB_TOKEN_ENV,
  preview_backend: REVIEW_PREVIEW_GITHUB_TOKEN_ENV,
};

/** The token a run was dispatched with. Rows from before the field used the deploy token. */
export function tokenEnvOf(run: Pick<WorkflowRun, 'tokenEnv'>): WorkflowTokenEnv {
  return run.tokenEnv ?? DEPLOY_GITHUB_TOKEN_ENV;
}

/** How far a deadline moves when GitHub says the run is not over, or cannot be asked. */
export const CHECK_GRACE_MS = 10 * MINUTE;
/** A started run's deadline moves on at most until this many run windows after started. */
export const MAX_RUN_WINDOWS = 2;
/** Runs one deadline sweep looks at, both deadlines together. */
export const DUE_BATCH = 25;
/** Longest reason kept. */
export const REASON_MAX = 300;

export const WORKFLOW_DID_NOT_START = 'GitHub did not start the workflow.';
export const WORKFLOW_NEVER_STARTED = 'The workflow never reported that it started.';
export const WORKFLOW_NO_REPORT = 'GitHub says the run is over, but its report never reached the Portal.';
export const WORKFLOW_TOO_LONG = 'The run went past twice its time limit.';

export function cleanWorkflowReason(reason: string | undefined): string | undefined {
  const text = reason?.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, REASON_MAX) : undefined;
}

function cleanUrl(url: string | undefined): string | undefined {
  return url && /^https:\/\/github\.com\//.test(url) ? url.slice(0, 300) : undefined;
}

/** What a caller gets when the module finishes one of its runs (a refused dispatch or a deadline). */
export const workflowRunEndedArgs = {
  subject: v.string(),
  attempt: v.number(),
  outcome: v.union(
    v.literal('succeeded'),
    v.literal('failed'),
    v.literal('cancelled'),
    v.literal('did_not_start'),
    v.literal('no_report'),
    v.literal('timed_out'),
  ),
  reason: v.optional(v.string()),
  workflowUrl: v.optional(v.string()),
};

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

/**
 * Runs past their current deadline, oldest deadline first, at most `limit`
 * in all. Bounded indexed reads over active runs only; the running read is
 * skipped when the starting one filled the batch.
 */
export async function dueWorkflowRuns(ctx: QueryCtx, now: number, limit = DUE_BATCH): Promise<WorkflowRun[]> {
  const starting = await ctx.db
    .query('workflowRuns')
    .withIndex('by_status_and_start_deadline', (q) => q.eq('status', 'dispatched').lte('startDeadline', now))
    .take(limit);
  if (starting.length >= limit) return starting;
  const running = await ctx.db
    .query('workflowRuns')
    .withIndex('by_status_and_run_deadline', (q) => q.eq('status', 'running').lte('runDeadline', now))
    .take(limit - starting.length);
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
  /** The token to dispatch with. Defaults per kind (`WORKFLOW_TOKENS`); the deadline check reads with the same one. */
  tokenEnv?: WorkflowTokenEnv;
  /**
   * The attempt number the caller keeps on its own row. The module takes it
   * when it is above its own last attempt for the subject, so the caller's
   * number and the workflow's `attempt` input stay the same; otherwise the
   * module's next number wins and the caller stores that one.
   */
  attempt?: number;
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
  const attempt = Math.max((latest?.attempt ?? 0) + 1, input.attempt ?? 0);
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
    tokenEnv: input.tokenEnv ?? WORKFLOW_TOKENS[input.kind],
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
  input: {
    outcome: WorkflowOutcome;
    reason?: string;
    failureKind?: string;
    workflowUrl?: string;
    githubRunId?: number;
    at: number;
  },
): Promise<WorkflowRun> {
  const reason = cleanWorkflowReason(input.reason);
  const failureKind = input.outcome === 'failed' ? input.failureKind?.trim().slice(0, 40) || undefined : undefined;
  const workflowUrl = cleanUrl(input.workflowUrl);
  await ctx.db.patch(run._id, {
    status: 'finished',
    outcome: input.outcome,
    finishedAt: input.at,
    ...(reason ? { reason } : {}),
    ...(failureKind ? { failureKind } : {}),
    ...(workflowUrl && workflowUrl !== run.workflowUrl ? { workflowUrl } : {}),
    ...(input.githubRunId !== undefined && run.githubRunId === undefined ? { githubRunId: input.githubRunId } : {}),
  });
  return (await ctx.db.get(run._id)) ?? run;
}

/** Ends a reason with a full stop, so the line after it reads as its own sentence. */
function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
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
    reason: input.reason ? `${WORKFLOW_DID_NOT_START} ${sentence(input.reason)}` : WORKFLOW_DID_NOT_START,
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
      /** The caller's own name for the failure, stored as given. */
      failureKind?: string;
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
    ...(report.failureKind ? { failureKind: report.failureKind } : {}),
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
 * - GitHub says over: `no_report`, with GitHub's conclusion in the reason.
 * - GitHub says still queued or running, or could not be asked: the deadline
 *   moves on by `CHECK_GRACE_MS`, but never past `MAX_RUN_WINDOWS` run
 *   windows after started. At that cap the run is `timed_out`.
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
  const answered = view.asked && view.ok ? view.run : null;
  if (answered?.over) {
    return {
      finished: true,
      run: await finish(ctx, run, {
        outcome: 'no_report',
        reason: `${WORKFLOW_NO_REPORT} GitHub's result: ${answered.conclusion ?? 'unknown'}.`,
        workflowUrl: answered.url,
        at: input.at,
      }),
    };
  }

  const from = run.startedAt ?? run.dispatchedAt;
  const cap = from + MAX_RUN_WINDOWS * run.runWithinMs;
  if (input.at >= cap) {
    const seen = answered
      ? ` GitHub still says ${answered.status}.`
      : view.asked && !view.ok
        ? ` GitHub could not be asked: ${view.reason}.`
        : '';
    return {
      finished: true,
      run: await finish(ctx, run, {
        outcome: 'timed_out',
        reason: `${WORKFLOW_TOO_LONG} Ran ${minutes(input.at - from)} min.${seen}`,
        workflowUrl: answered?.url,
        at: input.at,
      }),
    };
  }
  const next = Math.min(input.at + CHECK_GRACE_MS, cap);
  const workflowUrl = answered?.url && !run.workflowUrl ? cleanUrl(answered.url) : undefined;
  await ctx.db.patch(run._id, {
    ...(run.status === 'running' ? { runDeadline: next } : { startDeadline: next }),
    ...(workflowUrl ? { workflowUrl } : {}),
  });
  return { finished: false, why: 'extended' };
}
