/**
 * The merge run in the milestone view (ADR-0009 A6 and A8): staff get it,
 * clients never do, and the pure rules that decide what the status control
 * shows for Peter and for other staff.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { memoryCtx } from './memoryCtx.testkit';
import { mergeRunView, roadmapViewForAudience, type MilestoneRoadmapView } from './milestones';
import { seedMilestone, seedOrg, seedProject, seedTask } from './seedRows.testkit';
import { MERGE_DID_NOT_START, MERGE_NO_REPORT, currentMergeRun, shipConfirmLead, shipPick, shipPullLabel } from './shipMerge';
import { listForClientProject, listForProject } from '../milestones';

const REPO = 'warehauscollective/warehaus';
const PR = `https://github.com/${REPO}/pull/231`;
const LOG = 'https://github.com/warehauscollective/warehaus/actions/runs/9';

describe('mergeRunView', () => {
  const ready = { status: 'Ready to Ship' };

  it('is null with no merge in hand', () => {
    assert.equal(mergeRunView(ready, null, true), null);
    assert.equal(mergeRunView({ status: 'Shipped' }, null, true), null);
  });

  it('reads merging while the run is dispatching or running', () => {
    assert.deepEqual(mergeRunView(ready, { status: 'dispatching' }, true), { state: 'merging' });
    assert.deepEqual(mergeRunView(ready, { status: 'running' }, true), { state: 'merging' });
  });

  it('shows a failure that is not the branch’s with its reason and the log link', () => {
    assert.deepEqual(
      mergeRunView(ready, { status: 'failed', failureKind: 'dispatch', failureReason: MERGE_DID_NOT_START, workflowUrl: LOG }, true),
      { state: 'failed', reason: MERGE_DID_NOT_START, logUrl: LOG },
    );
    // No stored reason: the line for the kind. No log yet: no link.
    assert.deepEqual(mergeRunView(ready, { status: 'failed', failureKind: 'no_report' }, true), {
      state: 'failed',
      reason: MERGE_NO_REPORT,
    });
  });

  it('drops a log link that is not a web address', () => {
    const view = mergeRunView(ready, { status: 'failed', failureKind: 'workflow', workflowUrl: 'javascript:alert(1)' }, true);
    assert.equal(view?.state, 'failed');
    assert.equal(view && 'logUrl' in view, false);
  });

  it('hides a branch fault: the milestone went back to Building with a task', () => {
    assert.equal(mergeRunView({ status: 'Building' }, { status: 'failed', failureKind: 'conflict' }, true), null);
    assert.equal(mergeRunView(ready, { status: 'failed', failureKind: 'checks' }, true), null);
  });

  it('reads merged once the code is on main, until it is deployed', () => {
    assert.deepEqual(mergeRunView({ status: 'Shipped', mergedAt: 1 }, null, true), { state: 'merged', deployable: true });
    assert.deepEqual(mergeRunView({ status: 'Shipped', mergedAt: 1 }, null, false), { state: 'merged', deployable: false });
    assert.equal(mergeRunView({ status: 'Shipped', mergedAt: 1, deployFinishedAt: 2 }, null, true), null);
  });
});

describe('currentMergeRun', () => {
  const row = { attempt: 2, status: 'running' as const, workflowUrl: LOG };

  it('reads the Workflow run row for a run the module started', () => {
    assert.deepEqual(currentMergeRun({}, row), { status: 'running', attempt: 2, workflowUrl: LOG, legacy: false });
    assert.deepEqual(currentMergeRun({}, { attempt: 1, status: 'dispatched' }), { status: 'dispatching', attempt: 1, legacy: false });
    assert.equal(currentMergeRun({}, { attempt: 1, status: 'finished', outcome: 'succeeded' }), null);
    assert.equal(currentMergeRun({}, null), null);
  });

  it('names a finished row’s failure from its outcome and stored kind', () => {
    const failed = (outcome: 'failed' | 'did_not_start' | 'no_report' | 'timed_out' | 'cancelled', failureKind?: string) =>
      currentMergeRun({}, { attempt: 1, status: 'finished', outcome, ...(failureKind ? { failureKind } : {}) })?.failureKind;
    assert.equal(failed('failed', 'conflict'), 'conflict');
    assert.equal(failed('failed', 'capacity'), 'capacity');
    assert.equal(failed('failed', 'nonsense'), 'workflow');
    assert.equal(failed('cancelled'), 'workflow');
    assert.equal(failed('did_not_start'), 'dispatch');
    assert.equal(failed('no_report'), 'no_report');
    assert.equal(failed('timed_out'), 'no_report');
    assert.equal(currentMergeRun({}, { attempt: 1, status: 'finished', outcome: 'did_not_start' })?.failureReason, MERGE_DID_NOT_START);
  });

  it('finishes a run from before the module on the old fields (ADR-0014 decision 13)', () => {
    const legacy = { mergeRunStatus: 'running' as const, mergeRunAttempt: 3, mergeRunWorkflowUrl: LOG };
    assert.deepEqual(currentMergeRun(legacy, null), { status: 'running', attempt: 3, workflowUrl: LOG, legacy: true });
    // A module row from an earlier attempt does not hide it; one from the same or a later attempt does.
    assert.equal(currentMergeRun(legacy, row)?.legacy, true);
    assert.equal(currentMergeRun(legacy, { ...row, attempt: 3 })?.legacy, false);
  });

  it('is null once the pull request is merged', () => {
    assert.equal(currentMergeRun({ mergedAt: 1 }, row), null);
    assert.equal(currentMergeRun({ mergedAt: 1, mergeRunStatus: 'failed' }, null), null);
  });
});

describe('shipPick', () => {
  it('keeps the plain move with no pull request, for Peter and other staff', () => {
    assert.equal(shipPick({ status: 'Ready to Ship', isPeter: true }), 'plain');
    assert.equal(shipPick({ status: 'Ready to Ship', prUrl: ' ', isPeter: false }), 'plain');
  });

  it('opens the confirm step for Peter and disables the option for other staff', () => {
    assert.equal(shipPick({ status: 'Ready to Ship', prUrl: PR, isPeter: true }), 'confirm');
    assert.equal(shipPick({ status: 'Ready to Ship', prUrl: PR, isPeter: false }), 'peter-only');
  });

  it('is plain once the milestone is Shipped', () => {
    assert.equal(shipPick({ status: 'Shipped', prUrl: PR, isPeter: false }), 'plain');
  });

  it('writes the confirm copy from the milestone and its pull request', () => {
    assert.equal(shipConfirmLead('Ship gate'), 'Ship gate merges into main. Shipping counts as your approval.');
    assert.equal(shipPullLabel(PR), 'PR #231');
    assert.equal(shipPullLabel('https://example.com/x'), 'Pull request');
  });
});

describe('the merge run in the milestone view', () => {
  function seed(milestone: Record<string, unknown>, org: Record<string, unknown> = { companyName: 'Warehaus' }) {
    const t = memoryCtx();
    const orgId = seedOrg(t, org);
    const projectId = seedProject(t, orgId, { name: 'Warehaus Portal', agentRepo: REPO });
    const milestoneId = seedMilestone(t, orgId, projectId, {
      name: 'Ship gate',
      status: 'Ready to Ship',
      prUrl: PR,
      publishToWarehaus: true,
      ...milestone,
    });
    seedTask(t, orgId, projectId, { name: 'Build it', stage: 'Building', milestoneId, status: 'Done', isDone: true, publishToWarehaus: true });
    return { t, projectId };
  }
  type View = MilestoneRoadmapView;

  it('gives staff the merging run', async () => {
    const { t, projectId } = seed({ mergeRunStatus: 'running', mergeRunAttempt: 1, mergeRunStartedAt: 1 });
    const [view] = await t.call<View[]>(listForProject, { projectId }, { as: 'staff' });
    assert.deepEqual(view?.mergeRun, { state: 'merging' });
    assert.equal(view?.prUrl, PR);
  });

  it('gives staff the failed run with its reason and log link', async () => {
    const { t, projectId } = seed({
      mergeRunStatus: 'failed',
      mergeRunAttempt: 1,
      mergeRunFailureKind: 'dispatch',
      mergeRunFailureReason: MERGE_DID_NOT_START,
      mergeRunWorkflowUrl: LOG,
    });
    const [view] = await t.call<View[]>(listForProject, { projectId }, { as: 'staff' });
    assert.deepEqual(view?.mergeRun, { state: 'failed', reason: MERGE_DID_NOT_START, logUrl: LOG });
  });

  it('points a merged milestone at Deploy to main on a project that deploys', async () => {
    const { t, projectId } = seed({ status: 'Shipped', mergedAt: 5 });
    const [view] = await t.call<View[]>(listForProject, { projectId }, { as: 'staff' });
    assert.deepEqual(view?.mergeRun, { state: 'merged', deployable: true });
    assert.equal(view?.deploy, 'not-deployed');
  });

  it('carries no key when no merge is in hand', async () => {
    const { t, projectId } = seed({});
    const [view] = await t.call<View[]>(listForProject, { projectId }, { as: 'staff' });
    assert.equal(view != null && 'mergeRun' in view, false);
  });

  it('never reaches a client', async () => {
    // The client actor signs in to the org with the slug `northwind`.
    const { t, projectId } = seed(
      { mergeRunStatus: 'running', mergeRunAttempt: 1, mergeRunStartedAt: 1 },
      { companyName: 'Northwind', slug: 'northwind' },
    );
    const views = await t.call<View[]>(listForClientProject, { projectId }, { as: 'client' });
    assert.equal(views.length, 1);
    for (const view of views) {
      assert.equal('mergeRun' in view, false);
      assert.equal('prUrl' in view, false);
    }
    const stripped = roadmapViewForAudience({ id: 'm', mergeRun: { state: 'merging' }, prUrl: PR }, 'client');
    assert.deepEqual(stripped, { id: 'm' });
  });
});
