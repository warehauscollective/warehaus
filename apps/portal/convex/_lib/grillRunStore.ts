/**
 * Reads and writes for a grilling turn on the runner: what the runner is
 * handed, putting a session back in the queue when its run is lost, and the
 * saves a report carries. The runner routes in `agent.ts` call these. Rules:
 * `grillRun.ts` and `grillSession.ts`.
 */

import { ConvexError } from 'convex/values';
import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { agentRepo } from './agentRun';
import { GRILL_MAX_QUESTIONS, GRILL_MAX_ROUNDS, failSessionDecision, renderSessionHistory } from './grillSession';
import { TARGET_NOT_FOUND } from './grillSessionStore';
import type { GrillSaves } from './grillRun';
import { GRILLING_INSTRUCTIONS, GRILLING_INSTRUCTIONS_VERSION } from './grillingInstructions';
import { milestoneBrief } from './milestoneGrill';
import { saveMilestoneBrief } from './milestoneGrillStore';
import { readProjectContext, writeBrief, writeDecision, writeTerm } from './projectContextStore';
import { syncGrillJobOf } from './runQueue';

/** The milestone and project behind a session, or null when either is gone. */
export async function grillTargetRows(
  ctx: MutationCtx,
  session: Doc<'grillSessions'>,
): Promise<{ milestone: Doc<'milestones'> | null; project: Doc<'projects'> } | null> {
  if (session.target === 'milestone') {
    const milestone = session.milestoneId ? await ctx.db.get(session.milestoneId) : null;
    if (!milestone || milestone.archivedAt != null) return null;
    const project = await ctx.db.get(milestone.projectId);
    return project ? { milestone, project } : null;
  }
  const project = session.projectId ? await ctx.db.get(session.projectId) : null;
  return project ? { milestone: null, project } : null;
}

/** Fails a session whose milestone or project is gone, so no claim takes it again. */
export async function failLostTarget(ctx: MutationCtx, session: Doc<'grillSessions'>, now: number): Promise<void> {
  const decision = failSessionDecision(session, TARGET_NOT_FOUND);
  if (!decision.ok || !decision.wrote) return;
  await ctx.db.patch(session._id, { status: decision.status, reason: decision.reason, runId: undefined, updatedAt: now });
  await syncGrillJobOf(ctx, session._id, now);
}

/**
 * What the runner is told for one grilling turn: the target, the project
 * context, the questions and answers so far, and the grilling rules.
 */
export async function grillSessionPayload(
  ctx: MutationCtx,
  session: Doc<'grillSessions'>,
  rows: { milestone: Doc<'milestones'> | null; project: Doc<'projects'> },
) {
  const { milestone, project } = rows;
  return {
    id: session._id,
    target: session.target,
    project: { id: project._id, name: project.name, repo: agentRepo(project.agentRepo) },
    milestone: milestone
      ? {
          id: milestone._id,
          name: milestone.name,
          objective: milestone.objective,
          goals: milestone.goals,
          status: milestone.status,
          brief: milestoneBrief(milestone),
        }
      : null,
    context: await readProjectContext(ctx, project._id),
    /** The round this turn writes, from 1. */
    round: session.rounds.length + 1,
    maxRounds: GRILL_MAX_ROUNDS,
    maxQuestions: GRILL_MAX_QUESTIONS,
    history: renderSessionHistory(session),
    /** Staff pressed Finish grilling: write no questions, only the summary and saves. */
    finish: session.finishRequested === true,
    instructions: GRILLING_INSTRUCTIONS,
    instructionsVersion: GRILLING_INSTRUCTIONS_VERSION,
  };
}

/**
 * A grilling run ended without a result (handed back, stuck, or its runner
 * revoked): its session goes back to the queue for the next claim. Only the
 * session this run is working is touched.
 */
export async function requeueGrillSession(ctx: MutationCtx, run: Doc<'agentRuns'>, now: number): Promise<boolean> {
  if (run.kind !== 'grilling' || !run.grillSessionId) return false;
  const session = await ctx.db.get(run.grillSessionId);
  if (!session || session.status !== 'running' || session.runId !== run._id) return false;
  await ctx.db.patch(session._id, { status: 'queued', runId: undefined, updatedAt: now });
  await syncGrillJobOf(ctx, session._id, now);
  return true;
}

/**
 * Writes a report's saves. A milestone brief goes through
 * `saveMilestoneBrief`; project brief fields, terms and decisions through the
 * project context writers. Every write is idempotent, so a retried report
 * stores nothing twice. A refusal comes back as its reason.
 */
export async function writeGrillSaves(
  ctx: MutationCtx,
  rows: { milestone: Doc<'milestones'> | null; project: Doc<'projects'> },
  saves: GrillSaves,
  by: string,
  now: number,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (saves.kind === 'milestone') {
    if (saves.brief === undefined || !rows.milestone) return { ok: true };
    const saved = await saveMilestoneBrief(ctx, rows.milestone, saves.brief, by, now);
    return saved.ok ? { ok: true } : { ok: false, reason: saved.reason };
  }
  const actor = { source: 'claude' as const };
  try {
    if (saves.brief && Object.keys(saves.brief).length > 0) await writeBrief(ctx, actor, rows.project._id, saves.brief);
    for (const term of saves.terms) await writeTerm(ctx, actor, rows.project._id, term);
    for (const decision of saves.decisions) await writeDecision(ctx, actor, rows.project._id, decision);
  } catch (error) {
    // A full glossary or decision log. The shapes and lengths were checked before.
    if (error instanceof ConvexError) return { ok: false, reason: String(error.data) };
    throw error;
  }
  return { ok: true };
}
