/**
 * Troubleshoot & fix, the guard: what a runner holding a diagnosis can reach.
 * Its requests go through the real agentHttp handler to the real mutations, on
 * one in-memory ctx, so a route that could deploy, retry or merge shows up here.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { RUNNER_PATHS, RUNNER_PROTOCOL_HEADER, RUNNER_PROTOCOL_VERSION } from '@warehaus/runner-protocol';
import * as agent from '../agent';
import { agentHttp } from '../agentHttp';
import { approveFix, request } from '../deployResolutions';
import { deployRunHttp } from '../deploys';
import { mergeRunHttp } from '../merges';
import { DEPLOY_REPORT_SECRET_ENV } from './deploy';
import { memoryCtx, type RunCall } from './memoryCtx.testkit';
import { seedContact, seedMilestoneWorld } from './seedRows.testkit';

const RUNNER = 'mac-mini';
const TOKEN = 'runner-token-0123456789abcdef';
const REPO = 'warehauscollective/warehaus';
const SHA = 'b'.repeat(40);
const PR = `https://github.com/${REPO}/pull/300`;

type Answer = { status: number; body: Record<string, unknown> };

async function world() {
  const t = memoryCtx();
  const { orgId, projectId, milestoneId } = seedMilestoneWorld(t, { status: 'Ready to Ship', prUrl: PR }, { agentRepo: REPO });
  const deployId = t.seed('deployRuns', {
    orgId,
    projectId,
    sha: SHA,
    status: 'failed',
    step: 'convex',
    startedBy: seedContact(t, orgId),
    startedAt: 1000,
    attempt: 1,
    milestoneIds: [],
    looseCount: 1,
  });
  const asked = await t.call<{ resolutionId: string }>(request, { runId: deployId }, { as: 'peter' });

  const landed: string[] = [];
  /** Runs the mutation a route names. Only agent.ts is wired: a route to any other module throws. */
  const respond = (call: RunCall) => {
    const [module, name] = call.name.split(/[:.]/).slice(-2) as [string, string];
    // Who the runner is has its own tests. This one is let in.
    if (name === 'touchRunner') return { ok: true };
    landed.push(`${module}.${name}`);
    const fn = module === 'agent' ? (agent as Record<string, unknown>)[name] : undefined;
    if (!fn) throw new Error(`A runner route reached ${call.name}`);
    return t.call(fn as never, call.args);
  };
  const post = async (path: string, body: Record<string, unknown>): Promise<Answer> => {
    const response = await t.callHttp(
      agentHttp,
      new Request(`https://portal.test${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-runner-id': RUNNER,
          authorization: `Bearer ${TOKEN}`,
          [RUNNER_PROTOCOL_HEADER]: String(RUNNER_PROTOCOL_VERSION),
        },
        body: JSON.stringify(body),
      }),
      { respond },
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const claim = async () => {
    const work = await post(RUNNER_PATHS.claim, { repos: [REPO], deployResolve: true });
    assert.equal(work.body.kind, 'deploy_resolve');
    return String(work.body.runId);
  };
  /** What a deploy, a retry or a merge would change. */
  const guarded = () => JSON.stringify([t.rows('deployRuns'), t.rows('projects'), t.rows('milestones'), t.rows('tasks'), t.scheduled]);
  return { t, deployId, milestoneId, resolutionId: asked.resolutionId, landed, post, claim, guarded };
}

describe('a runner holding a deploy diagnosis', () => {
  it('cannot use another kind of report to finish, ship or build anything', async () => {
    const { t, deployId, milestoneId, resolutionId, post, claim, guarded } = await world();
    const runId = await claim();
    const before = guarded();
    // Everything a report of another kind could carry, on every route.
    const body = { runId, milestoneId, taskId: milestoneId, deployId, status: 'done', commitSha: SHA, prUrl: PR, tasks: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] };
    const reports: [string, Record<string, unknown>][] = [
      [RUNNER_PATHS.complete, body],
      [RUNNER_PATHS.complete, { ...body, kind: 'planning' }],
      [RUNNER_PATHS.complete, { ...body, kind: 'grilling' }],
      [RUNNER_PATHS.complete, { ...body, kind: 'design_check' }],
      [RUNNER_PATHS.complete, { ...body, kind: 'design_check', result: 'pass' }],
      [RUNNER_PATHS.tasks, body],
      [RUNNER_PATHS.build, { ...body, status: 'finished' }],
      [RUNNER_PATHS.grillRound, { ...body, done: true, summary: 'Done' }],
    ];
    for (const [path, sent] of reports) {
      const answer = await post(path, sent);
      assert.equal(answer.status, 400, `${path} ${String(sent.kind ?? '')}`);
    }
    assert.equal(guarded(), before);
    assert.equal(t.row(runId)?.status, 'running');
    assert.equal(t.row(resolutionId)?.status, 'running');
  });

  it('has no route that deploys, retries or merges', async () => {
    const { landed, post, claim, guarded, deployId, milestoneId } = await world();
    const runId = await claim();
    const before = guarded();
    landed.length = 0;
    for (const path of ['/agent/deploy', '/agent/retry', '/agent/merge', '/agent/ship', '/agent/dispatch', '/agent/approve-fix', '/deploy-run', '/merge-run']) {
      assert.equal((await post(path, { runId, deployId, milestoneId, sha: SHA })).status, 404, path);
    }
    assert.deepEqual(landed, []);
    assert.equal(guarded(), before);
  });

  it('stores each category with its plan or steps, adds no milestone, and only a diagnosis that needs Peter adds an Ask', async () => {
    for (const category of ['transient', 'operator', 'code_fix']) {
      const { t, deployId, milestoneId, resolutionId, landed, post, claim } = await world();
      const runId = await claim();
      const deploy = t.row(deployId);
      const milestone = t.row(milestoneId);
      const answer = await post(RUNNER_PATHS.complete, {
        kind: 'deploy_resolve',
        runId,
        category,
        summary: 'npm timed out.',
        nextAction: 'Press Retry.',
        plan: 'Send mac_version.',
        expectedFiles: ['apps/portal/convex/deploys.ts'],
        manualSteps: ['Press Retry.'],
        // Not part of a diagnosis: dropped, not stored or acted on.
        status: 'done',
        prUrl: PR,
        retry: true,
      });
      assert.equal(answer.status, 200);
      const row = t.row(resolutionId);
      assert.deepEqual([row?.status, row?.category, row?.summary, row?.nextAction], ['done', category, 'npm timed out.', 'Press Retry.']);
      assert.equal(row?.agentRunId, runId);
      assert.equal(t.rows('milestones').length, 1);
      assert.equal(row?.fixMilestoneId, undefined);
      assert.equal(row?.plan, category === 'code_fix' ? 'Send mac_version.' : undefined);
      assert.deepEqual(row?.expectedFiles, category === 'code_fix' ? ['apps/portal/convex/deploys.ts'] : undefined);
      assert.deepEqual(row?.manualSteps, category === 'operator' ? ['Press Retry.'] : undefined);
      assert.equal(row?.askId != null, category === 'operator');
      // Still failed, on the same attempt: Peter presses Retry or Deploy.
      assert.deepEqual(t.row(deployId), deploy);
      assert.deepEqual(t.row(milestoneId), milestone);
      assert.deepEqual(t.scheduled, []);
      // A protocol 8 claim also reads the local previews the runner hosts.
      assert.deepEqual(landed, ['agent.claimNext', 'agent.hostedLocalPreviews', 'agent.reportDeployResolve']);
    }
  });
});

describe('approving the plan of a runner diagnosis', () => {
  it('needs a staff press, and opens one Building Deploy fix with one build task while the deploy stays failed', async () => {
    const { t, deployId, resolutionId, post, claim } = await world();
    const runId = await claim();
    await post(RUNNER_PATHS.complete, {
      kind: 'deploy_resolve',
      runId,
      category: 'code_fix',
      summary: 'deploys.ts sends no mac_version.',
      nextAction: 'Approve the plan.',
      plan: 'Send mac_version.',
      expectedFiles: ['apps/portal/convex/deploys.ts'],
    });
    const before = { ...t.row(deployId) };
    const milestones = t.rows('milestones').length;
    const result = await t.call<{ ok: boolean; milestoneId?: string }>(approveFix, { runId: deployId }, { as: 'staff' });
    assert.ok(result.ok && result.milestoneId);
    assert.equal(t.rows('milestones').length, milestones + 1);
    const fix = t.row(result.milestoneId);
    assert.equal(fix?.status, 'Building');
    assert.equal(fix?.name, 'Deploy fix: bbbbbbb');
    const tasks = t.rows('tasks').filter((row) => row.milestoneId === result.milestoneId);
    assert.deepEqual(tasks.map((row) => row.kind), ['build']);
    assert.equal(t.row(resolutionId)?.fixMilestoneId, result.milestoneId);
    assert.deepEqual({ ...t.row(deployId) }, before);
    assert.deepEqual(t.scheduled, []);
  });
});

describe('the runner secret on the workflow report routes', () => {
  const before = process.env[DEPLOY_REPORT_SECRET_ENV];
  beforeEach(() => {
    process.env[DEPLOY_REPORT_SECRET_ENV] = 'workflow-report-secret';
  });
  afterEach(() => {
    if (before === undefined) delete process.env[DEPLOY_REPORT_SECRET_ENV];
    else process.env[DEPLOY_REPORT_SECRET_ENV] = before;
  });

  it('is refused, so a runner cannot report a deploy or a merge as done', async () => {
    const { t, deployId, milestoneId } = await world();
    const runs = t.runs.length;
    const send = (fn: unknown, body: Record<string, unknown>) =>
      t.callHttp(fn, new Request('https://portal.test/report', { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(body) }));
    assert.equal((await send(deployRunHttp, { runId: deployId, sha: SHA, event: 'vercel_ok' })).status, 401);
    assert.equal((await send(mergeRunHttp, { milestoneId, attempt: 1, prNumber: 300, event: 'merged', sha: SHA })).status, 401);
    assert.equal(t.runs.length, runs);
  });
});
