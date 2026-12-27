import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { v } from 'convex/values';
import { internalMutation } from '../_generated/server';
import type { Doc } from '../_generated/dataModel';
import { claimNext, completeTask, releaseRun, releaseStuckRuns, reportBuild, touchRunner } from '../agent';
import { sha256Hex } from './tokenCrypto';
import { memoryCtx, type MemoryCtx } from './memoryCtx.testkit';
import { seedMilestoneWorld } from './seedRows.testkit';
import { refreshBuildJob } from './milestoneReconciler';
import { STALL_REQUEUES, jobKindOf, stallRequeues, syncPlanningJob } from './runQueue';
import { REPORT_OLD_ATTEMPT } from './jobReport';
import { STALLED_RUN_REASON } from './agentRun';
import { RUN_SILENT_BLOCK_AFTER_MS } from './buildRun';

/*
 * Stalls and usage releases (ADR-0015 decision 6): a stalled run goes back to
 * the queue once, with attempt + 1, for any runner; a second stall is Blocked
 * (cause Stalled). A usage-limit release returns the job at the same attempt.
 */

const AT = 1_800_000_000_000;
const NOW = AT + 60_000;
const REPO = 'warehauscollective/warehaus';
const RUNNER = 'peter-mbp';
const OTHER = 'studio-mini';
const SOURCE = 'portal-milestone';
const SHA = 'a'.repeat(40);
const SILENT = NOW - RUN_SILENT_BLOCK_AFTER_MS - 60_000;

const refresh = internalMutation({
  args: { milestoneId: v.id('milestones') },
  handler: async (ctx, args) => refreshBuildJob(ctx, args.milestoneId, AT),
});

const queuePlan = internalMutation({
  args: { milestoneId: v.id('milestones') },
  handler: async (ctx, args) => {
    const milestone = await ctx.db.get(args.milestoneId);
    if (milestone) await syncPlanningJob(ctx, milestone, AT);
  },
});

function world(milestone: Record<string, unknown> = {}, project: Record<string, unknown> = {}) {
  const t: MemoryCtx = memoryCtx();
  const w = seedMilestoneWorld(t, { branch: 'milestone/stall', ...milestone }, { agentRepo: REPO, ...project });
  let n = 0;
  const task = (fields: Record<string, unknown> = {}) => {
    n += 1;
    return w.task({ notionPageId: `${SOURCE}:s:${n}`, source: SOURCE, milestoneOrder: n, ...fields });
  };
  return { t, ...w, task };
}

type Claim = { kind: string; runId?: string; jobId?: string; attempt?: number; task?: { id: string }; externalId?: string | null };
type Result = { ok: boolean; status?: number; error?: string; duplicate?: boolean };
const claim = (t: MemoryCtx, runnerId = RUNNER) =>
  t.call<Claim>(claimNext, { runnerId, repos: [REPO], protocolVersion: 11, signsOfLife: true });
const row = (t: MemoryCtx, id: string) => t.row(id) as Doc<'agentRuns'>;
const stall = async (t: MemoryCtx, runId: string) => {
  await t.db.patch(runId, { aliveAt: SILENT });
  return t.call<{ released: number }>(releaseStuckRuns, {});
};
const openAsks = (t: MemoryCtx) => t.rows('milestoneNotes').filter((note) => note.open === true && !/no runner/i.test(String(note.body)));

describe('stall rule (ADR-0015 decision 6)', () => {
  it('requeues once, then blocks', () => {
    assert.equal(STALL_REQUEUES, 1);
    assert.equal(stallRequeues(undefined), true);
    assert.equal(stallRequeues(1), true);
    assert.equal(stallRequeues(2), false);
  });

  it('a task run or a Cursor build goes back as the build job', () => {
    assert.equal(jobKindOf('task'), 'build');
    assert.equal(jobKindOf('build'), 'build');
    assert.equal(jobKindOf('planning'), 'planning');
  });
});

describe('a stalled run goes back to the queue once', () => {
  beforeEach(() => {
    mock.method(Date, 'now', () => NOW);
  });
  afterEach(() => {
    mock.restoreAll();
  });

  it('requeues a task run with attempt + 1 for any runner, then blocks the second stall as Stalled', async () => {
    const w = world();
    const taskId = w.task();
    w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    const first = await claim(w.t);
    assert.deepEqual([first.kind, first.attempt, first.task?.id], ['task', 1, taskId]);

    const swept = await stall(w.t, first.runId!);
    assert.equal(swept.released, 1);
    const job = row(w.t, first.runId!);
    assert.deepEqual(
      [job.status, job.kind, job.attempt, job.runnerId, job.taskId],
      ['queued', 'build', 2, undefined, undefined],
    );
    // One job per milestone, the task back in To do, and no Ask.
    assert.equal(w.t.rows('agentRuns').filter((r) => r.status === 'queued' || r.status === 'running').length, 1);
    const task = w.t.row(taskId) as Doc<'tasks'>;
    assert.deepEqual([task.status, task.claimedBy, task.blockedCause], ['To Do', undefined, undefined]);
    assert.deepEqual(openAsks(w.t), []);
    const events = w.t.rows('agentEvents');
    assert.equal(events.at(-1)?.summary, `Task 02 went back to To do · ${STALLED_RUN_REASON}`);

    // Any runner takes it: same job, attempt 2, same task.
    const second = await claim(w.t, OTHER);
    assert.deepEqual([second.kind, second.jobId, second.attempt, second.task?.id], ['task', first.runId, 2, taskId]);
    // The stalled runner's late report is for attempt 1: ignored.
    const late = await w.t.call<Result>(completeTask, { runnerId: RUNNER, runId: first.runId!, attempt: 1, status: 'done', commitSha: SHA });
    assert.deepEqual([late.ok, late.error], [false, REPORT_OLD_ATTEMPT]);

    // The second stall: Blocked, cause Stalled, with an Ask.
    await stall(w.t, first.runId!);
    assert.equal(row(w.t, first.runId!).status, 'cancelled');
    const blocked = w.t.row(taskId) as Doc<'tasks'>;
    assert.deepEqual([blocked.status, blocked.blockedCause], ['Blocked', 'stalled']);
    assert.equal(openAsks(w.t).filter((note) => note.taskId === taskId).length, 1);
  });

  it('tells the stalled runner to stop the run it no longer holds', async () => {
    const w = world();
    w.task();
    const tokenHash = await sha256Hex('runner-secret-'.padEnd(40, 'x'));
    w.t.seed('agentRunners', { runnerId: RUNNER, windowStart: NOW, count: 0, tokenHash, registeredAt: 1 });
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    const first = await claim(w.t);
    await stall(w.t, first.runId!);
    const ping = await w.t.call<{ ok: boolean; stop?: string[] }>(touchRunner, {
      runnerId: RUNNER,
      tokenHash,
      protocolVersion: 11,
      alive: [first.runId!],
    });
    assert.deepEqual(ping.stop, [first.runId]);
    // No sign of life lands on the queued job.
    assert.equal(row(w.t, first.runId!).aliveAt, undefined);
  });

  it('requeues a plan with attempt + 1, and the next claim runs it again', async () => {
    const w = world({ status: 'Planning', planning: 'queued' });
    await w.t.call(queuePlan, { milestoneId: w.milestoneId });
    const first = await claim(w.t);
    assert.equal(first.kind, 'planning');
    await stall(w.t, first.runId!);
    assert.equal((w.t.row(w.milestoneId) as Doc<'milestones'>).planning, 'queued');
    assert.deepEqual([row(w.t, first.runId!).status, row(w.t, first.runId!).attempt], ['queued', 2]);
    const again = await claim(w.t, OTHER);
    assert.deepEqual([again.kind, again.jobId, again.attempt], ['planning', first.runId, 2]);
    await stall(w.t, first.runId!);
    assert.equal((w.t.row(w.milestoneId) as Doc<'milestones'>).planning, 'blocked');
  });

  it('requeues a Cursor build keeping its agent, and the next claim follows it', async () => {
    const w = world({}, { agentDriver: 'cursor' });
    w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    const first = await claim(w.t);
    assert.equal(first.kind, 'build');
    await w.t.call(reportBuild, {
      runnerId: RUNNER,
      runId: first.runId!,
      status: 'running',
      agentId: 'bc_abc12345',
      agentUrl: 'https://cursor.com/agents/bc_abc12345',
    });
    await stall(w.t, first.runId!);
    const job = row(w.t, first.runId!);
    assert.deepEqual([job.status, job.kind, job.attempt, job.externalId], ['queued', 'build', 2, 'bc_abc12345']);
    const next = await claim(w.t, OTHER);
    assert.deepEqual([next.kind, next.jobId, next.attempt, next.externalId], ['build', first.runId, 2, 'bc_abc12345']);
    assert.match(String(w.t.rows('agentEvents').at(-1)?.summary), /picked up again/);
  });
});

describe('a usage-limit release does not count', () => {
  beforeEach(() => {
    mock.method(Date, 'now', () => NOW);
  });
  afterEach(() => {
    mock.restoreAll();
  });

  it('returns the job at the same attempt, so a later stall still requeues it', async () => {
    const w = world();
    const taskId = w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    const first = await claim(w.t);
    const released = await w.t.call<Result>(releaseRun, { runnerId: RUNNER, runId: first.runId!, attempt: 1, reason: 'Claude usage limit' });
    assert.deepEqual([released.ok, released.duplicate], [true, false]);
    assert.deepEqual([row(w.t, first.runId!).status, row(w.t, first.runId!).attempt], ['queued', 1]);
    assert.equal((w.t.row(taskId) as Doc<'tasks'>).status, 'To Do');
    // A repeat is a duplicate, not a refusal.
    const again = await w.t.call<Result>(releaseRun, { runnerId: RUNNER, runId: first.runId!, attempt: 1, reason: 'Claude usage limit' });
    assert.deepEqual([again.ok, again.duplicate], [true, true]);

    const second = await claim(w.t, OTHER);
    assert.deepEqual([second.jobId, second.attempt], [first.runId, 1]);
    await stall(w.t, first.runId!);
    assert.deepEqual([row(w.t, first.runId!).status, row(w.t, first.runId!).attempt], ['queued', 2]);
    assert.equal((w.t.row(taskId) as Doc<'tasks'>).status, 'To Do');
  });
});
