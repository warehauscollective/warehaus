import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { v } from 'convex/values';
import { internalMutation } from '../_generated/server';
import type { Doc, Id } from '../_generated/dataModel';
import { claimNext, completeTask, rerunTaskWork, stopRunWork } from '../agent';
import { assistReport } from '../milestoneAssist';
import { memoryCtx, type MemoryCtx } from './memoryCtx.testkit';
import { seedMilestoneWorld } from './seedRows.testkit';
import { refreshBuildJob } from './milestoneReconciler';
import { REPORT_OLD_ATTEMPT, jobReportRoute, reportJob } from './jobReport';

const AT = 1_800_000_000_000;
const NOW = AT + 60_000;
const REPO = 'warehauscollective/warehaus';
const RUNNER = 'peter-mbp';
const SOURCE = 'portal-milestone';
const SHA = 'a'.repeat(40);

describe('one report route: outcome per kind (ADR-0015 decision 9)', () => {
  it('reads the job id and attempt, and refuses anything else', () => {
    assert.deepEqual(reportJob({ jobId: ' j1 ', attempt: 2 }), { jobId: 'j1', attempt: 2 });
    assert.equal(reportJob({ jobId: 'j1' }), null);
    assert.equal(reportJob({ jobId: 'j1', attempt: 0 }), null);
    assert.equal(reportJob({ jobId: 'j1', attempt: 1.5 }), null);
    assert.equal(reportJob({ jobId: '', attempt: 1 }), null);
  });

  it('maps a task outcome to the task end, with only the fields present', () => {
    assert.deepEqual(jobReportRoute('task', { status: 'done', commitSha: SHA, extra: 1 }, { model: 'm' }), {
      handler: 'completeTask',
      fields: { status: 'done', commitSha: SHA, agent: { model: 'm' } },
    });
    assert.equal(jobReportRoute('task', { status: 'planned' }), null);
  });

  it('maps each kind to its handler', () => {
    const handler = (kind: Doc<'agentRuns'>['kind'], outcome: Record<string, unknown>) => jobReportRoute(kind, outcome)?.handler ?? null;
    assert.equal(handler('planning', { status: 'planned', tasks: [] }), 'writePlannedTasks');
    assert.equal(handler('planning', { status: 'failed', reason: 'x' }), 'failPlanning');
    assert.equal(handler('design_check', { status: 'checked', result: 'pass' }), 'reportDesignCheck');
    assert.equal(handler('design_check', { status: 'checked' }), null);
    assert.equal(handler('design_check', { status: 'failed' }), 'failDesignCheck');
    assert.equal(handler('grilling', { status: 'round', questions: [] }), 'reportGrillRound');
    assert.equal(handler('grilling', { status: 'failed' }), 'failGrilling');
    assert.equal(handler('deploy_resolve', { status: 'diagnosed', category: 'code' }), 'reportDeployResolve');
    assert.equal(handler('deploy_resolve', { status: 'failed', reason: 'x' }), 'reportDeployResolve');
    assert.equal(handler('build', { status: 'finished' }), 'reportBuild');
    assert.equal(handler('assist', { status: 'answered', text: 't' }), 'assistReport');
    assert.equal(handler('assist', { status: 'failed', error: 'e' }), 'assistReport');
  });

  it('hands any kind but a Cursor build or assist back on released', () => {
    for (const kind of ['task', 'planning', 'design_check', 'grilling', 'deploy_resolve'] as const) {
      assert.equal(jobReportRoute(kind, { status: 'released', reason: 'limit' })?.handler, 'releaseRun');
    }
    assert.equal(jobReportRoute('build', { status: 'released' })?.handler, 'reportBuild');
    assert.equal(jobReportRoute('assist', { status: 'released' }), null);
  });

  it('a diagnosis keeps its fields, a failure only its reason', () => {
    assert.deepEqual(jobReportRoute('deploy_resolve', { status: 'diagnosed', category: 'code', summary: 's', nextAction: 'n', plan: 'p' })?.fields, {
      diagnosis: { category: 'code', summary: 's', nextAction: 'n', plan: 'p' },
    });
    assert.deepEqual(jobReportRoute('deploy_resolve', { status: 'failed', reason: 'r' })?.fields, { reason: 'r' });
  });

  it('refuses an outcome that is not an object with a status', () => {
    assert.equal(jobReportRoute('task', null), null);
    assert.equal(jobReportRoute('task', 'done'), null);
    assert.equal(jobReportRoute('task', {}), null);
  });
});

const refresh = internalMutation({
  args: { milestoneId: v.id('milestones') },
  handler: async (ctx, args) => refreshBuildJob(ctx, args.milestoneId, AT),
});

/** A queued assist job as `milestoneAssist.request` inserts it. */
function assistJob(orgId: string, projectId: string) {
  return {
    orgId,
    kind: 'assist',
    tool: 'claude_code',
    mode: 'headless',
    status: 'queued',
    startedAt: AT,
    readyAt: AT,
    attempt: 1,
    assist: { projectId, kind: 'improve_brief', prompt: { system: 's', user: 'u' }, createdBy: 'user-1' },
  };
}

const rerun = internalMutation({
  args: { taskId: v.id('tasks') },
  handler: async (ctx, args) => rerunTaskWork(ctx, { taskId: args.taskId, by: 'Peter' }),
});

const stop = internalMutation({
  args: { taskId: v.id('tasks') },
  handler: async (ctx, args) => stopRunWork(ctx, { taskId: args.taskId, by: 'Peter' }),
});

function world(project: Record<string, unknown> = {}) {
  const t: MemoryCtx = memoryCtx();
  const w = seedMilestoneWorld(t, { branch: 'milestone/report' }, { agentRepo: REPO, ...project });
  let n = 0;
  const task = (fields: Record<string, unknown> = {}) => {
    n += 1;
    return w.task({ notionPageId: `${SOURCE}:c:${w.milestoneId}:${n}`, source: SOURCE, milestoneOrder: n, ...fields });
  };
  return { t, ...w, task };
}

type Claim = { kind: string; runId?: string; jobId?: string; attempt?: number; task?: { id: string } };
type Result = { ok: boolean; status?: number; error?: string; duplicate?: boolean; ignored?: boolean };
const claim = (t: MemoryCtx, extra: Record<string, unknown> = {}) =>
  t.call<Claim>(claimNext, { runnerId: RUNNER, repos: [REPO], protocolVersion: 11, signsOfLife: true, ...extra });
const runs = (t: MemoryCtx) => t.rows('agentRuns') as Doc<'agentRuns'>[];
const queuedBuild = (t: MemoryCtx) => runs(t).filter((row) => row.status === 'queued' && row.kind === 'build');

describe('reports carry the job attempt (ADR-0015 decisions 7 and 9)', () => {
  beforeEach(() => {
    mock.method(Date, 'now', () => NOW);
  });
  afterEach(() => {
    mock.restoreAll();
  });

  it('a protocol 11 claim names the job id and attempt', async () => {
    const w = world();
    w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    const claimed = await claim(w.t);
    assert.equal(claimed.kind, 'task');
    assert.equal(claimed.jobId, claimed.runId);
    assert.equal(claimed.attempt, 1);
  });

  it('ignores a report for an older attempt and takes the current one', async () => {
    const w = world();
    const taskId = w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    const claimed = await claim(w.t);
    const runId = claimed.runId as Id<'agentRuns'>;
    await w.t.db.patch(runId, { attempt: 2 });
    const old = await w.t.call<Result>(completeTask, { runnerId: RUNNER, runId, attempt: 1, status: 'done', commitSha: SHA });
    assert.deepEqual(old, { ok: false, status: 409, error: REPORT_OLD_ATTEMPT });
    assert.equal((w.t.row(runId) as Doc<'agentRuns'>).status, 'running');
    assert.equal((w.t.row(taskId) as Doc<'tasks'>).status, 'In Progress');
    const current = await w.t.call<Result>(completeTask, { runnerId: RUNNER, runId, attempt: 2, status: 'done', commitSha: SHA });
    assert.equal(current.ok, true);
    assert.equal((w.t.row(taskId) as Doc<'tasks'>).status, 'Done');
  });

  it('an assist answer names the queue job and its attempt', async () => {
    const w = world();
    const assistId = w.t.seed('agentRuns', assistJob(w.orgId, w.projectId));
    const claimed = await claim(w.t, { assist: true });
    assert.equal(claimed.kind, 'assist');
    assert.equal(claimed.attempt, 1);
    const old = await w.t.call<Result>(assistReport, { runnerId: RUNNER, runId: claimed.jobId!, attempt: 2, error: 'x' });
    assert.equal(old.error, REPORT_OLD_ATTEMPT);
    assert.equal((w.t.row(assistId) as Doc<'agentRuns'>).status, 'running');
    const ended = await w.t.call<Result>(assistReport, { runnerId: RUNNER, runId: claimed.jobId!, attempt: 1, error: 'x' });
    assert.equal(ended.ok, true);
    assert.equal(claimed.jobId, assistId);
    const row = w.t.row(assistId) as Doc<'agentRuns'>;
    assert.equal(row.status, 'failed');
    assert.equal(row.assist?.error, 'The AI could not answer. Try again.');
  });

  it('an assist answer is parsed onto the queue job; a late one after expiry is ignored', async () => {
    const w = world();
    const assistId = w.t.seed('agentRuns', assistJob(w.orgId, w.projectId));
    const claimed = await claim(w.t, { assist: true });
    const done = await w.t.call<Result>(assistReport, { runnerId: RUNNER, runId: claimed.jobId!, attempt: 1, text: 'A better brief.' });
    assert.equal(done.ok, true);
    const row = w.t.row(assistId) as Doc<'agentRuns'>;
    assert.equal(row.status, 'succeeded');
    assert.equal(row.assist?.result, 'A better brief.');

    const late = w.t.seed('agentRuns', assistJob(w.orgId, w.projectId));
    const again = await claim(w.t, { assist: true });
    assert.equal(again.jobId, late);
    await w.t.db.patch(late, { status: 'cancelled', assist: { ...(w.t.row(late) as Doc<'agentRuns'>).assist!, expired: true } });
    const ignored = await w.t.call<Result>(assistReport, { runnerId: RUNNER, runId: late, attempt: 1, text: 'Too late.' });
    assert.deepEqual(ignored, { ok: true, ignored: true });
    assert.equal((w.t.row(late) as Doc<'agentRuns'>).assist?.result, undefined);
  });

  it('Rerun moves a Blocked task to To Do and the reconciler queues its build job', async () => {
    const w = world();
    const taskId = w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    const claimed = await claim(w.t);
    const blocked = await w.t.call<Result>(completeTask, {
      runnerId: RUNNER,
      runId: claimed.runId!,
      attempt: 1,
      status: 'failed',
      reason: 'Tests failed',
    });
    assert.equal(blocked.ok, true);
    assert.equal((w.t.row(taskId) as Doc<'tasks'>).status, 'Blocked');
    assert.equal(queuedBuild(w.t).length, 0);
    const rerunResult = await w.t.call<Result>(rerun, { taskId });
    assert.equal(rerunResult.ok, true, JSON.stringify(rerunResult));
    assert.equal((w.t.row(taskId) as Doc<'tasks'>).status, 'To Do');
    assert.equal(queuedBuild(w.t).length, 1);
  });

  it('Stop ends the job as cancelled and its late report is ignored', async () => {
    const w = world();
    w.t.seed('agentRunners', { runnerId: RUNNER, windowStart: AT, count: 1, lastSeenAt: AT, protocolVersion: 11 });
    const taskId = w.task();
    await w.t.call(refresh, { milestoneId: w.milestoneId });
    const claimed = await claim(w.t);
    const stopped = await w.t.call<{ ok: boolean; stopped?: boolean }>(stop, { taskId });
    assert.equal(stopped.stopped, true);
    assert.equal((w.t.row(claimed.runId!) as Doc<'agentRuns'>).status, 'cancelled');
    const late = await w.t.call<Result>(completeTask, { runnerId: RUNNER, runId: claimed.runId!, attempt: 1, status: 'done', commitSha: SHA });
    assert.equal(late.ok, true);
    assert.equal((w.t.row(taskId) as Doc<'tasks'>).status, 'Blocked');
  });
});
