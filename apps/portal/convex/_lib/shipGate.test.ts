/**
 * Shipped on a milestone with an open pull request (ADR-0009 decisions 8, 12
 * and 13, amendment A4 and A6), through the real handlers on the in-memory ctx.
 * Only Peter's Ship starts the merge; every other path is refused, and the
 * status stays Ready to Ship until the merge writes Shipped.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { PortalAuthError } from './identity';
import { DEPLOY_GITHUB_TOKEN_ENV, DEPLOY_REPORT_SECRET_ENV } from './deploy';
import { memoryCtx, type MemoryCtx } from './memoryCtx.testkit';
import { seedMilestone, seedOrg, seedProject, seedTask } from './seedRows.testkit';
import {
  MERGE_DID_NOT_START,
  SHIP_MERGED_LOCKED,
  SHIP_NEEDS_PULL,
  SHIP_NOT_READY,
  SHIP_NOT_SET_UP,
  SHIP_ONLY_PETER,
  SHIP_RUNNING,
  currentMergeRun,
  type LegacyMergeFields,
  type MergeWorkflowRow,
} from './shipMerge';
import { workflowRunEnded as mergeRunEnded } from '../merges';
import { failDispatch as failWorkflowDispatch } from '../workflowRuns';
import { advance, markComplete, restore, saveFromAi, setStatus, ship } from '../milestones';
import { updateMilestone } from '../portalApi';
import { applyInbound } from '../sync/inbound';

const REPO = 'warehauscollective/warehaus';
const PR = `https://github.com/${REPO}/pull/231`;
const BRANCH = 'milestone/ship-gate';
const DISPATCH = 'workflowRuns:dispatch';

const refusedWith = (message: string) => (error: unknown) => error instanceof PortalAuthError && error.message === message;

function seedToken(t: MemoryCtx) {
  return t.seed('apiTokens', {
    name: 'grok-bot',
    tokenHash: 'hash-grok-bot',
    tokenPrefix: 'wh_',
    scope: 'read-write',
    createdAt: 0,
    rateLimit: 100,
    rateWindowMs: 60_000,
    windowStartedAt: 0,
    windowCount: 0,
  });
}

/** A milestone whose one task is Done unless `open` says otherwise. */
function seed(milestone: Record<string, unknown> = {}, options: { open?: boolean } = {}) {
  const t = memoryCtx();
  const orgId = seedOrg(t, { companyName: 'Warehaus' });
  const projectId = seedProject(t, orgId, { name: 'Warehaus Portal', agentRepo: REPO });
  const milestoneId = seedMilestone(t, orgId, projectId, {
    name: 'Ship gate',
    status: 'Ready to Ship',
    branch: BRANCH,
    ...milestone,
  });
  seedTask(t, orgId, projectId, {
    name: 'Build it',
    stage: 'Building',
    source: 'portal-milestone',
    milestoneId,
    ...(options.open ? {} : { status: 'Done', isDone: true }),
  });
  const row = () => t.row(milestoneId) as Record<string, unknown>;
  const dispatches = () => t.scheduled.filter((call) => call.name === DISPATCH);
  /** The Workflow run module's merge attempts for this milestone (ADR-0014). */
  const runs = () => t.rows('workflowRuns').filter((run) => run.kind === 'merge' && run.subject === milestoneId);
  const statusRows = () => t.rows('activity').filter((entry) => entry.type === 'milestone.status');
  /** The merge run in hand, as the Portal reads it: the latest module row, or the old fields. */
  const merge = () => {
    const latest = runs().sort((a, b) => Number(b.attempt) - Number(a.attempt))[0];
    return currentMergeRun(row() as LegacyMergeFields, (latest ?? null) as unknown as MergeWorkflowRow | null) ?? undefined;
  };
  return { t, milestoneId, row, dispatches, runs, statusRows, merge };
}

type World = ReturnType<typeof seed>;

const apiUpdate = (world: World, status: string) =>
  world.t.call<{ status: number; body: { id?: string; error?: string } }>(updateMilestone, {
    tokenId: seedToken(world.t),
    key: `move-${status}`,
    requestHash: `move-${status}`,
    tokenName: 'grok-bot',
    milestoneId: world.milestoneId,
    status,
  });

type Shipped = { ok: true; wrote: boolean; status: string; attempt: number };
const pressShip = (world: World, as: 'peter' | 'staff' = 'peter') =>
  world.t.call<Shipped>(ship, { milestoneId: world.milestoneId }, { as });

describe('Shipped on a milestone with an open pull request', () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const name of [DEPLOY_GITHUB_TOKEN_ENV, DEPLOY_REPORT_SECRET_ENV]) {
      saved[name] = process.env[name];
      process.env[name] = 'set-for-test';
    }
  });
  afterEach(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('refuses staff: the status menu, Mark complete and Ship all say Only Peter can ship', async () => {
    const world = seed({ prUrl: PR });
    await assert.rejects(
      world.t.call(setStatus, { milestoneId: world.milestoneId, status: 'Shipped' }, { as: 'staff' }),
      refusedWith(SHIP_ONLY_PETER),
    );
    await assert.rejects(
      world.t.call(markComplete, { milestoneId: world.milestoneId, expectedStatus: 'Ready to Ship' }, { as: 'staff' }),
      refusedWith(SHIP_ONLY_PETER),
    );
    await assert.rejects(pressShip(world, 'staff'), refusedWith(SHIP_ONLY_PETER));
    assert.equal(world.row().status, 'Ready to Ship');
    assert.equal(world.merge()?.status, undefined);
    assert.deepEqual(world.statusRows(), []);
    assert.deepEqual(world.t.scheduled, []);
  });

  it('refuses Peter in the status menu too: his move is Ship, which merges', async () => {
    const world = seed({ prUrl: PR });
    await assert.rejects(
      world.t.call(setStatus, { milestoneId: world.milestoneId, status: 'Shipped' }, { as: 'peter' }),
      refusedWith(SHIP_ONLY_PETER),
    );
    assert.equal(world.row().status, 'Ready to Ship');
  });

  it('refuses the staff API and writes nothing', async () => {
    const world = seed({ prUrl: PR });
    const refused = await apiUpdate(world, 'Shipped');
    assert.equal(refused.status, 400);
    assert.equal(refused.body.error, SHIP_ONLY_PETER);
    assert.equal(world.row().status, 'Ready to Ship');
    assert.deepEqual(world.statusRows(), []);
    assert.deepEqual(world.t.scheduled, []);
  });

  it('refuses AI with the same words', async () => {
    const world = seed({ prUrl: PR });
    await assert.rejects(
      world.t.call(saveFromAi, { milestoneId: world.milestoneId, status: 'Shipped' }),
      refusedWith(SHIP_ONLY_PETER),
    );
    assert.equal(world.row().status, 'Ready to Ship');
  });

  it("Peter's Ship schedules one dispatch and leaves Status at Ready to Ship", async () => {
    const world = seed({ prUrl: PR });
    const result = await pressShip(world);
    assert.deepEqual(result, { ok: true, wrote: true, status: 'Ready to Ship', attempt: 1 });
    assert.equal(world.row().status, 'Ready to Ship');
    assert.equal(world.merge()?.status, 'dispatching');
    assert.equal(world.merge()?.attempt, 1);
    assert.equal(typeof world.runs()[0]!.dispatchedAt, 'number');
    // New runs live on their Workflow run row only (ADR-0014): no old fields are written.
    assert.equal(world.row().mergeRunStatus, undefined);
    assert.equal(world.row().mergedAt, undefined);
    // One attempt in the Workflow run module, and its dispatch.
    const runs = world.runs();
    assert.equal(runs.length, 1);
    assert.deepEqual(
      world.dispatches().map((call) => call.args),
      [{ runId: runs[0]!._id }],
    );
    // The dispatch only: the Workflow run sweep, not a fixed timer, ends a run with no report.
    assert.deepEqual(world.t.scheduled.map((call) => call.name), [DISPATCH]);
    // No status was written, so there is no status activity row.
    assert.deepEqual(world.statusRows(), []);
    assert.deepEqual(world.t.reads.unbounded(), []);
    assert.deepEqual(world.t.reads.unindexed(), []);

    // What the dispatch sends: the pull request and the squash title.
    assert.equal(runs[0]!.repo, REPO);
    assert.deepEqual(runs[0]!.inputs, {
      pr_number: '231',
      milestone_id: world.milestoneId,
      attempt: '1',
      title: 'Ship gate (Portal milestone: Ship gate) (#231)',
    });
  });

  it('a second press writes nothing', async () => {
    const world = seed({ prUrl: PR });
    await pressShip(world);
    const before = { ...world.row() };
    const again = await pressShip(world);
    assert.deepEqual(again, { ok: true, wrote: false, status: 'Ready to Ship', attempt: 1 });
    assert.deepEqual(world.row(), before);
    assert.equal(world.dispatches().length, 1);
  });

  it('refuses every other status change while the merge runs', async () => {
    const world = seed({ prUrl: PR });
    await pressShip(world);
    for (const status of ['Building', 'Parked', 'Planning']) {
      await assert.rejects(
        world.t.call(setStatus, { milestoneId: world.milestoneId, status }, { as: 'peter' }),
        refusedWith(SHIP_RUNNING),
      );
    }
    const viaApi = await apiUpdate(world, 'Parked');
    assert.equal(viaApi.status, 400);
    assert.equal(viaApi.body.error, SHIP_RUNNING);
    assert.equal(world.row().status, 'Ready to Ship');
    assert.equal(world.merge()?.status, 'dispatching');
    assert.deepEqual(world.statusRows(), []);
  });

  it('the merge lands while the run is active: Shipped, and the run is cleared', async () => {
    const world = seed({ prUrl: PR });
    await pressShip(world);
    await world.t.call(applyInbound, {
      source: 'github',
      deliveryId: 'merged-231',
      milestone: {
        kind: 'pull',
        branch: BRANCH,
        repo: REPO,
        prUrl: PR,
        prNumber: 231,
        sha: 'c'.repeat(40),
        merged: true,
      },
      items: [],
    });
    assert.equal(world.row().status, 'Shipped');
    assert.equal(typeof world.row().mergedAt, 'number');
    assert.equal(world.merge()?.status, undefined);
  });

  it('Ship needs Ready to Ship, every task Done and the secrets', async () => {
    const building = seed({ prUrl: PR, status: 'Building' });
    await assert.rejects(pressShip(building), refusedWith(SHIP_NOT_READY));

    const open = seed({ prUrl: PR }, { open: true });
    await assert.rejects(pressShip(open), (error: unknown) => error instanceof PortalAuthError);
    assert.equal(open.merge()?.status, undefined);
    assert.deepEqual(open.t.scheduled, []);

    const unset = seed({ prUrl: PR });
    delete process.env[DEPLOY_GITHUB_TOKEN_ENV];
    await assert.rejects(pressShip(unset), refusedWith(SHIP_NOT_SET_UP));
    assert.equal(unset.merge()?.status, undefined);
  });

  it('a dispatch that did not start fails the run, and Ship starts the next attempt', async () => {
    const world = seed({ prUrl: PR });
    await pressShip(world);
    // GitHub refuses the dispatch: the module ends the attempt and hands it back.
    await world.t.call(failWorkflowDispatch, { runId: world.runs()[0]!._id as string, reason: 'GitHub answered 422' });
    const ended = world.t.scheduled.filter((call) => call.name === 'merges:workflowRunEnded');
    assert.equal(ended.length, 1);
    // The end of an older attempt changes nothing.
    assert.deepEqual(await world.t.call(mergeRunEnded, { ...ended[0]!.args, attempt: 0 }), { wrote: false });
    assert.deepEqual(await world.t.call(mergeRunEnded, ended[0]!.args), { wrote: true });
    assert.equal(world.merge()?.status, 'failed');
    assert.equal(world.merge()?.failureKind, 'dispatch');
    assert.equal(world.merge()?.failureReason, MERGE_DID_NOT_START);
    assert.equal(world.row().status, 'Ready to Ship');

    const retried = await pressShip(world);
    assert.equal(retried.attempt, 2);
    assert.equal(world.merge()?.status, 'dispatching');
    assert.equal(world.merge()?.failureKind, undefined);
    assert.equal(world.merge()?.failureReason, undefined);
    assert.deepEqual(
      world.runs().map((run) => [run.attempt, run.status]),
      [
        [1, 'finished'],
        [2, 'dispatched'],
      ],
    );
    assert.equal(world.dispatches().length, 2);
  });
});

describe('Shipped with no pull request, and after a merge', () => {
  it('a milestone with no pull request still ships plainly, for any staff member', async () => {
    const world = seed();
    const moved = await world.t.call<{ wrote: boolean; status: string }>(
      setStatus,
      { milestoneId: world.milestoneId, status: 'Shipped' },
      { as: 'staff' },
    );
    assert.equal(moved.wrote, true);
    assert.equal(world.row().status, 'Shipped');
    assert.equal(world.row().mergedAt, undefined);
    assert.equal(world.statusRows().length, 1);
    assert.deepEqual(world.t.scheduled, []);

    // The staff API and Mark complete keep the plain move too.
    const viaApi = seed();
    assert.equal((await apiUpdate(viaApi, 'Shipped')).status, 200);
    assert.equal(viaApi.row().status, 'Shipped');

    const complete = seed();
    await complete.t.call(markComplete, { milestoneId: complete.milestoneId, expectedStatus: 'Ready to Ship' }, { as: 'staff' });
    assert.equal(complete.row().status, 'Shipped');

    // It can still be reopened (decision 12).
    await world.t.call(restore, { milestoneId: world.milestoneId }, { as: 'staff' });
    assert.equal(world.row().status, 'Ready to Ship');
  });

  it('Ship refuses a milestone with no pull request: there is nothing to merge', async () => {
    const world = seed();
    process.env[DEPLOY_GITHUB_TOKEN_ENV] = 'set-for-test';
    process.env[DEPLOY_REPORT_SECRET_ENV] = 'set-for-test';
    try {
      await assert.rejects(pressShip(world), refusedWith(SHIP_NEEDS_PULL));
    } finally {
      delete process.env[DEPLOY_GITHUB_TOKEN_ENV];
      delete process.env[DEPLOY_REPORT_SECRET_ENV];
    }
    assert.deepEqual(world.t.scheduled, []);
  });

  it('a merged milestone cannot leave Shipped', async () => {
    const world = seed({ prUrl: PR, status: 'Shipped', mergedAt: 1_000 });
    for (const status of ['Ready to Ship', 'Building', 'Parked']) {
      await assert.rejects(
        world.t.call(setStatus, { milestoneId: world.milestoneId, status }, { as: 'peter' }),
        refusedWith(SHIP_MERGED_LOCKED),
      );
    }
    await assert.rejects(world.t.call(restore, { milestoneId: world.milestoneId }, { as: 'staff' }), refusedWith(SHIP_MERGED_LOCKED));
    await assert.rejects(
      world.t.call(advance, { milestoneId: world.milestoneId, expectedStatus: 'Shipped' }, { as: 'staff' }),
      (error: unknown) => error instanceof PortalAuthError,
    );
    const viaApi = await apiUpdate(world, 'Parked');
    assert.equal(viaApi.status, 400);
    assert.equal(viaApi.body.error, SHIP_MERGED_LOCKED);
    assert.equal(world.row().status, 'Shipped');
    assert.deepEqual(world.statusRows(), []);

    // Setting Shipped again is the same value: nothing written, nothing refused.
    const same = await world.t.call<{ wrote: boolean }>(setStatus, { milestoneId: world.milestoneId, status: 'Shipped' }, { as: 'staff' });
    assert.equal(same.wrote, false);
  });

  it('a pull request merged on GitHub before its tasks were Done can still be set Shipped by staff', async () => {
    const world = seed({ prUrl: PR, mergedAt: 1_000 });
    await world.t.call(setStatus, { milestoneId: world.milestoneId, status: 'Shipped' }, { as: 'staff' });
    assert.equal(world.row().status, 'Shipped');
  });
});
