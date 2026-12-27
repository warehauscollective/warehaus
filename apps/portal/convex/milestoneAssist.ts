import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { PortalAuthError, assertHostMatchesOrg, resolveIdentityFromContact } from './_lib/identity';
import { agentRepo, projectServedBy, runnerRepos } from './_lib/agentRun';
import {
  ASSIST_ERROR_MAX_CHARS,
  ASSIST_FINAL_STATUSES,
  ASSIST_TIMED_OUT_MESSAGE,
  ASSIST_TIMEOUT_MS,
  GLOSSARY_TERM_LIMIT,
  MODEL_FAILED_MESSAGE,
  assistPrompt,
  assistReadiness,
  assistReadinessMessage,
  authorizeMilestoneAssist,
  glossaryFromRows,
  parseAssistResult,
  requireBrief,
} from './_lib/milestoneAssist';
import { readGlossaryTerms } from './_lib/projectContextStore';
import { registeredRunners } from './_lib/runnerRegistryStore';
import { endAssistRun, syncAssistJob } from './_lib/runQueue';
import { REPORT_OLD_ATTEMPT } from './_lib/jobReport';

/**
 * Milestone form assist (staff only): Improve brief and Generate from Brief.
 * The form queues an assist job; a ready runner that serves the project claims
 * it, runs Claude Code under its own sign-in and posts the text back. No API
 * key is used. Nothing is written to the milestone: the form shows the result
 * and the staff member saves it, or not.
 */

/** Queued jobs looked at per runner claim. Jobs live 2 minutes, so the queue stays short. */
const CLAIM_SCAN = 10;
/** The owner's finished rows deleted per request. */
const CLEANUP_SCAN = 20;

const kindValidator = v.union(v.literal('improve_brief'), v.literal('done_when'));

async function signedInUser(ctx: QueryCtx | MutationCtx): Promise<string> {
  const auth = await ctx.auth.getUserIdentity();
  if (!auth) throw new PortalAuthError('Sign in to use AI assist', 'UNAUTHENTICATED');
  return auth.subject;
}

/** The job, when the signed-in user queued it. Anyone else gets "not found". */
async function ownJob(ctx: QueryCtx | MutationCtx, jobId: Id<'assistJobs'>): Promise<Doc<'assistJobs'>> {
  const authUserId = await signedInUser(ctx);
  const job = await ctx.db.get(jobId);
  if (!job || job.createdBy !== authUserId) throw new ConvexError('Assist job not found');
  return job;
}

/**
 * Queues one assist job. Staff only. Checks a runner is ready first: when none
 * is, it throws the message the form shows and inserts nothing. Reads glossary
 * terms (at most 100) through the index; decisions are never read.
 */
export const request = mutation({
  args: {
    projectId: v.id('projects'),
    kind: kindValidator,
    name: v.string(),
    brief: v.string(),
    hostSlug: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ jobId: Id<'assistJobs'> }> => {
    const authUserId = await signedInUser(ctx);
    const contact = await ctx.db
      .query('contacts')
      .withIndex('by_authUserId', (q) => q.eq('authUserId', authUserId))
      .unique();
    const org = contact ? await ctx.db.get(contact.orgId) : null;
    const identity = resolveIdentityFromContact({
      authUserId,
      contact: contact
        ? {
            _id: contact._id,
            orgId: contact.orgId,
            name: contact.name,
            email: contact.email,
            authUserId: contact.authUserId,
            role: contact.role,
            portalAccess: contact.portalAccess,
          }
        : null,
      client: org ? { _id: org._id, slug: org.slug, portalAccess: org.portalAccess } : null,
    });
    assertHostMatchesOrg(identity, args.hostSlug);
    authorizeMilestoneAssist(identity);

    const project = await ctx.db.get(args.projectId);
    if (!project) throw new ConvexError('Project not found');
    const brief = requireBrief(args.brief);

    const now = Date.now();
    const runners = await registeredRunners(ctx);
    const notReady = assistReadinessMessage(assistReadiness(runners, now));
    if (notReady) throw new ConvexError(notReady);

    const rows = await readGlossaryTerms(ctx, args.projectId, GLOSSARY_TERM_LIMIT);
    const prompt = assistPrompt(args.kind, { name: args.name, brief, glossary: glossaryFromRows(rows) });

    // Keep the table small: this user's finished rows go before a new one is added.
    const mine = await ctx.db
      .query('assistJobs')
      .withIndex('by_createdBy', (q) => q.eq('createdBy', authUserId))
      .take(CLEANUP_SCAN);
    for (const row of mine) {
      if (ASSIST_FINAL_STATUSES.includes(row.status)) await ctx.db.delete(row._id);
    }

    const jobId = await ctx.db.insert('assistJobs', {
      orgId: project.orgId,
      projectId: args.projectId,
      kind: args.kind,
      status: 'queued',
      prompt,
      createdBy: authUserId,
      createdAt: now,
      updatedAt: now,
    });
    // The runner job for the press (ADR-0015). The assist loop still claims from assistJobs until protocol 11.
    const queuedJob = await ctx.db.get(jobId);
    if (queuedJob) await syncAssistJob(ctx, queuedJob, now);
    await ctx.scheduler.runAfter(ASSIST_TIMEOUT_MS, internal.milestoneAssist.expire, { jobId });
    return { jobId };
  },
});

/** The owner closes the form or presses Cancel. A result that arrives later is discarded. */
export const cancel = mutation({
  args: { jobId: v.id('assistJobs') },
  handler: async (ctx, { jobId }) => {
    const job = await ownJob(ctx, jobId);
    if (job.status !== 'queued' && job.status !== 'running') return null;
    const at = Date.now();
    await ctx.db.patch(jobId, { status: 'cancelled', updatedAt: at });
    await syncAssistJob(ctx, { ...job, status: 'cancelled' }, at);
    return null;
  },
});

/** The owner's view of a job: its status, the parsed result once done, and any error. */
export const job = query({
  args: { jobId: v.id('assistJobs') },
  handler: async (ctx, { jobId }) => {
    const row = await ownJob(ctx, jobId);
    const result =
      row.status === 'done' && row.result != null
        ? row.kind === 'improve_brief'
          ? { brief: row.result }
          : { doneWhen: row.result }
        : null;
    return { status: row.status, kind: row.kind, result, error: row.error ?? null };
  },
});

/** Two minutes after the request: a job still queued or running is expired. */
export const expire = internalMutation({
  args: { jobId: v.id('assistJobs') },
  handler: async (ctx, { jobId }) => {
    const job = await ctx.db.get(jobId);
    if (!job || (job.status !== 'queued' && job.status !== 'running')) return null;
    const at = Date.now();
    await ctx.db.patch(jobId, { status: 'expired', error: ASSIST_TIMED_OUT_MESSAGE, updatedAt: at });
    await syncAssistJob(ctx, { ...job, status: 'expired' }, at);
    return null;
  },
});

/**
 * Hands a runner the oldest queued assist job for a project it serves (the same
 * rule as `claimNext`), or none. Separate from build claims, so an assist job
 * never waits behind a build. With nothing queued it reads one small page and
 * writes nothing.
 */
export const claimForRunner = internalMutation({
  args: {
    runnerId: v.string(),
    repos: v.optional(v.any()),
    anyRepo: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const repos = runnerRepos(args.repos);
    const anyRepo = args.anyRepo === true && repos.length === 0;
    if (repos.length === 0 && !anyRepo) return { ok: true as const, job: null };
    const queued = await ctx.db
      .query('assistJobs')
      .withIndex('by_status', (q) => q.eq('status', 'queued'))
      .order('asc')
      .take(CLAIM_SCAN);
    const now = Date.now();
    for (const job of queued) {
      const project = await ctx.db.get(job.projectId);
      const served = anyRepo ? agentRepo(project?.agentRepo) != null : projectServedBy(project, repos);
      if (!served) continue;
      await ctx.db.patch(job._id, { status: 'running', runnerId: args.runnerId, updatedAt: now });
      // The old assist loop took it: its queued job goes. Assist runs outside the run slots, so no run row stays.
      await syncAssistJob(ctx, { ...job, status: 'running' }, now);
      return { ok: true as const, job: { jobId: job._id, kind: job.kind, prompt: job.prompt } };
    }
    return { ok: true as const, job: null };
  },
});

/**
 * The runner's answer: the model's text, or why it could not answer. Ignored
 * unless the job is still running and this runner claimed it, so a result for
 * a cancelled or expired job is dropped.
 */
export const resultFromRunner = internalMutation({
  args: {
    runnerId: v.string(),
    jobId: v.string(),
    text: v.optional(v.any()),
    error: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const jobId = ctx.db.normalizeId('assistJobs', args.jobId);
    if (!jobId) return { ok: false as const, status: 400, error: 'Unknown assist job' };
    return answerAssist(ctx, args.runnerId, jobId, args.text, args.error);
  },
});

/**
 * An assist job's answer on the one report route (ADR-0015 decision 9): the
 * runner names the queue job (`agentRuns`) and its attempt, not the assist
 * request. A report for another attempt is ignored before anything is read.
 */
export const assistReport = internalMutation({
  args: {
    runnerId: v.string(),
    runId: v.string(),
    attempt: v.number(),
    text: v.optional(v.any()),
    error: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const runId = ctx.db.normalizeId('agentRuns', args.runId);
    const run = runId ? await ctx.db.get(runId) : null;
    if (!run || run.kind !== 'assist' || !run.assistJobId) return { ok: false as const, status: 404, error: 'Unknown assist job' };
    if (args.attempt !== (run.attempt ?? 1)) return { ok: false as const, status: 409, error: REPORT_OLD_ATTEMPT };
    if (run.runnerId !== args.runnerId) return { ok: false as const, status: 404, error: 'Unknown assist job' };
    return answerAssist(ctx, args.runnerId, run.assistJobId, args.text, args.error);
  },
});

async function answerAssist(
  ctx: MutationCtx,
  runnerId: string,
  jobId: Id<'assistJobs'>,
  text: unknown,
  error: unknown,
): Promise<{ ok: true; ignored: boolean } | { ok: false; status: number; error: string }> {
  const job = await ctx.db.get(jobId);
  if (!job || job.runnerId !== runnerId) return { ok: false as const, status: 404, error: 'Unknown assist job' };
  if (job.status !== 'running') return { ok: true as const, ignored: true };
  const now = Date.now();
  if (typeof text === 'string' && text.trim()) {
    const parsed = parseAssistResult(job.kind, text);
    await endAssistRun(ctx, jobId, parsed.ok ? 'succeeded' : 'failed', now);
    await ctx.db.patch(
      jobId,
      parsed.ok
        ? { status: 'done', result: parsed.result, updatedAt: now }
        : { status: 'failed', error: parsed.error, updatedAt: now },
    );
    return { ok: true as const, ignored: false };
  }
  // The runner's own reason is logged, not shown: staff see one short try-again line.
  if (typeof error === 'string' && error.trim()) {
    console.warn(`milestoneAssist: runner ${runnerId} failed: ${error.slice(0, ASSIST_ERROR_MAX_CHARS)}`);
  }
  await endAssistRun(ctx, jobId, 'failed', now);
  await ctx.db.patch(jobId, { status: 'failed', error: MODEL_FAILED_MESSAGE, updatedAt: now });
  return { ok: true as const, ignored: false };
}
