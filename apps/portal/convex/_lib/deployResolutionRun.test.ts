/**
 * Diagnosing a failed deploy on the runner: the claim, the report, and a run
 * that is lost. Through the real handlers, against the in-memory ctx. The
 * deploy run is never touched and nothing is ever scheduled.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { STOP_RUN_PROTOCOL } from '@warehaus/runner-protocol';
import type { MutationCtx } from '../_generated/server';
import { claimNext, completeTask, releaseRun, releaseStuckRuns, reportDeployResolve, RESOLVE_NOT_A_RESOLVE, RESOLVE_NOT_OPEN, touchRunner } from '../agent';
import { request, stop } from '../deployResolutions';
import { RUN_SILENT_BLOCK_AFTER_MS } from './buildRun';
import { openDeployFix } from './deployFix';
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
  deploy: {
    sha: string;
    step: string;
    attempt: number;
    stepsDone: string[];
    targets: string[];
    failure: string;
    reason: string | null;
    workflowUrl: string | null;
    failureReason: string | null;
    failureLog: string | null;
    convexDone: boolean;
  };
};
type Claim = { kind: string; resumed: boolean; runId?: string; resolve?: Resolve };
type Outcome = { ok: boolean; duplicate?: boolean; status?: number | string; error?: string; askId?: string | null };

const diagnosis = {
  category: 'operator',
  summary: 'The Portal sent no version.',
  nextAction: 'Press Retry Mac release.',
  manualSteps: ['Open the project page.', 'Press Retry Mac release.'],
};
const LOG = 'npm ERR! code E401\nError: Process completed with exit code 1.';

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
    failureLog: LOG,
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
    // The stored failure record goes with it.
    assert.equal(deploy.failureReason, 'The Portal sent no Mac app version.');
    assert.equal(deploy.failureLog, LOG);
    assert.equal(deploy.convexDone, true);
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
    // Only the queued job (ADR-0015) is there: no run started.
    assert.deepEqual(
      t.rows('agentRuns').map((row) => [row.kind, row.status, row.deployResolutionId]),
      [['deploy_resolve', 'queued', resolutionId]],
    );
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
    assert.deepEqual(row?.manualSteps, diagnosis.manualSteps);
    assert.equal(t.row(runId!)?.status, 'succeeded');
    assert.deepEqual({ ...t.row(deployId) }, before);
    assert.deepEqual(t.scheduled, []);
    assert.equal((await report(runId!, { diagnosis: { ...diagnosis, category: 'code_fix', plan: 'x' } })).duplicate, true);
    assert.equal(t.row(resolutionId)?.category, 'operator');
  });

  it('refuses a bad report, another runner, and a run of another kind', async () => {
    const { t, resolutionId, claim, report } = await world();
    const { runId } = await claim();
    for (const bad of [
      { ...diagnosis, category: 'deploy' },
      { ...diagnosis, summary: ' ' },
      { ...diagnosis, nextAction: undefined },
      { ...diagnosis, manualSteps: [] },
      { ...diagnosis, category: 'code_fix' },
      'text',
    ]) {
      assert.equal((await report(runId!, { diagnosis: bad })).status, 400);
    }
    assert.equal((await t.call<Outcome>(reportDeployResolve, { runnerId: 'other-mac', runId, diagnosis })).status, 403);
    assert.equal(t.row(resolutionId)?.status, 'running');
    await t.db.patch(runId!, { kind: 'grilling' });
    assert.equal((await report(runId!, { diagnosis })).error, RESOLVE_NOT_A_RESOLVE);
  });

  it('records why there is no diagnosis, and staff can ask again', async () => {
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
    assert.deepEqual([t.row(first.runId!)?.status, t.row(first.runId!)?.attempt], ['queued', 1]);

    const second = await claim();
    assert.equal(second.kind, 'deploy_resolve');
    assert.equal(second.runId, first.runId);
    const old = Date.now() - RUN_SILENT_BLOCK_AFTER_MS - 60_000;
    await t.db.patch(second.runId!, { startedAt: old, aliveAt: old });
    await t.call(releaseStuckRuns, {});
    // The first stall: back to the queue with attempt 2.
    assert.deepEqual([t.row(second.runId!)?.status, t.row(second.runId!)?.attempt], ['queued', 2]);
    assert.equal(t.row(resolutionId)?.status, 'queued');

    // The second stall fails the diagnosis, so staff can ask again.
    const third = await claim();
    assert.equal(third.runId, first.runId);
    await t.db.patch(third.runId!, { startedAt: old, aliveAt: old });
    await t.call(releaseStuckRuns, {});
    assert.equal(t.row(third.runId!)?.status, 'cancelled');
    assert.equal(t.row(resolutionId)?.status, 'failed');
  });
});

describe('a code fix stores its plan and opens nothing', () => {
  const codeFix = {
    category: 'code_fix',
    summary: 'deploys.ts sends no mac_version.',
    nextAction: 'Approve the plan.',
    plan: '1. Send mac_version from deploys.ts.\n2. Add a test.',
    expectedFiles: ['apps/portal/convex/deploys.ts', '/etc/passwd', 'apps/portal/convex/_lib/deploy.test.ts'],
  };
  const fixes = (t: Awaited<ReturnType<typeof world>>['t']) => t.rows('milestones').filter((row) => row.createdVia === 'claude');

  it('keeps the plan and the files, masked, and opens no milestone, task or Ask', async () => {
    const { t, deployId, resolutionId, claim, report } = await world();
    const before = { ...t.row(deployId) };
    const notes = t.rows('milestoneNotes').length;
    const token = `ghp_${'a'.repeat(36)}`;
    t.reads.reset();
    const outcome = await report((await claim()).runId!, { diagnosis: { ...codeFix, plan: `${codeFix.plan} ${token}` } });
    assert.equal(outcome.ok, true);
    assert.deepEqual(t.reads.unindexed(), []);
    assert.deepEqual(t.reads.unbounded(), []);
    const row = t.row(resolutionId);
    assert.equal(row?.status, 'done');
    assert.equal(row?.category, 'code_fix');
    assert.equal(row?.plan, `${codeFix.plan} [redacted]`);
    assert.deepEqual(row?.expectedFiles, ['apps/portal/convex/deploys.ts', 'apps/portal/convex/_lib/deploy.test.ts']);
    assert.equal(row?.fixMilestoneId, undefined);
    assert.equal(row?.approvedAt, undefined);
    assert.equal(fixes(t).length, 0);
    assert.equal(t.rows('milestoneNotes').length, notes);
    assert.deepEqual({ ...t.row(deployId) }, before);
    assert.deepEqual(t.scheduled, []);
    // Nothing for a runner to claim: the fix waits for the plan to be approved.
    assert.equal((await claim()).kind, 'none');
  });
});

describe('a diagnosis that needs Peter opens an Ask with the steps', () => {
  it('numbers the steps in the Ask, urgent when Partly deployed, and replaces an earlier one', async () => {
    const { t, deployId, resolutionId, ask, claim, report } = await world();
    await t.db.patch(deployId, { step: 'vercel', stepsDone: ['convex'], targets: ['web'] });
    const first = await report((await claim()).runId!, { diagnosis: { ...diagnosis, manualSteps: ['1. Add the VERCEL_TOKEN secret.', 'Press Retry.'] } });
    assert.ok(first.askId);
    assert.equal(t.row(resolutionId)?.askId, first.askId);
    const note = t.row(first.askId!);
    assert.equal(note?.open, true);
    assert.equal(note?.reason, 'blocked');
    assert.equal(note?.urgent, true);
    assert.match(String(note?.body), /\n1\. Add the VERCEL_TOKEN secret\.\n2\. Press Retry\.\n/);
    assert.ok(String(note?.body).includes(URL));

    await ask();
    const second = await report((await claim()).runId!, { diagnosis });
    assert.notEqual(second.askId, first.askId);
    assert.equal(t.row(first.askId!)?.open, undefined);
    assert.equal(t.row(second.askId!)?.open, true);
  });

  it('opens no Ask for a transient outage', async () => {
    const { t, resolutionId, claim, report } = await world();
    const notes = t.rows('milestoneNotes').length;
    const outcome = await report((await claim()).runId!, { diagnosis: { category: 'transient', summary: 'npm timed out.', nextAction: 'Press Retry.', manualSteps: ['x'] } });
    assert.equal(outcome.askId, null);
    assert.equal(t.rows('milestoneNotes').length, notes);
    assert.equal(t.row(resolutionId)?.manualSteps, undefined);
  });
});

describe('stopping a running diagnosis', () => {
  it('cancels the run as stopped, fails the resolution, and drops a late report', async () => {
    const { t, resolutionId, claim, report } = await world();
    const { runId } = await claim();
    const tokenHash = 'h'.repeat(64);
    const registered = { windowStart: 0, count: 0, tokenHash, registeredAt: 1, lastSeenAt: undefined, protocolVersion: STOP_RUN_PROTOCOL };
    const runner = t.rows('agentRunners').find((row) => row.runnerId === RUNNER);
    if (runner) await t.db.patch(runner._id as string, registered);
    else t.seed('agentRunners', { runnerId: RUNNER, ...registered });
    const deployId = t.row(resolutionId)!.runId as string;
    assert.deepEqual(await t.call(stop, { runId: deployId }, { as: 'staff' }), { ok: true, stopped: true });
    assert.equal(t.row(runId!)?.status, 'cancelled');
    assert.notEqual(t.row(runId!)?.stoppedAt, undefined);
    assert.equal(t.row(resolutionId)?.status, 'failed');
    assert.match(String(t.row(resolutionId)?.failure), /^Stopped by /);
    // The runner is told on its next ping.
    const ping = await t.call<{ stop?: string[] }>(touchRunner, { runnerId: RUNNER, tokenHash, protocolVersion: STOP_RUN_PROTOCOL, alive: [runId!] });
    assert.deepEqual(ping.stop, [runId]);
    assert.equal((await report(runId!, { diagnosis })).duplicate, true);
    assert.equal(t.row(resolutionId)?.category, undefined);
  });
});

describe('the fix milestone, once a plan is approved', () => {
  const summary = 'deploys.ts sends no mac_version.';
  const fixes = (t: Awaited<ReturnType<typeof world>>['t']) => t.rows('milestones').filter((row) => row.createdVia === 'claude');
  const open = async (w: Awaited<ReturnType<typeof world>>) => {
    const resolution = w.t.row(w.resolutionId)!;
    const fix = await openDeployFix({ db: w.t.db } as unknown as MutationCtx, resolution as never, { summary, plan: 'Send mac_version.', expectedFiles: [] }, Date.now());
    return fix?.milestoneId ?? null;
  };

  it('opens at Building, and the next claim works it to a pull request without merging or deploying', async () => {
    const w = await world();
    const { t, deployId, claim } = w;
    await t.db.patch(w.resolutionId, { status: 'done' });
    const before = { ...t.row(deployId) };
    const fixId = await open(w);
    const [fix] = fixes(t);
    assert.equal(fix?._id, fixId);
    assert.equal(fix?.status, 'Building');
    assert.equal(fix?.approval, 'unreviewed');
    assert.equal(fix?.publishToWarehaus, false);
    assert.equal(fix?.branch, 'milestone/deploy-fix-bbbbbbb');

    const work = (await claim()) as Claim & { milestone?: { id: string; branch: string }; task?: { detail: string } };
    assert.equal(work.kind, 'task');
    assert.equal(work.milestone?.id, fixId);
    assert.match(work.task!.detail, /sends no mac_version/);
    assert.ok(work.task!.detail.includes(URL));
    const prUrl = `https://github.com/${REPO}/pull/300`;
    await t.call(completeTask, { runnerId: RUNNER, runId: work.runId, status: 'done', commitSha: 'c'.repeat(40), prUrl });
    assert.equal(t.row(String(fixId))?.prUrl, prUrl);
    assert.equal(t.row(String(fixId))?.status, 'Ready to Ship');
    assert.equal(t.row(String(fixId))?.mergedAt, undefined);
    assert.deepEqual({ ...t.row(deployId) }, before);
    assert.deepEqual(t.scheduled, []);
  });

  it('opens none once a retry has succeeded, and reuses the open one for the same deploy', async () => {
    const late = await world();
    await late.t.db.patch(late.deployId, { status: 'done' });
    assert.equal(await open(late), null);

    const w = await world();
    const first = await open(w);
    await w.t.db.patch(w.resolutionId, { fixMilestoneId: first! });
    assert.equal(await open(w), first);
    assert.equal(fixes(w.t).length, 1);
    await w.t.db.patch(first as string, { status: 'Shipped' });
    const second = await open(w);
    assert.notEqual(second, first);
    assert.equal(w.t.row(String(second))?.branch, `${w.t.row(String(first))?.branch}-2`);
  });
});
