/**
 * The redeploy after a Deploy fix merges (ADR-0009, Troubleshoot & fix
 * amendment), through the real handlers on the in-memory ctx: the merge
 * report schedules it only for a Deploy fix, and it starts a run only when
 * `main` holds nothing new except the fix. Also the shared dev test failure
 * record, which never deploys.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { deployContext, fixRedeployContext, history, redeployAfterFix, retry, seedTestFailureRun, settleFixMerge, storePending, DEPLOY_TEST_FAILURE, DEPLOY_TEST_ONLY_SHARED_DEV } from '../deploys';
import { report as mergeReport } from '../merges';
import { DEPLOY_GITHUB_TOKEN_ENV, DEPLOY_REPORT_SECRET_ENV } from './deploy';
import { DEPLOY_FIX_WAITS, deployFixAloneOnMain, deployFixRedeployLine } from './deployFix';
import { memoryCtx, type MemoryCtx, type RunCall } from './memoryCtx.testkit';
import { seedMilestone, seedOrg, seedProject, seedTask } from './seedRows.testkit';

const REPO = 'warehauscollective/warehaus';
const PR = `https://github.com/${REPO}/pull/301`;
const DEPLOYED = 'a'.repeat(40);
const FAILED = 'b'.repeat(40);
const OTHER = 'c'.repeat(40);
const FIX = 'd'.repeat(40);
const SECRET = 'test-secret';

type Row = Record<string, unknown>;

const HANDLERS: Record<string, unknown> = {
  'deploys:fixRedeployContext': fixRedeployContext,
  'deploys:deployContext': deployContext,
  'deploys:storePending': storePending,
  'deploys:settleFixMerge': settleFixMerge,
};

function world(options: { fix?: boolean } = {}) {
  const t = memoryCtx();
  t.actor('peter');
  const orgId = seedOrg(t, { companyName: 'Warehaus' });
  const projectId = seedProject(t, orgId, { name: 'Warehaus Portal', agentRepo: REPO, deployedCommit: DEPLOYED, deployedAt: 1 });
  const peter = (t.rows('contacts') as Row[])[0]!._id as string;
  const released = seedMilestone(t, orgId, projectId, { name: 'Add filters', status: 'Shipped', previewPrNumber: 290, mergedAt: 10 });
  const askId = t.seed('milestoneNotes', {
    orgId,
    milestoneId: released,
    body: 'Partly deployed · bbbbbbb. Vercel failed.',
    addedBy: 'Deploy to main',
    createdAt: 20,
    open: true,
    reason: 'blocked',
    waitingOn: peter,
    urgent: true,
  });
  const runId = t.seed('deployRuns', {
    orgId,
    projectId,
    sha: FAILED,
    status: 'failed',
    step: 'vercel',
    targets: ['web'],
    stepsDone: ['convex'],
    convexDone: true,
    startedBy: peter,
    startedAt: 15,
    finishedAt: 20,
    attempt: 1,
    milestoneIds: [released],
    looseCount: 0,
    askId,
  });
  const milestoneId = seedMilestone(t, orgId, projectId, {
    name: options.fix === false ? 'Ordinary work' : 'Deploy fix: bbbbbbb',
    status: 'Ready to Ship',
    branch: 'milestone/deploy-fix-bbbbbbb',
    prUrl: PR,
    previewPrNumber: 301,
    mergeRunStatus: 'running',
    mergeRunAttempt: 1,
    ...(options.fix === false ? {} : { deployRunId: runId }),
  });
  seedTask(t, orgId, projectId, { name: 'Fix it', stage: 'Building', source: 'portal-milestone', milestoneId, status: 'Done', isDone: true });
  const respond = (call: RunCall) => {
    const fn = HANDLERS[call.name];
    if (!fn) throw new Error(`Unexpected call ${call.name}`);
    return t.call(fn, call.args);
  };
  const runs = () => t.rows('deployRuns') as Row[];
  const named = (name: string) => t.scheduled.filter((call) => call.name === name);
  const notes = () => (t.rows('milestoneNotes') as Row[]).filter((note) => note.milestoneId === milestoneId).map((note) => String(note.body));
  const ask = () => t.row(askId) as Row;
  return { t, projectId, milestoneId, runId, peter, released, askId, respond, runs, named, notes, ask };
}

/** GitHub's compare of the deployed commit with `main`, holding these commits, oldest first. */
function mockCompare(shas: string[]) {
  const calls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    calls.push(String(url));
    return new Response(
      JSON.stringify({
        total_commits: shas.length,
        commits: shas.map((sha) => ({ sha, commit: { message: sha === FIX ? 'Deploy fix: bbbbbbb (#301)' : sha === FAILED ? 'Add filters (#290)' : 'Docs' } })),
        files: [{ filename: 'apps/portal/src/app/page.tsx' }],
      }),
      { status: 200 },
    );
  }) as typeof fetch;
  return calls;
}

async function landFixMerge(w: ReturnType<typeof world>) {
  return w.t.call(mergeReport, { milestoneId: w.milestoneId, attempt: 1, prNumber: 301, event: 'merged', sha: FIX });
}

async function runRedeploy(w: ReturnType<typeof world>) {
  return w.t.call<{ started: boolean }>(redeployAfterFix, { milestoneId: w.milestoneId, sha: FIX }, { respond: w.respond });
}

/** Every read is indexed. The one unbounded read is storePending's own, the same as refreshMain's. */
function bounded(t: MemoryCtx) {
  assert.deepEqual(t.reads.unindexed(), []);
  assert.deepEqual(
    t.reads.unbounded().map((read) => `${read.table}.${read.index}`),
    ['milestones.by_projectId'],
  );
}

describe('Redeploy after a Deploy fix merges', () => {
  const saved: Record<string, string | undefined> = {};
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    for (const name of [DEPLOY_GITHUB_TOKEN_ENV, DEPLOY_REPORT_SECRET_ENV, 'CONVEX_CLOUD_URL']) saved[name] = process.env[name];
    process.env[DEPLOY_GITHUB_TOKEN_ENV] = SECRET;
    process.env[DEPLOY_REPORT_SECRET_ENV] = SECRET;
    process.env.CONVEX_CLOUD_URL = 'https://graceful-mastiff-960.convex.cloud';
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('a main holding only the fix dispatches one web run, for Peter, once', async () => {
    const w = world();
    await landFixMerge(w);
    assert.deepEqual(w.named('deploys:redeployAfterFix').map((call) => call.args), [{ milestoneId: w.milestoneId, sha: FIX }]);
    assert.equal(w.named('deploys:refreshMain').length, 0);

    const fetched = mockCompare([FAILED, FIX]);
    w.t.reads.reset();
    assert.deepEqual(await runRedeploy(w), { started: true });
    assert.equal(fetched.length, 1);
    assert.match(fetched[0]!, new RegExp(`/compare/${DEPLOYED}\\.\\.\\.main`));
    bounded(w.t);

    const fresh = w.runs().filter((run) => run._id !== w.runId);
    assert.equal(fresh.length, 1);
    const run = fresh[0]!;
    assert.equal(run.sha, FIX);
    assert.equal(run.status, 'starting');
    assert.deepEqual(run.targets, ['web']);
    assert.equal(run.startedBy, w.peter);
    assert.equal(run.startedVia, 'deploy_fix');
    assert.deepEqual(new Set(run.milestoneIds as string[]), new Set([w.released, w.milestoneId]));
    // Started through the Workflow run module (ADR-0014), as attempt 1 of the new run.
    const started = (w.t.rows('workflowRuns') as Row[]).filter((row) => row.kind === 'deploy');
    assert.deepEqual(started.map((row) => [row.subject, row.attempt, row.status]), [[run._id, 1, 'dispatched']]);
    assert.deepEqual(w.named('workflowRuns:dispatch').map((call) => call.args), [{ runId: started[0]!._id }]);
    assert.equal(w.named('deploys:expire').length, 0);
    // The failed run's Ask closes; the redeploy line is on the fix milestone.
    assert.equal(w.ask().open, undefined);
    assert.ok(w.notes().includes(deployFixRedeployLine(FIX)));
    // The Deploys tab names the Portal, for Peter.
    const page = await w.t.call<{ page: { startedBy: string | null }[] }>(history, { projectId: w.projectId, paginationOpts: { numItems: 5, cursor: null } }, { as: 'staff' });
    assert.equal(page.page[0]!.startedBy, 'Portal, for Peter');

    // A repeat (a second report, or the action again) starts nothing more.
    await runRedeploy(w);
    assert.equal(w.runs().length, 2);
    assert.equal(w.named('workflowRuns:dispatch').length, 1);
  });

  it('a main with other commits dispatches nothing and says Peter presses Deploy to main', async () => {
    const w = world();
    await landFixMerge(w);
    mockCompare([FAILED, OTHER, FIX]);
    assert.deepEqual(await runRedeploy(w), { started: false });
    assert.equal(w.runs().length, 1);
    assert.equal(w.named('workflowRuns:dispatch').length, 0);
    assert.ok(w.notes().includes(DEPLOY_FIX_WAITS));
    assert.equal(w.ask().open, true);
    assert.match(String(w.ask().body), new RegExp(DEPLOY_FIX_WAITS));
    // Said once.
    await runRedeploy(w);
    assert.equal(w.notes().filter((body) => body === DEPLOY_FIX_WAITS).length, 1);
    assert.equal(String(w.ask().body).split(DEPLOY_FIX_WAITS).length, 2);
  });

  it('a non-fix milestone does nothing', async () => {
    const w = world({ fix: false });
    await landFixMerge(w);
    assert.equal(w.named('deploys:redeployAfterFix').length, 0);
    assert.equal(w.named('deploys:refreshMain').length, 1);
    const fetched = mockCompare([FAILED, FIX]);
    assert.deepEqual(await runRedeploy(w), { started: false });
    assert.equal(fetched.length, 0);
    assert.equal(w.runs().length, 1);
    assert.equal(w.named('workflowRuns:dispatch').length, 0);
  });

  it('a failure after the redeploy started does not redeploy again', async () => {
    const w = world();
    await landFixMerge(w);
    mockCompare([FAILED, FIX]);
    await runRedeploy(w);
    const fresh = w.runs().find((run) => run._id !== w.runId)!;
    await w.t.db.patch(fresh._id as never, { status: 'failed', step: 'vercel' } as never);
    w.t.scheduled.length = 0;
    // The fix milestone still points at the first failure, which is no longer the newest run.
    assert.deepEqual(await runRedeploy(w), { started: false });
    assert.equal(w.t.scheduled.length, 0);
    assert.equal(w.runs().length, 2);
  });
});

describe('deployFixAloneOnMain', () => {
  it('is true only when the fix follows the failed commit and nothing follows the fix', () => {
    const at = (commits: string[], extra: Partial<{ failedSha: string; total: number }> = {}) =>
      deployFixAloneOnMain({ deployed: DEPLOYED, failedSha: FAILED, mergeSha: FIX, total: commits.length, commits: commits.map((sha) => ({ sha })), ...extra });
    assert.equal(at([FAILED, FIX]), true);
    assert.equal(at([OTHER, FAILED, FIX]), true);
    assert.equal(at([FAILED, OTHER, FIX]), false);
    assert.equal(at([FAILED, FIX, OTHER]), false);
    assert.equal(at([FIX]), false);
    assert.equal(at([FIX], { failedSha: DEPLOYED }), true);
    assert.equal(at([]), false);
  });
});

describe('The shared dev test failure record', () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const name of [DEPLOY_GITHUB_TOKEN_ENV, DEPLOY_REPORT_SECRET_ENV, 'CONVEX_CLOUD_URL']) saved[name] = process.env[name];
    process.env[DEPLOY_GITHUB_TOKEN_ENV] = SECRET;
    process.env[DEPLOY_REPORT_SECRET_ENV] = SECRET;
  });
  afterEach(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('is refused on production', async () => {
    const w = world();
    process.env.CONVEX_CLOUD_URL = 'https://unique-turtle-383.convex.cloud';
    assert.deepEqual(await w.t.call(seedTestFailureRun, { projectId: w.projectId }), { ok: false, error: DEPLOY_TEST_ONLY_SHARED_DEV });
    assert.equal(w.runs().length, 1);
  });

  it('seeds a run that never dispatches and refuses Retry', async () => {
    const w = world();
    process.env.CONVEX_CLOUD_URL = 'https://graceful-mastiff-960.convex.cloud';
    const seeded = await w.t.call<{ ok: true; runId: string; sha: string }>(seedTestFailureRun, { projectId: w.projectId });
    assert.equal(seeded.ok, true);
    assert.equal(seeded.sha, DEPLOYED);
    assert.equal((w.t.row(seeded.runId) as Row).testFailure, true);
    assert.deepEqual(w.t.rows('workflowRuns'), []);
    await w.t.db.patch(seeded.runId as never, { status: 'failed', step: 'vercel' } as never);
    assert.deepEqual(await w.t.call(retry, { runId: seeded.runId }, { as: 'peter' }), { ok: false, error: DEPLOY_TEST_FAILURE });
    assert.equal(w.t.scheduled.length, 0);
  });
});
