/**
 * Runner jobs queued where work starts (ADR-0015, decisions 1 to 3).
 *
 * `agentRuns` is the queue: a job is a `queued` row (no runner, `readyAt`,
 * `attempt` 1) from the moment its work appears, until a claim moves it to
 * `running`. Each kind of work keeps one queued job while its subject waits
 * for a runner, and none otherwise:
 *
 * - build: a Building milestone with claimable work, kept by the Milestone
 *   reconciler (`syncBuildJob`). At most one queued or running build job per
 *   milestone; the claim picks the task from the Milestone task set.
 * - planning: a Planning milestone with `planning: 'queued'`.
 * - grilling: a grilling session waiting for its next round (`queued`).
 * - design_check: a visual milestone entering Ready to Ship.
 * - deploy_resolve: Troubleshoot & fix on a failed deploy (the diagnosis).
 *   Approve fix opens the Deploy fix milestone at Building, which the
 *   reconciler queues as a build job.
 * - assist: a staff member's assist press on the milestone form.
 *
 * Every sync reads one bounded, indexed page and writes nothing when the
 * queue already matches. A queued job that is no longer due is deleted: it
 * never ran, so it leaves no history.
 *
 * Until the new claim reads the queue, the scanning claim (protocol 10)
 * takes the matching queued job through `takeQueuedJob`, so one piece of work
 * is one row either way.
 */

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { buildAgent } from './agentRun';
import { designCheckPending } from './designCheckRun';
import { classifyClaimable, type LoadedTask } from './milestoneTaskSet';

/** The kinds a queued job has. A build job's claim starts it as `task` (Claude Code) or `build` (Cursor). */
export type JobKind = 'build' | 'planning' | 'grilling' | 'design_check' | 'deploy_resolve' | 'assist';

/** Queued jobs read per milestone when syncing one. */
export const QUEUE_MILESTONE_SCAN = 20;
/** Queued jobs of one kind read when finding a job by its session, resolution or assist job. */
export const QUEUE_KIND_SCAN = 100;
/** Recent runs read to see whether a Cursor build failed (the old claim reads the same 10). */
export const QUEUE_BUILD_RECENT_SCAN = 10;

/** What a job is about. Exactly the field its kind needs. */
export type JobSubject =
  | { kind: 'build' | 'planning' | 'design_check'; milestoneId: Id<'milestones'> }
  | { kind: 'grilling'; grillSessionId: Id<'grillSessions'>; milestoneId?: Id<'milestones'> }
  | { kind: 'deploy_resolve'; deployResolutionId: Id<'deployResolutions'> }
  | { kind: 'assist'; assistJobId: Id<'assistJobs'> };

/** Kinds of running row that hold a milestone's build. */
const BUILD_RUN_KINDS: ReadonlySet<string> = new Set(['task', 'build']);

function matches(run: Doc<'agentRuns'>, subject: JobSubject): boolean {
  if (run.status !== 'queued' || run.kind !== subject.kind) return false;
  switch (subject.kind) {
    case 'build':
    case 'planning':
    case 'design_check':
      return run.milestoneId === subject.milestoneId;
    case 'grilling':
      return run.grillSessionId === subject.grillSessionId;
    case 'deploy_resolve':
      return run.deployResolutionId === subject.deployResolutionId;
    case 'assist':
      return run.assistJobId === subject.assistJobId;
  }
}

/** The queued jobs for a subject. One bounded, indexed read. */
export async function queuedJobs(ctx: MutationCtx, subject: JobSubject): Promise<Doc<'agentRuns'>[]> {
  const milestoneId = 'milestoneId' in subject ? subject.milestoneId : undefined;
  const rows = milestoneId
    ? await ctx.db
        .query('agentRuns')
        .withIndex('by_milestone_status', (q) => q.eq('milestoneId', milestoneId).eq('status', 'queued'))
        .take(QUEUE_MILESTONE_SCAN)
    : await ctx.db
        .query('agentRuns')
        .withIndex('by_status_kind_readyAt', (q) => q.eq('status', 'queued').eq('kind', subject.kind))
        .take(QUEUE_KIND_SCAN);
  return rows.filter((row) => matches(row, subject));
}

/**
 * Queue a job for the subject unless one is already queued. Returns the
 * queued job's id, and whether this call wrote it.
 */
export async function queueJob(
  ctx: MutationCtx,
  subject: JobSubject,
  job: { orgId: Id<'clients'>; tool?: Doc<'agentRuns'>['tool']; at: number },
): Promise<{ jobId: Id<'agentRuns'>; queued: boolean }> {
  const [existing] = await queuedJobs(ctx, subject);
  if (existing) return { jobId: existing._id, queued: false };
  const { kind, ...ids } = subject;
  const jobId = await ctx.db.insert('agentRuns', {
    orgId: job.orgId,
    ...ids,
    kind,
    tool: job.tool ?? 'claude_code',
    // The claim writes the runner's own mode.
    mode: 'headless',
    status: 'queued',
    startedAt: job.at,
    readyAt: job.at,
    attempt: 1,
  });
  return { jobId, queued: true };
}

/** Delete the subject's queued jobs. They never ran, so nothing else points at them. Returns how many went. */
export async function dropQueuedJobs(ctx: MutationCtx, subject: JobSubject): Promise<number> {
  const rows = await queuedJobs(ctx, subject);
  for (const row of rows) await ctx.db.delete(row._id);
  return rows.length;
}

/**
 * The scanning claim (protocol 10) starts work the queue holds: the queued
 * job for it, if any, becomes the run, so the work stays one row. Null when
 * nothing was queued and the claim inserts its run as before.
 */
export async function takeQueuedJob(ctx: MutationCtx, subject: JobSubject): Promise<Doc<'agentRuns'> | null> {
  const rows = await queuedJobs(ctx, subject);
  const [job, ...extra] = rows.sort((a, b) => (a.readyAt ?? a.startedAt) - (b.readyAt ?? b.startedAt));
  for (const row of extra) await ctx.db.delete(row._id);
  return job ?? null;
}

/**
 * Start a run: the queued job for the same work when there is one, else a
 * new row. `run` is the full running row the claim would insert.
 */
export async function startQueuedRun(
  ctx: MutationCtx,
  subject: JobSubject,
  run: Omit<Doc<'agentRuns'>, '_id' | '_creationTime'>,
): Promise<Id<'agentRuns'>> {
  const job = await takeQueuedJob(ctx, subject);
  if (!job) return ctx.db.insert('agentRuns', run);
  await ctx.db.replace(job._id, { ...run, readyAt: job.readyAt, attempt: job.attempt ?? 1 });
  return job._id;
}

/** Whether a Building milestone's task set has work a runner can take now. Pure. */
export function hasClaimableWork(
  milestone: Pick<Doc<'milestones'>, '_id' | 'designApprovedAt' | 'designSystemApprovedAt'>,
  tasks: readonly LoadedTask[],
  tool: Doc<'agentRuns'>['tool'],
): boolean {
  // The claim reads the tasks linked to the milestone, not their subtasks.
  const linked = tasks.filter((task) => task.milestoneId === milestone._id);
  const claim = classifyClaimable(linked, {
    designApprovedAt: milestone.designApprovedAt,
    designSystemApprovedAt: milestone.designSystemApprovedAt,
  });
  return tool === 'cursor' ? claim.openBuild.length > 0 : claim.nextClaimable != null;
}

/**
 * The Milestone reconciler's part of the queue (ADR-0015 decision 3): a
 * Building milestone with claimable work has exactly one queued or running
 * build job, and any other milestone has no queued one. `tasks` is the
 * milestone's task set, or null when the milestone is not Building or its set
 * could not be read, which queues nothing.
 */
export async function syncBuildJob(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  tasks: readonly LoadedTask[] | null,
  at: number,
): Promise<'queued' | 'kept' | 'dropped' | 'none'> {
  const subject = { kind: 'build' as const, milestoneId: milestone._id };
  const queued = await queuedJobs(ctx, subject);
  const drop = async () => {
    for (const row of queued) await ctx.db.delete(row._id);
    return queued.length > 0 ? ('dropped' as const) : ('none' as const);
  };
  if (milestone.status !== 'Building' || milestone.archivedAt != null || tasks === null) return drop();
  const project = await ctx.db.get(milestone.projectId);
  const tool = buildAgent(project?.agentDriver);
  if (!hasClaimableWork(milestone, tasks, tool)) return drop();
  // A run going on the milestone already holds its build: one task run at a time.
  const running = await ctx.db
    .query('agentRuns')
    .withIndex('by_milestone_status', (q) => q.eq('milestoneId', milestone._id).eq('status', 'running'))
    .take(QUEUE_MILESTONE_SCAN);
  if (running.some((run) => BUILD_RUN_KINDS.has(run.kind))) return drop();
  if (tool === 'cursor') {
    // A failed Cursor build waits for staff's Retry, as the claim does.
    const recent = await ctx.db
      .query('agentRuns')
      .withIndex('by_milestone', (q) => q.eq('milestoneId', milestone._id))
      .order('desc')
      .take(QUEUE_BUILD_RECENT_SCAN);
    if (recent.some((run) => run.kind === 'build' && run.status === 'failed')) return drop();
  }
  const [keep, ...extra] = queued;
  for (const row of extra) await ctx.db.delete(row._id);
  if (keep) {
    // The project's build agent changed while the job waited.
    if (keep.tool !== tool) await ctx.db.patch(keep._id, { tool });
    return 'kept';
  }
  await queueJob(ctx, subject, { orgId: milestone.orgId, tool, at });
  return 'queued';
}

/** A Planning milestone with a plan queued has one planning job; any other has none. */
export async function syncPlanningJob(ctx: MutationCtx, milestone: Doc<'milestones'>, at: number): Promise<void> {
  const subject = { kind: 'planning' as const, milestoneId: milestone._id };
  const due = milestone.status === 'Planning' && milestone.planning === 'queued' && milestone.archivedAt == null;
  if (due) await queueJob(ctx, subject, { orgId: milestone.orgId, at });
  else await dropQueuedJobs(ctx, subject);
}

/** A visual milestone whose design check is pending at Ready to Ship has one design check job; any other has none. */
export async function syncDesignCheckJob(
  ctx: MutationCtx,
  milestone: Doc<'milestones'>,
  input: { visual: boolean; at: number },
): Promise<void> {
  const subject = { kind: 'design_check' as const, milestoneId: milestone._id };
  if (input.visual && designCheckPending(milestone)) await queueJob(ctx, subject, { orgId: milestone.orgId, at: input.at });
  else await dropQueuedJobs(ctx, subject);
}

/** A grilling session waiting for its next round has one grilling job; any other has none. */
export async function syncGrillJob(ctx: MutationCtx, session: Doc<'grillSessions'>, at: number): Promise<void> {
  const subject = {
    kind: 'grilling' as const,
    grillSessionId: session._id,
    ...(session.milestoneId ? { milestoneId: session.milestoneId } : {}),
  };
  if (session.status === 'queued') await queueJob(ctx, subject, { orgId: session.orgId, at });
  else await dropQueuedJobs(ctx, subject);
}

/** `syncGrillJob` from the stored session, after a write to it. */
export async function syncGrillJobOf(ctx: MutationCtx, sessionId: Id<'grillSessions'>, at: number): Promise<void> {
  const session = await ctx.db.get(sessionId);
  if (session) await syncGrillJob(ctx, session, at);
}

/** A queued deploy diagnosis has one deploy fix job; any other has none. */
export async function syncDeployResolveJob(
  ctx: MutationCtx,
  resolution: Doc<'deployResolutions'>,
  at: number,
): Promise<void> {
  const subject = { kind: 'deploy_resolve' as const, deployResolutionId: resolution._id };
  if (resolution.status === 'queued') await queueJob(ctx, subject, { orgId: resolution.orgId, at });
  else await dropQueuedJobs(ctx, subject);
}

/** A queued assist job has one assist job in the queue; any other has none. */
export async function syncAssistJob(ctx: MutationCtx, job: Doc<'assistJobs'>, at: number): Promise<void> {
  const subject = { kind: 'assist' as const, assistJobId: job._id };
  if (job.status === 'queued') await queueJob(ctx, subject, { orgId: job.orgId, at });
  else await dropQueuedJobs(ctx, subject);
}

/**
 * An assist job claimed from the queue (protocol 11) is a running row until
 * its result comes back; this ends it. One bounded, indexed read. Nothing
 * when the old assist loop took the job, which leaves no run row.
 */
export async function endAssistRun(
  ctx: MutationCtx,
  assistJobId: Id<'assistJobs'>,
  status: 'succeeded' | 'failed',
  at: number,
): Promise<void> {
  const rows = await ctx.db
    .query('agentRuns')
    .withIndex('by_status_kind_readyAt', (q) => q.eq('status', 'running').eq('kind', 'assist'))
    .take(QUEUE_KIND_SCAN);
  for (const row of rows) {
    if (row.assistJobId === assistJobId) await ctx.db.patch(row._id, { status, endedAt: at, settledAt: at });
  }
}

/**
 * How many times a stalled run goes back to the queue before it is Blocked
 * (ADR-0015 decision 6): once. A usage-limit release does not count.
 */
export const STALL_REQUEUES = 1;

/** Whether a stalled run at this attempt goes back to the queue (true) or to Blocked (false). Pure. */
export function stallRequeues(attempt: number | null | undefined): boolean {
  return (attempt ?? 1) <= STALL_REQUEUES;
}

/** The queue kind of a run: a task run or a Cursor build is its milestone's build job. Pure. */
export function jobKindOf(kind: Doc<'agentRuns'>['kind']): JobKind | null {
  if (kind === 'task' || kind === 'build') return 'build';
  return kind;
}

/** The subject a run works, for its kind's queue. Null when the row names none. */
function subjectOf(run: Doc<'agentRuns'>, kind: JobKind): JobSubject | null {
  switch (kind) {
    case 'build':
    case 'planning':
    case 'design_check':
      return run.milestoneId ? { kind, milestoneId: run.milestoneId } : null;
    case 'grilling':
      return run.grillSessionId
        ? { kind, grillSessionId: run.grillSessionId, ...(run.milestoneId ? { milestoneId: run.milestoneId } : {}) }
        : null;
    case 'deploy_resolve':
      return run.deployResolutionId ? { kind, deployResolutionId: run.deployResolutionId } : null;
    case 'assist':
      return run.assistJobId ? { kind, assistJobId: run.assistJobId } : null;
  }
}

/**
 * Put a running run back in the queue as the same job (ADR-0015 decision 6):
 * no runner, `queued`, its place in the queue kept, with the attempt given
 * (attempt + 1 after a stall, the same after a usage-limit release). A task
 * run goes back as its milestone's build job, so the claim picks the task
 * again. A Cursor build keeps its cloud agent, so the next claim follows it
 * instead of starting a second one. Any other queued job for the same work
 * goes, so the work stays one row. Call it before the kind's own requeue
 * (task back to To do, plan or session back to queued): their queue sync
 * then finds this job and keeps it. False when the row is not running.
 */
export async function requeueRun(
  ctx: MutationCtx,
  run: Doc<'agentRuns'>,
  input: { attempt: number; at: number },
): Promise<boolean> {
  if (run.status !== 'running') return false;
  const kind = jobKindOf(run.kind);
  const subject = kind ? subjectOf(run, kind) : null;
  if (!kind || !subject) return false;
  for (const other of await queuedJobs(ctx, subject)) await ctx.db.delete(other._id);
  const cursorAgent =
    kind === 'build' && run.tool === 'cursor' && run.externalId
      ? {
          externalId: run.externalId,
          ...(run.externalUrl ? { externalUrl: run.externalUrl } : {}),
          agentStartedAt: run.agentStartedAt ?? run.startedAt,
        }
      : {};
  await ctx.db.replace(run._id, {
    orgId: run.orgId,
    ...(run.milestoneId ? { milestoneId: run.milestoneId } : {}),
    ...(run.grillSessionId ? { grillSessionId: run.grillSessionId } : {}),
    ...(run.deployResolutionId ? { deployResolutionId: run.deployResolutionId } : {}),
    ...(run.assistJobId ? { assistJobId: run.assistJobId } : {}),
    kind,
    tool: run.tool,
    mode: 'headless',
    status: 'queued',
    startedAt: input.at,
    readyAt: run.readyAt ?? run.startedAt,
    attempt: input.attempt,
    ...cursorAgent,
  });
  return true;
}
