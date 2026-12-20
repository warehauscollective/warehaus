/**
 * Grilling sessions in the Portal: staff start one on a milestone or a
 * project, answer each round the runner writes, then press Next round or
 * Finish grilling, and can cancel it. Staff
 * only. The Portal never calls a model. Rules: `_lib/grillSession.ts`.
 */

import { v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { grillWaitReason } from './_lib/grillSession';
import { PortalAuthError } from './_lib/identity';
import {
  answerSession,
  cancelSession,
  latestSessionForTarget,
  nextRound as nextRoundWrite,
  requestFinish,
  sessionsForTarget,
  startSession,
  type GrillTarget,
} from './_lib/grillSessionStore';
import { registeredRunners } from './_lib/runnerRegistryStore';
import { adminMutation, adminQuery } from './_lib/wrappers';

export const TARGET_ONE = 'Name one milestone or one project.';
export const SESSION_NOT_FOUND = 'Grilling session not found.';

const targetArgs = { milestoneId: v.optional(v.id('milestones')), projectId: v.optional(v.id('projects')) };

function fail(reason: string): never {
  throw new PortalAuthError(reason, 'FORBIDDEN');
}

function targetFrom(args: { milestoneId?: Id<'milestones'>; projectId?: Id<'projects'> }): GrillTarget {
  if (args.milestoneId && !args.projectId) return { kind: 'milestone', milestoneId: args.milestoneId };
  if (args.projectId && !args.milestoneId) return { kind: 'project', projectId: args.projectId };
  fail(TARGET_ONE);
}

/**
 * The latest grilling session on a milestone or a project, or null, with the
 * runner working it while one is. A queued or running session also carries
 * `wait`: why it is still waiting and how many runners are online. That costs
 * at most 10 indexed runner reads and the session's run; a session waiting on
 * answers or closed skips them. `finishRequested` comes with the session, so
 * the modal shows Finish grilling as finishing. Staff only.
 */
export const forTarget = adminQuery({
  args: targetArgs,
  handler: async (ctx, args) => {
    const session = await latestSessionForTarget(ctx, targetFrom(args));
    if (!session) return null;
    const run = session.runId ? await ctx.db.get(session.runId) : null;
    const runnerId = run?.runnerId ?? null;
    if (session.status !== 'queued' && session.status !== 'running') return { ...session, runnerId, wait: null };
    const runners = await registeredRunners(ctx);
    const wait = grillWaitReason({
      status: session.status,
      updatedAt: session.updatedAt,
      now: Date.now(),
      runners,
      runAliveAt: run?.aliveAt ?? null,
    });
    return { ...session, runnerId, wait };
  },
});

/**
 * Every grilling session on a milestone or a project, newest first, at most
 * 10, for the read-only transcript. One bounded indexed read; no runner reads,
 * so `runnerId` and `wait` are null. Staff only.
 */
export const transcriptForTarget = adminQuery({
  args: targetArgs,
  handler: async (ctx, args) => {
    const sessions = await sessionsForTarget(ctx, targetFrom(args));
    return sessions.map((session) => ({ ...session, runnerId: null, wait: null }));
  },
});

/**
 * The latest grilling sessions on a milestone, newest first, at most 10, for
 * the Brief's grilling summary on the milestone page. One bounded indexed read
 * on by_milestoneId; no runner reads. Staff only, like forTarget.
 */
export const forMilestone = adminQuery({
  args: { milestoneId: v.id('milestones') },
  handler: async (ctx, args) => {
    const sessions = await sessionsForTarget(ctx, { kind: 'milestone', milestoneId: args.milestoneId });
    return sessions.map((session) => ({
      _id: session._id,
      status: session.status,
      rounds: session.rounds,
      summary: session.summary,
      finishRequested: session.finishRequested,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    }));
  },
});

/**
 * Start a grilling session, or return the open one. On a milestone it must be
 * Idea or Planning with no plan being written, and planning stays held.
 */
export const start = adminMutation({
  args: targetArgs,
  handler: async (ctx, args) => {
    const result = await startSession(ctx, targetFrom(args), ctx.identity.name, Date.now());
    if (!result.ok) fail(result.reason);
    return { ok: true as const, sessionId: result.sessionId, created: result.created };
  },
});

/** Answer every question in the latest round. The session waits for Next round or Finish grilling. */
export const answer = adminMutation({
  args: {
    sessionId: v.id('grillSessions'),
    answers: v.array(v.object({ id: v.string(), answer: v.string(), acceptedRecommended: v.boolean() })),
  },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    if (!session) fail(SESSION_NOT_FOUND);
    const result = await answerSession(ctx, session, args.answers, Date.now());
    if (!result.ok) fail(result.reason);
    return { ok: true as const };
  },
});

/** Next round: an answered session goes back to the runner for its next round. At most 12 rounds. */
export const nextRound = adminMutation({
  args: { sessionId: v.id('grillSessions') },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    if (!session) fail(SESSION_NOT_FOUND);
    const result = await nextRoundWrite(ctx, session, Date.now());
    if (!result.ok) fail(result.reason);
    return { ok: true as const, wrote: result.wrote };
  },
});

/** Finish grilling: the runner writes the closing summary from every round and saves the brief. */
export const finish = adminMutation({
  args: { sessionId: v.id('grillSessions') },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    if (!session) fail(SESSION_NOT_FOUND);
    const result = await requestFinish(ctx, session, Date.now());
    if (!result.ok) fail(result.reason);
    return { ok: true as const, wrote: result.wrote };
  },
});

/** Cancel an open session. Cancelling twice writes once. */
export const cancel = adminMutation({
  args: { sessionId: v.id('grillSessions'), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const session = await ctx.db.get(args.sessionId);
    if (!session) fail(SESSION_NOT_FOUND);
    const result = await cancelSession(ctx, session, args.reason, Date.now());
    if (!result.ok) fail(result.reason);
    return { ok: true as const, wrote: result.wrote };
  },
});
