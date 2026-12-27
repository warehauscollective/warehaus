/**
 * Writes for the milestone grilling step. Shared by the staff mutations in
 * `milestones.ts` and the staff API (`save_milestone_brief`). Rules live in
 * `milestoneGrill.ts`.
 */

import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { queuePlanning } from '../planningQueue';
import { syncPlanningJob } from './runQueue';
import { finishGrillDecision, saveBriefDecision, startGrillDecision } from './milestoneGrill';

type Result = { ok: true; wrote: boolean; planningQueued?: boolean } | { ok: false; reason: string };

export async function startGrilling(ctx: MutationCtx, milestone: Doc<'milestones'>, by: string, now: number): Promise<Result> {
  const decision = startGrillDecision({ status: milestone.status, planning: milestone.planning ?? null, grill: milestone.grill ?? null });
  if (!decision.ok) return decision;
  if (!decision.wrote) return { ok: true, wrote: false };
  await ctx.db.patch(milestone._id, {
    grill: { status: 'open', brief: milestone.grill?.brief ?? '', updatedAt: now, by },
    // A queued plan waits for the answers. Finishing grilling queues it again.
    ...(decision.dequeue ? { planning: undefined, planningIteration: undefined, loopChangedAt: now } : {}),
  });
  if (decision.dequeue) await syncPlanningJob(ctx, { ...milestone, planning: undefined }, now);
  return { ok: true, wrote: true };
}

export async function saveMilestoneBrief(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  brief: string,
  by: string,
  now: number,
): Promise<Result> {
  const decision = saveBriefDecision({ status: milestone.status, grill: milestone.grill ?? null }, brief);
  if (!decision.ok) return decision;
  if (!decision.wrote) return { ok: true, wrote: false };
  await ctx.db.patch(milestone._id, { grill: { status: decision.grillStatus, brief: decision.brief, updatedAt: now, by } });
  return { ok: true, wrote: true };
}

export async function finishGrilling(ctx: MutationCtx, milestone: Doc<'milestones'>, by: string, now: number): Promise<Result> {
  const decision = finishGrillDecision({ grill: milestone.grill ?? null });
  if (!decision.ok) return decision;
  const grill = { status: 'done' as const, brief: milestone.grill?.brief ?? '', updatedAt: now, by };
  await ctx.db.patch(milestone._id, { grill });
  if (milestone.status !== 'Planning') return { ok: true, wrote: true, planningQueued: false };
  // queuePlanning writes nothing when tasks already exist, so only a milestone with no tasks is planned.
  const queued = await queuePlanning(ctx, { ...milestone, grill }, { now, regenerate: milestone.planningReplace === true });
  return { ok: true, wrote: true, planningQueued: queued.enqueued };
}
