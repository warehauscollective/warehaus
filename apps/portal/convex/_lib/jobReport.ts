/**
 * One report route (ADR-0015 decision 9). A protocol 11 runner ends or
 * updates any job with `POST /agent/report`:
 *
 *   { jobId, attempt, outcome: { status, ...fields }, agent? }
 *
 * `jobId` and `attempt` are what the claim answer named. A report for an
 * older attempt is ignored: the job went back to the queue and another try
 * owns it now. The job's own kind picks the handler; `outcome.status` says
 * what happened:
 *
 * - task (a Claude Code build job's run): `done` (commitSha), `blocked` or
 *   `failed` (reason, cause, output), with prUrl and figmaFrameUrls as before,
 *   and from a design task figmaLinks (names) and library (ADR-0018).
 * - build (Cursor): `started`, `running`, `finished` or `failed`, with
 *   agentId, agentUrl, tasks, prUrl and reason.
 * - planning: `planned` (tasks) or `failed` (reason).
 * - design_check: `checked` (result, screens, findings, screenshots) or
 *   `failed` (reason).
 * - grilling: `round` (questions, or done with summary; saves) or `failed`.
 * - deploy_resolve: `diagnosed` (category, summary, nextAction, plan,
 *   expectedFiles, manualSteps) or `failed` (reason).
 * - assist: `answered` (text) or `failed` (error).
 * - every kind but build: `released` (reason) hands the job back untouched
 *   after a usage limit; it keeps its attempt.
 *
 * Pure: `jobReportRoute` turns the report into the handler and its fields,
 * and the HTTP route calls that handler with the job id and attempt.
 */

import type { Doc } from '../_generated/dataModel';

/** Answer to a report for an attempt that is no longer the job's. The route turns it into `ignored`. */
export const REPORT_OLD_ATTEMPT = 'That report is for an older attempt of the job';
export const REPORT_JOB_INVALID = 'A report names its jobId and attempt';
export const REPORT_OUTCOME_INVALID = 'A report needs an outcome with a status this job kind knows';

type Fields = Record<string, unknown>;

export type JobReportRoute =
  | { handler: 'completeTask'; fields: Fields }
  | { handler: 'reportBuild'; fields: Fields }
  | { handler: 'writePlannedTasks'; fields: Fields }
  | { handler: 'failPlanning'; fields: Fields }
  | { handler: 'reportDesignCheck'; fields: Fields }
  | { handler: 'failDesignCheck'; fields: Fields }
  | { handler: 'reportGrillRound'; fields: Fields }
  | { handler: 'failGrilling'; fields: Fields }
  | { handler: 'reportDeployResolve'; fields: Fields }
  | { handler: 'releaseRun'; fields: Fields }
  | { handler: 'assistReport'; fields: Fields };

export type JobReportHandler = JobReportRoute['handler'];

/** The job id and attempt from a report body, or null when either is missing or malformed. */
export function reportJob(body: Fields): { jobId: string; attempt: number } | null {
  const jobId = typeof body.jobId === 'string' ? body.jobId.trim() : '';
  const attempt = body.attempt;
  if (!jobId || jobId.length > 64) return null;
  if (typeof attempt !== 'number' || !Number.isInteger(attempt) || attempt < 1 || attempt > 1000) return null;
  return { jobId, attempt };
}

/** Only the named keys that are present, so an absent field stays absent. */
function pick(outcome: Fields, keys: readonly string[]): Fields {
  const out: Fields = {};
  for (const key of keys) if (outcome[key] !== undefined) out[key] = outcome[key];
  return out;
}

function withAgent(fields: Fields, agent: unknown): Fields {
  return agent === undefined ? fields : { ...fields, agent };
}

/**
 * The handler for a report on a job of `kind`, and the fields it takes
 * besides the runner, job id and attempt. Null when the outcome is not one
 * this kind has.
 */
export function jobReportRoute(kind: Doc<'agentRuns'>['kind'], outcome: unknown, agent?: unknown): JobReportRoute | null {
  if (outcome == null || typeof outcome !== 'object' || Array.isArray(outcome)) return null;
  const o = outcome as Fields;
  const status = typeof o.status === 'string' ? o.status : '';
  if (!status) return null;
  if (status === 'released' && kind !== 'build' && kind !== 'assist') {
    return { handler: 'releaseRun', fields: withAgent(pick(o, ['reason']), agent) };
  }
  switch (kind) {
    case 'task':
      if (status !== 'done' && status !== 'blocked' && status !== 'failed') return null;
      return {
        handler: 'completeTask',
        fields: withAgent(
          { status, ...pick(o, ['commitSha', 'reason', 'prUrl', 'figmaFrameUrls', 'figmaLinks', 'library', 'cause', 'output']) },
          agent,
        ),
      };
    case 'build':
      return { handler: 'reportBuild', fields: { status, ...pick(o, ['agentId', 'agentUrl', 'tasks', 'prUrl', 'reason']) } };
    case 'planning':
      if (status === 'planned') return { handler: 'writePlannedTasks', fields: withAgent({ tasks: o.tasks ?? null }, agent) };
      if (status === 'failed') return { handler: 'failPlanning', fields: withAgent(pick(o, ['reason']), agent) };
      return null;
    case 'design_check':
      // The check's own fields are read and cut down by designCheckReport, as from /agent/complete.
      if (status === 'checked' && o.result !== undefined) return { handler: 'reportDesignCheck', fields: withAgent({ report: o }, agent) };
      if (status === 'failed') return { handler: 'failDesignCheck', fields: withAgent(pick(o, ['reason']), agent) };
      return null;
    case 'grilling':
      if (status === 'round') return { handler: 'reportGrillRound', fields: withAgent(pick(o, ['questions', 'done', 'summary', 'saves']), agent) };
      if (status === 'failed') return { handler: 'failGrilling', fields: withAgent(pick(o, ['reason']), agent) };
      return null;
    case 'deploy_resolve':
      if (status === 'diagnosed') {
        return {
          handler: 'reportDeployResolve',
          fields: withAgent(
            { diagnosis: { category: o.category, summary: o.summary, nextAction: o.nextAction, ...pick(o, ['plan', 'expectedFiles', 'manualSteps']) } },
            agent,
          ),
        };
      }
      if (status === 'failed') return { handler: 'reportDeployResolve', fields: withAgent(pick(o, ['reason']), agent) };
      return null;
    case 'assist':
      if (status === 'answered') return { handler: 'assistReport', fields: pick(o, ['text']) };
      if (status === 'failed') return { handler: 'assistReport', fields: { error: typeof o.error === 'string' ? o.error : 'failed' } };
      return null;
  }
}
