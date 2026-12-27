/**
 * The switch-over to the Workflow run module (ADR-0014 decision 13). New
 * merge and preview runs live on their `workflowRuns` row from the release
 * that ships the module; a run dispatched before it finishes on the old
 * milestone fields. Once no old run is in hand, the old fields are cleared
 * (`workflowRuns.clearOldRunFields`), and then a later release drops them
 * from the schema.
 *
 * The old fields:
 * - milestones: `mergeRunStatus`, `mergeRunAttempt`, `mergeRunStartedAt`,
 *   `mergeRunWorkflowUrl`, `mergeRunFailureKind`, `mergeRunFailureReason`,
 *   and the preview build's `previewBuildAttempt` and `previewBuildAt`.
 *   `previewBuild` stays: it is the review card's phase, not the run.
 * - deployRuns: `macFailure`, the Mac app step's reason from before
 *   `failureReason`. It moves into `failureReason` before it is cleared.
 */

import { clearedLegacyMergeFields, currentMergeRun, mergeRunActive, type LegacyMergeFields, type MergeWorkflowRow } from './shipMerge';
import { isMacStep, type DeployStep } from './deploy';

export type OldRunHold = 'merge_running' | 'merge_retry' | 'preview_build';

export type OldMilestonePlan = {
  /** Fields to clear, each undefined. Null when there is nothing to clear. */
  patch: Record<string, undefined> | null;
  /** Old runs still in hand, which keep their fields until they end. */
  holds: OldRunHold[];
};

/**
 * What the switch-over clears on one milestone. An old merge run keeps its
 * fields while it waits or runs, and while it failed at Ready to Ship (Retry
 * and the failure line read them). An old preview build attempt and time stay
 * while the card shows a build and no preview run row has replaced them.
 */
export function oldMilestoneFieldsPlan(
  milestone: LegacyMergeFields & {
    status: string;
    mergeRunStartedAt?: number | null;
    previewBuild?: string | null;
    previewBuildAttempt?: number | null;
    previewBuildAt?: number | null;
  },
  rows: { merge: MergeWorkflowRow | null; previewBuild: { attempt: number } | null },
): OldMilestonePlan {
  const holds: OldRunHold[] = [];
  const patch: Record<string, undefined> = {};

  const merge = currentMergeRun(milestone, rows.merge);
  const oldMerge = merge?.legacy ? merge : null;
  if (oldMerge && mergeRunActive(oldMerge.status)) holds.push('merge_running');
  else if (oldMerge && oldMerge.status === 'failed' && milestone.status === 'Ready to Ship') holds.push('merge_retry');
  else Object.assign(patch, clearedLegacyMergeFields(milestone) ?? {});

  const oldPreview = milestone.previewBuildAttempt != null || milestone.previewBuildAt != null;
  if (oldPreview) {
    if (milestone.previewBuild && !rows.previewBuild) holds.push('preview_build');
    else {
      if (milestone.previewBuildAttempt != null) patch.previewBuildAttempt = undefined;
      if (milestone.previewBuildAt != null) patch.previewBuildAt = undefined;
    }
  }
  return { patch: Object.keys(patch).length > 0 ? patch : null, holds };
}

/** What the switch-over writes on one deploy run: `macFailure` moves into `failureReason`, then goes. */
export function oldDeployFieldsPatch(run: {
  step?: DeployStep;
  failureReason?: string;
  macFailure?: string;
}): { macFailure: undefined; failureReason?: string } | null {
  if (run.macFailure === undefined) return null;
  const keep = run.failureReason === undefined && isMacStep(run.step) && run.macFailure.trim() ? run.macFailure : undefined;
  return { macFailure: undefined, ...(keep ? { failureReason: keep } : {}) };
}
