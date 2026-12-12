/**
 * The Product Design Lead check as a runner job (decision 0021). A visual
 * milestone at Ready to Ship whose design check is still pending is handed to
 * a runner as a `design_check` run, beside planning and task runs. Only a
 * runner on protocol 6 is handed one. This file decides when a milestone is
 * due a check and what the runner is told. Pure.
 */

import { DESIGN_CHECK_FRAMES, DESIGN_CHECK_PROTOCOL, type DesignCheckFinding, type DesignCheckScreen } from '@warehaus/runner-protocol';
import { eventSummary } from './agentRun';
import type { RunnerSource } from './sourceLinks';

/** Newest runs on a milestone read to decide a design check claim. */
export const DESIGN_CHECK_RUN_SCAN = 5;

export const DESIGN_CHECK_NOT_A_CHECK = 'That run is not a design check';
/** A result that arrived after the milestone left Ready to Ship, or after the check got its result another way. */
export const DESIGN_CHECK_NOT_WANTED = 'The milestone is no longer waiting for a design check';
export const DESIGN_CHECK_DEFAULT_FAILURE = 'The design check could not run';
/** The name on the status change a failed check makes. */
export const DESIGN_CHECK_ACTOR = 'Product Design Lead check';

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

/** The most tasks the runner is told about, so a finding can name the one it revises. */
export const DESIGN_CHECK_TASK_LIST_MAX = 40;

/** A milestone task as the check needs it. */
export type DesignCheckTaskRow = {
  name: string;
  milestoneOrder?: number | null;
  parentTaskId?: unknown;
  archivedAt?: number | null;
  stage?: string | null;
  kind?: string | null;
  lastCommitSha?: string | null;
};

/** The number staff and the runner see on a task: "Task 05" is 5. */
export function taskNumber(task: { milestoneOrder?: number | null }): number {
  return (task.milestoneOrder ?? 0) + 1;
}

/** A task a finding can revise: top level, not archived, not Parked. */
function revisable(task: DesignCheckTaskRow): boolean {
  return !task.parentTaskId && task.archivedAt == null && task.stage !== 'Parked';
}

/** The tasks the runner is shown, by number: what each built and the commit it left. */
export function designCheckTaskList(tasks: readonly DesignCheckTaskRow[]) {
  return tasks
    .filter(revisable)
    .map((task) => ({
      number: taskNumber(task),
      title: task.name,
      kind: task.kind === 'design' ? ('design' as const) : ('build' as const),
      commit: task.lastCommitSha?.trim() || null,
    }))
    .sort((a, b) => a.number - b.number)
    .slice(0, DESIGN_CHECK_TASK_LIST_MAX);
}

/**
 * The task a finding revises: the one task with the number the finding
 * names. No number, no such task, or two tasks sharing the number: none. The
 * Portal never guesses a task for a finding.
 */
export function revisedTask<T extends DesignCheckTaskRow>(tasks: readonly T[], number: number | null | undefined): T | null {
  if (number == null) return null;
  const matches = tasks.filter((task) => revisable(task) && taskNumber(task) === number);
  return matches.length === 1 ? (matches[0] as T) : null;
}

const TASK_TITLE_MAX = 80;

function frameLabel(id: string): string {
  return DESIGN_CHECK_FRAMES.find((frame) => frame.id === id)?.label ?? id;
}

export type FindingTaskDraft = { name: string; description: string };

/**
 * The iteration task a failed check adds for one finding (decision 0021).
 * The title is "Iteration N: <finding>", as on a change request. The detail
 * says where it was found and which task it revises.
 */
export function findingTaskDraft(input: {
  finding: DesignCheckFinding;
  /** The iteration the check looked at. */
  checkedIteration: number;
  /** The iteration the task belongs to. */
  nextIteration: number;
  screens: readonly DesignCheckScreen[];
  revises: { name: string; milestoneOrder?: number | null } | null;
}): FindingTaskDraft {
  const { finding } = input;
  const text = finding.text.length > TASK_TITLE_MAX ? `${finding.text.slice(0, TASK_TITLE_MAX - 3)}…` : finding.text;
  const screen = input.screens.find((row) => row.screen === finding.screen);
  const lines = [
    `The Product Design Lead check on iteration ${input.checkedIteration} found that the build does not match Figma.`,
    '',
    `Finding: ${finding.text}`,
    `Frame: ${frameLabel(finding.frame)}`,
    `Screen: ${finding.screen}${screen?.path ? ` (${screen.path})` : ''}`,
    ...(screen?.figma ? [`Figma: ${screen.figma}`] : []),
    ...(input.revises
      ? [`Revises: Task ${String(taskNumber(input.revises)).padStart(2, '0')} · ${input.revises.name}`]
      : []),
  ];
  return { name: `Iteration ${input.nextIteration}: ${text}`, description: lines.join('\n') };
}

/**
 * What the runner is told about the check, beside the milestone: which
 * iteration it checks, the four frames to screenshot, the Figma screens to
 * compare with, the build under review, and the milestone's tasks, so a
 * finding can name the one it revises. `sources` are the project's source
 * links (and the milestone's Figma link), read beside the frames as the
 * reference files.
 */
export function designCheckPayload(
  milestone: {
    iteration?: number | null;
    figmaFrameUrls?: readonly string[] | null;
    previewUrl?: string | null;
    previewCommit?: string | null;
  },
  tasks: readonly DesignCheckTaskRow[] = [],
  sources: readonly RunnerSource[] = [],
) {
  return {
    iteration: milestone.iteration ?? 1,
    frames: DESIGN_CHECK_FRAMES.map((frame) => ({ ...frame })),
    figmaFrameUrls: [...(milestone.figmaFrameUrls ?? [])],
    sources: sources.map((source) => ({ ...source })),
    tasks: designCheckTaskList(tasks),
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
