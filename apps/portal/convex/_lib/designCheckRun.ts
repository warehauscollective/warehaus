/**
 * The Product Design Lead check as a runner job (decision 0021). A visual
 * milestone at Ready to Ship whose design check is still pending is handed to
 * a runner as a `design_check` run, beside planning and task runs. Only a
 * runner on protocol 6 is handed one. This file decides when a milestone is
 * due a check and what the runner is told. Pure.
 */

import { DESIGN_CHECK_FRAMES, DESIGN_CHECK_PROTOCOL } from '@warehaus/runner-protocol';
import { eventSummary } from './agentRun';

/** Newest runs on a milestone read to decide a design check claim. */
export const DESIGN_CHECK_RUN_SCAN = 5;

export const DESIGN_CHECK_NOT_A_CHECK = 'That run is not a design check';
/** A result that arrived after the milestone left Ready to Ship, or after the check got its result another way. */
export const DESIGN_CHECK_NOT_WANTED = 'The milestone is no longer waiting for a design check';
export const DESIGN_CHECK_DEFAULT_FAILURE = 'The design check could not run';

/** Whether a runner on this protocol version is handed design checks. An older runner never is. */
export function runnerTakesDesignChecks(protocolVersion: number | null | undefined): boolean {
  return (protocolVersion ?? 1) >= DESIGN_CHECK_PROTOCOL;
}

export type DesignCheckMilestone = {
  status: string;
  archivedAt?: number | null;
  designCheck?: string | null;
};

/**
 * The cheap half of the rule, from the milestone row alone: at Ready to Ship,
 * not archived, and no result yet. A missing `designCheck` is pending.
 */
export function designCheckPending(milestone: DesignCheckMilestone): boolean {
  if (milestone.status !== 'Ready to Ship' || milestone.archivedAt != null) return false;
  return (milestone.designCheck ?? 'pending') === 'pending';
}

export type DesignCheckRunRow = { kind: string; status: string; startedAt: number };

export type DesignCheckClaim =
  | { claim: true }
  | { claim: false; why: 'not_pending' | 'not_visual' | 'busy' | 'could_not_run' };

/**
 * Whether a runner may take this milestone's design check now.
 * - The milestone is at Ready to Ship with the check pending, and is visual
 *   (it has a design task).
 * - No run is going on it: one run per milestone at a time.
 * - The last check of this stay at Ready to Ship did not end as "could not
 *   run". A check that cannot run is not started again on every claim; the
 *   next entry into Ready to Ship gets a new one. A check handed back or
 *   closed by the stuck sweep (cancelled) is taken again.
 */
export function designCheckClaim(input: {
  milestone: DesignCheckMilestone & { statusChangedAt?: number | null };
  visual: boolean;
  /** The milestone's newest runs. */
  runs: readonly DesignCheckRunRow[];
}): DesignCheckClaim {
  if (!designCheckPending(input.milestone)) return { claim: false, why: 'not_pending' };
  if (input.runs.some((run) => run.status === 'running')) return { claim: false, why: 'busy' };
  const since = input.milestone.statusChangedAt ?? 0;
  const last = [...input.runs]
    .filter((run) => run.kind === 'design_check' && run.startedAt >= since)
    .sort((a, b) => b.startedAt - a.startedAt)[0];
  if (last?.status === 'failed') return { claim: false, why: 'could_not_run' };
  if (!input.visual) return { claim: false, why: 'not_visual' };
  return { claim: true };
}

/**
 * What the runner is told about the check, beside the milestone: which
 * iteration it checks, the four frames to screenshot, the Figma screens to
 * compare with, and the build under review.
 */
export function designCheckPayload(milestone: {
  iteration?: number | null;
  figmaFrameUrls?: readonly string[] | null;
  previewUrl?: string | null;
  previewCommit?: string | null;
}) {
  return {
    iteration: milestone.iteration ?? 1,
    frames: DESIGN_CHECK_FRAMES.map((frame) => ({ ...frame })),
    figmaFrameUrls: [...(milestone.figmaFrameUrls ?? [])],
    /** The Vercel branch preview, when one is attached. The runner can also build the branch itself. */
    previewUrl: milestone.previewUrl?.trim() || null,
    commit: milestone.previewCommit?.trim() || null,
  };
}

/** The feed line when a runner takes the check. The frame's sample copy: "Design check started on <runner>". */
export function designCheckStartedLine(runnerId: string): string {
  return `Design check started on ${runnerId}`;
}

/** Why a check could not run, masked and cut down like every feed line. */
export function designCheckFailureReason(value: unknown): string {
  const summary = eventSummary(typeof value === 'string' && value.trim() ? value : DESIGN_CHECK_DEFAULT_FAILURE);
  return summary.ok ? summary.summary : DESIGN_CHECK_DEFAULT_FAILURE;
}
