/** Troubleshoot & fix through the real handler: who may ask and stop, on which runs, and what is queued. */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  approveFix,
  FIX_NO_PLAN,
  FIX_STALE_ATTEMPT,
  RESOLVE_NO_RUN,
  RESOLVE_NOT_FAILED,
  RESOLVE_NOTHING_TO_STOP,
  request,
  stop,
} from '../deployResolutions';
import { retry } from '../deploys';
import { DEPLOY_GITHUB_TOKEN_ENV, DEPLOY_NO_TARGET, DEPLOY_ONLY_PETER, DEPLOY_REPORT_SECRET_ENV, deployRetryRefusal } from './deploy';
import { FIX_TASK } from './deployFix';
import { PortalAuthError } from './identity';
import { memoryCtx } from './memoryCtx.testkit';
import { seedContact, seedMilestoneWorld } from './seedRows.testkit';

type Result = { ok: true; resolutionId: string; created: boolean } | { ok: false; error: string };

function world(run: Record<string, unknown> = {}, agentRepo: string | undefined = 'warehauscollective/warehaus') {
  const t = memoryCtx();
  const { orgId, projectId } = seedMilestoneWorld(t, {}, agentRepo ? { agentRepo } : {});
  const runId = t.seed('deployRuns', {
    orgId,
    projectId,
    sha: 'b'.repeat(40),
    status: 'failed',
    step: 'convex',
    startedBy: seedContact(t, orgId),
    startedAt: 1000,
    attempt: 1,
    milestoneIds: [],
    looseCount: 1,
    ...run,
  });
  const ask = (as: 'peter' | 'staff' | 'client' = 'peter') => t.call<Result>(request, { runId }, { as });
  /** A finished diagnosis of the run, as a runner would have reported it. */
  const diagnosed = (fields: Record<string, unknown> = {}) =>
    t.seed('deployResolutions', {
      orgId,
      projectId,
      runId,
      attempt: 1,
      kind: 'deploy_resolve',
      status: 'done',
      category: 'code_fix',
      summary: 'deploys.ts sends no mac_version.',
      nextAction: 'Approve the plan.',
      plan: '1. Send mac_version from deploys.ts.\n2. Add a test.',
      expectedFiles: ['apps/portal/convex/deploys.ts'],
      requestedBy: seedContact(t, orgId),
      requestedAt: 2000,
      updatedAt: 3000,
      ...fields,
    });
  return { t, orgId, projectId, runId, ask, diagnosed };
}

describe('troubleshoot and fix a failed deploy', () => {
  it('queues one deploy_resolve job for Peter and leaves the run alone', async () => {
    const { t, projectId, runId, ask } = world();
    const before = { ...t.row(runId) };
    const result = await ask();
    assert.ok(result.ok && result.created);
    const row = t.row(result.resolutionId);
    assert.equal(row?.kind, 'deploy_resolve');
    assert.equal(row?.status, 'queued');
    assert.equal(row?.runId, runId);
    assert.equal(row?.projectId, projectId);
    assert.equal(row?.attempt, 1);
    assert.deepEqual({ ...t.row(runId) }, before);
    assert.deepEqual(t.scheduled, []);
    assert.deepEqual(t.reads.unindexed(), []);
    assert.deepEqual(t.reads.unbounded(), []);
  });

  it('queues for any staff member, and refuses clients and anyone signed out', async () => {
    const { t, runId, ask } = world();
    await assert.rejects(t.call(request, { runId }), PortalAuthError);
    await assert.rejects(ask('client'), PortalAuthError);
    assert.equal(t.rows('deployResolutions').length, 0);
    const result = await ask('staff');
    assert.ok(result.ok && result.created);
    assert.notEqual(t.row(result.resolutionId)?.requestedBy, undefined);
  });

  it('refuses a run that is not failed', async () => {
    for (const status of ['starting', 'running', 'done']) {
      const { t, ask } = world({ status });
      assert.deepEqual(await ask(), { ok: false, error: RESOLVE_NOT_FAILED });
      assert.equal(t.rows('deployResolutions').length, 0);
    }
  });

  it('refuses a run that is gone', async () => {
    const { t, runId, ask } = world();
    await t.db.delete(runId);
    assert.deepEqual(await ask(), { ok: false, error: RESOLVE_NO_RUN });
    assert.equal(t.rows('deployResolutions').length, 0);
  });

  it('refuses a project with no deploy set up', async () => {
    const { ask } = world({}, 'warehauscollective/other');
    assert.deepEqual(await ask(), { ok: false, error: DEPLOY_NO_TARGET });
  });

  it('keeps one open resolution per run, and allows a new one once it ends', async () => {
    const { t, runId, ask } = world();
    const first = await ask();
    assert.ok(first.ok);
    assert.deepEqual(await ask(), { ok: true, resolutionId: first.resolutionId, created: false });
    // Retried and failed again while still queued: the same job covers the new failure.
    await t.db.patch(runId, { attempt: 2 });
    await ask();
    assert.equal(t.row(first.resolutionId)?.attempt, 2);
    // A runner already working it keeps the attempt it took.
    await t.db.patch(first.resolutionId, { status: 'running' });
    await t.db.patch(runId, { attempt: 3 });
    assert.deepEqual(await ask(), { ok: true, resolutionId: first.resolutionId, created: false });
    assert.equal(t.row(first.resolutionId)?.attempt, 2);
    assert.equal(t.rows('deployResolutions').length, 1);

    await t.db.patch(first.resolutionId, { status: 'done' });
    const second = await ask();
    assert.ok(second.ok && second.created);
    assert.equal(t.rows('deployResolutions').length, 2);
  });

  it('does not count an open resolution of another run', async () => {
    const { t, runId, ask } = world();
    const first = await ask();
    const fields = Object.fromEntries(Object.entries(t.row(runId)!).filter(([key]) => !key.startsWith('_')));
    const other = t.seed('deployRuns', fields);
    const second = await t.call<Result>(request, { runId: other }, { as: 'peter' });
    assert.ok(first.ok && second.ok && second.created);
    assert.notEqual(second.resolutionId, first.resolutionId);
    assert.equal(t.row(second.resolutionId)?.runId, other);
  });
});

type StopResult = { ok: true; stopped: boolean } | { ok: false; error: string };

describe('stop a diagnosis', () => {
  it('closes a queued one for any staff member, with who stopped it, and a second press writes nothing', async () => {
    const { t, runId, ask } = world();
    const first = await ask('staff');
    assert.ok(first.ok);
    await assert.rejects(t.call(stop, { runId }, { as: 'client' }), PortalAuthError);
    assert.deepEqual(await t.call<StopResult>(stop, { runId }, { as: 'staff' }), { ok: true, stopped: true });
    const row = t.row(first.resolutionId);
    assert.equal(row?.status, 'failed');
    assert.match(String(row?.failure), /^Stopped by /);
    assert.notEqual(row?.stoppedBy, undefined);
    assert.deepEqual(await t.call<StopResult>(stop, { runId }, { as: 'staff' }), { ok: true, stopped: false });
    // Stopped is not open: Troubleshoot & fix can be pressed again.
    const again = await ask('staff');
    assert.ok(again.ok && again.created);
  });

  it('refuses when nothing is going on', async () => {
    const { runId, t } = world();
    assert.deepEqual(await t.call<StopResult>(stop, { runId }, { as: 'staff' }), { ok: false, error: RESOLVE_NOTHING_TO_STOP });
  });
});

type ApproveResult = { ok: true; milestoneId: string; created: boolean } | { ok: false; error: string };

describe('approve the fix plan', () => {
  const approve = (t: ReturnType<typeof world>['t'], runId: string, as: 'peter' | 'staff' | 'client' = 'staff') =>
    t.call<ApproveResult>(approveFix, { runId }, { as });
  const fixes = (t: ReturnType<typeof world>['t']) => t.rows('milestones').filter((row) => row.createdVia === 'claude');

  it('opens one Building Deploy fix milestone with one build task and no design task, for any staff member', async () => {
    const { t, runId, diagnosed } = world({ failureLog: 'Error: no mac_version', workflowUrl: 'https://github.com/warehauscollective/warehaus/actions/runs/9' });
    const resolutionId = diagnosed();
    const before = { ...t.row(runId) };
    await assert.rejects(approve(t, runId, 'client'), PortalAuthError);
    const result = await approve(t, runId);
    assert.ok(result.ok && result.created);
    const [fix] = fixes(t);
    assert.equal(fix?._id, result.milestoneId);
    assert.equal(fix?.name, 'Deploy fix: bbbbbbb');
    assert.equal(fix?.status, 'Building');
    assert.equal(fix?.approval, 'unreviewed');
    assert.equal(fix?.deployRunId, runId);
    assert.equal(fix?.designApprovedAt, undefined);
    const tasks = t.rows('tasks').filter((row) => row.milestoneId === result.milestoneId);
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0]?.kind, 'build');
    assert.equal(tasks[0]?.name, FIX_TASK);
    const detail = String(tasks[0]?.description);
    assert.match(detail, /Send mac_version from deploys\.ts/);
    assert.match(detail, /- apps\/portal\/convex\/deploys\.ts/);
    assert.match(detail, /Error: no mac_version/);
    assert.ok(detail.includes(`deploy run ${runId}`));
    assert.ok(detail.includes('actions/runs/9'));
    assert.match(detail, /Do not push to main, deploy, start or rerun a workflow, or merge/);
    const row = t.row(resolutionId);
    assert.equal(row?.fixMilestoneId, result.milestoneId);
    assert.notEqual(row?.approvedBy, undefined);
    assert.equal(typeof row?.approvedAt, 'number');
    // The deploy run is left alone and nothing is scheduled: no deploy, retry or merge.
    assert.deepEqual({ ...t.row(runId) }, before);
    assert.deepEqual(t.scheduled, []);
  });

  it('links the same milestone on a second approval, and on a new plan for the same failure', async () => {
    const { t, runId, diagnosed } = world();
    diagnosed();
    const first = await approve(t, runId);
    assert.ok(first.ok && first.created);
    const tasks = t.rows('tasks').length;
    assert.deepEqual(await approve(t, runId, 'peter'), { ok: true, milestoneId: first.milestoneId, created: false });
    // Diagnosed again while the fix is still open: one open Deploy fix per failed deploy.
    const again = diagnosed({ plan: 'A better plan.' });
    const second = await approve(t, runId);
    assert.deepEqual(second, { ok: true, milestoneId: first.milestoneId, created: false });
    assert.equal(t.row(again)?.fixMilestoneId, first.milestoneId);
    assert.equal(fixes(t).length, 1);
    assert.equal(t.rows('tasks').length, tasks);
  });

  it('refuses a plan for an earlier attempt of the run', async () => {
    const { t, runId, diagnosed } = world({ attempt: 2 });
    const resolutionId = diagnosed({ attempt: 1 });
    assert.deepEqual(await approve(t, runId), { ok: false, error: FIX_STALE_ATTEMPT });
    assert.equal(fixes(t).length, 0);
    assert.equal(t.row(resolutionId)?.approvedAt, undefined);
  });

  it('refuses without a done code fix plan, and on a run that is not failed', async () => {
    for (const fields of [{ category: 'transient', plan: undefined }, { category: 'operator', plan: undefined }, { status: 'running' }, { plan: undefined }]) {
      const { t, runId, diagnosed } = world();
      diagnosed(fields);
      assert.deepEqual(await approve(t, runId), { ok: false, error: FIX_NO_PLAN });
      assert.equal(fixes(t).length, 0);
    }
    const nothing = world();
    assert.deepEqual(await approve(nothing.t, nothing.runId), { ok: false, error: FIX_NO_PLAN });
    for (const status of ['running', 'done']) {
      const { t, runId, diagnosed } = world({ status });
      diagnosed();
      assert.deepEqual(await approve(t, runId), { ok: false, error: RESOLVE_NOT_FAILED });
      assert.equal(fixes(t).length, 0);
    }
  });
});

describe('staff Retry on a transient outage', () => {
  beforeEach(() => {
    process.env[DEPLOY_GITHUB_TOKEN_ENV] = 'test-token';
    process.env[DEPLOY_REPORT_SECRET_ENV] = 'test-secret';
  });
  afterEach(() => {
    delete process.env[DEPLOY_GITHUB_TOKEN_ENV];
    delete process.env[DEPLOY_REPORT_SECRET_ENV];
  });
  const press = (t: ReturnType<typeof world>['t'], runId: string, as: 'peter' | 'staff' = 'staff') => t.call(retry, { runId }, { as });

  it('lets any staff member retry only after a transient diagnosis of the current attempt', async () => {
    const refused = { ok: false, error: DEPLOY_ONLY_PETER };
    // No diagnosis yet.
    const bare = world();
    assert.deepEqual(await press(bare.t, bare.runId), refused);
    // A diagnosis that is not transient, or still open.
    for (const fields of [{}, { category: 'operator', plan: undefined }, { category: 'transient', status: 'running' }]) {
      const { t, runId, diagnosed } = world();
      diagnosed(fields);
      assert.deepEqual(await press(t, runId), refused);
      assert.equal(t.row(runId)?.status, 'failed');
    }
    // Transient, but for an earlier failure of the run.
    const stale = world({ attempt: 2 });
    stale.diagnosed({ category: 'transient', plan: undefined, attempt: 1 });
    assert.deepEqual(await press(stale.t, stale.runId), refused);

    const { t, runId, diagnosed } = world();
    diagnosed({ category: 'transient', plan: undefined, expectedFiles: undefined });
    assert.deepEqual(await press(t, runId), { ok: true });
    assert.equal(t.row(runId)?.status, 'starting');
    assert.equal(t.row(runId)?.attempt, 2);
  });

  it('keeps Peter able to retry with no diagnosis', async () => {
    const { t, runId } = world();
    assert.deepEqual(await press(t, runId, 'peter'), { ok: true });
  });

  it('has the rule in one pure helper', () => {
    const transient = { status: 'done', category: 'transient', attempt: 3 };
    assert.equal(deployRetryRefusal({ isPeter: true, attempt: 3, resolution: null }), null);
    assert.equal(deployRetryRefusal({ isPeter: false, attempt: 3, resolution: transient }), null);
    assert.equal(deployRetryRefusal({ isPeter: false, attempt: 4, resolution: transient }), DEPLOY_ONLY_PETER);
    assert.equal(deployRetryRefusal({ isPeter: false, attempt: 3, resolution: { ...transient, category: 'code_fix' } }), DEPLOY_ONLY_PETER);
    assert.equal(deployRetryRefusal({ isPeter: false, attempt: 3, resolution: null }), DEPLOY_ONLY_PETER);
  });
});
