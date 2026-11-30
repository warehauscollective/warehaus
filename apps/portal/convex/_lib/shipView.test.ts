/**
 * The merge run in the milestone view (ADR-0009 A6 and A8): staff get it,
 * clients never do, and the pure rules that decide what the status control
 * shows for Peter and for other staff.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { DEPLOY_GITHUB_TOKEN_ENV, DEPLOY_REPORT_SECRET_ENV } from './deploy';
import { memoryCtx } from './memoryCtx.testkit';
import { mergeRunView, roadmapViewForAudience, type MilestoneRoadmapView } from './milestones';
import { seedMilestone, seedOrg, seedProject, seedTask } from './seedRows.testkit';
import { MERGE_DID_NOT_START, MERGE_NO_REPORT, shipConfirmLead, shipPick, shipPullLabel } from './shipMerge';
import { listForClientProject, listForProject } from '../milestones';

const REPO = 'warehauscollective/warehaus';
const PR = `https://github.com/${REPO}/pull/231`;
const LOG = 'https://github.com/warehauscollective/warehaus/actions/runs/9';

describe('mergeRunView', () => {
  const ready = { status: 'Ready to Ship' };

  it('is null with no merge in hand', () => {
    assert.equal(mergeRunView(ready, true), null);
    assert.equal(mergeRunView({ status: 'Shipped' }, true), null);
  });

  it('reads merging while the run is dispatching or running', () => {
    assert.deepEqual(mergeRunView({ ...ready, mergeRunStatus: 'dispatching' }, true), { state: 'merging' });
    assert.deepEqual(mergeRunView({ ...ready, mergeRunStatus: 'running' }, true), { state: 'merging' });
  });

  it('shows a failure that is not the branch’s with its reason and the log link', () => {
    assert.deepEqual(
      mergeRunView({ ...ready, mergeRunStatus: 'failed', mergeRunFailureKind: 'dispatch', mergeRunFailureReason: MERGE_DID_NOT_START, mergeRunWorkflowUrl: LOG }, true),
      { state: 'failed', reason: MERGE_DID_NOT_START, logUrl: LOG },
    );
    // No stored reason: the line for the kind. No log yet: no link.
    assert.deepEqual(mergeRunView({ ...ready, mergeRunStatus: 'failed', mergeRunFailureKind: 'no_report' }, true), {
      state: 'failed',
      reason: MERGE_NO_REPORT,
    });
  });

  it('drops a log link that is not a web address', () => {
    const view = mergeRunView({ ...ready, mergeRunStatus: 'failed', mergeRunFailureKind: 'workflow', mergeRunWorkflowUrl: 'javascript:alert(1)' }, true);
    assert.equal(view?.state, 'failed');
    assert.equal(view && 'logUrl' in view, false);
  });

  it('hides a branch fault: the milestone went back to Building with a task', () => {
    assert.equal(mergeRunView({ status: 'Building', mergeRunStatus: 'failed', mergeRunFailureKind: 'conflict' }, true), null);
    assert.equal(mergeRunView({ ...ready, mergeRunStatus: 'failed', mergeRunFailureKind: 'checks' }, true), null);
  });

  it('reads merged once the code is on main, until it is deployed', () => {
    assert.deepEqual(mergeRunView({ status: 'Shipped', mergedAt: 1 }, true), { state: 'merged', deployable: true });
    assert.deepEqual(mergeRunView({ status: 'Shipped', mergedAt: 1 }, false), { state: 'merged', deployable: false });
    assert.equal(mergeRunView({ status: 'Shipped', mergedAt: 1, deployFinishedAt: 2 }, true), null);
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
    assert.equal(shipPick({ status: 'Shipped', prUrl: PR, isPeter: true, notSetUp: true }), 'plain');
  });

  it('hides the merge from Peter until its secrets are set', () => {
    assert.equal(shipPick({ status: 'Ready to Ship', prUrl: PR, isPeter: true, notSetUp: true }), 'not-set-up');
    assert.equal(shipPick({ status: 'Ready to Ship', prUrl: PR, isPeter: false, notSetUp: true }), 'peter-only');
    assert.equal(shipPick({ status: 'Ready to Ship', isPeter: true, notSetUp: true }), 'plain');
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
  const SECRETS = [DEPLOY_GITHUB_TOKEN_ENV, DEPLOY_REPORT_SECRET_ENV];
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const name of SECRETS) {
      saved[name] = process.env[name];
      process.env[name] = 'set-for-test';
    }
  });
  afterEach(() => {
    for (const name of SECRETS) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  it('says nothing about setup once both secrets are set', async () => {
    const { t, projectId } = seed({});
    const [view] = await t.call<View[]>(listForProject, { projectId }, { as: 'staff' });
    assert.equal(view != null && 'shipNotSetUp' in view, false);
  });

  for (const missing of SECRETS) {
    it(`hides the merge while ${missing} is not set`, async () => {
      delete process.env[missing];
      const { t, projectId } = seed({});
      const [view] = await t.call<View[]>(listForProject, { projectId }, { as: 'staff' });
      assert.equal(view?.shipNotSetUp, true);
    });
  }

  it('keeps the plain move and a merged milestone clear of the setup mark', async () => {
    for (const name of SECRETS) delete process.env[name];
    const plain = seed({ prUrl: undefined });
    const [noPull] = await plain.t.call<View[]>(listForProject, { projectId: plain.projectId }, { as: 'staff' });
    assert.equal(noPull != null && 'shipNotSetUp' in noPull, false);
    const merged = seed({ status: 'Shipped', mergedAt: 5 });
    const [shipped] = await merged.t.call<View[]>(listForProject, { projectId: merged.projectId }, { as: 'staff' });
    assert.equal(shipped != null && 'shipNotSetUp' in shipped, false);
  });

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
    for (const name of SECRETS) delete process.env[name];
    const unset = await t.call<View[]>(listForClientProject, { projectId }, { as: 'client' });
    for (const view of [...views, ...unset]) {
      assert.equal('shipNotSetUp' in view, false);
      assert.equal('mergeRun' in view, false);
      assert.equal('prUrl' in view, false);
    }
    const stripped = roadmapViewForAudience({ id: 'm', mergeRun: { state: 'merging' }, prUrl: PR, shipNotSetUp: true }, 'client');
    assert.deepEqual(stripped, { id: 'm' });
  });
});
