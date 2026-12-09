/**
 * Deploy to main through the real handlers on the in-memory ctx: who may
 * start a run, what a run records, and what each workflow report leaves
 * behind.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { check, deployRunHttp, expire, history, report, retry, runForDispatch, start, storePending, summary } from '../deploys';
import {
  DEPLOY_GITHUB_TOKEN_ENV,
  DEPLOY_NO_MAC_CHANGES,
  DEPLOY_NO_TARGETS,
  DEPLOY_NOT_SET_UP,
  DEPLOY_ONLY_PETER,
  DEPLOY_REPORT_SECRET_ENV,
  DEPLOY_RUNNING,
  DEPLOY_STALE,
  DEPLOY_TARGETS,
  type DeployLogRow,
  type DeploySummary,
} from './deploy';
import { PortalAuthError } from './identity';
import { memoryCtx, type MemoryCtx } from './memoryCtx.testkit';
import { seedContact, seedMilestone, seedMilestoneWorld } from './seedRows.testkit';

const REPO = 'warehauscollective/warehaus';
const BASE = DEPLOY_TARGETS[0]!.baselineCommit;
const HEAD = 'b'.repeat(40);
const NEXT = 'c'.repeat(40);

type Row = Record<string, unknown>;

type Parts = { convexFunctions: boolean; convexSchema: boolean; portalWeb: boolean; macApp: boolean };
const WEB_PARTS: Parts = { convexFunctions: true, convexSchema: false, portalWeb: true, macApp: false };
const MAC_PARTS: Parts = { ...WEB_PARTS, macApp: true };

function world(options: { pending?: boolean; parts?: Parts; macVersion?: string } = {}) {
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
            },
          }),
    },
  );
  return { t, ...seeded };
}

const runOf = (t: MemoryCtx) => t.rows('deployRuns')[0] as Row | undefined;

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
    assert.equal(view?.macDisabledReason, DEPLOY_NO_MAC_CHANGES);
    assert.equal(view?.run, null);
    assert.deepEqual(t.reads.unindexed(), []);
  });

  it('shows the parts, the Mac app version and ticks the Mac app when it changed', async () => {
    const { t, projectId } = world({ parts: MAC_PARTS, macVersion: '0.2.0' });
    const storageId = t.storeFile();
    t.seed('runnerAppReleases', { version: '0.1.0', build: 3, storageId, sha256: 'x', size: 1, minMacOS: '14.0', publishedAt: 1 });
    t.seed('runnerAppReleases', { version: '0.0.9', build: 2, storageId, sha256: 'x', size: 1, minMacOS: '14.0', publishedAt: 1 });
    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'staff' });
    assert.deepEqual(view?.parts, MAC_PARTS);
    assert.deepEqual(view?.macVersion, { current: '0.1.0', next: '0.2.0' });
    assert.deepEqual(view?.defaultTargets, ['web', 'mac']);
    assert.equal(view?.macDisabledReason, null);
    assert.deepEqual(t.reads.unbounded().filter((read) => read.table === 'runnerAppReleases'), []);

    const web = world({ parts: WEB_PARTS });
    const webView = await web.t.call<DeploySummary | null>(summary, { projectId: web.projectId }, { as: 'staff' });
    assert.deepEqual(webView?.macVersion, { current: null, next: null });
    assert.equal(webView?.macDisabledReason, 'No Mac app changes');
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
    assert.deepEqual(await web.t.call(start, { projectId: web.projectId, sha: HEAD, targets: ['web', 'mac'] }, { as: 'peter' }), {
      ok: false,
      error: DEPLOY_NO_MAC_CHANGES,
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

    const mac = world({ parts: MAC_PARTS });
    const result = await mac.t.call<{ ok: true; runId: string }>(start, { projectId: mac.projectId, sha: HEAD, targets: ['mac'] }, { as: 'peter' });
    assert.equal(result.ok, true);
    assert.deepEqual((mac.t.row(result.runId) as Row).targets, ['mac']);
    const dispatched = await mac.t.call<{ targets: string[]; skip: string[] } | null>(runForDispatch, { runId: result.runId });
    assert.deepEqual([dispatched?.targets, dispatched?.skip], [['mac'], []]);
  });

  it('a Mac app run reports each Mac app step and finishes after Publish', async () => {
    const { t, projectId } = world({ parts: MAC_PARTS });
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
    const dispatched = await t.call<{ targets: string[]; skip: string[] } | null>(runForDispatch, { runId });
    assert.deepEqual(dispatched?.targets, ['web', 'mac']);
    assert.deepEqual(dispatched?.skip, ['convex', 'vercel', 'mac_build']);
    await t.call(report, { runId, sha: HEAD, event: 'started' });
    assert.equal((t.row(runId) as Row).step, 'mac_sign');
  });

  // Mac App Updates, task 01: reproduces why the Mac app box was disabled. On 2026-12-08
  // #260 (which changed apps/mac/scripts/build-release.sh) went out web only, because the
  // production Convex that served that confirm step was still the code from before #260
  // and had no Mac app target. The next deploy (0110d59, #262) changed no Mac path, so
  // the box read "No Mac app changes". Mac changes are measured against the last web
  // deploy, not the last Mac app release, so once main equals the web deploy the Mac
  // change is lost: summary greys the box out and start refuses a Mac-only release with
  // "Nothing to deploy". Task 3 of the milestone fixes this; this test then passes.
  it.todo('lets Peter release the Mac app when the web is deployed but the Mac app code was never released (todo: Mac App Updates task 3, measure Mac changes against the last Mac release)', async () => {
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
    assert.deepEqual(t.scheduled.map((call) => call.name), ['deploys:dispatch', 'deploys:expire']);
    assert.deepEqual(await t.call(start, { projectId, sha: HEAD }, { as: 'peter' }), { ok: false, error: DEPLOY_RUNNING });
    assert.equal(t.rows('deployRuns').length, 1);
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

  it('a failure after Convex opens an Ask, and a retry that succeeds closes it', async () => {
    const { t, projectId, milestoneId } = world();
    const runId = await startRun(t, projectId);
    await t.call(report, { runId, sha: HEAD, event: 'started' });
    await t.call(report, { runId, sha: HEAD, event: 'convex_ok' });
    await t.call(report, { runId, sha: HEAD, event: 'failed', step: 'vercel', url: 'https://github.com/warehauscollective/warehaus/actions/runs/9' });
    const failed = t.row(runId) as Row;
    assert.equal(failed.status, 'failed');
    assert.equal(failed.step, 'vercel');
    const asks = t.rows('milestoneNotes') as Row[];
    assert.equal(asks.length, 1);
    assert.equal(asks[0]?.milestoneId, milestoneId);
    assert.equal(asks[0]?.open, true);
    assert.match(String(asks[0]?.body), /Convex deployed, then Vercel failed/);
    assert.equal((t.row(projectId) as Row).deployedCommit, undefined);

    const view = await t.call<DeploySummary | null>(summary, { projectId }, { as: 'peter' });
    assert.equal(view?.run?.status, 'failed');
    assert.equal(view?.run?.workflowUrl, 'https://github.com/warehauscollective/warehaus/actions/runs/9');

    assert.deepEqual(await t.call(retry, { runId }, { as: 'staff' }), { ok: false, error: DEPLOY_ONLY_PETER });
    assert.deepEqual(await t.call(retry, { runId }, { as: 'peter' }), { ok: true });
    const again = t.row(runId) as Row;
    assert.equal(again.status, 'starting');
    assert.equal(again.attempt, 2);
    // Convex deployed on the first attempt: the retry skips it and starts at Vercel.
    assert.deepEqual(again.stepsDone, ['convex']);
    const dispatched = await t.call<{ skip: string[] } | null>(runForDispatch, { runId });
    assert.deepEqual(dispatched?.skip, ['convex']);
    await t.call(report, { runId, sha: HEAD, event: 'started' });
    assert.equal((t.row(runId) as Row).step, 'vercel');
    assert.deepEqual(await t.call(report, { runId, sha: HEAD, event: 'convex_ok' }), { ok: true, wrote: false });
    await t.call(report, { runId, sha: HEAD, event: 'vercel_ok' });
    assert.equal((t.row(runId) as Row).status, 'done');
    assert.equal((t.rows('milestoneNotes') as Row[])[0]?.open, undefined);
    assert.equal(t.rows('milestoneNotes').length, 1);
  });

  it('a run with no report is failed, but only for the attempt that timed out', async () => {
    const { t, projectId } = world();
    const runId = await startRun(t, projectId);
    assert.deepEqual(await t.call(expire, { runId, attempt: 2 }), { wrote: false });
    assert.deepEqual(await t.call(expire, { runId, attempt: 1 }), { wrote: true });
    assert.equal(runOf(t)?.status, 'failed');
    assert.equal(runOf(t)?.step, 'dispatch');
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
        body: JSON.stringify({ runId: 'deployRuns:1', sha: HEAD, event: 'failed', step: 'vercel', url: 'https://github.com/x/y/actions/runs/1' }),
        headers: { Authorization: 'Bearer test-secret' },
      }),
      { respond: () => ({ ok: true, wrote: true }) },
    );
    assert.equal(response.status, 200);
    assert.deepEqual(t.runs.map((call) => [call.name, call.args]), [
      ['deploys:report', { runId: 'deployRuns:1', sha: HEAD, event: 'failed', step: 'vercel', url: 'https://github.com/x/y/actions/runs/1' }],
    ]);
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
