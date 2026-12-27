/**
 * The review preview's workflow run (ADR-0009 decision 2, ADR-0014). One
 * dispatch of portal-review-preview.yml pushes the branch's backend to shared
 * dev (the `backend` job) and then builds the Vercel branch preview (the
 * `preview` job). It starts through the Workflow run module as one
 * `preview_build` run per attempt, one at a time per milestone.
 *
 * The started report comes from the preview job, after the backend job, so
 * the start window covers that job too: the backend job's fifteen-minute
 * limit, and as long again waiting behind another branch's push in the
 * workflow's one shared-dev concurrency group. The Vercel preview delete is
 * not a workflow run and keeps its own backoff.
 */

import type { Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { previewDispatchStore } from './reviewPreview';
import { START_WITHIN_MS, previewConcurrencyKey, startWorkflowRun, type StartResult } from './workflowRun';

export const PREVIEW_REPO = 'warehauscollective/warehaus';
export const PREVIEW_WORKFLOW = 'portal-review-preview.yml';

const MINUTE = 60_000;
/** The backend job's limit, and as long again queued behind another branch's push. */
export const PREVIEW_BACKEND_WAIT_MS = 30 * MINUTE;

export const PREVIEW_RUN_BUSY = 'A preview build is already running for this milestone.';

/**
 * Starts one preview run for a pull request. Refused (`busy`) while this
 * milestone's previous preview run is still active. Shared dev names itself
 * as the store so the link comes back to its own milestone; production is the
 * workflow's default.
 */
export async function startPreviewRun(
  ctx: MutationCtx,
  input: { milestoneId: Id<'milestones'>; prNumber: number; at: number },
): Promise<StartResult> {
  return startWorkflowRun(ctx, {
    kind: 'preview_build',
    subject: input.milestoneId,
    concurrencyKey: previewConcurrencyKey(input.milestoneId),
    repo: PREVIEW_REPO,
    workflow: PREVIEW_WORKFLOW,
    ref: 'main',
    inputs: {
      pr_number: String(input.prNumber),
      milestone_id: input.milestoneId,
      ...previewDispatchStore(process.env.CONVEX_CLOUD_URL),
    },
    policy: { startWithinMs: START_WITHIN_MS + PREVIEW_BACKEND_WAIT_MS },
    at: input.at,
  });
}
