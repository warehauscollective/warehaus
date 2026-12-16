/**
 * Diagnosing a failed deploy on the runner: the claim, the report, and a run
 * that is lost. Through the real handlers, against the in-memory ctx. The
 * deploy run is never touched and nothing is ever scheduled.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { claimNext, completeTask, releaseRun, releaseStuckRuns, reportDeployResolve, RESOLVE_NOT_A_RESOLVE, RESOLVE_NOT_OPEN } from '../agent';
import { request } from '../deployResolutions';
import { RUN_SILENT_BLOCK_AFTER_MS } from './buildRun';
import { RESOLUTION_RUN_MOVED_ON } from './deployResolutionStore';
import { memoryCtx } from './memoryCtx.testkit';
import { seedContact, seedMilestoneWorld } from './seedRows.testkit';

const RUNNER = 'peteroqs-laptop-prod';
const REPO = 'warehauscollective/warehaus';
const URL = `https://github.com/${REPO}/actions/runs/123`;

type Resolve = {
  id: string;
  project: { name: string; repo: string };
  workflow: string;
  deployedSha: string;
  deploy: { sha: string; step: string; attempt: number; stepsDone: string[]; targets: string[]; failure: string; reason: string | null; workflowUrl: string | null };
};
type Claim = { kind: string; resumed: boolean; runId?: string; resolve?: Resolve };
type Outcome = { ok: boolean; duplicate?: boolean; status?: number | string; error?: string };

const diagnosis = { category: 'operator', summary: 'The Portal sent no version.', nextAction: 'Press Retry Mac release.' };

async function world() {
  const t = memoryCtx();
  const { orgId, projectId } = seedMilestoneWorld(t, {}, { agentRepo: REPO, deployedCommit: 'a'.repeat(40) });
  const deployId = t.seed('deployRuns', {
    orgId,
    projectId,
    sha: 'b'.repeat(40),
    status: 'failed',
    step: 'mac_build',
    stepsDone: ['convex', 'vercel'],
    targets: ['web', 'mac'],
    failureReason: 'The Portal sent no Mac app version.',
    workflowUrl: URL,
    startedBy: seedContact(t, orgId),
    startedAt: 1000,
    attempt: 1,
    milestoneIds: [],
    looseCount: 1,
  });
  const ask = async () => (await t.call<{ resolutionId: string }>(request, { runId: deployId }, { as: 'peter' })).resolutionId;
  const claim = (extra: Record<string, unknown> = {}) =>
    t.call<Claim>(claimNext, { runnerId: RUNNER, repos: [REPO], signsOfLife: true, deployResolve: true, ...extra });
  const report = (runId: string, body: Record<string, unknown>) => t.call<Outcome>(reportDeployResolve, { runnerId: RUNNER, runId, ...body });
  const resolutionId = await ask();
  return { t, deployId, resolutionId, ask, claim, report };
}

describe('claiming a deploy diagnosis', () => {
  it('hands the failure, its workflow run and the deployed commit to a runner that asks for it', async () => {
    const { t, resolutionId, claim } = await world();
    t.reads.reset();
    const work = await claim();
    assert.equal(work.kind, 'deploy_resolve');
    const { deploy, ...rest } = work.resolve!;
    assert.equal(rest.id, resolutionId);
    assert.equal(rest.project.repo, REPO);
    assert.equal(rest.workflow, 'portal-deploy.yml');
    assert.equal(rest.deployedSha, 'a'.repeat(40));
    assert.equal(deploy.sha, 'b'.repeat(40));
    assert.equal(deploy.step, 'mac_build');
    assert.deepEqual(deploy.stepsDone, ['convex', 'vercel']);
    assert.equal(deploy.reason, 'The Portal sent no Mac app version.');
    assert.match(deploy.failure, /The Mac app was not published/);
    assert.equal(deploy.workflowUrl, URL);
    assert.equal(t.row(resolutionId)?.status, 'running');
    assert.equal(t.row(resolutionId)?.agentRunId, work.runId);
    assert.deepEqual(t.reads.unindexed(), []);
    assert.deepEqual(t.reads.unbounded(), []);
    // Taken once: the runner holds it, and a second runner gets nothing.
    assert.equal((await claim({ runnerId: 'other-mac' })).kind, 'none');
    // A runner that lost it gets the same run back.
    const again = await claim();
    assert.equal(again.resumed, true);
    assert.equal(again.runId, work.runId);
  });

  it('hands the reason of a web step, and of a run stored before every step kept one', async () => {
    const web = await world();
    await web.t.db.patch(web.deployId, { step: 'vercel', stepsDone: ['convex'], failureReason: 'Vercel build failed.' });
    assert.equal((await web.claim()).resolve?.deploy.reason, 'Vercel build failed.');

    const older = await world();
    await older.t.db.patch(older.deployId, { failureReason: undefined, macFailure: 'Signing failed.' });
    assert.equal((await older.claim()).resolve?.deploy.reason, 'Signing failed.');
  });

  it('hands nothing to an older runner, or one that does not serve the project', async () => {
    const { t, resolutionId, claim } = await world();
    assert.equal((await claim({ deployResolve: undefined })).kind, 'none');
    assert.equal((await claim({ repos: ['someone/else'] })).kind, 'none');
    assert.equal(t.row(resolutionId)?.status, 'queued');
    assert.equal(t.rows('agentRuns').length, 0);
  });

  it('closes a resolution whose deploy was retried, and follows one that failed again', async () => {
    const moved = await world();
    await moved.t.db.patch(moved.deployId, { status: 'running', attempt: 2 });
    assert.equal((await moved.claim()).kind, 'none');
    assert.equal(moved.t.row(moved.resolutionId)?.status, 'failed');
    assert.equal(moved.t.row(moved.resolutionId)?.failure, RESOLUTION_RUN_MOVED_ON);

    const again = await world();
    await again.t.db.patch(again.deployId, { attempt: 3 });
    assert.equal((await again.claim()).resolve?.deploy.attempt, 3);
    assert.equal(again.t.row(again.resolutionId)?.attempt, 3);
  });
});

describe('reporting a deploy diagnosis', () => {
  it('stores category, summary and next action, and leaves the deploy run alone', async () => {
    const { t, deployId, resolutionId, claim, report } = await world();
    const before = { ...t.row(deployId) };
    const { runId } = await claim();
    const token = `ghp_${'a'.repeat(36)}`;
    assert.equal((await report(runId!, { diagnosis: { ...diagnosis, summary: `Refused ${token}` } })).ok, true);
    const row = t.row(resolutionId);
    assert.equal(row?.status, 'done');
    assert.equal(row?.category, 'operator');
    assert.equal(row?.summary, 'Refused [redacted]');
    assert.equal(row?.nextAction, diagnosis.nextAction);
    assert.equal(t.row(runId!)?.status, 'succeeded');
    assert.deepEqual({ ...t.row(deployId) }, before);
    assert.deepEqual(t.scheduled, []);
    assert.equal((await report(runId!, { diagnosis: { ...diagnosis, category: 'code_fix' } })).duplicate, true);
    assert.equal(t.row(resolutionId)?.category, 'operator');
  });

  it('refuses a bad report, another runner, and a run of another kind', async () => {
    const { t, resolutionId, claim, report } = await world();
    const { runId } = await claim();
    for (const bad of [{ ...diagnosis, category: 'deploy' }, { ...diagnosis, summary: ' ' }, { ...diagnosis, nextAction: undefined }, 'text']) {
      assert.equal((await report(runId!, { diagnosis: bad })).status, 400);
    }
    assert.equal((await t.call<Outcome>(reportDeployResolve, { runnerId: 'other-mac', runId, diagnosis })).status, 403);
    assert.equal(t.row(resolutionId)?.status, 'running');
    await t.db.patch(runId!, { kind: 'grilling' });
    assert.equal((await report(runId!, { diagnosis })).error, RESOLVE_NOT_A_RESOLVE);
  });

  it('records why there is no diagnosis, and Peter can ask again', async () => {
    const { t, resolutionId, ask, claim, report } = await world();
    const { runId } = await claim();
    await report(runId!, { reason: 'The diagnosis did not return a result' });
    assert.equal(t.row(resolutionId)?.status, 'failed');
    assert.equal(t.row(resolutionId)?.failure, 'The diagnosis did not return a result');
    assert.equal(t.row(runId!)?.status, 'failed');
    assert.notEqual(await ask(), resolutionId);
  });

  it('ends the run when the resolution is no longer its own', async () => {
    const { t, resolutionId, claim, report } = await world();
    const { runId } = await claim();
    await t.db.patch(resolutionId, { status: 'failed' });
    const late = await report(runId!, { diagnosis });
    assert.equal(late.status, 409);
    assert.equal(late.error, RESOLVE_NOT_OPEN);
    assert.equal(t.row(runId!)?.status, 'cancelled');
    assert.equal(t.row(resolutionId)?.category, undefined);
  });
});

describe('a diagnosis that is lost goes back to the queue', () => {
  it('when the runner hands it back, and when the runner goes silent', async () => {
    const { t, resolutionId, claim } = await world();
    const first = await claim();
    assert.equal((await t.call<Outcome>(releaseRun, { runnerId: RUNNER, runId: first.runId, reason: 'Usage limit' })).ok, true);
    assert.equal(t.row(resolutionId)?.status, 'queued');
    assert.equal(t.row(resolutionId)?.agentRunId, undefined);

    const second = await claim();
    assert.equal(second.kind, 'deploy_resolve');
    const old = Date.now() - RUN_SILENT_BLOCK_AFTER_MS - 60_000;
    await t.db.patch(second.runId!, { startedAt: old, aliveAt: old });
    await t.call(releaseStuckRuns, {});
    assert.equal(t.row(second.runId!)?.status, 'cancelled');
    assert.equal(t.row(resolutionId)?.status, 'queued');
  });
});

describe('a code fix opens a fix milestone', () => {
  const codeFix = { category: 'code_fix', summary: 'deploys.ts sends no mac_version.', nextAction: 'Ship the fix, then press Deploy to main.' };
  const fixes = (t: Awaited<ReturnType<typeof world>>['t']) => t.rows('milestones').filter((row) => row.createdVia === 'claude');

  it('links it, and the next claim works it to a pull request without merging or deploying', async () => {
    const { t, deployId, resolutionId, claim, report } = await world();
    const before = { ...t.row(deployId) };
    const token = `ghp_${'a'.repeat(36)}`;
    t.reads.reset();
    assert.equal((await report((await claim()).runId!, { diagnosis: { ...codeFix, summary: `${codeFix.summary} ${token}` } })).ok, true);
    assert.deepEqual(t.reads.unindexed(), []);
    assert.deepEqual(t.reads.unbounded(), []);
    const [fix] = fixes(t);
    assert.equal(t.row(resolutionId)?.fixMilestoneId, fix?._id);
    assert.equal(fix?.status, 'Building');
    assert.equal(fix?.approval, 'unreviewed');
    assert.equal(fix?.publishToWarehaus, false);
    assert.equal(fix?.branch, 'milestone/fix-the-failed-deploy-of-bbbbbbb');
    assert.ok(!JSON.stringify([fix, t.rows('tasks')]).includes(token));

    const work = (await claim()) as Claim & { milestone?: { id: string; branch: string }; task?: { detail: string } };
    assert.equal(work.kind, 'task');
    assert.equal(work.milestone?.id, fix?._id);
    assert.match(work.task!.detail, /sends no mac_version/);
    assert.ok(work.task!.detail.includes(URL));
    const prUrl = `https://github.com/${REPO}/pull/300`;
    await t.call(completeTask, { runnerId: RUNNER, runId: work.runId, status: 'done', commitSha: 'c'.repeat(40), prUrl });
    assert.equal(t.row(String(fix?._id))?.prUrl, prUrl);
    assert.equal(t.row(String(fix?._id))?.status, 'Ready to Ship');
    assert.equal(t.row(String(fix?._id))?.mergedAt, undefined);
    assert.deepEqual({ ...t.row(deployId) }, before);
    assert.deepEqual(t.scheduled, []);
  });

  it('opens none for the other categories, or once a retry has succeeded', async () => {
    const other = await world();
    await other.report((await other.claim()).runId!, { diagnosis });
    assert.equal(fixes(other.t).length, 0);

    const late = await world();
    const { runId } = await late.claim();
    await late.t.db.patch(late.deployId, { status: 'done' });
    await late.report(runId!, { diagnosis: codeFix });
    assert.equal(late.t.row(late.resolutionId)?.status, 'done');
    assert.equal(fixes(late.t).length, 0);
  });

  it('links the open one when asked again, and opens a new one after it shipped', async () => {
    const { t, ask, claim, report } = await world();
    await report((await claim()).runId!, { diagnosis: codeFix });
    const first = fixes(t)[0]!;
    const again = await ask();
    await report((await claim()).runId!, { diagnosis: codeFix });
    assert.equal(fixes(t).length, 1);
    assert.equal(t.row(again)?.fixMilestoneId, first._id);
    await t.db.patch(first._id as string, { status: 'Shipped' });
    const third = await ask();
    await report((await claim()).runId!, { diagnosis: codeFix });
    assert.equal(fixes(t).length, 2);
    assert.notEqual(t.row(third)?.fixMilestoneId, first._id);
    assert.equal(t.row(String(t.row(third)?.fixMilestoneId))?.branch, `${first.branch}-2`);
  });
});
