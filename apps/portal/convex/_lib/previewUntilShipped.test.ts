/**
 * The preview lives until Shipped (ADR-0009 decision 6), through the real
 * handlers on the in-memory ctx: approving keeps the link, landing on Shipped
 * drops it, and the workflow asks which branch shared dev runs before it puts
 * main's backend back.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { previewBackendHolder, releasePreviewBackend, reviewForApi, reviewPreviewHttp, setReviewPreview } from '../milestones';
import { applyInbound } from '../sync/inbound';
import { memoryCtx, type MemoryCtx } from './memoryCtx.testkit';
import { BACKEND_HOLDER_OP_INVALID, PREVIEW_ROUTE_LINK_ONLY } from './reviewPreview';
import { seedContact, seedMilestone, seedOrg, seedProject, seedTask } from './seedRows.testkit';

const PRODUCTION = 'https://unique-turtle-383.convex.cloud';
const SHARED_DEV = 'https://graceful-mastiff-960.convex.cloud';
const SECRET = 'test-preview-secret';
const REPO = 'warehauscollective/warehaus';
const SHA = 'a'.repeat(40);
const URL_READY = 'https://warehaus-portal-git-milestone-x-warehaus.vercel.app';
const LOG = 'https://github.com/warehauscollective/warehaus/actions/runs/123456';
const BRANCH_X = 'milestone/x';
const BRANCH_Y = 'milestone/y';
const DELETE = 'milestones:deleteReviewPreview';

type Row = Record<string, unknown>;
const row = (t: MemoryCtx, id: string) => t.row(id) as Row;
const backendKeys = (t: MemoryCtx, id: string) =>
  Object.keys(row(t, id))
    .filter((key) => key.startsWith('previewBackend'))
    .sort();

function assertBounded(t: MemoryCtx) {
  assert.deepEqual(t.reads.unbounded(), []);
  assert.deepEqual(t.reads.unindexed(), []);
}

/** A milestone at Ready to Ship with a finished preview, its one task Done. */
function world(fields: Row = {}) {
  const t = memoryCtx();
  const orgId = seedOrg(t, { companyName: 'Warehaus' });
  const projectId = seedProject(t, orgId, { name: 'Warehaus Portal', agentRepo: REPO });
  seedContact(t, orgId, { email: 'peter@warehaus.co', role: 'Warehaus Staff', name: 'Peter' });
  const milestoneId = seedMilestone(t, orgId, projectId, {
    status: 'Ready to Ship',
    branch: BRANCH_X,
    prUrl: `https://github.com/${REPO}/pull/231`,
    previewUrl: URL_READY,
    previewDeploymentId: 'dpl_1',
    previewCommit: SHA,
    previewPrNumber: 231,
    previewBranch: BRANCH_X,
    previewBuiltAt: 5,
    previewDispatchIteration: 1,
    ...fields,
  });
  seedTask(t, orgId, projectId, { milestoneId, status: 'Done', isDone: true, stage: 'Building', source: 'portal-milestone' });
  return { t, orgId, projectId, milestoneId };
}

const before = { cloud: process.env.CONVEX_CLOUD_URL, secret: process.env.REVIEW_PREVIEW_SECRET };
function restoreEnv() {
  if (before.cloud === undefined) delete process.env.CONVEX_CLOUD_URL;
  else process.env.CONVEX_CLOUD_URL = before.cloud;
  if (before.secret === undefined) delete process.env.REVIEW_PREVIEW_SECRET;
  else process.env.REVIEW_PREVIEW_SECRET = before.secret;
}

describe('approving keeps the preview', () => {
  afterEach(restoreEnv);

  for (const cloud of [PRODUCTION, SHARED_DEV]) {
    it(`keeps the link, the deployment and the backend, and deletes nothing (${new URL(cloud).host})`, async () => {
      process.env.CONVEX_CLOUD_URL = cloud;
      const { t, milestoneId } = world({
        previewBackend: 'pushed',
        previewBackendBranch: BRANCH_X,
        previewBackendCommit: SHA,
        previewBackendAt: 1,
      });
      const approved = await t.call<{ ok: boolean; error?: string }>(reviewForApi, {
        milestoneId,
        iteration: 1,
        decision: 'approve',
        notes: '',
        taskIds: [],
        tokenName: 'grok-bot',
      });
      assert.equal(approved.ok, true, approved.error ?? '');
      const after = row(t, milestoneId);
      assert.equal(after.approval, 'approved');
      assert.equal(after.status, 'Ready to Ship');
      assert.equal(after.previewUrl, URL_READY);
      assert.equal(after.previewDeploymentId, 'dpl_1');
      assert.equal(after.previewDelete, undefined);
      assert.equal(after.previewBackend, 'pushed');
      assert.equal(after.previewBackendBranch, BRANCH_X);
      assert.deepEqual(t.scheduled.filter((call) => call.name === DELETE), []);
    });
  }
});

/**
 * A milestone with an open pull request reaches Shipped only through its merge
 * (ADR-0009 decisions 8 and 13), so these land there as GitHub reports it.
 */
async function shipByMerge(t: MemoryCtx) {
  const merge = await t.call<{ shipped?: boolean }>(applyInbound, {
    source: 'github',
    deliveryId: 'delivery-ship',
    contentKey: `${REPO}#231#${SHA}#merged`,
    milestone: { kind: 'pull', branch: BRANCH_X, repo: REPO, prUrl: `https://github.com/${REPO}/pull/231`, prNumber: 231, sha: SHA, merged: true },
    items: [],
  });
  assert.equal(merge.shipped, true);
}

describe('landing on Shipped ends the preview', () => {
  afterEach(restoreEnv);

  it('on production clears the link and the backend fields and makes no Vercel call', async () => {
    process.env.CONVEX_CLOUD_URL = PRODUCTION;
    const { t, milestoneId } = world({
      approval: 'approved',
      previewBackend: 'failed',
      previewBackendBranch: BRANCH_X,
      previewBackendCommit: SHA,
      previewBackendLogUrl: LOG,
      previewBackendAt: 1,
    });
    await shipByMerge(t);
    const after = row(t, milestoneId);
    assert.equal(after.status, 'Shipped');
    for (const gone of ['previewUrl', 'previewDeploymentId', 'previewDispatchIteration', 'previewDelete']) {
      assert.equal(after[gone], undefined, gone);
    }
    assert.deepEqual(backendKeys(t, milestoneId), []);
    // What was reviewed stays on the milestone.
    assert.deepEqual([after.previewPrNumber, after.previewCommit, after.previewBranch], [231, SHA, BRANCH_X]);
    assert.deepEqual(t.scheduled.filter((call) => call.name === DELETE), []);
    assertBounded(t);
  });

  it('on shared dev also schedules the Vercel delete', async () => {
    process.env.CONVEX_CLOUD_URL = SHARED_DEV;
    const { t, milestoneId } = world({ approval: 'approved' });
    await shipByMerge(t);
    const after = row(t, milestoneId);
    assert.equal(after.status, 'Shipped');
    assert.equal(after.previewUrl, undefined);
    assert.equal(after.previewDelete, 'removing');
    assert.equal(after.previewDeploymentId, 'dpl_1');
    assert.deepEqual(
      t.scheduled.filter((call) => call.name === DELETE).map((call) => call.args),
      [{ milestoneId, deploymentId: 'dpl_1', sha: SHA, scheduledAttempt: 0 }],
    );
  });

  it('a merged pull request ships the milestone and clears the link the same way', async () => {
    process.env.CONVEX_CLOUD_URL = PRODUCTION;
    const { t, milestoneId } = world();
    const merge = await t.call<{ shipped?: boolean }>(applyInbound, {
      source: 'github',
      deliveryId: 'delivery-1',
      contentKey: `${REPO}#231#${SHA}#merged`,
      milestone: { kind: 'pull', branch: BRANCH_X, repo: REPO, prUrl: `https://github.com/${REPO}/pull/231`, prNumber: 231, sha: SHA, merged: true },
      items: [],
    });
    assert.equal(merge.shipped, true);
    assert.equal(row(t, milestoneId).status, 'Shipped');
    assert.equal(row(t, milestoneId).previewUrl, undefined);
    assert.equal(row(t, milestoneId).previewDeploymentId, undefined);
    assert.deepEqual(t.scheduled.filter((call) => call.name === DELETE), []);
  });

  it('a holder keeps its backend fields at Shipped until main is back, then drops them', async () => {
    process.env.CONVEX_CLOUD_URL = PRODUCTION;
    const { t, milestoneId } = world({
      previewBackend: 'pushed',
      previewBackendBranch: BRANCH_X,
      previewBackendCommit: SHA,
      previewBackendAt: 1,
    });
    await shipByMerge(t);
    assert.equal(row(t, milestoneId).previewUrl, undefined);
    assert.equal(row(t, milestoneId).previewBackend, 'pushed');
    assert.deepEqual(await t.call(previewBackendHolder, { branch: BRANCH_X }), { ok: true, holder: true });

    assert.deepEqual(await t.call(releasePreviewBackend, { branch: BRANCH_X }), { ok: true, cleared: 1 });
    assert.deepEqual(backendKeys(t, milestoneId), []);
    assert.deepEqual(await t.call(previewBackendHolder, { branch: BRANCH_X }), { ok: true, holder: false });
    // A second report writes nothing.
    assert.deepEqual(await t.call(releasePreviewBackend, { branch: BRANCH_X }), { ok: true, cleared: 0 });
  });

  it('a milestone with no preview is not written again at Shipped', async () => {
    process.env.CONVEX_CLOUD_URL = SHARED_DEV;
    const { t, milestoneId } = world({
      previewUrl: undefined,
      previewDeploymentId: undefined,
      previewCommit: undefined,
      previewPrNumber: undefined,
      previewBranch: undefined,
      previewBuiltAt: undefined,
      previewDispatchIteration: undefined,
    });
    await shipByMerge(t);
    assert.equal(row(t, milestoneId).status, 'Shipped');
    assert.equal(row(t, milestoneId).previewDelete, undefined);
    assert.deepEqual(t.scheduled.filter((call) => call.name === DELETE), []);
  });
});

describe('which branch shared dev runs, asked when a pull request closes', () => {
  type Stored = { ok: boolean; changed?: boolean; reason?: string };
  const ready = (milestoneId: string, branch: string) => ({
    milestoneId,
    state: 'ready' as const,
    url: URL_READY,
    sha: SHA,
    deploymentId: 'dpl_1',
    prNumber: 231,
    branch,
  });
  const holds = async (t: MemoryCtx, branch: string) =>
    (await t.call<{ ok: true; holder: boolean }>(previewBackendHolder, { branch })).holder;

  it('answers yes only for the branch whose push landed or started last', async () => {
    const { t, orgId, projectId, milestoneId: first } = world({ name: 'First' });
    const second = seedMilestone(t, orgId, projectId, { status: 'Ready to Ship', name: 'Second' });
    assert.equal(await holds(t, BRANCH_X), false);

    await t.call<Stored>(setReviewPreview, { ...ready(first, BRANCH_X), backend: 'pushed', backendSha: SHA });
    t.reads.reset();
    assert.equal(await holds(t, BRANCH_X), true);
    assert.equal(await holds(t, BRANCH_Y), false);
    assertBounded(t);
    assert.deepEqual([...new Set(t.reads.all.map((read) => read.index))], ['by_previewBackend']);

    // The second branch starts its push. It already holds shared dev, so the first closing pushes nothing.
    await new Promise((resolve) => setTimeout(resolve, 2));
    await t.call<Stored>(setReviewPreview, { milestoneId: second, state: 'building', prNumber: 232, backend: 'pushing', backendBranch: BRANCH_Y });
    assert.equal(await holds(t, BRANCH_X), false);
    assert.equal(await holds(t, BRANCH_Y), true);

    await t.call<Stored>(setReviewPreview, { milestoneId: second, state: 'building', prNumber: 232, backend: 'pushed', backendBranch: BRANCH_Y });
    assert.equal(await holds(t, BRANCH_X), false);
    assert.equal(await holds(t, BRANCH_Y), true);

    // A failed push holds nothing.
    await t.call<Stored>(setReviewPreview, { milestoneId: second, state: 'building', prNumber: 232, backend: 'failed', backendBranch: BRANCH_Y, backendLogUrl: LOG });
    assert.equal(await holds(t, BRANCH_Y), false);
    assert.equal(await holds(t, BRANCH_X), false);
  });

  it('main going back marks an unshipped holder replaced by main and leaves other branches alone', async () => {
    const { t, orgId, projectId, milestoneId: first } = world({ name: 'First' });
    const other = seedMilestone(t, orgId, projectId, {
      status: 'Ready to Ship',
      name: 'Other',
      previewBackend: 'pushing',
      previewBackendBranch: BRANCH_Y,
      previewBackendAt: 1,
    });
    await t.call<Stored>(setReviewPreview, { ...ready(first, BRANCH_X), backend: 'pushed', backendSha: SHA });
    const untouched = JSON.stringify(row(t, other));

    t.reads.reset();
    assert.deepEqual(await t.call(releasePreviewBackend, { branch: BRANCH_X }), { ok: true, cleared: 1 });
    assertBounded(t);
    const after = row(t, first);
    assert.deepEqual(
      [after.previewBackend, after.previewBackendBranch, after.previewBackendCommit, after.previewBackendBy],
      ['replaced', BRANCH_X, SHA, 'main'],
    );
    // Its pull request closed without shipping: the link is not this report's to clear.
    assert.equal(after.previewUrl, URL_READY);
    assert.equal(JSON.stringify(row(t, other)), untouched);

    const before = JSON.stringify(t.rows('milestones'));
    assert.deepEqual(await t.call(releasePreviewBackend, { branch: 'milestone/unknown' }), { ok: true, cleared: 0 });
    assert.equal(JSON.stringify(t.rows('milestones')), before);
  });
});

describe('the holder questions on the signed route', () => {
  beforeEach(() => {
    process.env.REVIEW_PREVIEW_SECRET = SECRET;
  });
  afterEach(restoreEnv);

  const post = (body: unknown, secret: string | null = SECRET) =>
    new Request('https://example.test/review-preview', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: secret ? { Authorization: `Bearer ${secret}` } : {},
    });
  const send = (t: MemoryCtx, body: unknown, secret?: string | null) =>
    t.callHttp(reviewPreviewHttp, post(body, secret), {
      respond: (run) => (run.kind === 'query' ? { ok: true, holder: true } : { ok: true, cleared: 1 }),
    });

  for (const cloud of [PRODUCTION, SHARED_DEV]) {
    it(`asks and reports with the branch and nothing else (${new URL(cloud).host})`, async () => {
      process.env.CONVEX_CLOUD_URL = cloud;
      const t = memoryCtx();
      const asked = await send(t, { op: 'backend-holder', branch: BRANCH_X });
      assert.equal(asked.status, 200);
      assert.deepEqual(await asked.json(), { ok: true, holder: true });
      const reported = await send(t, { op: 'backend-restored', branch: BRANCH_X });
      assert.equal(reported.status, 200);
      assert.deepEqual(await reported.json(), { ok: true, cleared: 1 });
      assert.deepEqual(
        t.runs.map((run) => [run.kind, run.name, run.args]),
        [
          ['query', 'milestones:previewBackendHolder', { branch: BRANCH_X }],
          ['mutation', 'milestones:releasePreviewBackend', { branch: BRANCH_X }],
        ],
      );
    });

    it(`refuses an unsigned or malformed holder question and runs nothing (${new URL(cloud).host})`, async () => {
      process.env.CONVEX_CLOUD_URL = cloud;
      const t = memoryCtx();
      assert.equal((await send(t, { op: 'backend-holder', branch: BRANCH_X }, null)).status, 401);
      assert.equal((await send(t, { op: 'backend-restored', branch: BRANCH_X }, 'wrong')).status, 401);
      for (const body of [
        { op: 'backend-holder' },
        { op: 'backend-holder', branch: 'milestone x' },
        { op: 'backend-restored', branch: BRANCH_X, milestoneId: 'm1' },
        { op: 'backend-restored', branch: BRANCH_X, state: 'ready', url: URL_READY },
      ]) {
        const refused = await send(t, body);
        if (cloud === PRODUCTION) {
          assert.equal(refused.status, 403, JSON.stringify(body));
          assert.equal(await refused.text(), PREVIEW_ROUTE_LINK_ONLY);
        } else {
          assert.equal(refused.status, 400, JSON.stringify(body));
          assert.equal(await refused.text(), BACKEND_HOLDER_OP_INVALID);
        }
      }
      assert.equal(t.runs.length, 0);
    });
  }

  it('production still refuses the close and the local preview', async () => {
    process.env.CONVEX_CLOUD_URL = PRODUCTION;
    const t = memoryCtx();
    assert.equal((await send(t, { op: 'close', prNumber: 231 })).status, 403);
    assert.equal((await send(t, { op: 'local', branch: BRANCH_X, url: 'http://localhost:3100' })).status, 403);
    assert.equal(t.runs.length, 0);
  });

  it('no other deployment answers', async () => {
    process.env.CONVEX_CLOUD_URL = 'https://other-animal-1.convex.cloud';
    const t = memoryCtx();
    assert.equal((await send(t, { op: 'backend-holder', branch: BRANCH_X })).status, 403);
    assert.equal(t.runs.length, 0);
  });
});
