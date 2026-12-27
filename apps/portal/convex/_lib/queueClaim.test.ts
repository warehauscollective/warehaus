import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { v } from 'convex/values';
import { internalMutation } from '../_generated/server';
import type { Doc } from '../_generated/dataModel';
import { claimNext } from '../agent';
import { memoryCtx, type MemoryCtx } from './memoryCtx.testkit';
import { seedMilestoneWorld } from './seedRows.testkit';
import { refreshBuildJob } from './milestoneReconciler';
import { syncAssistJob, syncPlanningJob } from './runQueue';
import {
  QUEUE_KIND_ORDER,
  claimableKinds,
  jobRunnable,
  kindRunnable,
  runnerTools,
  usageHeldTools,
} from './queueClaim';

const AT = 1_800_000_000_000;
const NOW = AT + 60_000;
const REPO = 'warehauscollective/warehaus';
const RUNNER = 'peter-mbp';
const SOURCE = 'portal-milestone';

const none = { assist: false, deployResolve: false, grilling: false, designChecks: false };

describe('queue claim rules (ADR-0015 decisions 4 and 5)', () => {
  it('orders kinds assist, deploy fix, grilling, planning, design check, build', () => {
    assert.deepEqual(QUEUE_KIND_ORDER, ['assist', 'deploy_resolve', 'grilling', 'planning', 'design_check', 'build']);
    assert.deepEqual(claimableKinds({ assist: true, deployResolve: true, grilling: true, designChecks: true }), QUEUE_KIND_ORDER);
  });

  it('never lists a kind the runner cannot do', () => {
    assert.deepEqual(claimableKinds(none), ['planning', 'build']);
    assert.deepEqual(claimableKinds({ ...none, grilling: true }), ['grilling', 'planning', 'build']);
  });

  it('holds an agent at 100% until its limit resets', () => {
    const limits = (usedPercent: number, resetsAt: number | null) => ({ limits: [{ window: 'five_hour' as const, usedPercent, resetsAt }] });
    const off = { unavailable: true as const };
    assert.deepEqual([...usageHeldTools({ claude: limits(100, NOW + 1), cursor: off }, NOW)], ['claude_code']);
    assert.deepEqual([...usageHeldTools({ claude: limits(100, NOW - 1), cursor: off }, NOW)], []);
    assert.deepEqual([...usageHeldTools({ claude: limits(99, NOW + 1), cursor: off }, NOW)], []);
    assert.deepEqual([...usageHeldTools({ claude: limits(100, null), cursor: off }, NOW)], ['claude_code']);
    assert.deepEqual([...usageHeldTools(undefined, NOW)], []);
  });

  it('takes jobs only on agents the runner drives and is not held off', () => {
    const tools = runnerTools(['claude_code'], new Set());
    assert.equal(jobRunnable({ tool: 'claude_code' }, tools), true);
    assert.equal(jobRunnable({ tool: 'cursor' }, tools), false);
    const held = runnerTools(null, new Set(['claude_code']));
    assert.equal(kindRunnable('planning', held), false);
    assert.equal(kindRunnable('build', held), true);
  });
});

const refresh = internalMutation({
  args: { milestoneId: v.id('milestones') },
  handler: async (ctx, args) => refreshBuildJob(ctx, args.milestoneId, AT),
});

const queuePlanning = internalMutation({
  args: { milestoneId: v.id('milestones') },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.milestoneId, { planning: 'queued' });
    const milestone = await ctx.db.get(args.milestoneId);
    if (milestone) await syncPlanningJob(ctx, milestone, AT);
  },
});

const queueAssist = internalMutation({
  args: { jobId: v.id('assistJobs') },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (job) await syncAssistJob(ctx, job, AT);
  },
});

function world(milestone: Record<string, unknown> = {}, project: Record<string, unknown> = {}, t: MemoryCtx = memoryCtx()) {
  const w = seedMilestoneWorld(t, { branch: 'milestone/queue', ...milestone }, { agentRepo: REPO, ...project });
  let n = 0;
  const task = (fields: Record<string, unknown> = {}) => {
    n += 1;
    return w.task({ notionPageId: `${SOURCE}:c:${w.milestoneId}:${n}`, source: SOURCE, milestoneOrder: n, ...fields });
  };
  return { t, ...w, task };
}

type Claim = { kind: string; runId?: string; reason?: string; task?: { id: string }; job?: { jobId: string } };
const claim = (t: MemoryCtx, extra: Record<string, unknown> = {}) =>
  t.call<Claim>(claimNext, { runnerId: RUNNER, repos: [REPO], protocolVersion: 11, signsOfLife: true, ...extra });

const runs = (t: MemoryCtx) => t.rows('agentRuns') as Doc<'agentRuns'>[];
const queued = (t: MemoryCtx, kind: string) => runs(t).filter((row) => row.status === 'queued' && row.kind === kind);

describe('claimNext reads the queue on protocol 11 (ADR-0015)', () => {
  beforeEach(() => {
    mock.method(Date, 'now', () => NOW);
  });
  afterEach(() => {
    mock.restoreAll();
  });

  it('a build job becomes the run of the next task in run order', async () => {
    const w = world();
    const first = w.task();
    w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    const [job] = queued(w.t, 'build');
    const claimed = await claim(w.t);
    assert.equal(claimed.kind, 'task');
    assert.equal(claimed.runId, job?._id);
    assert.equal(claimed.task?.id, first);
    const run = w.t.row(job!._id) as Doc<'agentRuns'>;
    assert.equal(run.status, 'running');
    assert.equal(run.runnerId, RUNNER);
    assert.equal(run.aliveAt, NOW);
    assert.equal(run.attempt, 1);
    assert.deepEqual(w.t.reads.unbounded(), []);
    assert.deepEqual(w.t.reads.unindexed(), []);
  });

  it('keeps the design gate: the design task runs before build tasks', async () => {
    const w = world();
    w.task({ kind: 'build' });
    const design = w.task({ kind: 'design' });
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    const claimed = await claim(w.t);
    assert.equal(claimed.task?.id, design);
  });

  it('takes planning before build, whatever their age', async () => {
    const t = memoryCtx();
    const build = world({}, {}, t);
    build.task();
    await t.call(refresh, { milestoneId: build.milestoneId });
    const planning = world({ status: 'Planning' }, {}, t);
    await t.call(queuePlanning, { milestoneId: planning.milestoneId });
    const claimed = await claim(t);
    assert.equal(claimed.kind, 'planning');
    assert.equal(queued(t, 'build').length, 1);
  });

  it('never reads a kind the runner cannot do', async () => {
    const w = world();
    const jobId = w.t.seed('assistJobs', {
      orgId: w.orgId,
      projectId: w.projectId,
      kind: 'improve_brief',
      status: 'queued',
      prompt: { system: 's', user: 'u' },
      createdBy: 'user-1',
      createdAt: AT,
      updatedAt: AT,
    });
    await w.t.call(queueAssist, { jobId });
    const claimed = await claim(w.t);
    assert.equal(claimed.kind, 'none');
    assert.equal(queued(w.t, 'assist').length, 1);
    const taken = await claim(w.t, { assist: true });
    assert.equal(taken.kind, 'assist');
    assert.equal(taken.job?.jobId, jobId);
    assert.equal((w.t.row(jobId) as Doc<'assistJobs'>).status, 'running');
  });

  it('assist runs outside the run slots', async () => {
    const w = world();
    w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    const first = await claim(w.t, { assist: true });
    assert.equal(first.kind, 'task');
    const jobId = w.t.seed('assistJobs', {
      orgId: w.orgId,
      projectId: w.projectId,
      kind: 'improve_brief',
      status: 'queued',
      prompt: { system: 's', user: 'u' },
      createdBy: 'user-1',
      createdAt: AT,
      updatedAt: AT,
    });
    await w.t.call(queueAssist, { jobId });
    const second = await claim(w.t, { assist: true, held: [first.runId] });
    assert.equal(second.kind, 'assist');
    const third = await claim(w.t, { assist: true, held: [first.runId] });
    assert.equal(third.kind, 'none');
    assert.ok(third.reason);
  });

  it('skips a job on a repository the runner does not serve, and leaves it queued', async () => {
    const w = world({}, { agentRepo: 'someone/else' });
    w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    const claimed = await claim(w.t);
    assert.equal(claimed.kind, 'none');
    assert.equal(queued(w.t, 'build').length, 1);
  });

  it('skips Claude Code jobs while the runner is held by its usage, and still takes a Cursor build', async () => {
    const t = memoryCtx();
    t.seed('agentRunners', {
      runnerId: RUNNER,
      windowStart: AT,
      count: 1,
      lastSeenAt: AT,
      usageLimits: { claude: { limits: [{ window: 'five_hour', usedPercent: 100, resetsAt: NOW + 3_600_000 }] }, cursor: { unavailable: true } },
    });
    const claude = world({}, {}, t);
    claude.task();
    await t.call(refresh, { milestoneId: claude.milestoneId });
    assert.equal((await claim(t)).kind, 'none');
    const cursor = world({}, { agentDriver: 'cursor' }, t);
    cursor.task();
    await t.call(refresh, { milestoneId: cursor.milestoneId });
    const claimed = await claim(t);
    assert.equal(claimed.kind, 'build');
    assert.equal(queued(t, 'build').length, 1);
  });

  it('skips a build job on an agent the runner does not drive', async () => {
    const w = world({}, { agentDriver: 'cursor' });
    w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    assert.equal((await claim(w.t, { agents: ['claude_code'] })).kind, 'none');
    assert.equal((await claim(w.t, { agents: ['claude_code', 'cursor'] })).kind, 'build');
  });

  it('one running job per milestone: a queued job waits while a run goes on it', async () => {
    const w = world({ status: 'Planning' });
    await w.t.call(queuePlanning, { milestoneId: w.milestoneId });
    w.t.seed('agentRuns', {
      orgId: w.orgId,
      milestoneId: w.milestoneId,
      kind: 'grilling',
      runnerId: 'other-mac',
      tool: 'claude_code',
      mode: 'headless',
      status: 'running',
      startedAt: AT,
    });
    assert.equal((await claim(w.t)).kind, 'none');
    assert.equal(queued(w.t, 'planning').length, 1);
  });

  it('drops a build job whose milestone left Building', async () => {
    const w = world();
    w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    await w.t.db.patch(w.milestoneId, { status: 'Awaiting Go' });
    assert.equal((await claim(w.t)).kind, 'none');
    assert.equal(queued(w.t, 'build').length, 0);
  });

  it('does not take a job before its ready time', async () => {
    const w = world();
    w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    const [job] = queued(w.t, 'build');
    await w.t.db.patch(job!._id, { readyAt: NOW + 60_000 });
    assert.equal((await claim(w.t)).kind, 'none');
  });
});
