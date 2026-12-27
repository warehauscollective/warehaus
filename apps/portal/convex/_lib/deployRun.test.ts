/**
 * Deploy to main through the real handlers on the in-memory ctx: who may
 * start a run, what a run records, and what each workflow report leaves
 * behind.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { DEPLOY_NO_MAC_FAILURE, check, deployRunHttp, expire, history, report, retry, retryMac, start, storePending, summary, workflowRunEnded } from '../deploys';
import { recordRelease } from '../runnerApp';
import {
  DEPLOY_GITHUB_TOKEN_ENV,
  DEPLOY_NO_TARGETS,
  DEPLOY_MAC_ALREADY_RELEASED,
  DEPLOY_NOTHING,
  DEPLOY_NOT_SET_UP,
  DEPLOY_ONLY_PETER,
  DEPLOY_REPORT_SECRET_ENV,
  DEPLOY_RUNNING,
  DEPLOY_STALE,
  DEPLOY_TARGETS,
  DEPLOY_WEB_FIRST,
  deployDialogCopy,
  deployLogRowCopy,
  type DeployLogRow,
  type DeploySummary,
} from './deploy';
import { PortalAuthError } from './identity';
import { PETER_EMAILS } from './milestoneReview';
import { memoryCtx, type MemoryCtx } from './memoryCtx.testkit';
import { seedContact, seedMilestone, seedMilestoneWorld } from './seedRows.testkit';

const REPO = 'warehauscollective/warehaus';
const BASE = DEPLOY_TARGETS[0]!.baselineCommit;
const HEAD = 'b'.repeat(40);
const NEXT = 'c'.repeat(40);
/** The commit an earlier Mac app release was built from. */
const RELEASED = 'd'.repeat(40);

type Row = Record<string, unknown>;

/**
 * What the latest Workflow run module attempt for a deploy run sends to
 * portal-deploy.yml (ADR-0014), read back in the old dispatch's shape.
 */
function dispatchedOf(t: { rows(table: string): unknown[] }, runId: string) {
  const runs = (t.rows('workflowRuns') as Row[]).filter((run) => run.kind === 'deploy' && run.subject === runId);
  const inputs = runs[runs.length - 1]?.inputs as Record<string, string> | undefined;
  if (!inputs) return null;
  const list = (value: string | undefined) => (value ? value.split(',') : []);
  return {
    sha: inputs.sha!,
    targets: list(inputs.targets),
    skip: list(inputs.skip),
    macVersion: inputs.mac_version ?? null,
    attempt: Number(inputs.attempt),
  };
}

type Parts = { convexFunctions: boolean; convexSchema: boolean; portalWeb: boolean; macApp: boolean };
const WEB_PARTS: Parts = { convexFunctions: true, convexSchema: false, portalWeb: true, macApp: false };
const MAC_PARTS: Parts = { ...WEB_PARTS, macApp: true };

function world(options: { pending?: boolean; parts?: Parts; macVersion?: string; macChanged?: boolean } = {}) {
  const t = memoryCtx();
  const seeded = seedMilestoneWorld(
    t,
    { name: 'Add filters', status: 'Shipped', previewPrNumber: 212, mergedAt: 1000 },
    {
      agentRepo: REPO,
      ...(options.pending === false
        ? {}
        : {
            deployPending: {
              sha: HEAD,
              total: 2,
              commits: [
                { sha: 'a'.repeat(40), title: 'Add filters (#212)', pr: 212 },
                { sha: HEAD, title: 'Docs: a loose commit' },
              ],
              checkedAt: Date.now(),
              ...(options.parts ? { parts: options.parts } : {}),
              ...(options.macVersion ? { macVersion: options.macVersion } : {}),
              macChanged: options.macChanged ?? false,
            },
          }),
    },
  );
  return { t, ...seeded };
}

/**
 * Nothing new on `main`: production runs HEAD and the compare found no commits.
 * The Mac app release on Macs is `release`, built from `releaseSha` when given.
 */
function idleWorld(options: { macChanged?: boolean; release?: string; releaseSha?: string } = {}) {
  const t = memoryCtx();
  const seeded = seedMilestoneWorld(
    t,
    { name: 'More deploy options', status: 'Shipped', previewPrNumber: 260, mergedAt: 1000, deployFinishedAt: 2000 },
    {
      agentRepo: REPO,
      deployedCommit: HEAD,
      deployedAt: 2000,
      deployPending: {
        sha: HEAD,
        total: 0,
        commits: [],
        checkedAt: Date.now(),
        parts: { convexFunctions: false, convexSchema: false, portalWeb: false, macApp: false },
        ...(options.macChanged != null ? { macChanged: options.macChanged } : {}),
      },
    },
  );
  if (options.release) {
    const storageId = t.storeFile();
    t.seed('runnerAppReleases', {
      version: options.release,
      build: 408,
      storageId,
      sha256: 'x',
      size: 1,
      minMacOS: '14.0',
      publishedAt: 1,
      ...(options.releaseSha ? { sha: options.releaseSha } : {}),
    });
  }
  return { t, ...seeded };
}

type Outcome = { ok: true; runId: string } | { ok: false; error: string };

const runOf = (t: MemoryCtx) => t.rows('deployRuns')[0] as Row | undefined;

/** Peter's staff contact, seeded by the first call `as: 'peter'`. */
function peterId(t: MemoryCtx): string | undefined {
  return (t.rows('contacts') as Row[]).find((row) => row.email === PETER_EMAILS[0])?._id as string | undefined;
}

async function startRun(t: MemoryCtx, projectId: string) {
  const result = await t.call<{ ok: true; runId: string } | { ok: false; error: string }>(start, { projectId, sha: HEAD }, { as: 'peter' });
  assert.equal(result.ok, true);
  return (result as { runId: string }).runId;
}

describe('deploy to main', () => {
  beforeEach(() => {
    process.env[DEPLOY_GITHUB_TOKEN_ENV] = 'test-token';
    process.env[DEPLOY_REPORT_SECRET_ENV] = 'test-secret';
  });
  afterEach(() => {
    delete process.env[DEPLOY_GITHUB_TOKEN_ENV];
    delete process.env[DEPLOY_REPORT_SECRET_ENV];
  });

  it('counts the waiting milestone and lists what goes out', async () => {
    const { t, projectId, milestoneId } = world();
    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'peter' });
    assert.equal(view?.waiting, 1);
    assert.equal(view?.ahead, true);
    assert.equal(view?.isPeter, true);
    assert.equal(view?.setUp, true);
    assert.equal(view?.sha, HEAD);
    assert.equal(view?.deployed, BASE.slice(0, 7));
    assert.deepEqual(view?.milestones, [{ id: milestoneId, name: 'Add filters', mergedAt: 1000, pr: 212 }]);
    assert.deepEqual(view?.loose, [{ sha: HEAD.slice(0, 7), title: 'Docs: a loose commit' }]);
    assert.deepEqual(view?.range, { from: BASE.slice(0, 7), to: HEAD.slice(0, 7), count: 2 });
    assert.equal(view?.parts, null);
    assert.deepEqual(view?.defaultTargets, ['web']);
    assert.equal(view?.macDisabledReason, null);
    assert.equal(view?.failureReason, null);
    assert.equal(view?.run, null);
    assert.deepEqual(t.reads.unindexed(), []);
  });

  it('shows the parts, the next Mac app version and ticks the Mac app when it changed since the last release', async () => {
    const { t, projectId } = world({ parts: WEB_PARTS, macChanged: true });
    const storageId = t.storeFile();
    t.seed('runnerAppReleases', { version: '0.1.0', build: 3, storageId, sha256: 'x', size: 1, minMacOS: '14.0', publishedAt: 1 });
    t.seed('runnerAppReleases', { version: '0.0.9', build: 2, storageId, sha256: 'x', size: 1, minMacOS: '14.0', publishedAt: 1 });
    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'staff' });
    // The web compare saw no Mac change; the compare from the last Mac app release did.
    assert.deepEqual(view?.parts, MAC_PARTS);
    assert.deepEqual(view?.macVersion, { current: '0.1.0', next: '1.0' });
    assert.deepEqual(view?.defaultTargets, ['web', 'mac']);
    assert.equal(view?.macDisabledReason, DEPLOY_ONLY_PETER);
    assert.deepEqual(t.reads.unbounded().filter((read) => read.table === 'runnerAppReleases'), []);

    const web = world({ parts: MAC_PARTS, macChanged: false });
    const webView = await web.t.call<DeploySummary | null>(summary, { projectId: web.projectId }, { as: 'peter' });
    assert.deepEqual(webView?.macVersion, { current: null, next: '1.0' });
    assert.equal(webView?.parts?.macApp, false);
    assert.deepEqual(webView?.defaultTargets, ['web']);
    assert.equal(webView?.macDisabledReason, null);
  });

  it('stores the parts and the Mac app version from a compare', async () => {
    const { t, projectId } = world();
    await t.call(storePending, {
      projectId,
      deployed: BASE,
      sha: HEAD,
      total: 2,
      commits: [],
      parts: MAC_PARTS,
      macVersion: '0.2.0',
      askedAt: Date.now(),
    });
    const pending = (t.row(projectId) as Row).deployPending as Row;
    assert.deepEqual(pending.parts, MAC_PARTS);
    assert.equal(pending.macVersion, '0.2.0');
  });

  it('checks the targets Peter picked', async () => {
    const web = world({ parts: WEB_PARTS });
    // A Mac app release alone waits while main is ahead: the web goes first.
    assert.deepEqual(await web.t.call(start, { projectId: web.projectId, sha: HEAD, targets: ['mac'] }, { as: 'peter' }), {
      ok: false,
      error: DEPLOY_WEB_FIRST,
    });
    assert.deepEqual(await web.t.call(start, { projectId: web.projectId, sha: HEAD, targets: [] }, { as: 'peter' }), {
      ok: false,
      error: DEPLOY_NO_TARGETS,
    });
    assert.deepEqual(await web.t.call(start, { projectId: web.projectId, sha: HEAD, targets: ['web'] }, { as: 'staff' }), {
      ok: false,
      error: DEPLOY_ONLY_PETER,
    });
    assert.equal(web.t.rows('deployRuns').length, 0);

    // The Mac app goes whether or not it changed: the tick forces a release.
    const forced = await web.t.call<{ ok: true; runId: string }>(start, { projectId: web.projectId, sha: HEAD, targets: ['web', 'mac'] }, { as: 'peter' });
    assert.equal(forced.ok, true);
    assert.deepEqual((web.t.row(forced.runId) as Row).targets, ['web', 'mac']);
    assert.equal((web.t.row(forced.runId) as Row).macVersion, '1.0');
    const dispatched = dispatchedOf(web.t, forced.runId);
    assert.deepEqual([dispatched?.targets, dispatched?.skip, dispatched?.macVersion], [['web', 'mac'], [], '1.0']);
  });

  it('a Mac app run reports each Mac app step and finishes after Publish', async () => {
    const { t, projectId } = idleWorld({ release: '1.4', releaseSha: 'd'.repeat(40) });
    const result = await t.call<{ ok: true; runId: string }>(start, { projectId, sha: HEAD, targets: ['mac'] }, { as: 'peter' });
    const runId = result.runId;
    await t.call(report, { runId, sha: HEAD, event: 'started' });
    assert.equal((t.row(runId) as Row).step, 'mac_build');
    for (const event of ['mac_build_ok', 'mac_sign_ok', 'mac_notarize_ok'] as const) {
      assert.deepEqual(await t.call(report, { runId, sha: HEAD, event }), { ok: true, wrote: true });
    }
    const running = t.row(runId) as Row;
    assert.equal(running.step, 'mac_publish');
    assert.deepEqual(running.stepsDone, ['mac_build', 'mac_sign', 'mac_notarize']);
    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'peter' });
    assert.deepEqual(view?.run?.targets, ['mac']);
    assert.deepEqual(view?.run?.steps.map((row) => row.state), ['skipped', 'skipped', 'done', 'done', 'done', 'running']);
    await t.call(report, { runId, sha: HEAD, event: 'mac_publish_ok' });
    const done = t.row(runId) as Row;
    assert.equal(done.status, 'done');
    assert.equal(done.convexDone, undefined);
    assert.deepEqual(done.stepsDone, ['mac_build', 'mac_sign', 'mac_notarize', 'mac_publish']);
  });

  it('refuses Retry Mac release once a Mac app release was built from the run\'s commit', async () => {
    const { t, projectId } = idleWorld({ release: '1.4', releaseSha: RELEASED });
    const { runId } = await t.call<{ ok: true; runId: string }>(start, { projectId, sha: HEAD, targets: ['mac'] }, { as: 'peter' });
    await t.call(report, { runId, sha: HEAD, event: 'started' });
    await t.call(report, { runId, sha: HEAD, event: 'failed', step: 'mac_publish' });
    await t.call(recordRelease, { storageId: t.storeFile(), version: '1.5', build: 409, sha256: 'y'.repeat(64), size: 1, minMacOS: '14.0', sha: HEAD });
    const before = t.scheduled.length;
    assert.deepEqual(await t.call(retryMac, { runId }, { as: 'peter' }), { ok: false, error: DEPLOY_MAC_ALREADY_RELEASED });
    assert.equal((t.row(runId) as Row).status, 'failed');
    assert.deepEqual(t.scheduled.slice(before).map((call) => call.name), ['deploys:refreshMain']);
  });

  it('a failed Mac app step names the step, and a retry skips what already succeeded', async () => {
    const { t, projectId } = world({ parts: MAC_PARTS });
    const result = await t.call<{ ok: true; runId: string }>(start, { projectId, sha: HEAD, targets: ['web', 'mac'] }, { as: 'peter' });
    const runId = result.runId;
    for (const event of ['started', 'convex_ok', 'vercel_ok', 'mac_build_ok'] as const) await t.call(report, { runId, sha: HEAD, event });
    await t.call(report, { runId, sha: HEAD, event: 'failed', step: 'mac_sign' });
    const failed = t.row(runId) as Row;
    assert.equal(failed.step, 'mac_sign');
    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'peter' });
    assert.equal(view?.run?.failure, 'Sign failed. Convex and Vercel deployed, so the site is live. The Mac app was not published.');
    assert.match(String((t.rows('milestoneNotes') as Row[])[0]?.body), /Sign failed/);

    assert.deepEqual(await t.call(retry, { runId }, { as: 'peter' }), { ok: true });
    const dispatched = dispatchedOf(t, runId);
    assert.deepEqual(dispatched?.targets, ['web', 'mac']);
    assert.deepEqual(dispatched?.skip, ['convex', 'vercel', 'mac_build']);
    await t.call(report, { runId, sha: HEAD, event: 'started' });
    assert.equal((t.row(runId) as Row).step, 'mac_sign');
  });

  // Mac App Updates, task 01: reproduces why the Mac app box was disabled. On 2026-12-08
  // #260 (which changed apps/mac/scripts/build-release.sh) went out web only, because the
  // production Convex that served that confirm step was still the code from before #260
  // and had no Mac app target. The next deploy (0110d59, #262) changed no Mac path, so
  // the box read "No Mac app changes". Mac changes were measured against the last web
  // deploy, not the last Mac app release, so once main equalled the web deploy the Mac
  // change was lost. Task 3 measures them from the last Mac app release and lets the
  // Mac app go alone from the deployed commit.
  it('lets Peter release the Mac app when the web is deployed but the Mac app code was never released', async () => {
    const t = memoryCtx();
    const { projectId } = seedMilestoneWorld(
      t,
      { name: 'More deploy options', status: 'Shipped', previewPrNumber: 260, mergedAt: 1000, deployFinishedAt: 2000 },
      {
        agentRepo: REPO,
        deployedCommit: HEAD,
        deployedAt: 2000,
        // The compare after the web deploy: main is the deployed commit, nothing changed since it.
        deployPending: { sha: HEAD, total: 0, commits: [], checkedAt: Date.now(), parts: { ...WEB_PARTS, convexFunctions: false, portalWeb: false } },
      },
    );
    const storageId = t.storeFile();
    // The newest Mac app release is older than HEAD, which holds Mac app changes.
    t.seed('runnerAppReleases', { version: '0.1.0', build: 408, storageId, sha256: 'x', size: 1, minMacOS: '14.0', publishedAt: 1 });

    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'peter' });
    assert.equal(view?.waiting, 0);
    // Today: 'No Mac app changes', the box is greyed out and the chip is idle with Deploy to main disabled.
    assert.equal(view?.macDisabledReason, null);
    // Today: { ok: false, error: 'Nothing to deploy' }.
    const result = await t.call<{ ok: boolean }>(start, { projectId, sha: HEAD, targets: ['mac'] }, { as: 'peter' });
    assert.equal(result.ok, true);
  });

  it('releases only the Mac app at 0 waiting, from the deployed main commit, with the next version', async () => {
    const { t, projectId } = idleWorld({ macChanged: false, release: '1.4', releaseSha: RELEASED });
    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'peter' });
    assert.equal(view?.waiting, 0);
    assert.equal(view?.ahead, false);
    // The Mac app release builds from the commit production runs.
    assert.equal(view?.sha, HEAD);
    assert.deepEqual(view?.parts, { convexFunctions: false, convexSchema: false, portalWeb: false, macApp: false });
    assert.deepEqual(view?.defaultTargets, ['mac']);
    assert.equal(view?.macDisabledReason, null);
    assert.deepEqual(view?.macVersion, { current: '1.4', next: '1.5' });

    // The web has nothing to deploy.
    assert.deepEqual(await t.call(start, { projectId, sha: HEAD, targets: ['web', 'mac'] }, { as: 'peter' }), { ok: false, error: DEPLOY_NOTHING });
    assert.deepEqual(await t.call(start, { projectId, sha: NEXT, targets: ['mac'] }, { as: 'peter' }), { ok: false, error: DEPLOY_STALE });

    t.reads.reset();
    const result = await t.call<Outcome>(start, { projectId, sha: HEAD, targets: ['mac'] }, { as: 'peter' });
    assert.equal(result.ok, true);
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
    const run = t.row((result as { runId: string }).runId) as Row;
    assert.equal(run.sha, HEAD);
    assert.deepEqual(run.targets, ['mac']);
    assert.deepEqual(run.milestoneIds, []);
    assert.equal(run.looseCount, 0);
    assert.equal(run.macVersion, '1.5');
    const dispatched = dispatchedOf(t, (result as { runId: string }).runId);
    assert.deepEqual(dispatched && [dispatched.sha, dispatched.targets, dispatched.skip, dispatched.macVersion], [HEAD, ['mac'], [], '1.5']);
  });

  it('refuses a Mac app release and Retry Mac release to anyone but Peter', async () => {
    const { t, projectId } = idleWorld({ release: '1.4' });
    assert.deepEqual(await t.call(start, { projectId, sha: HEAD, targets: ['mac'] }, { as: 'staff' }), { ok: false, error: DEPLOY_ONLY_PETER });
    assert.equal(t.rows('deployRuns').length, 0);
    const result = await t.call<Outcome>(start, { projectId, sha: HEAD, targets: ['mac'] }, { as: 'peter' });
    const runId = (result as { runId: string }).runId;
    await t.call(report, { runId, sha: HEAD, event: 'failed', step: 'mac_build' });
    assert.deepEqual(await t.call(retryMac, { runId }, { as: 'staff' }), { ok: false, error: DEPLOY_ONLY_PETER });
    await assert.rejects(t.call(retryMac, { runId }, { as: 'client' }));
    assert.equal((t.row(runId) as Row).status, 'failed');
  });

  it('a supervisor test failure reaches the summary, the Deploys tab and the Ask with the run log link', async () => {
    const { t, projectId } = world({ parts: MAC_PARTS, macChanged: true });
    const result = await t.call<Outcome>(start, { projectId, sha: HEAD, targets: ['web', 'mac'] }, { as: 'peter' });
    const runId = (result as { runId: string }).runId;
    const url = 'https://github.com/warehauscollective/warehaus/actions/runs/77';
    for (const event of ['started', 'convex_ok', 'vercel_ok'] as const) await t.call(report, { runId, sha: HEAD, event, url });
    const reason = 'Mac tests: SupervisorTests.testRestart: SupervisorTests.swift:42: error: XCTAssertEqual failed';
    await t.call(report, { runId, sha: HEAD, event: 'failed', step: 'mac_build', url, reason });
    assert.equal((t.row(runId) as Row).failureReason, reason);
    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'peter' });
    assert.equal(view?.failureReason, reason);
    const copy = deployDialogCopy(view!, false);
    assert.equal(copy.run!.reason, `Reason: ${reason}`);
    assert.equal(copy.run!.steps.find((row) => row.state === 'failed')?.label, 'MAC TESTS');
    assert.deepEqual(copy.run!.link, { label: 'View GitHub run', href: url });
    const page = await t.call<HistoryPage>(history, { projectId, paginationOpts: { numItems: 20, cursor: null } }, { as: 'staff' });
    const row = page!.page[0]!;
    assert.equal(row.failureReason, reason);
    assert.equal(row.workflowUrl, url);
    assert.match(String(deployLogRowCopy(row, 0).failure), /^Mac app failed at Mac tests · /);
  });

  it('a web failure fails the run without starting the Mac app', async () => {
    const { t, projectId, milestoneId } = world({ parts: MAC_PARTS, macChanged: true });
    const result = await t.call<Outcome>(start, { projectId, sha: HEAD, targets: ['web', 'mac'] }, { as: 'peter' });
    const runId = (result as { runId: string }).runId;
    for (const event of ['started', 'convex_ok'] as const) await t.call(report, { runId, sha: HEAD, event });
    await t.call(report, { runId, sha: HEAD, event: 'failed', step: 'vercel', reason: 'Vercel build failed' });
    const failed = t.row(runId) as Row;
    assert.equal(failed.status, 'failed');
    assert.equal(failed.step, 'vercel');
    // Every step keeps the workflow's reason, not only a Mac app step.
    assert.equal(failed.failureReason, 'Vercel build failed');
    assert.equal((t.row(projectId) as Row).deployedCommit, undefined);
    assert.equal((t.row(milestoneId) as Row).deployFinishedAt, undefined);
    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'peter' });
    assert.deepEqual(view?.run?.steps.map((row) => row.state), ['done', 'failed', 'not-started', 'not-started', 'not-started', 'not-started']);
    assert.equal(view?.failureReason, 'Vercel build failed');
    assert.equal(deployDialogCopy(view!, false).run!.reason, 'Reason: Vercel build failed');
    // A late Mac app report changes nothing, and Retry Mac release is not for a web failure.
    assert.deepEqual(await t.call(report, { runId, sha: HEAD, event: 'mac_build_ok' }), { ok: true, wrote: false });
    assert.deepEqual(await t.call(retryMac, { runId }, { as: 'peter' }), { ok: false, error: DEPLOY_NO_MAC_FAILURE });
  });

  it('a Mac app failure keeps the web deploy done, and Retry Mac release rebuilds from the same commit', async () => {
    const { t, projectId, milestoneId } = world({ parts: MAC_PARTS, macChanged: true });
    const storageId = t.storeFile();
    t.seed('runnerAppReleases', { version: '1.4', build: 400, storageId, sha256: 'x', size: 1, minMacOS: '14.0', publishedAt: 1 });
    const result = await t.call<Outcome>(start, { projectId, sha: HEAD, targets: ['web', 'mac'] }, { as: 'peter' });
    const runId = (result as { runId: string }).runId;
    assert.equal((t.row(runId) as Row).macVersion, '1.5');
    for (const event of ['started', 'convex_ok', 'vercel_ok'] as const) await t.call(report, { runId, sha: HEAD, event });
    // The web is recorded as deployed as soon as Vercel reports, before the Mac app finishes.
    assert.equal((t.row(projectId) as Row).deployedCommit, HEAD);
    assert.equal(typeof (t.row(milestoneId) as Row).deployFinishedAt, 'number');
    for (const event of ['mac_build_ok', 'mac_sign_ok'] as const) await t.call(report, { runId, sha: HEAD, event });
    await t.call(report, {
      runId,
      sha: HEAD,
      event: 'failed',
      step: 'mac_notarize',
      reason: 'Apple notarization rejected the build.\nThe app is not signed with a valid Developer ID.',
    });
    const failed = t.row(runId) as Row;
    assert.equal(failed.status, 'failed');
    assert.equal(failed.failureReason, 'Apple notarization rejected the build. The app is not signed with a valid Developer ID.');
    // No rollback: production still runs HEAD.
    assert.equal((t.row(projectId) as Row).deployedCommit, HEAD);
    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'peter' });
    assert.equal(view?.failureReason, 'Apple notarization rejected the build. The app is not signed with a valid Developer ID.');
    assert.deepEqual(view?.run?.steps.map((row) => row.state), ['done', 'done', 'done', 'done', 'failed', 'not-started']);

    t.reads.reset();
    assert.deepEqual(await t.call(retryMac, { runId }, { as: 'peter' }), { ok: true });
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
    const again = t.row(runId) as Row;
    assert.equal(again.status, 'starting');
    assert.equal(again.sha, HEAD);
    assert.equal(again.attempt, 2);
    assert.equal(again.failureReason, undefined);
    assert.equal(again.macVersion, '1.5');
    // The web steps stay done and are skipped. The Mac app is built, signed and notarized again.
    assert.deepEqual(again.stepsDone, ['convex', 'vercel']);
    const dispatched = dispatchedOf(t, runId);
    assert.deepEqual(dispatched && [dispatched.sha, dispatched.targets, dispatched.skip, dispatched.macVersion], [HEAD, ['web', 'mac'], ['convex', 'vercel'], '1.5']);
    await t.call(report, { runId, sha: HEAD, event: 'started' });
    assert.equal((t.row(runId) as Row).step, 'mac_build');
    for (const event of ['mac_build_ok', 'mac_sign_ok', 'mac_notarize_ok', 'mac_publish_ok'] as const) await t.call(report, { runId, sha: HEAD, event });
    assert.equal((t.row(runId) as Row).status, 'done');
    // The milestone was told once that it is in production.
    assert.equal(t.rows('agentEvents').length, 1);
    assert.deepEqual(t.scheduled.map((call) => call.name).filter((name) => name === 'deploys:refreshMain').length, 2);
  });

  it('a failed run for an older commit gives way to Deploy to main once main moves on', async () => {
    const { t, projectId } = world({ parts: MAC_PARTS, macChanged: true });
    const result = await t.call<Outcome>(start, { projectId, sha: HEAD, targets: ['web', 'mac'] }, { as: 'peter' });
    const runId = (result as { runId: string }).runId;
    for (const event of ['started', 'convex_ok', 'vercel_ok'] as const) await t.call(report, { runId, sha: HEAD, event });
    await t.call(report, { runId, sha: HEAD, event: 'failed', step: 'mac_build', reason: 'The supervisor tests failed.' });
    // Same commit as production: the failure still shows, with Retry Mac release.
    const failed = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'peter' });
    assert.equal(failed?.run?.status, 'failed');

    // A fix merges: main is now NEXT, one commit past production.
    await t.call(storePending, {
      projectId,
      deployed: HEAD,
      sha: NEXT,
      total: 1,
      commits: [{ sha: NEXT, title: 'Fix the Mac build' }],
      parts: MAC_PARTS,
      macChanged: true,
      askedAt: Date.now(),
    });
    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'peter' });
    assert.equal(view?.run, null);
    assert.equal(view?.ahead, true);
    assert.equal(view?.sha, NEXT);
    assert.equal(deployDialogCopy(view!, false).state, 'confirm');
    // Retrying would rebuild HEAD, which can never pick up the fix.
    assert.deepEqual(await t.call(retryMac, { runId }, { as: 'peter' }), { ok: false, error: DEPLOY_STALE });
    assert.deepEqual(await t.call(retry, { runId }, { as: 'peter' }), { ok: false, error: DEPLOY_STALE });
    const next = await t.call<Outcome>(start, { projectId, sha: NEXT, targets: ['web', 'mac'] }, { as: 'peter' });
    assert.equal(next.ok, true);
    assert.equal((t.row((next as { runId: string }).runId) as Row).sha, NEXT);
    // The failed run stays in the history.
    assert.equal((t.row(runId) as Row).status, 'failed');
  });

  it('numbers each release after the last one, and measures Mac app changes from its commit', async () => {
    const { t, projectId } = idleWorld({ release: '1.4' });
    const storageId = t.storeFile();
    t.reads.reset();
    const recorded = await t.call<{ ok: boolean }>(recordRelease, {
      storageId,
      version: '1.5',
      build: 409,
      sha256: 'y'.repeat(64),
      size: 1,
      minMacOS: '14.0',
      sha: HEAD,
    });
    assert.equal(recorded.ok, true);
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
    const latest = (t.rows('runnerAppReleases') as Row[]).find((row) => row.build === 409);
    assert.equal(latest?.sha, HEAD);

    await t.call(storePending, {
      projectId,
      deployed: HEAD,
      sha: HEAD,
      total: 0,
      commits: [],
      parts: { convexFunctions: false, convexSchema: false, portalWeb: false, macApp: false },
      macChanged: false,
      macBase: HEAD,
      askedAt: Date.now(),
    });
    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'peter' });
    assert.deepEqual(view?.macVersion, { current: '1.5', next: '1.6' });
    assert.equal(view?.parts?.macApp, false);
    // 1.5 was built from HEAD: a release from it again could never publish (same build number).
    const result = await t.call<Outcome>(start, { projectId, sha: HEAD, targets: ['mac'] }, { as: 'peter' });
    assert.deepEqual(result, { ok: false, error: DEPLOY_MAC_ALREADY_RELEASED });
    assert.equal((t.rows('deployRuns') as Row[]).length, 0);
  });

  it('refuses a Mac app release from the commit the last release was built from, and reads main again', async () => {
    const { t, projectId } = idleWorld({ macChanged: true, release: '1.4', releaseSha: HEAD });
    t.reads.reset();
    const result = await t.call<Outcome>(start, { projectId, sha: HEAD, targets: ['mac'] }, { as: 'peter' });
    assert.deepEqual(result, { ok: false, error: DEPLOY_MAC_ALREADY_RELEASED });
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
    assert.equal((t.rows('deployRuns') as Row[]).length, 0);
    assert.deepEqual(t.scheduled.map((call) => call.name), ['deploys:refreshMain']);
  });

  it('compares main again at once when the list was made before Mac changes were measured from the release', async () => {
    const { t, projectId } = idleWorld();
    assert.deepEqual(await t.call(check, { projectId }, { as: 'staff' }), { ok: true, started: true });
    const measured = idleWorld({ macChanged: false });
    assert.deepEqual(await measured.t.call(check, { projectId: measured.projectId }, { as: 'staff' }), { ok: true, started: false });
  });

  it('tells other staff they are not Peter, and gives a project with no deploy nothing', async () => {
    const { t, projectId } = world();
    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'staff' });
    assert.equal(view?.isPeter, false);
    const other = memoryCtx();
    const plain = seedMilestoneWorld(other);
    assert.equal(await other.call(summary, { projectId: plain.projectId }, { as: 'staff' }), null);
  });

  it('counts a merged milestone even before main has been compared', async () => {
    const { t, projectId } = world({ pending: false });
    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'staff' });
    assert.equal(view?.waiting, 1);
    assert.equal(view?.ahead, false);
    assert.equal(view?.sha, null);
  });

  it('only Peter starts a run', async () => {
    const { t, projectId } = world();
    const refused = await t.call(start, { projectId, sha: HEAD }, { as: 'staff' });
    assert.deepEqual(refused, { ok: false, error: DEPLOY_ONLY_PETER });
    assert.equal(t.rows('deployRuns').length, 0);
    assert.equal(t.scheduled.length, 0);
  });

  it('refuses a run until both secrets are set', async () => {
    const { t, projectId } = world();
    delete process.env[DEPLOY_REPORT_SECRET_ENV];
    assert.deepEqual(await t.call(start, { projectId, sha: HEAD }, { as: 'peter' }), { ok: false, error: DEPLOY_NOT_SET_UP });
  });

  it('refuses a run when main moved after the list was made', async () => {
    const { t, projectId } = world();
    assert.deepEqual(await t.call(start, { projectId, sha: NEXT }, { as: 'peter' }), { ok: false, error: DEPLOY_STALE });
    assert.equal(t.rows('deployRuns').length, 0);
  });

  it('starts one run, dispatches the workflow and refuses a second', async () => {
    const { t, projectId, milestoneId } = world();
    const runId = await startRun(t, projectId);
    const run = t.row(runId) as Row;
    assert.equal(run.status, 'starting');
    assert.equal(run.sha, HEAD);
    assert.deepEqual(run.milestoneIds, [milestoneId]);
    assert.equal(run.looseCount, 1);
    // No fixed timer: the Workflow run sweep ends a run with no report.
    assert.deepEqual(t.scheduled.map((call) => call.name), ['workflowRuns:dispatch']);
    assert.deepEqual(await t.call(start, { projectId, sha: HEAD }, { as: 'peter' }), { ok: false, error: DEPLOY_RUNNING });
    assert.equal(t.rows('deployRuns').length, 1);
  });

  it('starts through the Workflow run module: one deploy per project, the attempt on the row is the one dispatched', async () => {
    const { t, projectId } = world();
    const runId = await startRun(t, projectId);
    const moduleRuns = () => (t.rows('workflowRuns') as Row[]).filter((run) => run.kind === 'deploy' && run.subject === runId);
    assert.deepEqual(moduleRuns().map((run) => [run.attempt, run.status, run.concurrencyKey, run.ref]), [[1, 'dispatched', `deploy:${projectId}`, 'main']]);
    assert.equal(dispatchedOf(t, runId)?.attempt, 1);
    // A failed report with no attempt is for the run's current one, and ends the module run too.
    await t.call(report, { runId, sha: HEAD, event: 'started' });
    await t.call(report, { runId, sha: HEAD, event: 'failed', step: 'convex' });
    assert.deepEqual(moduleRuns().map((run) => [run.status, run.outcome]), [['finished', 'failed']]);

    // Another deploy workflow of this project still active in the module: Retry waits.
    const holder = t.seed('workflowRuns', {
      kind: 'deploy',
      subject: 'other-run',
      attempt: 1,
      concurrencyKey: `deploy:${projectId}`,
      repo: 'warehauscollective/warehaus',
      workflow: 'portal-deploy.yml',
      ref: 'main',
      inputs: {},
      runWithinMs: 1,
      status: 'running',
      dispatchedAt: 1,
      startDeadline: 2,
    });
    assert.deepEqual(await t.call(retry, { runId }, { as: 'peter' }), { ok: false, error: DEPLOY_RUNNING });
    assert.equal((t.row(runId) as Row).status, 'failed');
    await t.db.patch(holder, { status: 'finished', outcome: 'succeeded' });

    assert.deepEqual(await t.call(retry, { runId }, { as: 'peter' }), { ok: true });
    assert.equal((t.row(runId) as Row).attempt, 2);
    assert.deepEqual(moduleRuns().map((run) => [run.attempt, run.status]), [
      [1, 'finished'],
      [2, 'dispatched'],
    ]);
    assert.equal(dispatchedOf(t, runId)?.attempt, 2);
    // A late report from attempt 1 changes nothing on attempt 2.
    assert.deepEqual(await t.call(report, { runId, sha: HEAD, event: 'failed', step: 'convex', attempt: 1 }), { ok: true, wrote: false });
    assert.equal((t.row(runId) as Row).status, 'starting');
  });

  it('a finished run records the deployed commit and marks its milestones deployed', async () => {
    const { t, projectId, milestoneId } = world();
    const runId = await startRun(t, projectId);
    for (const event of ['started', 'convex_ok', 'vercel_ok'] as const) {
      const result = await t.call<{ ok: boolean; wrote: boolean }>(report, { runId, sha: HEAD, event });
      assert.deepEqual(result, { ok: true, wrote: true });
    }
    assert.equal((t.row(runId) as Row).status, 'done');
    const project = t.row(projectId) as Row;
    assert.equal(project.deployedCommit, HEAD);
    assert.equal(typeof project.deployedAt, 'number');
    assert.equal(project.deployPending, undefined);
    assert.equal(typeof (t.row(milestoneId) as Row).deployFinishedAt, 'number');
    assert.deepEqual(t.rows('agentEvents').map((row) => (row as Row).summary), [`Deployed to production · ${HEAD.slice(0, 7)}`]);
    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'peter' });
    assert.equal(view?.waiting, 0);
    assert.equal(view?.run, null);
    assert.equal(view?.deployed, HEAD.slice(0, 7));
  });

  it('a repeated report writes nothing, and a report for another commit is refused', async () => {
    const { t, projectId } = world();
    const runId = await startRun(t, projectId);
    await t.call(report, { runId, sha: HEAD, event: 'started' });
    assert.deepEqual(await t.call(report, { runId, sha: HEAD, event: 'started' }), { ok: true, wrote: false });
    assert.deepEqual(await t.call(report, { runId, sha: NEXT, event: 'vercel_ok' }), { ok: false, wrote: false });
    assert.deepEqual(await t.call(report, { runId: 'not-a-run', sha: HEAD, event: 'started' }), { ok: false, wrote: false });
    assert.equal((t.row(runId) as Row).status, 'running');
  });

  it('a Convex-done Vercel failure is Partly deployed: one urgent Ask, and a retry that succeeds closes it', async () => {
    const { t, projectId, milestoneId } = world();
    const runId = await startRun(t, projectId);
    await t.call(report, { runId, sha: HEAD, event: 'started' });
    await t.call(report, { runId, sha: HEAD, event: 'convex_ok' });
    await t.call(report, {
      runId,
      sha: HEAD,
      event: 'failed',
      step: 'vercel',
      url: 'https://github.com/warehauscollective/warehaus/actions/runs/9',
      log: 'Error: Vercel build failed',
    });
    const failed = t.row(runId) as Row;
    assert.equal(failed.status, 'failed');
    assert.equal(failed.step, 'vercel');
    assert.equal(failed.failureLog, 'Error: Vercel build failed');
    assert.equal(typeof failed.failureLogAt, 'number');
    const asks = t.rows('milestoneNotes') as Row[];
    assert.equal(asks.length, 1);
    assert.equal(asks[0]?.milestoneId, milestoneId);
    assert.equal(asks[0]?.open, true);
    assert.equal(asks[0]?.urgent, true);
    assert.equal(asks[0]?.waitingOn, peterId(t));
    assert.match(String(asks[0]?.body), /^Partly deployed · bbbbbbb\. Convex deployed, then Vercel failed/);
    // The deployed commit does not move, and nothing is rolled back.
    assert.equal((t.row(projectId) as Row).deployedCommit, undefined);

    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'peter' });
    assert.equal(view?.run?.status, 'failed');
    assert.equal(view?.run?.partlyDeployed, true);
    assert.equal(view?.failureLog, 'Error: Vercel build failed');
    assert.equal(view?.run?.workflowUrl, 'https://github.com/warehauscollective/warehaus/actions/runs/9');

    assert.deepEqual(await t.call(retry, { runId }, { as: 'staff' }), { ok: false, error: DEPLOY_ONLY_PETER });
    assert.deepEqual(await t.call(retry, { runId }, { as: 'peter' }), { ok: true });
    const again = t.row(runId) as Row;
    assert.equal(again.status, 'starting');
    assert.equal(again.attempt, 2);
    assert.equal(again.failureLog, undefined);
    assert.equal(again.failureLogAt, undefined);
    // Convex and Vercel redeploy from one commit: the retry skips nothing on the web.
    assert.equal(again.stepsDone, undefined);
    assert.equal(again.convexDone, undefined);
    const dispatched = dispatchedOf(t, runId);
    assert.deepEqual(dispatched?.skip, []);
    await t.call(report, { runId, sha: HEAD, event: 'started' });
    assert.equal((t.row(runId) as Row).step, 'convex');
    assert.deepEqual(await t.call(report, { runId, sha: HEAD, event: 'convex_ok' }), { ok: true, wrote: true });
    await t.call(report, { runId, sha: HEAD, event: 'vercel_ok' });
    assert.equal((t.row(runId) as Row).status, 'done');
    assert.equal((t.rows('milestoneNotes') as Row[])[0]?.open, undefined);
    assert.equal(t.rows('milestoneNotes').length, 1);
  });

  it('a Convex failure opens one Ask that is not urgent, and stores the capped log', async () => {
    const { t, projectId } = world();
    const runId = await startRun(t, projectId);
    await t.call(report, { runId, sha: HEAD, event: 'started' });
    await t.call(report, { runId, sha: HEAD, event: 'failed', step: 'convex', log: `${'x'.repeat(6000)}\nError: schema validation failed` });
    const failed = t.row(runId) as Row;
    const log = String(failed.failureLog);
    assert.ok(Buffer.byteLength(log, 'utf8') <= 4096);
    assert.match(log, /Error: schema validation failed$/);
    const asks = t.rows('milestoneNotes') as Row[];
    assert.equal(asks.length, 1);
    assert.equal(asks[0]?.urgent, undefined);
    assert.match(String(asks[0]?.body), /^Deploy to main failed/);
    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'staff' });
    assert.equal(view?.run?.partlyDeployed, false);
    assert.equal(view?.failureLog, log);
    // Staff only: a client is refused the summary, failure log and all.
    await assert.rejects(t.call(summary, { projectId }, { as: 'client' }));
  });

  it('a failed run that released no milestone still opens an Ask, on the newest milestone of the project', async () => {
    const { t, orgId, projectId } = world();
    const newest = seedMilestone(t, orgId, projectId, { name: 'Newest open milestone' });
    seedMilestone(t, orgId, projectId, { name: 'Archived', archivedAt: 5000 });
    const starter = seedContact(t, orgId, { name: 'Peter Roquemore', role: 'Warehaus Staff', email: PETER_EMAILS[0] });
    const runId = t.seed('deployRuns', {
      orgId,
      projectId,
      sha: HEAD,
      status: 'running',
      step: 'convex',
      startedBy: starter,
      startedAt: 1000,
      attempt: 1,
      milestoneIds: [],
      looseCount: 2,
    } as Parameters<MemoryCtx['seed']>[1]);
    await t.call(report, { runId, sha: HEAD, event: 'failed', step: 'convex', reason: 'Schema validation failed' });
    const asks = t.rows('milestoneNotes') as Row[];
    assert.equal(asks.length, 1);
    assert.equal(asks[0]?.milestoneId, newest);
    assert.equal(asks[0]?.open, true);
    assert.equal(asks[0]?.waitingOn, starter);
    assert.equal((t.row(runId) as Row).askId, asks[0]?._id);
  });

  it('a run the sweep ends is failed, but only for its own attempt', async () => {
    const { t, projectId } = world();
    const runId = await startRun(t, projectId);
    const reason = "GitHub says the run is over, but its report never reached the Portal. GitHub's result: failure.";
    assert.deepEqual(await t.call(workflowRunEnded, { subject: runId, attempt: 2, outcome: 'no_report', reason }), { wrote: false });
    assert.deepEqual(await t.call(workflowRunEnded, { subject: runId, attempt: 1, outcome: 'no_report', reason }), { wrote: true });
    assert.equal(runOf(t)?.status, 'failed');
    assert.equal(runOf(t)?.step, 'dispatch');
    assert.equal(runOf(t)?.failureReason, reason);
    assert.deepEqual(await t.call(workflowRunEnded, { subject: runId, attempt: 1, outcome: 'no_report' }), { wrote: false });
  });

  it('a timer scheduled before the sweep still fails its own attempt', async () => {
    const { t, projectId } = world();
    const runId = await startRun(t, projectId);
    assert.deepEqual(await t.call(expire, { runId, attempt: 2 }), { wrote: false });
    assert.deepEqual(await t.call(expire, { runId, attempt: 1 }), { wrote: true });
    assert.equal(runOf(t)?.status, 'failed');
  });

  it('a compare made against an older deployed commit is dropped', async () => {
    const { t, projectId } = world();
    const result = await t.call(storePending, { projectId, deployed: NEXT, sha: NEXT, total: 0, commits: [], askedAt: Date.now() });
    assert.deepEqual(result, { wrote: false });
    assert.equal(((t.row(projectId) as Row).deployPending as Row).sha, HEAD);
  });

  it('after a deploy, a merged milestone the compare no longer lists is marked deployed', async () => {
    const { t, orgId, projectId } = world();
    const runId = await startRun(t, projectId);
    for (const event of ['started', 'convex_ok', 'vercel_ok'] as const) await t.call(report, { runId, sha: HEAD, event });
    const byHand = seedMilestone(t, orgId, projectId, { name: 'Merged by hand', status: 'Shipped', mergedAt: 500 });
    const fresh = seedMilestone(t, orgId, projectId, { name: 'Just merged', status: 'Shipped', mergedAt: Date.now() });
    await t.call(storePending, { projectId, deployed: HEAD, sha: HEAD, total: 0, commits: [], askedAt: Date.now() });
    assert.equal(typeof (t.row(byHand) as Row).deployFinishedAt, 'number');
    assert.equal((t.row(fresh) as Row).deployFinishedAt, undefined);
  });

  it('asks GitHub at most once a minute', async () => {
    const { t, projectId } = world();
    assert.deepEqual(await t.call(check, { projectId }, { as: 'staff' }), { ok: true, started: false });
    const stale = world({ pending: false });
    assert.deepEqual(await stale.t.call(check, { projectId: stale.projectId }, { as: 'staff' }), { ok: true, started: true });
    assert.deepEqual(stale.t.scheduled.map((call) => call.name), ['deploys:refreshMain']);
  });

  it('the report route refuses a caller without the secret', async () => {
    const { t } = world();
    const body = JSON.stringify({ runId: 'x', sha: HEAD, event: 'started' });
    const none = await t.callHttp(deployRunHttp, new Request('https://example.test/deploy-run', { method: 'POST', body }));
    assert.equal(none.status, 401);
    const wrong = await t.callHttp(
      deployRunHttp,
      new Request('https://example.test/deploy-run', { method: 'POST', body, headers: { Authorization: 'Bearer nope' } }),
    );
    assert.equal(wrong.status, 401);
    assert.equal(t.runs.length, 0);
    delete process.env[DEPLOY_REPORT_SECRET_ENV];
    const unset = await t.callHttp(deployRunHttp, new Request('https://example.test/deploy-run', { method: 'POST', body }));
    assert.equal(unset.status, 503);
  });

  it('the report route passes a signed report to the mutation', async () => {
    const { t } = world();
    const response = await t.callHttp(
      deployRunHttp,
      new Request('https://example.test/deploy-run', {
        method: 'POST',
        body: JSON.stringify({
          runId: 'deployRuns:1',
          sha: HEAD,
          event: 'failed',
          step: 'mac_notarize',
          url: 'https://github.com/x/y/actions/runs/1',
          reason: '  Apple notarization rejected the build. ',
          log: `${'y'.repeat(5000)}\nexport GH_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789\nnotarytool: Invalid`,
        }),
        headers: { Authorization: 'Bearer test-secret' },
      }),
      { respond: () => ({ ok: true, wrote: true }) },
    );
    assert.equal(response.status, 200);
    assert.deepEqual(t.runs.map((call) => [call.name, call.args]), [
      [
        'deploys:report',
        {
          runId: 'deployRuns:1',
          sha: HEAD,
          event: 'failed',
          step: 'mac_notarize',
          url: 'https://github.com/x/y/actions/runs/1',
          reason: 'Apple notarization rejected the build.',
          log: (t.runs[0]!.args as { log: string }).log,
        },
      ],
    ]);
    const sent = (t.runs[0]!.args as { log: string }).log;
    assert.ok(Buffer.byteLength(sent, 'utf8') <= 4096);
    assert.ok(!sent.includes('ghp_'));
    assert.match(sent, /GH_TOKEN=\[masked\]\nnotarytool: Invalid$/);
  });
});

type HistoryPage = { page: DeployLogRow[]; isDone: boolean; continueCursor: string } | null;

describe('deploy history', () => {
  function seedRun(t: MemoryCtx, orgId: string, projectId: string, startedBy: string, fields: Row = {}) {
    return t.seed('deployRuns', {
      orgId,
      projectId,
      sha: HEAD,
      status: 'done',
      convexDone: true,
      startedBy,
      startedAt: 1000,
      finishedAt: 2000,
      attempt: 1,
      milestoneIds: [],
      looseCount: 0,
      ...fields,
    } as Parameters<MemoryCtx['seed']>[1]);
  }

  it('a run stored before every step kept its reason still shows its Mac app reason', async () => {
    const { t, orgId, projectId, milestoneId } = world();
    const starter = seedContact(t, orgId, { name: 'Peter Roquemore', role: 'Warehaus Staff' });
    seedRun(t, orgId, projectId, starter, {
      status: 'failed',
      step: 'mac_sign',
      milestoneIds: [milestoneId],
      targets: ['web', 'mac'],
      stepsDone: ['convex', 'vercel', 'mac_build'],
      macFailure: 'Signing the app with the Developer ID failed.',
    });
    const page = await t.call<HistoryPage>(history, { projectId, paginationOpts: { numItems: 20, cursor: null } }, { as: 'staff' });
    assert.equal(page!.page[0]!.failureReason, 'Signing the app with the Developer ID failed.');
  });

  it('lists runs newest first with the starter and the milestone names', async () => {
    const { t, orgId, projectId, milestoneId } = world();
    const starter = seedContact(t, orgId, { name: 'Peter Roquemore', role: 'Warehaus Staff' });
    const gone = seedMilestone(t, orgId, projectId, { name: 'Removed later' });
    await t.db.delete(gone);
    const old = seedRun(t, orgId, projectId, starter, { startedAt: 1000, looseCount: 2 });
    const failed = seedRun(t, orgId, projectId, starter, {
      status: 'failed',
      step: 'vercel',
      startedAt: 5000,
      finishedAt: 9000,
      attempt: 2,
      milestoneIds: [milestoneId, gone],
      looseCount: 1,
      workflowUrl: 'https://github.com/warehauscollective/warehaus/actions/runs/9',
    });
    const result = await t.call<HistoryPage>(history, { projectId, paginationOpts: { numItems: 20, cursor: null } }, { as: 'staff' });
    assert.deepEqual(result?.page.map((row) => row.id), [failed, old]);
    assert.equal(result?.isDone, true);
    const top = result!.page[0]!;
    assert.equal(top.startedBy, 'Peter Roquemore');
    assert.equal(top.status, 'failed');
    assert.equal(top.step, 'vercel');
    assert.equal(top.sha, HEAD.slice(0, 7));
    assert.equal(top.attempt, 2);
    assert.equal(top.looseCount, 1);
    assert.match(String(top.failure), /Convex deployed, then Vercel failed/);
    assert.deepEqual(top.milestones, [{ id: milestoneId, name: 'Add filters' }]);
    assert.equal(top.workflowUrl, 'https://github.com/warehauscollective/warehaus/actions/runs/9');
    assert.equal(result!.page[1]!.failure, null);
    assert.equal(result!.page[1]!.finishedAt, 2000);
    assert.deepEqual(t.reads.unindexed(), []);
  });

  it('reads at most 20 runs a page', async () => {
    const { t, orgId, projectId } = world();
    const starter = seedContact(t, orgId);
    for (let i = 0; i < 25; i += 1) seedRun(t, orgId, projectId, starter, { startedAt: 1000 + i });
    const first = await t.call<HistoryPage>(history, { projectId, paginationOpts: { numItems: 100, cursor: null } }, { as: 'staff' });
    assert.equal(first?.page.length, 20);
    assert.equal(first?.isDone, false);
    assert.equal(first?.page[0]?.startedAt, 1024);
    const second = await t.call<HistoryPage>(
      history,
      { projectId, paginationOpts: { numItems: 100, cursor: first!.continueCursor } },
      { as: 'staff' },
    );
    assert.equal(second?.page.length, 5);
    assert.equal(second?.isDone, true);
  });

  it('refuses a client and gives a project with no deploy target null', async () => {
    const { t, projectId } = world();
    await assert.rejects(t.call(history, { projectId, paginationOpts: { numItems: 20, cursor: null } }, { as: 'client' }), PortalAuthError);
    const other = memoryCtx();
    const plain = seedMilestoneWorld(other);
    assert.equal(await other.call(history, { projectId: plain.projectId, paginationOpts: { numItems: 20, cursor: null } }, { as: 'staff' }), null);
  });
});
