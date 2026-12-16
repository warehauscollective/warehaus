/** What staff see of Resolve with Claude: the summary through its real handler, and the modal's words. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { summary } from '../deploys';
import { deployDialogCopy, deployFixture, type DeploySummary } from './deploy';
import { deployClaudeCopy, pullNumberFromUrl, resolutionFixture } from './deployClaude';
import { memoryCtx } from './memoryCtx.testkit';
import { seedContact, seedMilestoneWorld } from './seedRows.testkit';

function world(resolution: Record<string, unknown> | null, run: Record<string, unknown> = {}) {
  const t = memoryCtx();
  const { orgId, projectId, milestoneId } = seedMilestoneWorld(t, {}, { agentRepo: 'warehauscollective/warehaus' });
  const contact = seedContact(t, orgId);
  const runId = t.seed('deployRuns', {
    orgId, projectId, sha: 'b'.repeat(40), status: 'failed', step: 'convex', startedBy: contact, startedAt: 1000, attempt: 2, milestoneIds: [], looseCount: 1, ...run,
  });
  if (resolution) {
    t.seed('deployResolutions', {
      orgId, projectId, runId, attempt: 2, kind: 'deploy_resolve', status: 'queued', requestedBy: contact, requestedAt: 5, updatedAt: 5, ...resolution,
    });
  }
  const read = (as: 'peter' | 'staff' = 'peter') => t.call<DeploySummary | null>(summary, { projectId }, { as });
  return { t, milestoneId, read };
}

describe('the resolution in deploys.summary', () => {
  it('gives the failed attempt its diagnosis and fix milestone, by index', async () => {
    const { t, milestoneId, read } = world(null);
    const run = t.rows('deployRuns')[0]!;
    await t.db.patch(milestoneId, { status: 'Building', prUrl: 'https://github.com/o/r/pull/268' });
    t.seed('deployResolutions', {
      orgId: run.orgId, projectId: run.projectId, runId: run._id, attempt: 2, kind: 'deploy_resolve', status: 'done', category: 'code_fix',
      summary: 'Broken.', nextAction: 'Ship it.', fixMilestoneId: milestoneId, requestedBy: run.startedBy, requestedAt: 5, updatedAt: 9,
    });
    t.reads.reset();
    const view = await read();
    assert.equal(view?.resolution?.category, 'code_fix');
    assert.equal(view?.resolution?.fix?.id, milestoneId);
    assert.equal(view?.resolution?.fix?.pr, 268);
    assert.deepEqual(t.reads.unindexed(), []);
    assert.deepEqual(t.reads.unbounded().filter((entry) => entry.table === 'deployResolutions'), []);
  });

  it('leaves out a diagnosis of an earlier attempt, but not one still open', async () => {
    assert.equal((await world({ attempt: 1, status: 'done', category: 'transient' }).read())?.resolution, null);
    assert.equal((await world({ attempt: 1, status: 'queued' }).read())?.resolution?.status, 'queued');
  });

  it('is null once the run is going again', async () => {
    assert.equal((await world({ status: 'done', category: 'transient' }, { status: 'running' }).read())?.resolution, null);
  });
});

describe('the CLAUDE card', () => {
  it('only Peter gets the offer; other staff read a diagnosis with no button', () => {
    const options = { narrow: false, isPeter: false, took: null };
    assert.equal(deployClaudeCopy(null, options), null);
    assert.equal(deployClaudeCopy(resolutionFixture('diagnosed'), options)?.button, null);
    const view = { ...deployFixture('fix-pr')!, isPeter: false };
    assert.equal(deployDialogCopy(view, false).primary, null);
  });

  it('gives the retry back once the fix has shipped', () => {
    const view = deployFixture('fix-pr')!;
    const resolution = view.resolution!;
    const copy = deployDialogCopy({ ...view, resolution: { ...resolution, fix: { ...resolution.fix!, status: 'Shipped', merged: true } } }, false);
    assert.equal(copy.fixMilestoneId, null);
    assert.equal(copy.primary?.label, 'Retry Mac release');
    assert.equal(copy.claude?.fix?.line, 'PR #268 merged · Shipped');
  });

  it('keeps the retry when a code fix has no milestone', () => {
    const view = deployFixture('fix-pr')!;
    const copy = deployDialogCopy({ ...view, resolution: { ...view.resolution!, fix: null } }, false);
    assert.equal(copy.primary?.label, 'Retry Mac release');
    assert.match(copy.claude?.next ?? '', /ship the pull request/);
  });

  it('reads a pull request number only from a GitHub link', () => {
    assert.equal(pullNumberFromUrl('https://github.com/o/r/pull/12'), 12);
    assert.equal(pullNumberFromUrl('https://example.com/o/r/pull/12'), null);
    assert.equal(pullNumberFromUrl(undefined), null);
  });
});
