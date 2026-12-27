import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { PortalAuthError, assertHostMatchesOrg, resolveIdentityFromContact } from './_lib/identity';
import {
  ASSIST_ERROR_MAX_CHARS,
  ASSIST_TIMED_OUT_MESSAGE,
  ASSIST_TIMEOUT_MS,
  MODEL_FAILED_MESSAGE,
  assistJobStatus,
  assistPrompt,
  assistReadiness,
  assistReadinessMessage,
  assistFormText,
  authorizeMilestoneAssist,
  parseAssistResult,
  requireBrief,
} from './_lib/milestoneAssist';
import { readAgentContext } from './_lib/agentContextStore';
import { registeredRunners } from './_lib/runnerRegistryStore';
import { REPORT_OLD_ATTEMPT } from './_lib/jobReport';

/**
 * Milestone form assist (staff only): Improve brief and Generate from Brief.
 * The form queues an assist job in the runner job queue (`agentRuns`, kind
 * `assist`, ADR-0015 decision 8); a ready runner that serves the project
 * claims it ahead of every other kind, outside its run slots and with no
 * checkout, runs Claude Code under its own sign-in and posts the text back on
 * the one report route. No API key is used. Nothing is written to the
 * milestone: the form shows the result and the staff member saves it, or not.
 */

/** The owner's rows read per request; the finished ones are deleted. */
const CLEANUP_SCAN = 20;

const kindValidator = v.union(v.literal('improve_brief'), v.literal('done_when'));

type AssistRun = Doc<'agentRuns'> & { assist: NonNullable<Doc<'agentRuns'>['assist']> };

function isAssistRun(row: Doc<'agentRuns'> | null): row is AssistRun {
  return row != null && row.kind === 'assist' && row.assist != null;
}

/** Whether the job is still waiting for its answer. */
function open(row: Doc<'agentRuns'>): boolean {
  return row.status === 'queued' || row.status === 'running';
}

async function signedInUser(ctx: QueryCtx | MutationCtx): Promise<string> {
  const auth = await ctx.auth.getUserIdentity();
  if (!auth) throw new PortalAuthError('Sign in to use AI assist', 'UNAUTHENTICATED');
  return auth.subject;
}

/** The job, when the signed-in user queued it. Anyone else gets "not found". */
async function ownJob(ctx: QueryCtx | MutationCtx, jobId: Id<'agentRuns'>): Promise<AssistRun> {
  const authUserId = await signedInUser(ctx);
  const job = await ctx.db.get(jobId);
  if (!isAssistRun(job) || job.assist.createdBy !== authUserId) throw new ConvexError('Assist job not found');
  return job;
}

/**
 * Queues one assist job. Staff only. Checks a runner is ready first: when none
 * is, it throws the message the form shows and inserts nothing. The prompt's
 * project brief and glossary come from the Agent context module (kind
 * `assist`, ADR-0016) within its budget; decisions are never sent.
 */
export const request = mutation({
  args: {
    projectId: v.id('projects'),
    kind: kindValidator,
    name: v.string(),
    brief: v.string(),
    hostSlug: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ jobId: Id<'agentRuns'> }> => {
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

    const context = await readAgentContext(ctx, {
      kind: 'assist',
      projectId: args.projectId,
      formText: assistFormText(args.name, brief),
    });
    const prompt = assistPrompt(args.kind, { name: args.name, brief, context: context.sections });

    // Keep the queue small: this user's finished assist jobs go before a new one is added.
    const mine = await ctx.db
      .query('agentRuns')
      .withIndex('by_assist_createdBy', (q) => q.eq('assist.createdBy', authUserId))
      .take(CLEANUP_SCAN);
    for (const row of mine) {
      if (row.kind === 'assist' && !open(row)) await ctx.db.delete(row._id);
    }

    const jobId = await ctx.db.insert('agentRuns', {
      orgId: project.orgId,
      kind: 'assist',
      tool: 'claude_code',
      // The claim writes the runner's own mode.
      mode: 'headless',
      status: 'queued',
      startedAt: now,
      readyAt: now,
      attempt: 1,
      assist: { projectId: args.projectId, kind: args.kind, prompt, createdBy: authUserId },
    });
    await ctx.scheduler.runAfter(ASSIST_TIMEOUT_MS, internal.milestoneAssist.expire, { jobId });
    return { jobId };
  },
});

/** The owner closes the form or presses Cancel. A result that arrives later is discarded. */
export const cancel = mutation({
  args: { jobId: v.id('agentRuns') },
  handler: async (ctx, { jobId }) => {
    const job = await ownJob(ctx, jobId);
    if (!open(job)) return null;
    const at = Date.now();
    await ctx.db.patch(jobId, { status: 'cancelled', endedAt: at, ...(job.status === 'running' ? {} : { settledAt: at }) });
    return null;
  },
});

/** The owner's view of a job: its status, the parsed result once done, and any error. */
export const job = query({
  args: { jobId: v.id('agentRuns') },
  handler: async (ctx, { jobId }) => {
    const row = await ownJob(ctx, jobId);
    const status = assistJobStatus(row);
    const answer = row.assist.result;
    const result =
      status === 'done' && answer != null ? (row.assist.kind === 'improve_brief' ? { brief: answer } : { doneWhen: answer }) : null;
    return { status, kind: row.assist.kind, result, error: row.assist.error ?? null };
  },
});

/** Two minutes after the request: a job still queued or running is expired. */
export const expire = internalMutation({
  args: { jobId: v.id('agentRuns') },
  handler: async (ctx, { jobId }) => {
    const job = await ctx.db.get(jobId);
    if (!isAssistRun(job) || !open(job)) return null;
    const at = Date.now();
    await ctx.db.patch(jobId, {
      status: 'cancelled',
      endedAt: at,
      ...(job.status === 'running' ? {} : { settledAt: at }),
      assist: { ...job.assist, expired: true, error: ASSIST_TIMED_OUT_MESSAGE },
    });
    return null;
  },
});

/**
 * An assist job's answer on the one report route (ADR-0015 decision 9): the
 * model's text, or why it could not answer. A report for another attempt is
 * ignored before anything is read. Ignored unless the job is still running
 * and this runner claimed it, so a result for a cancelled or expired job is
 * dropped.
 */
export const assistReport = internalMutation({
  args: {
    runnerId: v.string(),
    runId: v.string(),
    attempt: v.number(),
    text: v.optional(v.any()),
    error: v.optional(v.any()),
  },
  handler: async (ctx, args): Promise<{ ok: true; ignored: boolean } | { ok: false; status: number; error: string }> => {
    const runId = ctx.db.normalizeId('agentRuns', args.runId);
    const run = runId ? await ctx.db.get(runId) : null;
    if (!isAssistRun(run)) return { ok: false as const, status: 404, error: 'Unknown assist job' };
    if (args.attempt !== (run.attempt ?? 1)) return { ok: false as const, status: 409, error: REPORT_OLD_ATTEMPT };
    if (run.runnerId !== args.runnerId) return { ok: false as const, status: 404, error: 'Unknown assist job' };
    const now = Date.now();
    // Cancelled or expired meanwhile: the runner is done with it either way.
    if (run.status !== 'running') {
      if (run.settledAt == null && run.status === 'cancelled') await ctx.db.patch(run._id, { settledAt: now });
      return { ok: true as const, ignored: true };
    }
    const ended = { endedAt: now, settledAt: now };
    if (typeof args.text === 'string' && args.text.trim()) {
      const parsed = parseAssistResult(run.assist.kind, args.text);
      await ctx.db.patch(
        run._id,
        parsed.ok
          ? { status: 'succeeded', ...ended, assist: { ...run.assist, result: parsed.result } }
          : { status: 'failed', ...ended, assist: { ...run.assist, error: parsed.error } },
      );
      return { ok: true as const, ignored: false };
    }
    // The runner's own reason is logged, not shown: staff see one short try-again line.
    if (typeof args.error === 'string' && args.error.trim()) {
      console.warn(`milestoneAssist: runner ${args.runnerId} failed: ${args.error.slice(0, ASSIST_ERROR_MAX_CHARS)}`);
    }
    await ctx.db.patch(run._id, { status: 'failed', ...ended, assist: { ...run.assist, error: MODEL_FAILED_MESSAGE } });
    return { ok: true as const, ignored: false };
  },
});
