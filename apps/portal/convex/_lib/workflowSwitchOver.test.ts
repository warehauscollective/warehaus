/**
 * The switch-over to the Workflow run module (ADR-0014 decision 13): new
 * runs write no old fields, an old run keeps its fields until it ends, and
 * `workflowRuns.clearOldRunFields` clears the rest, page by page.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { memoryCtx } from './memoryCtx.testkit';
import { seedContact, seedMilestone, seedOrg, seedProject } from './seedRows.testkit';
import { oldDeployFieldsPatch, oldMilestoneFieldsPlan } from './workflowSwitchOver';
import { clearOldRunFields } from '../workflowRuns';

const LOG = 'https://github.com/warehauscollective/warehaus/actions/runs/9';

type Plan = { dryRun: boolean; scanned: number; cleared: string[]; held: { id: string; holds: string[] }[]; cursor: string | null; isDone: boolean };

describe('oldMilestoneFieldsPlan', () => {
  const none = { merge: null, previewBuild: null };

  it('keeps an old merge run that waits, runs, or failed at Ready to Ship', () => {
    const running = oldMilestoneFieldsPlan({ status: 'Ready to Ship', mergeRunStatus: 'running', mergeRunAttempt: 1 }, none);
    assert.deepEqual(running, { patch: null, holds: ['merge_running'] });
    const failed = oldMilestoneFieldsPlan({ status: 'Ready to Ship', mergeRunStatus: 'failed', mergeRunAttempt: 2 }, none);
    assert.deepEqual(failed, { patch: null, holds: ['merge_retry'] });
  });

  it('clears an old merge run that is over: merged, sent back to Building, or replaced by a module run', () => {
    const merged = oldMilestoneFieldsPlan({ status: 'Shipped', mergedAt: 1, mergeRunAttempt: 1, mergeRunWorkflowUrl: LOG }, none);
    assert.deepEqual(merged, { patch: { mergeRunAttempt: undefined, mergeRunWorkflowUrl: undefined }, holds: [] });
    const building = oldMilestoneFieldsPlan(
      { status: 'Building', mergeRunStatus: 'failed', mergeRunAttempt: 1, mergeRunFailureKind: 'conflict' },
      none,
    );
    assert.deepEqual(building.holds, []);
    assert.deepEqual(Object.keys(building.patch ?? {}).sort(), ['mergeRunAttempt', 'mergeRunFailureKind', 'mergeRunStatus']);
    const replaced = oldMilestoneFieldsPlan(
      { status: 'Ready to Ship', mergeRunStatus: 'dispatching', mergeRunAttempt: 1 },
      { merge: { attempt: 1, status: 'dispatched' }, previewBuild: null },
    );
    assert.deepEqual(replaced.holds, []);
    assert.notEqual(replaced.patch, null);
  });

  it('keeps an old preview build attempt the card still shows, and clears it once a run row or no build replaces it', () => {
    const old = { status: 'Ready to Ship', previewBuild: 'failed', previewBuildAttempt: 2, previewBuildAt: 5 };
    assert.deepEqual(oldMilestoneFieldsPlan(old, none), { patch: null, holds: ['preview_build'] });
    assert.deepEqual(oldMilestoneFieldsPlan(old, { merge: null, previewBuild: { attempt: 1 } }), {
      patch: { previewBuildAttempt: undefined, previewBuildAt: undefined },
      holds: [],
    });
    assert.deepEqual(oldMilestoneFieldsPlan({ status: 'Ready to Ship', previewBuildAt: 5 }, none), {
      patch: { previewBuildAt: undefined },
      holds: [],
    });
  });

  it('has nothing to do on a milestone with no old field', () => {
    assert.deepEqual(oldMilestoneFieldsPlan({ status: 'Building', previewBuild: 'building' }, none), { patch: null, holds: [] });
  });
});

describe('oldDeployFieldsPatch', () => {
  it('moves a Mac step’s old reason into failureReason, and drops it otherwise', () => {
    assert.deepEqual(oldDeployFieldsPatch({ step: 'mac_sign', macFailure: 'codesign failed' }), {
      macFailure: undefined,
      failureReason: 'codesign failed',
    });
    assert.deepEqual(oldDeployFieldsPatch({ step: 'mac_sign', macFailure: 'old', failureReason: 'new' }), { macFailure: undefined });
    assert.deepEqual(oldDeployFieldsPatch({ step: 'vercel', macFailure: 'stale' }), { macFailure: undefined });
    assert.equal(oldDeployFieldsPatch({ step: 'mac_sign', failureReason: 'new' }), null);
  });
});

describe('workflowRuns.clearOldRunFields', () => {
  function world() {
    const t = memoryCtx();
    const orgId = seedOrg(t, { companyName: 'Warehaus' });
    const projectId = seedProject(t, orgId, { name: 'Warehaus Portal' });
    const shipped = seedMilestone(t, orgId, projectId, {
      name: 'Shipped',
      status: 'Shipped',
      mergedAt: 1,
      mergeCommit: 'a'.repeat(40),
      mergeRunAttempt: 1,
      mergeRunWorkflowUrl: LOG,
    });
    const merging = seedMilestone(t, orgId, projectId, {
      name: 'Merging',
      status: 'Ready to Ship',
      prUrl: 'https://github.com/warehauscollective/warehaus/pull/9',
      mergeRunStatus: 'running',
      mergeRunAttempt: 1,
      mergeRunStartedAt: 1,
    });
    const plain = seedMilestone(t, orgId, projectId, { name: 'Plain', status: 'Building' });
    return { t, shipped, merging, plain };
  }

  it('reports without writing, then clears what is over and lists the run still in hand', async () => {
    const w = world();
    const before = JSON.stringify(w.t.rows('milestones'));
    const dry = await w.t.call<Plan>(clearOldRunFields, { table: 'milestones' });
    assert.equal(dry.dryRun, true);
    assert.deepEqual(dry.cleared, [w.shipped]);
    assert.deepEqual(dry.held, [{ id: w.merging, holds: ['merge_running'] }]);
    assert.equal(dry.isDone, true);
    assert.equal(JSON.stringify(w.t.rows('milestones')), before);

    const applied = await w.t.call<Plan>(clearOldRunFields, { table: 'milestones', apply: true });
    assert.deepEqual(applied.cleared, [w.shipped]);
    const shipped = w.t.row(w.shipped) as Record<string, unknown>;
    assert.equal(shipped.mergeRunAttempt, undefined);
    assert.equal(shipped.mergeRunWorkflowUrl, undefined);
    assert.equal(shipped.mergeCommit, 'a'.repeat(40));
    assert.equal((w.t.row(w.merging) as Record<string, unknown>).mergeRunStatus, 'running');

    // A second pass has nothing left to clear.
    const again = await w.t.call<Plan>(clearOldRunFields, { table: 'milestones', apply: true });
    assert.deepEqual(again.cleared, []);
    // The one-off pages over the whole table on purpose; every other read is indexed.
    assert.deepEqual(
      w.t.reads.unindexed().filter((read) => read.terminal !== 'paginate'),
      [],
    );
  });

  it('moves the old Mac failure on deploy runs', async () => {
    const w = world();
    const runId = w.t.seed('deployRuns', {
      orgId: (w.t.row(w.plain) as Record<string, string>).orgId!,
      projectId: (w.t.row(w.plain) as Record<string, string>).projectId!,
      sha: 'b'.repeat(40),
      status: 'failed',
      step: 'mac_notarize',
      startedBy: seedContact(w.t, (w.t.row(w.plain) as Record<string, string>).orgId!, { name: 'Peter' }),
      startedAt: 1,
      attempt: 1,
      milestoneIds: [],
      looseCount: 0,
      macFailure: 'notarytool rejected',
    });
    const applied = await w.t.call<Plan>(clearOldRunFields, { table: 'deployRuns', apply: true });
    assert.deepEqual(applied.cleared, [runId]);
    const run = w.t.row(runId) as Record<string, unknown>;
    assert.equal(run.macFailure, undefined);
    assert.equal(run.failureReason, 'notarytool rejected');
  });
});
