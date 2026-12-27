/**
 * Shipped merges the pull request (ADR-0009, decisions 7 to 13 and the
 * amendment of 2026-11-28). Pure rules, no Convex here.
 *
 * Peter moving a milestone with an open pull request to Shipped starts a merge
 * run. The Portal never merges itself: it starts a GitHub workflow and the
 * workflow reports back. The milestone stays Ready to Ship until the merge
 * succeeds. Merging never deploys.
 */

import { parsePullRequestRef, type PullRef } from './githubPull';
import { isPeterEmail } from './milestoneReview';

/** The workflow file that merges, dispatched on `main`. Starts with `DEPLOY_GITHUB_TOKEN` (A2). */
export const MERGE_WORKFLOW = 'portal-merge.yml';
/** The signed route the workflow reports to, with `DEPLOY_REPORT_SECRET` (A2). */
export const MERGE_RUN_PATH = '/merge-run';
/** A run with no report for this long is marked failed, not the branch's fault. */
export const MERGE_RUN_TIMEOUT_MS = 30 * 60 * 1000;

export const SHIP_ONLY_PETER = 'Only Peter can ship';
export const SHIP_MERGING = 'Merging…';
export const SHIP_RUNNING = 'A merge is already running';
/**
 * Refused while another milestone's merge on the same repository is waiting
 * to start. `portal-merge.yml` runs one merge at a time in one concurrency
 * group, and GitHub keeps only one waiting run in a group: a third run would
 * cancel the waiting one with no report. So the Portal starts at most one run
 * that has not started yet.
 */
export const SHIP_ANOTHER_WAITING = 'Another merge is waiting to start. Ship this one once it starts.';
export const SHIP_ANOTHER_RUNNING = 'Another merge on this repository is running. Ship this one once it finishes.';
export const SHIP_NOT_SET_UP = 'Shipping from the Portal is not set up yet';
export const SHIP_NOT_READY = 'Ship is available when the status is Ready to Ship';
export const SHIP_NEEDS_PULL = 'This milestone has no open pull request to merge.';
/** A merge cannot be undone from the Portal (decision 13). */
export const SHIP_MERGED_LOCKED = 'A merged milestone cannot leave Shipped';
export const SHIP_CONFIRM_TITLE = 'Ship this milestone?';
export const SHIP_CONFIRM_NOTE = 'This merges into main. It does not deploy. It cannot be undone.';
export const SHIP_BUTTON = 'Ship';
export const SHIP_RETRY = 'Retry';
/** What staff read once the code is on `main`: how it reaches production. */
export const SHIP_DEPLOY_LINE = 'On main · Not deployed · Peter presses Deploy to main on the project page';

/** The line under the status once the code is on `main`, as drawn on the status control (Figma 1357:9826). */
export const SHIP_DEPLOY_NOTE = 'On main. Not deployed. Peter presses Deploy to main on the project page.';
/** The same line on a project with no deploy set up. */
export const SHIP_ON_MAIN_NOTE = 'On main.';
/** The tag on the Shipped option other staff see on a milestone with an open pull request (A6). */
export const SHIP_PETER_ONLY_TAG = 'PETER ONLY';
export const SHIP_VIEW_LOG = 'View log';
export const SHIP_CONFIRM_MERGES = 'MERGES';
export const SHIP_CONFIRM_MERGES_TAIL = ' into main · squash, branch deleted';
export const SHIP_CONFIRM_CHECKS = 'CHECKS';
export const SHIP_CONFIRM_CHECKS_LINE = 'Type check, lint and tests on the merged code';
export const SHIP_FAILED = 'Couldn’t start the merge. Nothing changed. Try again.';

/** The first line of the confirm step (Figma 1306:32500). */
export function shipConfirmLead(milestoneName: string): string {
  return `${milestoneName} merges into main. Shipping counts as your approval.`;
}

/** The pull request link's text in the confirm step: "PR #212". A link that is not a pull request reads "Pull request". */
export function shipPullLabel(link: string | null | undefined): string {
  const pull = shipPullRef(link);
  return pull ? `PR #${pull.number}` : 'Pull request';
}

/**
 * What picking Shipped does for this person (decisions 8 and 12, A6). With no
 * open pull request it is the plain move for all staff. With one, Peter gets
 * the confirm step and other staff find the option disabled.
 */
export function shipPick(input: { status: string; prUrl?: string | null; isPeter: boolean }): 'plain' | 'confirm' | 'peter-only' {
  if (input.status === 'Shipped' || !input.prUrl?.trim()) return 'plain';
  return input.isPeter ? 'confirm' : 'peter-only';
}

export const MERGE_FAILED = 'Merge failed';
export const MERGE_CONFLICT = 'The branch conflicts with main.';
export const MERGE_CHECKS_FAILED = 'A check failed on the branch merged with main.';
export const MERGE_DID_NOT_START = 'The merge workflow did not start. Nothing merged.';
export const MERGE_NO_REPORT = 'The workflow did not report back.';
export const MERGE_WORKFLOW_FAILED = 'The merge workflow failed. Nothing merged.';
/**
 * GitHub never gave the Mac supervisor tests a macOS machine: the job ended
 * without running a step (run 52044347785). Nothing about the branch is wrong,
 * so it waits at Ready to Ship for Retry.
 */
export const MERGE_NO_MAC_MACHINE = 'GitHub did not give the Mac tests a machine. Nothing merged. Press Retry later.';
/** The task a branch fault adds before the milestone goes back to Building (decision 10). */
export const MERGE_FIX_TASK = 'Bring the branch up to date with main';

/** Who the Ask on a failed merge is from. The Ask is found again by this name. */
export const MERGE_ASK_AUTHOR = 'Ship';
/** The name on the status change when the branch sends the milestone back to Building. */
export const MERGE_ACTOR = 'Merge workflow';
export const SHIP_NO_RETRY = 'There is no failed merge to retry';

/** The Ask Peter reads when a merge failed for a reason that is not the branch's (A5). */
export function mergeAskBody(kind: MergeFailureKind, detail?: string | null, workflowUrl?: string | null): string {
  const extra = detail?.trim();
  // The capacity line already says what to do and the workflow has nothing to add.
  const line =
    kind === 'capacity'
      ? `${MERGE_FAILED} · ${MERGE_NO_MAC_MACHINE}`
      : `${MERGE_FAILED} · ${mergeFailureLine(kind)}${extra ? ` ${extra}` : ''} Press ${SHIP_RETRY} on the milestone.`;
  return [
    line,
    ...(workflowUrl ? [`Workflow log: ${workflowUrl}`] : []),
  ].join('\n');
}

/** What staff read on a project with no deploy set up: the code is on `main` and that is all. */
export const SHIP_ON_MAIN = 'On main';
/** The name on the note the merge leaves on the milestone. */
export const MERGE_NOTE_AUTHOR = MERGE_ACTOR;

/**
 * The how-to-deploy instruction once the Portal's merge is on `main`: the feed
 * line, the milestone note and the comment on the pull request all read this.
 * On a project with no deploy target it says only that the code is on `main`.
 * `.github/workflows/portal-merge.yml` writes the same words; change both.
 */
export function mergedByPortalLine(pullNumber: number, sha?: string | null, deployable = true): string {
  return `Pull request #${pullNumber} merged${sha ? ` · ${sha.slice(0, 7)}` : ''} · ${deployable ? SHIP_DEPLOY_LINE : SHIP_ON_MAIN}`;
}

/** The feed line for a pull request merged outside the Portal (decision 11). */
export function mergedOnGithubLine(pullNumber: number): string {
  return `Merged on GitHub · pull request #${pullNumber} · milestone is Shipped`;
}

export type MergeRunStatus = 'dispatching' | 'running' | 'failed';
export type MergeFailureKind = 'conflict' | 'checks' | 'capacity' | 'dispatch' | 'no_report' | 'workflow';
export type MergeReportEvent = 'started' | 'merged' | 'failed';

export function isMergeReportEvent(value: unknown): value is MergeReportEvent {
  return value === 'started' || value === 'merged' || value === 'failed';
}

export function isMergeFailureKind(value: unknown): value is MergeFailureKind {
  return (
    value === 'conflict' ||
    value === 'checks' ||
    value === 'capacity' ||
    value === 'dispatch' ||
    value === 'no_report' ||
    value === 'workflow'
  );
}

/**
 * True when one of the other merge runs still waiting to start (status
 * `dispatching`) is on the same repository as this pull request. Repository
 * names compare without case, as GitHub's do.
 */
export function anotherMergeWaiting(
  pull: Pick<PullRef, 'owner' | 'repo'>,
  waiting: readonly { prUrl?: string | null }[],
): boolean {
  const repo = `${pull.owner}/${pull.repo}`.toLowerCase();
  return waiting.some((other) => {
    const ref = shipPullRef(other.prUrl);
    return ref != null && `${ref.owner}/${ref.repo}`.toLowerCase() === repo;
  });
}

export function mergeRunActive(status: MergeRunStatus | null | undefined): boolean {
  return status === 'dispatching' || status === 'running';
}

/**
 * True when the milestone has a pull request that is not merged yet: a link is
 * stored and no merge time is. Shipped on such a milestone is the merge
 * (decision 8). With no link the plain move stands (decision 12).
 */
export function hasOpenPull(milestone: { prUrl?: string | null; mergedAt?: number | null }): boolean {
  return Boolean(milestone.prUrl?.trim()) && milestone.mergedAt == null;
}

/** Null when this person can ship a milestone with an open pull request. Only Peter can (decision 8, A6). */
export function shipActorError(email: string | null | undefined): string | null {
  return isPeterEmail(email) ? null : SHIP_ONLY_PETER;
}

/** The pull request a merge run merges, from the milestone's stored link. Null when it is not one on this repository. */
export function shipPullRef(link: string | null | undefined): PullRef | null {
  return link ? parsePullRequestRef(link) : null;
}

/**
 * The squash commit title (decision 9). The name goes to a workflow input, so
 * it is held to one line. With the pull request number it ends `(#12)`, as
 * GitHub's own squash titles do, so Deploy to main can match the commit.
 */
export function mergeSquashTitle(milestoneName: string, pullNumber?: number): string {
  const name = milestoneName.replace(/\s+/g, ' ').trim();
  const title = `${name} (Portal milestone: ${name})`;
  return pullNumber != null && Number.isInteger(pullNumber) && pullNumber > 0 ? `${title} (#${pullNumber})` : title;
}

export type MergeFault = 'branch' | 'not-branch';

/**
 * Whose fault a failed merge is. A conflict or a failed check is the branch's:
 * the Portal adds a task and the milestone goes back to Building (decision 10).
 * Anything else stays at Ready to Ship with an Ask on Peter and Retry (A5).
 * A kind the Portal does not know is never blamed on the branch.
 */
export function mergeFault(kind: MergeFailureKind | null | undefined): MergeFault {
  return kind === 'conflict' || kind === 'checks' ? 'branch' : 'not-branch';
}

/** The line staff read on a failed merge. */
export function mergeFailureLine(kind: MergeFailureKind | null | undefined): string {
  if (kind === 'conflict') return MERGE_CONFLICT;
  if (kind === 'checks') return MERGE_CHECKS_FAILED;
  if (kind === 'capacity') return MERGE_NO_MAC_MACHINE;
  if (kind === 'dispatch') return MERGE_DID_NOT_START;
  if (kind === 'no_report') return MERGE_NO_REPORT;
  return MERGE_WORKFLOW_FAILED;
}

/**
 * The milestone's merge run now (ADR-0014): the Workflow run module's latest
 * merge row, or, for a run dispatched before the module (decision 13), the
 * old `mergeRun*` fields until that run ends. Null when no merge is in hand:
 * no run, a merged pull request, or a run that succeeded.
 */
export type MergeRunNow = {
  status: MergeRunStatus;
  attempt: number;
  failureKind?: MergeFailureKind;
  /** The line staff read on a failed run. */
  failureReason?: string;
  workflowUrl?: string;
  /** True when the run lives on the old milestone fields. */
  legacy: boolean;
};

/** The old merge run fields on a milestone, read only for a run from before the module. */
export type LegacyMergeFields = {
  mergedAt?: number | null;
  mergeRunStatus?: MergeRunStatus | null;
  mergeRunAttempt?: number | null;
  mergeRunFailureKind?: MergeFailureKind | null;
  mergeRunFailureReason?: string | null;
  mergeRunWorkflowUrl?: string | null;
};

/** The parts of a `workflowRuns` row the merge reads. */
export type MergeWorkflowRow = {
  attempt: number;
  status: 'dispatched' | 'running' | 'finished';
  outcome?: 'succeeded' | 'failed' | 'cancelled' | 'did_not_start' | 'no_report' | 'timed_out';
  failureKind?: string;
  workflowUrl?: string;
};

/** How a finished module run reads as a merge failure. */
export function mergeFailureKindOf(row: Pick<MergeWorkflowRow, 'outcome' | 'failureKind'>): MergeFailureKind {
  if (row.outcome === 'did_not_start') return 'dispatch';
  if (row.outcome === 'no_report' || row.outcome === 'timed_out') return 'no_report';
  if (row.outcome === 'failed' && isMergeFailureKind(row.failureKind)) return row.failureKind;
  return 'workflow';
}

/**
 * Picks the merge run in hand. The old fields win only while they hold a run
 * and no module row has the same or a later attempt.
 */
export function currentMergeRun(milestone: LegacyMergeFields, row: MergeWorkflowRow | null): MergeRunNow | null {
  if (milestone.mergedAt != null) return null;
  const legacyAttempt = milestone.mergeRunAttempt ?? 0;
  if (milestone.mergeRunStatus != null && (!row || row.attempt < legacyAttempt)) {
    return {
      status: milestone.mergeRunStatus,
      attempt: milestone.mergeRunAttempt ?? 1,
      ...(milestone.mergeRunFailureKind ? { failureKind: milestone.mergeRunFailureKind } : {}),
      ...(milestone.mergeRunFailureReason?.trim() ? { failureReason: milestone.mergeRunFailureReason.trim() } : {}),
      ...(milestone.mergeRunWorkflowUrl ? { workflowUrl: milestone.mergeRunWorkflowUrl } : {}),
      legacy: true,
    };
  }
  if (!row) return null;
  const url = row.workflowUrl ? { workflowUrl: row.workflowUrl } : {};
  if (row.status === 'dispatched') return { status: 'dispatching', attempt: row.attempt, ...url, legacy: false };
  if (row.status === 'running') return { status: 'running', attempt: row.attempt, ...url, legacy: false };
  if (row.outcome === 'succeeded') return null;
  const kind = mergeFailureKindOf(row);
  return {
    status: 'failed',
    attempt: row.attempt,
    failureKind: kind,
    failureReason: mergeFailureLine(kind),
    ...url,
    legacy: false,
  };
}

/** The old merge run fields a milestone still holds, each set to undefined. Null when it holds none. */
export function clearedLegacyMergeFields(milestone: {
  mergeRunStatus?: unknown;
  mergeRunAttempt?: unknown;
  mergeRunStartedAt?: unknown;
  mergeRunWorkflowUrl?: unknown;
  mergeRunFailureKind?: unknown;
  mergeRunFailureReason?: unknown;
}): Partial<Record<keyof typeof milestone, undefined>> | null {
  const keys = [
    'mergeRunStatus',
    'mergeRunAttempt',
    'mergeRunStartedAt',
    'mergeRunWorkflowUrl',
    'mergeRunFailureKind',
    'mergeRunFailureReason',
  ] as const;
  const patch: Partial<Record<(typeof keys)[number], undefined>> = {};
  for (const key of keys) if (milestone[key] != null) patch[key] = undefined;
  return Object.keys(patch).length > 0 ? patch : null;
}

/** The merge run as stored on the milestone. Null when no merge is in hand. */
export type MergeRunState = {
  status: MergeRunStatus;
  attempt: number;
  failureKind?: MergeFailureKind;
};

export type MergeReport = {
  event: MergeReportEvent;
  /** The attempt the workflow was started for. */
  attempt: number;
  /** Read on `failed` only. Anything unknown counts as `workflow`. */
  kind?: unknown;
};

export type MergeReportResult =
  | { changed: false }
  | { changed: true; outcome: 'running' }
  /** The pull request is on `main`: the run is cleared and the milestone is Shipped. */
  | { changed: true; outcome: 'merged' }
  | { changed: true; outcome: 'failed'; kind: MergeFailureKind; fault: MergeFault; reason: string };

/**
 * What one workflow report does to a merge run. A report with no run, for an
 * older attempt, or that repeats what is stored changes nothing. Reports only
 * move forward: a late `started` never undoes a failure.
 *
 * `merged` is the exception. The code is on `main` and that cannot be undone,
 * so it lands whatever the stored run says, including a run already timed out
 * and a run retried since.
 */
export function applyMergeReport(run: MergeRunState | null | undefined, report: MergeReport): MergeReportResult {
  if (!run) return { changed: false };
  if (report.event === 'merged') return { changed: true, outcome: 'merged' };
  if (report.attempt !== run.attempt || !mergeRunActive(run.status)) return { changed: false };
  if (report.event === 'started') {
    return run.status === 'running' ? { changed: false } : { changed: true, outcome: 'running' };
  }
  const kind: MergeFailureKind = isMergeFailureKind(report.kind) ? report.kind : 'workflow';
  return { changed: true, outcome: 'failed', kind, fault: mergeFault(kind), reason: mergeFailureLine(kind) };
}

/** True when an active run has gone this long with no end: mark it failed with `no_report`. */
export function mergeRunTimedOut(run: { status: MergeRunStatus; startedAt: number }, now: number): boolean {
  return mergeRunActive(run.status) && now - run.startedAt >= MERGE_RUN_TIMEOUT_MS;
}

export function mergeReportUrl(siteUrl: string): string {
  return `${siteUrl.replace(/\/+$/, '')}${MERGE_RUN_PATH}`;
}
