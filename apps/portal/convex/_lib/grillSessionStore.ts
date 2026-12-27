/**
 * Reads and writes for grilling sessions. Rules live in `grillSession.ts`.
 * Every read is indexed and returns the target's latest session only.
 */

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { agentRepo } from './agentRun';
import {
  answerRoundDecision,
  cancelSessionDecision,
  carriedRounds,
  nextRoundDecision,
  requestFinishDecision,
  startSessionDecision,
  type GrillAnswer,
} from './grillSession';
import { startGrilling } from './milestoneGrillStore';
import { syncGrillJobOf } from './runQueue';

export type GrillTarget = { kind: 'milestone'; milestoneId: Id<'milestones'> } | { kind: 'project'; projectId: Id<'projects'> };

type Fail = { ok: false; reason: string };

export const TARGET_NOT_FOUND = 'The milestone or project for this grilling session was not found.';

/** The target's latest session, or null. One indexed read. */
export async function latestSessionForTarget(ctx: QueryCtx | MutationCtx, target: GrillTarget): Promise<Doc<'grillSessions'> | null> {
  if (target.kind === 'milestone') {
    return ctx.db
      .query('grillSessions')
      .withIndex('by_milestoneId', (q) => q.eq('milestoneId', target.milestoneId))
      .order('desc')
      .first();
  }
  return ctx.db
    .query('grillSessions')
    .withIndex('by_projectId', (q) => q.eq('projectId', target.projectId))
    .order('desc')
    .first();
}

/** How many sessions the read-only transcript lists for one target. */
export const TRANSCRIPT_SESSIONS_MAX = 10;

/** The target's sessions, newest first, at most 10. One bounded indexed read. */
export async function sessionsForTarget(ctx: QueryCtx | MutationCtx, target: GrillTarget): Promise<Doc<'grillSessions'>[]> {
  if (target.kind === 'milestone') {
    return ctx.db
      .query('grillSessions')
      .withIndex('by_milestoneId', (q) => q.eq('milestoneId', target.milestoneId))
      .order('desc')
      .take(TRANSCRIPT_SESSIONS_MAX);
  }
  return ctx.db
    .query('grillSessions')
    .withIndex('by_projectId', (q) => q.eq('projectId', target.projectId))
    .order('desc')
    .take(TRANSCRIPT_SESSIONS_MAX);
}

/**
 * Start a session, or return the open one. On a milestone the grilling step is
 * opened too, so planning stays held while the session runs. A project with no
 * repository is refused: no runner would ever claim the session. After a
 * failed or cancelled session the new one starts with its answered rounds, so
 * Try again picks up from the last round.
 */
export async function startSession(
  ctx: MutationCtx,
  target: GrillTarget,
  by: string,
  now: number,
): Promise<{ ok: true; sessionId: Id<'grillSessions'>; created: boolean } | Fail> {
  const open = await latestSessionForTarget(ctx, target);
  let orgId: Id<'clients'>;
  if (target.kind === 'milestone') {
    const milestone = await ctx.db.get(target.milestoneId);
    if (!milestone) return { ok: false, reason: TARGET_NOT_FOUND };
    const project = await ctx.db.get(milestone.projectId);
    const decision = startSessionDecision({
      target: { kind: 'milestone', status: milestone.status, planning: milestone.planning ?? null },
      open,
      hasRepo: agentRepo(project?.agentRepo) != null,
    });
    if (!decision.ok) return decision;
    if (!decision.create && open) return { ok: true, sessionId: open._id, created: false };
    const held = await startGrilling(ctx, milestone, by, now);
    if (!held.ok) return held;
    orgId = milestone.orgId;
  } else {
    const project = await ctx.db.get(target.projectId);
    if (!project) return { ok: false, reason: TARGET_NOT_FOUND };
    const decision = startSessionDecision({ target: { kind: 'project' }, open, hasRepo: agentRepo(project.agentRepo) != null });
    if (!decision.ok) return decision;
    if (!decision.create && open) return { ok: true, sessionId: open._id, created: false };
    orgId = project.orgId;
  }
  const sessionId = await ctx.db.insert('grillSessions', {
    orgId,
    target: target.kind,
    ...(target.kind === 'milestone' ? { milestoneId: target.milestoneId } : { projectId: target.projectId }),
    status: 'queued',
    rounds: carriedRounds(open),
    createdBy: by,
    createdAt: now,
    updatedAt: now,
  });
  // The runner job for the first round (ADR-0015).
  await syncGrillJobOf(ctx, sessionId, now);
  return { ok: true, sessionId, created: true };
}

/** Answer the latest round. The session waits as answered for Next round or Finish grilling. */
export async function answerSession(
  ctx: MutationCtx,
  session: Doc<'grillSessions'>,
  answers: GrillAnswer[],
  now: number,
): Promise<{ ok: true } | Fail> {
  const decision = answerRoundDecision(session, answers);
  if (!decision.ok) return decision;
  await ctx.db.patch(session._id, { rounds: decision.rounds, status: decision.status, updatedAt: now });
  return { ok: true };
}

/**
 * Next round: queue an answered session for the runner's next round. A
 * session already queued for one writes nothing.
 */
export async function nextRound(
  ctx: MutationCtx,
  session: Doc<'grillSessions'>,
  now: number,
): Promise<{ ok: true; wrote: boolean } | Fail> {
  if (session.status === 'queued' && session.finishRequested !== true) return { ok: true, wrote: false };
  const decision = nextRoundDecision(session);
  if (!decision.ok) return decision;
  await ctx.db.patch(session._id, { status: decision.status, updatedAt: now });
  await syncGrillJobOf(ctx, session._id, now);
  return { ok: true, wrote: true };
}

/**
 * Finish grilling: queue an answered session for the runner to write the
 * closing summary. A session already finishing writes nothing.
 */
export async function requestFinish(
  ctx: MutationCtx,
  session: Doc<'grillSessions'>,
  now: number,
): Promise<{ ok: true; wrote: boolean } | Fail> {
  if (session.finishRequested === true && (session.status === 'queued' || session.status === 'running')) {
    return { ok: true, wrote: false };
  }
  const decision = requestFinishDecision(session);
  if (!decision.ok) return decision;
  await ctx.db.patch(session._id, { status: decision.status, finishRequested: decision.finishRequested, updatedAt: now });
  await syncGrillJobOf(ctx, session._id, now);
  return { ok: true, wrote: true };
}

/**
 * Cancel an open session. A cancelled one writes nothing. The milestone's
 * grilling step stays as it is: staff finish it from the milestone.
 */
export async function cancelSession(
  ctx: MutationCtx,
  session: Doc<'grillSessions'>,
  reason: string | undefined,
  now: number,
): Promise<{ ok: true; wrote: boolean } | Fail> {
  const decision = cancelSessionDecision(session, reason);
  if (!decision.ok) return decision;
  if (!decision.wrote) return { ok: true, wrote: false };
  await ctx.db.patch(session._id, {
    status: decision.status,
    ...(decision.reason ? { reason: decision.reason } : {}),
    runId: undefined,
    updatedAt: now,
  });
  await syncGrillJobOf(ctx, session._id, now);
  return { ok: true, wrote: true };
}
