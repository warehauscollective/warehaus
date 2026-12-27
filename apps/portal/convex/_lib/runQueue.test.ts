import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import schema from '../schema';
import { runnerOf } from './agentRun';
import { v } from 'convex/values';
import { internalMutation } from '../_generated/server';
import type { Doc } from '../_generated/dataModel';
import { claimNext } from '../agent';
import { memoryCtx, type MemoryCtx } from './memoryCtx.testkit';
import { seedMilestoneWorld } from './seedRows.testkit';
import { applyTaskChanges, type TaskChange } from './taskChange';
import { refreshBuildJob, sweepBuildingMilestones } from './milestoneReconciler';
import { changeMilestoneStatus } from './milestoneLifecycle';
import { cancelSession, startSession } from './grillSessionStore';
import { requeueRun } from './runQueue';

type IndexDef = { indexDescriptor: string; fields: string[] };
type TableDef = { indexes: IndexDef[]; validator: { fields: Record<string, { isOptional: string; kind: string; members?: { value: unknown }[] }> } };

const agentRuns = (schema as unknown as { tables: Record<string, TableDef> }).tables.agentRuns;

describe('agentRuns queue (ADR-0015)', () => {
  it('has a queued status', () => {
    const status = agentRuns.validator.fields.status;
    assert.ok(status.members?.some((member) => member.value === 'queued'));
  });

  it('lets a queued row have no runner', () => {
    assert.equal(agentRuns.validator.fields.runnerId.isOptional, 'optional');
  });

  it('carries readyAt and attempt', () => {
    assert.equal(agentRuns.validator.fields.readyAt.kind, 'float64');
    assert.equal(agentRuns.validator.fields.attempt.kind, 'float64');
  });

  it('indexes the queue by status, kind and readyAt', () => {
    const index = agentRuns.indexes.find((row) => row.indexDescriptor === 'by_status_kind_readyAt');
    assert.deepEqual(index?.fields, ['status', 'kind', 'readyAt']);
  });

  it('reads a queued row as held by no runner', () => {
    assert.equal(runnerOf({}), '');
    assert.equal(runnerOf({ runnerId: 'mac-mini' }), 'mac-mini');
  });
});

/*
 * Jobs queued where work starts (ADR-0015 decisions 2 and 3), through real
 * handlers on the in-memory ctx.
 */

const AT = 1_800_000_000_000;
const REPO = 'warehauscollective/warehaus';
const RUNNER = 'peter-mbp';
const SOURCE = 'portal-milestone';

const change = internalMutation({
  args: { taskId: v.id('tasks'), changes: v.any() },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (!task) throw new Error('Task not found');
    return applyTaskChanges(ctx, task, args.changes as TaskChange[], { actor: 'staff', cause: 'person', actorId: 'retry', at: AT });
  },
});

const sweep = internalMutation({ args: {}, handler: async (ctx) => sweepBuildingMilestones(ctx, AT) });

const refresh = internalMutation({
  args: { milestoneId: v.id('milestones') },
  handler: async (ctx, args) => refreshBuildJob(ctx, args.milestoneId, AT),
});

const setStatus = internalMutation({
  args: { milestoneId: v.id('milestones'), to: v.string() },
  handler: async (ctx, args) => {
    const milestone = await ctx.db.get(args.milestoneId);
    if (!milestone) throw new Error('Milestone not found');
    return changeMilestoneStatus(ctx, milestone, { cause: 'set', to: args.to, actorName: 'Staff', at: AT });
  },
});

const grill = internalMutation({
  args: { milestoneId: v.id('milestones'), cancel: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const started = await startSession(ctx, { kind: 'milestone', milestoneId: args.milestoneId }, 'staff', AT);
    if (!started.ok || !args.cancel) return started;
    const session = await ctx.db.get(started.sessionId);
    if (session) await cancelSession(ctx, session, undefined, AT);
    return started;
  },
});

const requeue = internalMutation({
  args: { runId: v.id('agentRuns') },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    return run ? requeueRun(ctx, run, { attempt: 2, at: AT }) : false;
  },
});

function world(milestone: Record<string, unknown> = {}, project: Record<string, unknown> = {}) {
  const t = memoryCtx();
  const w = seedMilestoneWorld(t, { branch: 'milestone/queue', ...milestone }, { agentRepo: REPO, ...project });
  let n = 0;
  const task = (fields: Record<string, unknown> = {}) => {
    n += 1;
    return w.task({ notionPageId: `${SOURCE}:q:${n}`, source: SOURCE, milestoneOrder: n, ...fields });
  };
  return { t, ...w, task };
}

const runs = (t: MemoryCtx) => t.rows('agentRuns') as Doc<'agentRuns'>[];
const queued = (t: MemoryCtx, kind: string) => runs(t).filter((row) => row.status === 'queued' && row.kind === kind);

describe('build jobs kept by the Milestone reconciler (ADR-0015)', () => {
  it('a task change on a Building milestone with claimable work queues exactly one build job', async () => {
    const w = world();
    const a = w.task({ status: 'In Progress' });
    w.task();
    await w.t.call(change, { taskId: a, changes: [{ field: 'status', status: 'Done' }] });
    await w.t.call(sweep, {});
    const jobs = queued(w.t, 'build');
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0]?.milestoneId, w.milestoneId);
    assert.equal(jobs[0]?.runnerId, undefined);
    assert.equal(jobs[0]?.readyAt, AT);
    assert.equal(jobs[0]?.attempt, 1);
    assert.equal(jobs[0]?.tool, 'claude_code');
  });

  it('the sweep backstop queues one, and a second sweep writes no second', async () => {
    const w = world();
    w.task();
    await w.t.call(sweep, {});
    await w.t.call(sweep, {});
    assert.equal(queued(w.t, 'build').length, 1);
    assert.deepEqual(w.t.reads.unbounded(), []);
    assert.deepEqual(w.t.reads.unindexed(), []);
  });

  it('no claimable work, no job: the last task done drops it and the milestone moves on', async () => {
    const w = world();
    const only = w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    assert.equal(queued(w.t, 'build').length, 1);
    await w.t.call(change, { taskId: only, changes: [{ field: 'status', status: 'Done' }] });
    assert.equal((w.t.row(w.milestoneId) as Doc<'milestones'>).status, 'Ready to Ship');
    assert.equal(queued(w.t, 'build').length, 0);
  });

  it('a running build holds the milestone: nothing more is queued', async () => {
    const w = world();
    const a = w.task();
    w.task();
    w.t.seed('agentRuns', {
      orgId: w.orgId,
      milestoneId: w.milestoneId,
      taskId: a,
      kind: 'task',
      runnerId: RUNNER,
      tool: 'claude_code',
      mode: 'headless',
      status: 'running',
      startedAt: AT,
    });
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    assert.equal(queued(w.t, 'build').length, 0);
  });

  it('build waits behind the design gate, and approving the designs queues it', async () => {
    const w = world();
    w.task({ kind: 'design', status: 'Done', isDone: true });
    w.task({ kind: 'build' });
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    assert.equal(queued(w.t, 'build').length, 0);
    await w.t.db.patch(w.milestoneId, { designApprovedAt: AT });
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    assert.equal(queued(w.t, 'build').length, 1);
  });

  it('a Cursor project queues its job for Cursor', async () => {
    const w = world({}, { agentDriver: 'cursor' });
    w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    assert.equal(queued(w.t, 'build')[0]?.tool, 'cursor');
  });

  it('leaving Building drops the job, and coming back queues it again', async () => {
    const w = world();
    w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    await w.t.call(setStatus, { milestoneId: w.milestoneId, to: 'Awaiting Go' });
    assert.equal(queued(w.t, 'build').length, 0);
    await w.t.call(setStatus, { milestoneId: w.milestoneId, to: 'Building' });
    assert.equal(queued(w.t, 'build').length, 1);
  });

  it('an archived milestone keeps no job', async () => {
    const w = world();
    w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    await w.t.db.patch(w.milestoneId, { archivedAt: AT });
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    assert.equal(queued(w.t, 'build').length, 0);
  });

  it('the protocol 10 claim takes the queued job as its run while more work waits', async () => {
    const w = world();
    w.task();
    w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    const [job] = queued(w.t, 'build');
    const claimed = await w.t.call<{ kind: string; runId: string }>(claimNext, { runnerId: RUNNER, repos: [REPO] });
    assert.equal(claimed.kind, 'task');
    assert.equal(claimed.runId, job?._id);
    const run = w.t.row(claimed.runId) as Doc<'agentRuns'>;
    assert.equal(run.status, 'running');
    assert.equal(run.runnerId, RUNNER);
    assert.equal(run.attempt, 1);
    // The run holds the milestone: no second job waits beside it.
    assert.equal(runs(w.t).length, 1);
  });

  it('claiming the last claimable task leaves one row: the run, and no queued job', async () => {
    const w = world();
    w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    const claimed = await w.t.call<{ kind: string; runId: string }>(claimNext, { runnerId: RUNNER, repos: [REPO] });
    assert.equal(claimed.kind, 'task');
    assert.deepEqual(runs(w.t).map((row) => row.status), ['running']);
  });
});

describe('jobs queued where other work starts (ADR-0015)', () => {
  it('entering Planning queues a planning job, and leaving Planning drops it', async () => {
    const w = world({ status: 'Idea' });
    await w.t.call(setStatus, { milestoneId: w.milestoneId, to: 'Planning' });
    assert.equal(queued(w.t, 'planning').length, 1);
    assert.equal(queued(w.t, 'planning')[0]?.milestoneId, w.milestoneId);
    await w.t.call(setStatus, { milestoneId: w.milestoneId, to: 'Idea' });
    assert.equal(queued(w.t, 'planning').length, 0);
  });

  it('the protocol 10 claim takes the planning job as its run', async () => {
    const w = world({ status: 'Idea' });
    await w.t.call(setStatus, { milestoneId: w.milestoneId, to: 'Planning' });
    const [job] = queued(w.t, 'planning');
    const claimed = await w.t.call<{ kind: string; runId: string }>(claimNext, { runnerId: RUNNER, repos: [REPO] });
    assert.equal(claimed.kind, 'planning');
    assert.equal(claimed.runId, job?._id);
    assert.equal(runs(w.t).length, 1);
  });

  it('a grill round queues a grilling job, and cancelling the session drops it', async () => {
    const w = world({ status: 'Planning' });
    await w.t.call(grill, { milestoneId: w.milestoneId });
    assert.equal(queued(w.t, 'grilling').length, 1);
    const other = world({ status: 'Planning' });
    await other.t.call(grill, { milestoneId: other.milestoneId, cancel: true });
    assert.equal(queued(other.t, 'grilling').length, 0);
  });

  it('entering Ready to Ship on a visual milestone queues a design check job; a plain one queues none', async () => {
    const visual = world();
    visual.task({ kind: 'design', status: 'Done', isDone: true });
    const last = visual.task({ kind: 'build', status: 'In Progress' });
    await visual.t.db.patch(visual.milestoneId, { designApprovedAt: AT });
    await visual.t.call(change, { taskId: last, changes: [{ field: 'status', status: 'Done' }] });
    assert.equal((visual.t.row(visual.milestoneId) as Doc<'milestones'>).status, 'Ready to Ship');
    assert.equal(queued(visual.t, 'design_check').length, 1);
    assert.equal(queued(visual.t, 'build').length, 0);

    const plain = world();
    const only = plain.task({ status: 'In Progress' });
    await plain.t.call(change, { taskId: only, changes: [{ field: 'status', status: 'Done' }] });
    assert.equal(queued(plain.t, 'design_check').length, 0);
  });

  it('holds an assist request on the queue row, with no separate table', () => {
    const tables = (schema as unknown as { tables: Record<string, unknown> }).tables;
    assert.equal(tables.assistJobs, undefined);
    assert.equal(agentRuns.validator.fields.assist.isOptional, 'optional');
    assert.ok(agentRuns.indexes.some((index) => index.indexDescriptor === 'by_assist_createdBy'));
  });

  it('a requeued assist job keeps its request and drops any answer', async () => {
    const w = world();
    const projectId = w.projectId;
    const runId = w.t.seed('agentRuns', {
      orgId: w.orgId,
      kind: 'assist',
      runnerId: 'peter-mbp',
      tool: 'claude_code',
      mode: 'headless',
      status: 'running',
      startedAt: AT,
      readyAt: AT,
      attempt: 1,
      assist: { projectId, kind: 'done_when', prompt: { system: 's', user: 'u' }, createdBy: 'user-1', error: 'old' },
    });
    assert.equal(await w.t.call(requeue, { runId }), true);
    const row = w.t.row(runId) as Doc<'agentRuns'>;
    assert.equal(row.status, 'queued');
    assert.equal(row.runnerId, undefined);
    assert.equal(row.attempt, 2);
    assert.deepEqual(row.assist, { projectId, kind: 'done_when', prompt: { system: 's', user: 'u' }, createdBy: 'user-1' });
    assert.equal(queued(w.t, 'assist').length, 1);
  });
});
