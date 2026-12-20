/** What staff see of Resolve with Claude: the summary through its real handler, and the modal's words. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { summary } from '../deploys';
import { deployChipCopy, deployDialogCopy, deployFixture, deployPanelCopy, type DeploySummary } from './deploy';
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

/** A failed Mac app release, which keeps the CLAUDE card, with a code fix milestone. */
function macFix(): DeploySummary {
  const view = deployFixture('failed-mac-web-done')!;
  return {
    ...view,
    resolution: {
      ...resolutionFixture('fix-pr'),
      nextAction: 'Review and ship the pull request, then press Deploy to main.',
      fix: { id: 'fixture-fix', name: 'Fix the Mac release version lookup', status: 'Building', pr: 268, merged: false },
    },
  };
}

describe('the CLAUDE card on a failed Mac app release', () => {
  it('only Peter gets the offer; other staff read a diagnosis with no button', () => {
    const options = { narrow: false, isPeter: false, took: null };
    assert.equal(deployClaudeCopy(null, options), null);
    assert.equal(deployClaudeCopy(resolutionFixture('diagnosed'), options)?.action, null);
    assert.equal(deployClaudeCopy(null, { ...options, isPeter: true })?.action?.label, 'Resolve with Claude');
    assert.equal(deployDialogCopy({ ...macFix(), isPeter: false }, false).primary, null);
  });

  it('gives the retry back once the fix has shipped', () => {
    const view = macFix();
    const resolution = view.resolution!;
    const copy = deployDialogCopy({ ...view, resolution: { ...resolution, fix: { ...resolution.fix!, status: 'Shipped', merged: true } } }, false);
    assert.equal(copy.fixMilestoneId, null);
    assert.equal(copy.primary?.label, 'Retry Mac release');
    assert.equal(copy.claude?.heading, 'CLAUDE');
    assert.equal(copy.claude?.fix?.line, 'PR #268 merged · Shipped');
  });

  it('keeps the retry when a code fix has no milestone', () => {
    const view = macFix();
    const copy = deployDialogCopy({ ...view, resolution: { ...view.resolution!, fix: null } }, false);
    assert.equal(copy.primary?.label, 'Retry Mac release');
    assert.match(copy.claude?.next?.text ?? '', /ship the pull request/);
  });

  it('reads a pull request number only from a GitHub link', () => {
    assert.equal(pullNumberFromUrl('https://github.com/o/r/pull/12'), 12);
    assert.equal(pullNumberFromUrl('https://example.com/o/r/pull/12'), null);
    assert.equal(pullNumberFromUrl(undefined), null);
  });
});

describe('Troubleshoot & fix on a failed web deploy', () => {
  const states = {
    partly: 'partly',
    failed: 'offer',
    'resolve-queued': 'queued',
    resolving: 'diagnosing',
    'plan-ready': 'plan-ready',
    'diagnosed-transient': 'transient',
    'needs-peter': 'needs-peter',
    diagnosed: 'needs-peter',
    'fix-pr': 'fix-open',
    'resolve-failed': 'diagnose-failed',
  } as const;

  it('picks the state, the counter and the panel for each fixture', () => {
    for (const [fixture, state] of Object.entries(states)) {
      const view = deployFixture(fixture as keyof typeof states)!;
      const panel = deployPanelCopy(view, false);
      assert.equal(panel?.state, state, fixture);
      assert.equal(deployDialogCopy(view, false).claude?.state, state, fixture);
      assert.equal(deployDialogCopy(view, false).claude?.heading, 'TROUBLESHOOT & FIX');
    }
    assert.equal(deployChipCopy(deployFixture('partly'))?.label, 'Partly deployed');
    assert.equal(deployChipCopy(deployFixture('resolving'))?.label, 'Diagnosing');
    assert.equal(deployChipCopy(deployFixture('plan-ready'))?.label, 'Plan ready');
    assert.equal(deployChipCopy(deployFixture('diagnosed-transient'))?.label, 'Transient outage');
    assert.equal(deployChipCopy(deployFixture('needs-peter'))?.label, 'Needs Peter');
    assert.equal(deployChipCopy(deployFixture('fix-pr'))?.label, 'Deploy fix open');
    assert.equal(deployChipCopy(deployFixture('resolve-failed'))?.label, 'Deploy failed');
    assert.equal(deployPanelCopy(deployFixture('failed-mac'), false), null);
  });

  it("shows Peter's row Retry only on failed, partly, transient and needs Peter", () => {
    const retry = (state: Parameters<typeof deployFixture>[0]) => deployChipCopy(deployFixture(state))?.button?.label ?? null;
    assert.equal(retry('failed'), 'Retry');
    assert.equal(retry('partly'), 'Retry');
    assert.equal(retry('diagnosed-transient'), 'Retry');
    assert.equal(retry('needs-peter'), 'Retry');
    assert.equal(retry('resolving'), null);
    assert.equal(retry('plan-ready'), null);
    assert.equal(retry('fix-pr'), null);
    assert.equal(retry('resolve-failed'), null);
    assert.equal(retry('partly-staff'), null);
  });

  it('gives any staff member Troubleshoot & fix, Approve fix and Retry on a transient outage', () => {
    assert.equal(deployPanelCopy(deployFixture('partly-staff'), false)?.card.action?.label, 'Troubleshoot & fix');
    assert.equal(deployPanelCopy(deployFixture('resolving-staff'), false)?.card.action?.label, 'Stop run');
    assert.equal(deployPanelCopy(deployFixture('plan-ready-staff'), false)?.card.action?.label, 'Approve fix');
    assert.equal(deployPanelCopy(deployFixture('diagnosed-transient-staff'), false)?.card.action?.label, 'Retry');
    const plan = deployDialogCopy(deployFixture('plan-ready-staff')!, false);
    assert.equal(plan.footer, 'approve');
    assert.equal(plan.primary?.label, 'Approve fix');
    const transient = deployDialogCopy(deployFixture('diagnosed-transient-staff')!, false);
    assert.equal(transient.footer, 'retry');
    assert.equal(transient.primary?.label, 'Retry');
    assert.equal(deployDialogCopy(deployFixture('needs-peter-staff')!, false).primary, null);
    const fix = deployDialogCopy(deployFixture('fix-pr-staff')!, false);
    assert.equal(fix.primary?.label, 'Open Deploy fix');
    assert.equal(fix.fixMilestoneId, 'fixture-fix');
  });

  it('uses the words of the frames', () => {
    const partly = deployPanelCopy(deployFixture('partly'), false)!;
    assert.equal(partly.cause, 'Convex deployed, then Vercel failed. The site runs on the last Vercel build.');
    assert.equal(partly.runLine, '37c0fcf · Vercel failed');
    assert.equal(partly.urgent, 'Urgent · Ask on Peter opened');
    const failed = deployPanelCopy(deployFixture('failed'), true)!;
    assert.equal(failed.cause, 'Convex did not deploy. Nothing changed in production.');
    assert.equal(failed.runLine, '37c0fcf · Convex failed');
    assert.equal(failed.urgent, null);
    assert.equal(failed.card.note, 'Any staff member can start this. The runner never pushes to main or deploys.');
    const plan = deployPanelCopy(deployFixture('plan-ready'), false)!.card;
    assert.equal(
      plan.note,
      'Diagnosed in 1m 48s · Approve fix opens the milestone Deploy fix: 37c0fcf at Building. The runner fixes it on a branch and opens a pull request. Nothing deploys.',
    );
    assert.deepEqual(plan.files, ['vercel.json', 'apps/portal/next.config.ts', '.github/workflows/portal-deploy.yml']);
    const steps = deployPanelCopy(deployFixture('needs-peter'), false)!.card.next!;
    assert.equal(steps.label, 'STEPS FOR PETER');
    assert.match(steps.text, /^1\. In Vercel, .*\n2\. In GitHub, .*\n3\. Press Retry\.$/);
    assert.equal(deployPanelCopy(deployFixture('resolve-failed'), false)!.card.failure, 'The diagnosis did not finish: the runner went offline.');
    const modal = deployDialogCopy(deployFixture('partly')!, false);
    assert.equal(modal.title, 'Partly deployed');
    assert.equal(modal.note?.text, 'Retry deploys Convex and Vercel again from 37c0fcf. Nothing is rolled back.');
    assert.equal(
      deployDialogCopy(deployFixture('partly')!, true).lead,
      'Convex deployed, Vercel failed. The site runs on the last Vercel build. The Mac app was not released.',
    );
    assert.equal(deployDialogCopy(deployFixture('failed')!, false).lead, 'Convex did not deploy. Nothing changed in production. The Mac app was not released.');
  });
});
