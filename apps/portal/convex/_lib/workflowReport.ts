/**
 * What the merge, deploy and preview report routes share (ADR-0014): the one
 * secret check, and the gate that hands each report to the Workflow run
 * module (`workflowRun.ts`).
 *
 * - `authorizeWorkflowReport` checks the bearer secret. Each route keeps its
 *   own secret: merge and deploy use `DEPLOY_REPORT_SECRET`, the preview route
 *   `REVIEW_PREVIEW_SECRET`.
 * - `workflowReportGate` matches the report to its run and attempt. A report
 *   from an attempt older than the latest one for its subject is logged and
 *   ignored; the caller lets merged through anyway, because a merge on GitHub
 *   always lands.
 * - `workflowReportFor` turns a route's report into the module's started or
 *   finished report, so the route passes it on with `reportWorkflowRun`.
 *
 * A report with no attempt, or for a run the module never started (one
 * dispatched before the module), passes the gate and changes no row.
 */

import type { MutationCtx } from '../_generated/server';
import { timingSafeEqualUtf8 } from './constantTime';
import {
  latestWorkflowRun,
  reportWorkflowRun,
  workflowRunFor,
  type ReportResult,
  type WorkflowKind,
  type WorkflowReport,
} from './workflowRun';

export type ReportAuth = 'ok' | 'unconfigured' | 'unauthorized';

/** The bearer check every workflow report route runs. An unset secret refuses everything. */
export function authorizeWorkflowReport(input: { configuredSecret: string | undefined; authorizationHeader: string | null }): ReportAuth {
  const secret = input.configuredSecret?.trim() ?? '';
  if (!secret) return 'unconfigured';
  const match = /^Bearer\s+(\S+)\s*$/.exec(input.authorizationHeader ?? '');
  if (!match?.[1] || !timingSafeEqualUtf8(match[1], secret)) return 'unauthorized';
  return 'ok';
}

/** A whole number above zero from a report body, or undefined. */
export function reportWhole(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export type GateInput = {
  kind: WorkflowKind;
  subject: string;
  /** Undefined when the workflow sent none (a run from before ADR-0014). */
  attempt: number | undefined;
  /** The route's own event name, for the log line. */
  event: string;
};

export type GateResult = { take: true } | { take: false; latestAttempt: number };

export function staleReportLine(input: GateInput & { latestAttempt: number }): string {
  return `Ignored the ${input.kind} ${input.event} report for ${input.subject}: attempt ${input.attempt} is older than attempt ${input.latestAttempt}.`;
}

/**
 * Whether a route should act on a report. Refuses only a report whose attempt
 * is known to the module and is not the latest for its subject. Two indexed
 * reads at most.
 */
export async function workflowReportGate(ctx: MutationCtx, input: GateInput): Promise<GateResult> {
  if (input.attempt === undefined) return { take: true };
  const run = await workflowRunFor(ctx, input.kind, input.subject, input.attempt);
  if (!run) return { take: true };
  const latest = await latestWorkflowRun(ctx, input.kind, input.subject);
  if (!latest || latest._id === run._id) return { take: true };
  console.log(staleReportLine({ ...input, latestAttempt: latest.attempt }));
  return { take: false, latestAttempt: latest.attempt };
}

export type RouteReport = {
  kind: WorkflowKind;
  subject: string;
  attempt: number | undefined;
  /** `progress` is a step that neither starts nor ends the run. */
  event: 'started' | 'progress' | 'succeeded' | 'failed' | 'cancelled';
  githubRunId?: number;
  workflowUrl?: string;
  reason?: string;
  /** The caller's own name for a failure, kept on the run row. */
  failureKind?: string;
  at: number;
};

/**
 * The module report for a route's report, or null when there is nothing to
 * pass on: no attempt, a progress step, or a started report with no GitHub
 * run id. A progress step that carries the run id counts as started, so a
 * lost started report is made up by the next step.
 */
export function workflowReportFor(input: RouteReport): WorkflowReport | null {
  if (input.attempt === undefined) return null;
  const base = {
    kind: input.kind,
    subject: input.subject,
    attempt: input.attempt,
    at: input.at,
  };
  const url = input.workflowUrl ? { workflowUrl: input.workflowUrl } : {};
  if (input.event === 'started' || input.event === 'progress') {
    if (input.githubRunId === undefined) return null;
    return {
      ...base,
      event: 'started',
      githubRunId: input.githubRunId,
      ...url,
    };
  }
  return {
    ...base,
    event: 'finished',
    outcome: input.event,
    ...(input.reason ? { reason: input.reason } : {}),
    ...(input.failureKind && input.event === 'failed' ? { failureKind: input.failureKind } : {}),
    ...(input.githubRunId !== undefined ? { githubRunId: input.githubRunId } : {}),
    ...url,
  };
}

/**
 * Passes a route's report to the module. A progress step only fills in a
 * started report for a run still waiting for one. Null when nothing was
 * passed on.
 */
export async function passWorkflowReport(ctx: MutationCtx, input: RouteReport): Promise<ReportResult | null> {
  const report = workflowReportFor(input);
  if (!report) return null;
  if (input.event === 'progress') {
    const run = await workflowRunFor(ctx, input.kind, input.subject, report.attempt);
    if (!run || run.status !== 'dispatched') return null;
  }
  return reportWorkflowRun(ctx, report);
}
