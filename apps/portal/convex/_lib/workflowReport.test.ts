/**
 * The merge, deploy and preview report routes hand reports to the Workflow
 * run module (ADR-0014), through their real handlers on the in-memory ctx: a
 * report from an older attempt is ignored and logged (merged still lands),
 * the started report stores the GitHub run id, and the finished report closes
 * the run. One shared secret check guards every route.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { DEPLOY_REPORT_SECRET_ENV } from './deploy';
import { memoryCtx, type MemoryCtx } from './memoryCtx.testkit';
import { seedContact, seedMilestone, seedOrg, seedProject, seedTask } from './seedRows.testkit';
import { authorizeWorkflowReport, staleReportLine, workflowReportFor } from './workflowReport';
import { report as mergeReport, mergeRunHttp } from '../merges';
import { report as deployReport, deployRunHttp } from '../deploys';
import { reportPreviewStarted, reviewPreviewHttp, setReviewPreview } from '../milestones';

type Row = Record<string, unknown>;

const REPO = 'warehauscollective/warehaus';
const PR = `https://github.com/${REPO}/pull/231`;
const SHA = 'd'.repeat(40);
const SECRET = 'test-secret';
const MINUTE = 60_000;

function seedRun(t: MemoryCtx, fields: { kind: string; subject: string; attempt: number; finished?: boolean }): string {
  const now = Date.now();
  return t.seed('workflowRuns', {
    kind: fields.kind,
    subject: fields.subject,
    attempt: fields.attempt,
    concurrencyKey: fields.kind,
    repo: REPO,
    workflow: 'portal-merge.yml',
    ref: 'main',
    inputs: { attempt: String(fields.attempt) },
    runWithinMs: 60 * MINUTE,
    dispatchedAt: now,
    startDeadline: now + 20 * MINUTE,
    ...(fields.finished ? { status: 'finished', outcome: 'failed', finishedAt: now } : { status: 'dispatched' }),
  });
}

function world(milestone: Row = {}) {
  const t = memoryCtx();
  const orgId = seedOrg(t, { companyName: 'Warehaus' });
  const projectId = seedProject(t, orgId, { name: 'Warehaus Portal', agentRepo: REPO });
  const milestoneId = seedMilestone(t, orgId, projectId, {
    name: 'Ship gate',
    status: 'Ready to Ship',
    branch: 'milestone/ship-gate',
    prUrl: PR,
    ...milestone,
  });
  seedTask(t, orgId, projectId, { name: 'Build it', stage: 'Building', source: 'portal-milestone', milestoneId, status: 'Done', isDone: true });
  const runs = () => t.rows('workflowRuns') as Row[];
  const runOf = (attempt: number) => runs().find((run) => run.attempt === attempt)!;
  return { t, orgId, projectId, milestoneId, runs, runOf };
}

const logs: string[] = [];
const realLog = console.log;
beforeEach(() => {
  logs.length = 0;
  console.log = (...args: unknown[]) => {
    logs.push(args.map(String).join(' '));
  };
});
afterEach(() => {
  console.log = realLog;
});

describe('authorizeWorkflowReport', () => {
  it('refuses everything while the secret is unset, and checks the bearer otherwise', () => {
    assert.equal(authorizeWorkflowReport({ configuredSecret: undefined, authorizationHeader: 'Bearer x' }), 'unconfigured');
    assert.equal(authorizeWorkflowReport({ configuredSecret: '  ', authorizationHeader: 'Bearer x' }), 'unconfigured');
    assert.equal(authorizeWorkflowReport({ configuredSecret: 's3cret', authorizationHeader: null }), 'unauthorized');
    assert.equal(authorizeWorkflowReport({ configuredSecret: 's3cret', authorizationHeader: 's3cret' }), 'unauthorized');
    assert.equal(authorizeWorkflowReport({ configuredSecret: 's3cret', authorizationHeader: 'Bearer no' }), 'unauthorized');
    assert.equal(authorizeWorkflowReport({ configuredSecret: 's3cret', authorizationHeader: 'Bearer s3cret' }), 'ok');
  });
});

describe('workflowReportFor', () => {
  const base = { kind: 'merge' as const, subject: 'm', at: 1 };
  it('passes nothing on without an attempt, or a started report without a GitHub run id', () => {
    assert.equal(workflowReportFor({ ...base, attempt: undefined, event: 'started', githubRunId: 7 }), null);
    assert.equal(workflowReportFor({ ...base, attempt: 1, event: 'started' }), null);
    assert.equal(workflowReportFor({ ...base, attempt: 1, event: 'progress' }), null);
  });
  it('maps a step with a run id to started, and an end to finished', () => {
    assert.deepEqual(workflowReportFor({ ...base, attempt: 2, event: 'progress', githubRunId: 7 }), {
      ...base,
      attempt: 2,
      event: 'started',
      githubRunId: 7,
    });
    assert.deepEqual(workflowReportFor({ ...base, attempt: 2, event: 'failed', reason: 'Tests failed' }), {
      ...base,
      attempt: 2,
      event: 'finished',
      outcome: 'failed',
      reason: 'Tests failed',
    });
  });
});

describe('merge reports through the module', () => {
  const merging = { mergeRunStatus: 'running', mergeRunAttempt: 2, mergeRunStartedAt: Date.now() };

  it('stores the GitHub run id from the started report', async () => {
    const w = world({ ...merging, mergeRunStatus: 'dispatching' });
    seedRun(w.t, { kind: 'merge', subject: w.milestoneId, attempt: 1, finished: true });
    seedRun(w.t, { kind: 'merge', subject: w.milestoneId, attempt: 2 });
    const result = await w.t.call<Row>(mergeReport, {
      milestoneId: w.milestoneId,
      attempt: 2,
      event: 'started',
      prNumber: 231,
      githubRunId: 77,
    });
    assert.equal(result.ok, true);
    assert.equal(w.runOf(2).status, 'running');
    assert.equal(w.runOf(2).githubRunId, 77);
    assert.equal(typeof w.runOf(2).runDeadline, 'number');
  });

  it('ignores and logs a failed report from an older attempt', async () => {
    const w = world(merging);
    seedRun(w.t, { kind: 'merge', subject: w.milestoneId, attempt: 1, finished: true });
    seedRun(w.t, { kind: 'merge', subject: w.milestoneId, attempt: 2 });
    const before = JSON.stringify([w.t.row(w.milestoneId), w.runs()]);
    const result = await w.t.call<Row>(mergeReport, {
      milestoneId: w.milestoneId,
      attempt: 1,
      event: 'failed',
      prNumber: 231,
      kind: 'checks',
    });
    assert.deepEqual(result, { ok: true, wrote: false });
    assert.equal(JSON.stringify([w.t.row(w.milestoneId), w.runs()]), before);
    assert.deepEqual(logs, [
      staleReportLine({ kind: 'merge', subject: w.milestoneId, attempt: 1, event: 'failed', latestAttempt: 2 }),
    ]);
  });

  it('lands merged from an older attempt anyway', async () => {
    const w = world(merging);
    seedRun(w.t, { kind: 'merge', subject: w.milestoneId, attempt: 1, finished: true });
    seedRun(w.t, { kind: 'merge', subject: w.milestoneId, attempt: 2 });
    const result = await w.t.call<Row>(mergeReport, { milestoneId: w.milestoneId, attempt: 1, event: 'merged', prNumber: 231, sha: SHA });
    assert.deepEqual(result, { ok: true, wrote: true });
    assert.equal((w.t.row(w.milestoneId) as Row).status, 'Shipped');
    assert.equal(w.runOf(1).outcome, 'failed');
  });

  it('closes the run when the latest attempt merges', async () => {
    const w = world(merging);
    seedRun(w.t, { kind: 'merge', subject: w.milestoneId, attempt: 2 });
    await w.t.call<Row>(mergeReport, { milestoneId: w.milestoneId, attempt: 2, event: 'merged', prNumber: 231, sha: SHA });
    assert.equal(w.runOf(2).status, 'finished');
    assert.equal(w.runOf(2).outcome, 'succeeded');
  });

  it('acts as before on a run the module never started', async () => {
    const w = world(merging);
    const result = await w.t.call<Row>(mergeReport, {
      milestoneId: w.milestoneId,
      attempt: 2,
      event: 'started',
      prNumber: 231,
      githubRunId: 77,
    });
    assert.deepEqual(result, { ok: true, wrote: false });
    assert.deepEqual(w.runs(), []);
    assert.deepEqual(logs, []);
  });
});

describe('deploy reports through the module', () => {
  async function deployWorld(attempt: number) {
    const w = world();
    const startedBy = seedContact(w.t, w.orgId);
    const runId = w.t.seed('deployRuns', {
      orgId: w.orgId,
      projectId: w.projectId,
      sha: SHA,
      status: 'starting',
      step: 'dispatch',
      targets: ['web'],
      startedBy,
      startedAt: Date.now(),
      attempt,
      milestoneIds: [],
      looseCount: 0,
    });
    return { ...w, runId, deploy: () => w.t.row(runId) as Row };
  }

  it('ignores and logs a report whose attempt is not the run’s', async () => {
    const w = await deployWorld(2);
    const before = JSON.stringify(w.deploy());
    const result = await w.t.call<Row>(deployReport, { runId: w.runId, sha: SHA, event: 'started', attempt: 1, githubRunId: 9 });
    assert.deepEqual(result, { ok: true, wrote: false });
    assert.equal(JSON.stringify(w.deploy()), before);
    assert.deepEqual(logs, [staleReportLine({ kind: 'deploy', subject: w.runId, attempt: 1, event: 'started', latestAttempt: 2 })]);
  });

  it('starts the module run with the GitHub run id, and acts as before without an attempt', async () => {
    const w = await deployWorld(1);
    seedRun(w.t, { kind: 'deploy', subject: w.runId, attempt: 1 });
    await w.t.call<Row>(deployReport, { runId: w.runId, sha: SHA, event: 'started', attempt: 1, githubRunId: 9 });
    assert.equal(w.deploy().status, 'running');
    assert.equal(w.runOf(1).status, 'running');
    assert.equal(w.runOf(1).githubRunId, 9);

    const old = await deployWorld(1);
    await old.t.call<Row>(deployReport, { runId: old.runId, sha: SHA, event: 'started' });
    assert.equal(old.deploy().status, 'running');
    assert.deepEqual(old.runs(), []);
  });

  it('closes the module run when the deploy fails', async () => {
    const w = await deployWorld(1);
    seedRun(w.t, { kind: 'deploy', subject: w.runId, attempt: 1 });
    await w.t.call<Row>(deployReport, { runId: w.runId, sha: SHA, event: 'started', attempt: 1, githubRunId: 9 });
    await w.t.call<Row>(deployReport, { runId: w.runId, sha: SHA, event: 'failed', step: 'convex', attempt: 1, reason: 'Push failed' });
    assert.equal(w.deploy().status, 'failed');
    assert.equal(w.runOf(1).outcome, 'failed');
    assert.equal(w.runOf(1).reason, 'Push failed');
  });
});

describe('preview reports through the module', () => {
  it('stores the started report on the latest attempt and ignores an older one', async () => {
    const w = world();
    seedRun(w.t, { kind: 'preview_build', subject: w.milestoneId, attempt: 1, finished: true });
    seedRun(w.t, { kind: 'preview_build', subject: w.milestoneId, attempt: 2 });
    const stale = await w.t.call<Row>(reportPreviewStarted, { milestoneId: w.milestoneId, attempt: 1, githubRunId: 5 });
    assert.deepEqual(stale, { ok: true, applied: false, why: 'stale' });
    const fresh = await w.t.call<Row>(reportPreviewStarted, { milestoneId: w.milestoneId, attempt: 2, githubRunId: 6 });
    assert.deepEqual(fresh, { ok: true, applied: true });
    assert.equal(w.runOf(2).githubRunId, 6);
    assert.equal(w.runOf(2).status, 'running');
  });

  it('answers unknown for a run the module never started', async () => {
    const w = world();
    const result = await w.t.call<Row>(reportPreviewStarted, { milestoneId: w.milestoneId, attempt: 1, githubRunId: 5 });
    assert.deepEqual(result, { ok: true, applied: false, why: 'unknown' });
  });

  it('ignores a build report from an older attempt and closes the run on ready', async () => {
    const w = world();
    seedRun(w.t, { kind: 'preview_build', subject: w.milestoneId, attempt: 1, finished: true });
    seedRun(w.t, { kind: 'preview_build', subject: w.milestoneId, attempt: 2 });
    const before = JSON.stringify(w.t.row(w.milestoneId));
    const stale = await w.t.call<Row>(setReviewPreview, { milestoneId: w.milestoneId, state: 'failed', prNumber: 231, attempt: 1 });
    assert.equal(stale.ignored, 'stale');
    assert.equal(JSON.stringify(w.t.row(w.milestoneId)), before);
    assert.equal(logs.length, 1);

    await w.t.call<Row>(setReviewPreview, { milestoneId: w.milestoneId, state: 'building', prNumber: 231, attempt: 2, githubRunId: 6 });
    assert.equal(w.runOf(2).status, 'running');
    await w.t.call<Row>(setReviewPreview, {
      milestoneId: w.milestoneId,
      state: 'ready',
      url: 'https://warehaus-portal-git-x.vercel.app',
      sha: SHA,
      prNumber: 231,
      attempt: 2,
      githubRunId: 6,
    });
    assert.equal(w.runOf(2).status, 'finished');
    assert.equal(w.runOf(2).outcome, 'succeeded');
  });
});

describe('report routes', () => {
  const saved: Record<string, string | undefined> = {};
  const env = ['CONVEX_CLOUD_URL', 'REVIEW_PREVIEW_SECRET', DEPLOY_REPORT_SECRET_ENV];
  beforeEach(() => {
    for (const name of env) saved[name] = process.env[name];
    process.env[DEPLOY_REPORT_SECRET_ENV] = SECRET;
    process.env.REVIEW_PREVIEW_SECRET = 'preview-secret';
    process.env.CONVEX_CLOUD_URL = 'https://unique-turtle-383.convex.cloud';
  });
  afterEach(() => {
    for (const name of env) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });
  const post = (body: Row, secret: string) =>
    new Request('https://example.test/report', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    });

  it('the merge route passes the GitHub run id on', async () => {
    const t = memoryCtx();
    await t.callHttp(mergeRunHttp, post({ milestoneId: 'milestones:1', attempt: 2, prNumber: 231, event: 'started', githubRunId: 77 }, SECRET), {
      respond: () => ({ ok: true, wrote: true }),
    });
    assert.deepEqual(t.runs[0]?.args, { milestoneId: 'milestones:1', attempt: 2, event: 'started', prNumber: 231, githubRunId: 77 });
  });

  it('the deploy route passes the attempt and the GitHub run id on', async () => {
    const t = memoryCtx();
    await t.callHttp(deployRunHttp, post({ runId: 'deployRuns:1', sha: SHA, event: 'started', attempt: 3, githubRunId: 77 }, SECRET), {
      respond: () => ({ ok: true, wrote: true }),
    });
    assert.deepEqual(t.runs[0]?.args, { runId: 'deployRuns:1', sha: SHA, event: 'started', attempt: 3, githubRunId: 77 });
  });

  it('production takes the preview started report and refuses an incomplete one', async () => {
    const t = memoryCtx();
    const body = { op: 'started', milestoneId: 'milestones:1', attempt: 2, githubRunId: 77 };
    const ok = await t.callHttp(reviewPreviewHttp, post(body, 'preview-secret'), { respond: () => ({ ok: true, applied: true }) });
    assert.equal(ok.status, 200);
    assert.deepEqual(
      t.runs.map((run) => [run.name, run.args]),
      [['milestones:reportPreviewStarted', { milestoneId: 'milestones:1', attempt: 2, githubRunId: 77 }]],
    );
    const missing = await t.callHttp(reviewPreviewHttp, post({ op: 'started', milestoneId: 'milestones:1', attempt: 2 }, 'preview-secret'));
    assert.equal(missing.status, 400);
    const wrongSecret = await t.callHttp(reviewPreviewHttp, post(body, SECRET));
    assert.equal(wrongSecret.status, 401);
  });
});
