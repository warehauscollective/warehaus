/**
 * The optional milestone grilling step. Staff open it on an Idea or Planning
 * milestone, a grilling session (Grok, Claude, or a person) saves the settled
 * answers as the milestone brief, and staff finish it. While it is open no
 * planning run is queued. The brief goes to the planner and to every task run.
 */

import type { Doc } from '../_generated/dataModel';

/** The brief is at most 8 KB of UTF-8. */
export const MILESTONE_BRIEF_MAX_BYTES = 8 * 1024;

export const GRILL_WRONG_STATUS = 'Grilling can start only on an Idea or Planning milestone.';
export const GRILL_PLAN_RUNNING = 'A plan is being written. Start grilling after it lands.';
export const GRILL_NOT_OPEN = 'Grilling is not open on this milestone.';
export const BRIEF_TOO_LONG = 'The milestone brief is longer than 8 KB.';
export const BRIEF_SHIPPED = 'A shipped milestone takes no brief.';

export type MilestoneGrill = NonNullable<Doc<'milestones'>['grill']>;

type GrillInput = { status: string; planning?: string | null; grill?: MilestoneGrill | null };

export function briefBytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * Start grilling. A milestone already grilling writes nothing. A queued plan
 * is taken off the queue (`dequeue`) and queued again when grilling finishes.
 */
export function startGrillDecision(
  input: GrillInput,
): { ok: true; wrote: false } | { ok: true; wrote: true; dequeue: boolean } | { ok: false; reason: string } {
  if (input.status !== 'Idea' && input.status !== 'Planning') return { ok: false, reason: GRILL_WRONG_STATUS };
  if (input.grill?.status === 'open') return { ok: true, wrote: false };
  if (input.planning === 'running') return { ok: false, reason: GRILL_PLAN_RUNNING };
  return { ok: true, wrote: true, dequeue: input.planning === 'queued' };
}

/**
 * Save the brief. Trimmed, at most 8 KB. The same text writes nothing. A brief
 * saved with no grilling open is stored as done, so it holds no planning.
 */
export function saveBriefDecision(
  input: { status: string; grill?: MilestoneGrill | null },
  brief: string,
): { ok: true; wrote: false } | { ok: true; wrote: true; brief: string; grillStatus: 'open' | 'done' } | { ok: false; reason: string } {
  if (input.status === 'Shipped') return { ok: false, reason: BRIEF_SHIPPED };
  const text = brief.trim();
  if (briefBytes(text) > MILESTONE_BRIEF_MAX_BYTES) return { ok: false, reason: BRIEF_TOO_LONG };
  if (input.grill && input.grill.brief === text) return { ok: true, wrote: false };
  if (!input.grill && text === '') return { ok: true, wrote: false };
  return { ok: true, wrote: true, brief: text, grillStatus: input.grill?.status ?? 'done' };
}

/** Finish grilling. Only an open grilling finishes. */
export function finishGrillDecision(input: { grill?: MilestoneGrill | null }): { ok: true } | { ok: false; reason: string } {
  if (input.grill?.status !== 'open') return { ok: false, reason: GRILL_NOT_OPEN };
  return { ok: true };
}

/** True while grilling holds planning. */
export function grillHoldsPlanning(milestone: { grill?: MilestoneGrill | null }): boolean {
  return milestone.grill?.status === 'open';
}

/** The brief a runner is given: the saved text, or null when there is none. */
export function milestoneBrief(milestone: { grill?: MilestoneGrill | null }): string | null {
  const text = milestone.grill?.brief?.trim() ?? '';
  return text === '' ? null : text;
}
