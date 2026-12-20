/** Troubleshoot & fix through the real handler: who may ask and stop, on which runs, and what is queued. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RESOLVE_NO_RUN, RESOLVE_NOT_FAILED, RESOLVE_NOTHING_TO_STOP, request, stop } from '../deployResolutions';
import { DEPLOY_NO_TARGET } from './deploy';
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
  return { t, orgId, projectId, runId, ask };
}

describe('resolve a failed deploy with Claude', () => {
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
