import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { pullNumberFromTitle } from './deploy';
import {
  MERGE_CHECKS_FAILED,
  MERGE_CONFLICT,
  MERGE_DID_NOT_START,
  MERGE_NO_MAC_MACHINE,
  MERGE_NO_REPORT,
  MERGE_RUN_PATH,
  MERGE_RUN_TIMEOUT_MS,
  MERGE_WORKFLOW,
  MERGE_WORKFLOW_FAILED,
  SHIP_CONFIRM_NOTE,
  SHIP_DEPLOY_LINE,
  SHIP_MERGING,
  SHIP_ONLY_PETER,
  applyMergeReport,
  isMergeFailureKind,
  isMergeReportEvent,
  mergeFailureLine,
  mergeFault,
  mergeReportUrl,
  mergeRunActive,
  mergeRunTimedOut,
  mergeSquashTitle,
  mergedByPortalLine,
  shipActorError,
  shipPullRef,
  type MergeRunState,
} from './shipMerge';

const dispatching: MergeRunState = { status: 'dispatching', attempt: 1 };
const running: MergeRunState = { status: 'running', attempt: 1 };
const failed: MergeRunState = { status: 'failed', attempt: 1, failureKind: 'no_report' };

describe('ship copy and constants', () => {
  it('keeps the approved words', () => {
    assert.equal(SHIP_ONLY_PETER, 'Only Peter can ship');
    assert.equal(SHIP_MERGING, 'Merging…');
    assert.equal(SHIP_CONFIRM_NOTE, 'This merges into main. It does not deploy. It cannot be undone.');
    assert.match(SHIP_DEPLOY_LINE, /Not deployed/);
    assert.match(SHIP_DEPLOY_LINE, /Deploy to main on the project page/);
  });

  it('says how the merged code reaches production, in the approved frame\'s words', () => {
    assert.equal(SHIP_DEPLOY_LINE, 'On main · Not deployed · Peter presses Deploy to main on the project page');
    assert.equal(
      mergedByPortalLine(212, 'abcdef0123456789'),
      'Pull request #212 merged · abcdef0 · On main · Not deployed · Peter presses Deploy to main on the project page',
    );
    assert.equal(mergedByPortalLine(212), `Pull request #212 merged · ${SHIP_DEPLOY_LINE}`);
  });

  it('says only that the code is on main on a project with no deploy target', () => {
    assert.equal(mergedByPortalLine(212, 'abcdef0123456789', false), 'Pull request #212 merged · abcdef0 · On main');
    assert.equal(mergedByPortalLine(212, null, false), 'Pull request #212 merged · On main');
  });

  it('the merge workflow leaves the same instruction on the pull request, and starts no deploy', () => {
    const workflow = readFileSync(new URL('../../../../.github/workflows/portal-merge.yml', import.meta.url), 'utf8');
    const written = mergedByPortalLine(212, 'abcdef0123456789')
      .replace('#212', '#$MERGE_PR_NUMBER')
      .replace('abcdef0', '${MERGE_COMMIT_SHA:0:7}');
    assert.ok(workflow.includes(`body="${written}"`), 'portal-merge.yml comment differs from mergedByPortalLine');
    assert.match(workflow, /issues\/\$MERGE_PR_NUMBER\/comments/);
    assert.doesNotMatch(workflow, /portal-deploy\.yml\/dispatches|vercel |convex deploy/);
  });

  it('names the workflow and the report route', () => {
    assert.equal(MERGE_WORKFLOW, 'portal-merge.yml');
    assert.equal(MERGE_RUN_PATH, '/merge-run');
    assert.equal(mergeReportUrl('https://example.convex.site//'), 'https://example.convex.site/merge-run');
  });
});

describe('who can ship', () => {
  it('only Peter ships a milestone with an open pull request', () => {
    assert.equal(shipActorError('peter@warehaus.co'), null);
    assert.equal(shipActorError(' Peter@Warehaus.Studio '), null);
    assert.equal(shipActorError('someone@warehaus.co'), SHIP_ONLY_PETER);
    assert.equal(shipActorError(null), SHIP_ONLY_PETER);
    assert.equal(shipActorError(''), SHIP_ONLY_PETER);
  });

  it('reads the pull request from the milestone link, on this repository only', () => {
    assert.equal(shipPullRef('https://github.com/warehauscollective/warehaus/pull/212')?.number, 212);
    assert.equal(shipPullRef('https://github.com/someone/else/pull/212'), null);
    assert.equal(shipPullRef('not a link'), null);
    assert.equal(shipPullRef(null), null);
    assert.equal(shipPullRef(''), null);
  });
});

describe('squash title', () => {
  it('is the milestone name, then the milestone tag', () => {
    assert.equal(mergeSquashTitle('Shipped status trigger'), 'Shipped status trigger (Portal milestone: Shipped status trigger)');
  });

  it('holds the name to one line', () => {
    assert.equal(mergeSquashTitle('  Add filters\n in the   project list '), 'Add filters in the project list (Portal milestone: Add filters in the project list)');
  });

  it('ends with the pull request number when given, so Deploy to main can match the commit', () => {
    const title = mergeSquashTitle('Add filters', 212);
    assert.equal(title, 'Add filters (Portal milestone: Add filters) (#212)');
    assert.equal(pullNumberFromTitle(title), 212);
    assert.equal(mergeSquashTitle('Add filters', 0), 'Add filters (Portal milestone: Add filters)');
    assert.equal(mergeSquashTitle('Add filters', 1.5), 'Add filters (Portal milestone: Add filters)');
  });
});

describe('failure sorting', () => {
  it('a conflict or a failed check is the branch’s fault', () => {
    assert.equal(mergeFault('conflict'), 'branch');
    assert.equal(mergeFault('checks'), 'branch');
  });

  it('a workflow that did not start, did not report or broke is not', () => {
    assert.equal(mergeFault('dispatch'), 'not-branch');
    assert.equal(mergeFault('no_report'), 'not-branch');
    assert.equal(mergeFault('workflow'), 'not-branch');
    assert.equal(mergeFault('capacity'), 'not-branch');
    assert.equal(mergeFault(null), 'not-branch');
    assert.equal(mergeFault(undefined), 'not-branch');
  });

  it('each kind has its line', () => {
    assert.equal(mergeFailureLine('conflict'), MERGE_CONFLICT);
    assert.equal(mergeFailureLine('checks'), MERGE_CHECKS_FAILED);
    assert.equal(mergeFailureLine('dispatch'), MERGE_DID_NOT_START);
    assert.equal(mergeFailureLine('no_report'), MERGE_NO_REPORT);
    assert.equal(mergeFailureLine('workflow'), MERGE_WORKFLOW_FAILED);
    assert.equal(mergeFailureLine('capacity'), 'GitHub did not give the Mac tests a machine. Nothing merged. Press Retry later.');
    assert.equal(mergeFailureLine('capacity'), MERGE_NO_MAC_MACHINE);
    assert.equal(mergeFailureLine(undefined), MERGE_WORKFLOW_FAILED);
  });

  it('recognises report events and failure kinds', () => {
    for (const event of ['started', 'merged', 'failed']) assert.ok(isMergeReportEvent(event));
    assert.equal(isMergeReportEvent('convex_ok'), false);
    assert.equal(isMergeReportEvent(undefined), false);
    for (const kind of ['conflict', 'checks', 'capacity', 'dispatch', 'no_report', 'workflow']) assert.ok(isMergeFailureKind(kind));
    assert.equal(isMergeFailureKind('vercel'), false);
    assert.equal(isMergeFailureKind(1), false);
  });
});

describe('merge report reducer', () => {
  it('started moves a dispatching run to running, once', () => {
    assert.deepEqual(applyMergeReport(dispatching, { event: 'started', attempt: 1 }), { changed: true, outcome: 'running' });
    assert.deepEqual(applyMergeReport(running, { event: 'started', attempt: 1 }), { changed: false });
  });

  it('merged lands from a dispatching or running run', () => {
    assert.deepEqual(applyMergeReport(dispatching, { event: 'merged', attempt: 1 }), { changed: true, outcome: 'merged' });
    assert.deepEqual(applyMergeReport(running, { event: 'merged', attempt: 1 }), { changed: true, outcome: 'merged' });
  });

  it('merged lands on a run that already timed out, and on a run retried since', () => {
    assert.deepEqual(applyMergeReport(failed, { event: 'merged', attempt: 1 }), { changed: true, outcome: 'merged' });
    assert.deepEqual(applyMergeReport({ status: 'dispatching', attempt: 2 }, { event: 'merged', attempt: 1 }), { changed: true, outcome: 'merged' });
  });

  it('a conflict or failed check fails the run as the branch’s fault', () => {
    assert.deepEqual(applyMergeReport(running, { event: 'failed', attempt: 1, kind: 'conflict' }), {
      changed: true,
      outcome: 'failed',
      kind: 'conflict',
      fault: 'branch',
      reason: MERGE_CONFLICT,
    });
    assert.deepEqual(applyMergeReport(running, { event: 'failed', attempt: 1, kind: 'checks' }), {
      changed: true,
      outcome: 'failed',
      kind: 'checks',
      fault: 'branch',
      reason: MERGE_CHECKS_FAILED,
    });
  });

  it('a failure with no kind, or one the Portal does not know, is never blamed on the branch', () => {
    const expected = { changed: true, outcome: 'failed', kind: 'workflow', fault: 'not-branch', reason: MERGE_WORKFLOW_FAILED };
    assert.deepEqual(applyMergeReport(running, { event: 'failed', attempt: 1 }), expected);
    assert.deepEqual(applyMergeReport(dispatching, { event: 'failed', attempt: 1, kind: 'something-new' }), expected);
  });

  it('a failed run takes no more started or failed reports', () => {
    assert.deepEqual(applyMergeReport(failed, { event: 'started', attempt: 1 }), { changed: false });
    assert.deepEqual(applyMergeReport(failed, { event: 'failed', attempt: 1, kind: 'conflict' }), { changed: false });
  });

  it('a started or failed report for an older attempt changes nothing', () => {
    const retried: MergeRunState = { status: 'running', attempt: 2 };
    assert.deepEqual(applyMergeReport(retried, { event: 'failed', attempt: 1, kind: 'conflict' }), { changed: false });
    assert.deepEqual(applyMergeReport({ status: 'dispatching', attempt: 2 }, { event: 'started', attempt: 1 }), { changed: false });
  });

  it('a report with no run in hand changes nothing', () => {
    assert.deepEqual(applyMergeReport(null, { event: 'merged', attempt: 1 }), { changed: false });
    assert.deepEqual(applyMergeReport(undefined, { event: 'failed', attempt: 1, kind: 'checks' }), { changed: false });
  });
});

describe('run state', () => {
  it('dispatching and running are active', () => {
    assert.equal(mergeRunActive('dispatching'), true);
    assert.equal(mergeRunActive('running'), true);
    assert.equal(mergeRunActive('failed'), false);
    assert.equal(mergeRunActive(null), false);
    assert.equal(mergeRunActive(undefined), false);
  });

  it('an active run times out with no report', () => {
    assert.equal(mergeRunTimedOut({ status: 'running', startedAt: 0 }, MERGE_RUN_TIMEOUT_MS - 1), false);
    assert.equal(mergeRunTimedOut({ status: 'running', startedAt: 0 }, MERGE_RUN_TIMEOUT_MS), true);
    assert.equal(mergeRunTimedOut({ status: 'dispatching', startedAt: 0 }, MERGE_RUN_TIMEOUT_MS), true);
    assert.equal(mergeRunTimedOut({ status: 'failed', startedAt: 0 }, MERGE_RUN_TIMEOUT_MS * 2), false);
  });
});
