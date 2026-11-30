/**
 * Shipped merges the pull request, from Ship to the end (ADR-0009 decisions 7
 * to 13, amendment A4 and A5), through the real handlers on the in-memory ctx.
 * `shipGate.test.ts` covers who may ship and `mergeRun.test.ts` covers each
 * report on its own. These follow one milestone across several of them: a
 * failed merge that comes back through Building, a retry, and a merge made on
 * GitHub while a failed run waits on Peter.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { PortalAuthError } from './identity';
import { DEPLOY_GITHUB_TOKEN_ENV, DEPLOY_REPORT_SECRET_ENV } from './deploy';
import { memoryCtx } from './memoryCtx.testkit';
import { seedMilestone, seedOrg, seedProject, seedTask } from './seedRows.testkit';
import {
  MERGE_ASK_AUTHOR,
  MERGE_FIX_TASK,
  MERGE_NOTE_AUTHOR,
  SHIP_MERGED_LOCKED,
  SHIP_NOT_READY,
  SHIP_NO_RETRY,
  SHIP_ONLY_PETER,
  SHIP_RUNNING,
} from './shipMerge';
import { expire, failDispatch, report, retryShip } from '../merges';
import { setStatus, ship } from '../milestones';
import { applyInbound } from '../sync/inbound';

const REPO = 'warehauscollective/warehaus';
const PR = `https://github.com/${REPO}/pull/231`;
const BRANCH = 'milestone/ship-gate';
const SHA = 'd'.repeat(40);
const LOG = `https://github.com/${REPO}/actions/runs/77`;
const MERGED_LINE = 'Pull request #231 merged · ddddddd · On main · Not deployed · Peter presses Deploy to main on the project page';
const GITHUB_LINE = 'Merged on GitHub · pull request #231 · milestone is Shipped';

type Row = Record<string, unknown>;
type Wrote = { ok: boolean; wrote: boolean };

const refusedWith = (message: string) => (error: unknown) => error instanceof PortalAuthError && error.message === message;

/** A milestone at Ready to Ship with an open pull request, one Done task and one runner that ran it. */
function seed() {
  const t = memoryCtx();
  const orgId = seedOrg(t, { companyName: 'Warehaus' });
  const projectId = seedProject(t, orgId, { name: 'Warehaus Portal', agentRepo: REPO });
  const milestoneId = seedMilestone(t, orgId, projectId, {
    name: 'Ship gate',
    status: 'Ready to Ship',
    branch: BRANCH,
    prUrl: PR,
  });
  seedTask(t, orgId, projectId, {
    name: 'Build it',
    stage: 'Building',
    source: 'portal-milestone',
    milestoneId,
    status: 'Done',
    isDone: true,
  });
  t.seed('agentRuns', {
    orgId,
    milestoneId,
    kind: 'task',
    runnerId: 'studio-mini',
    tool: 'claude_code',
    mode: 'headless',
    status: 'succeeded',
    startedAt: 1,
    endedAt: 2,
  });
  const row = () => t.row(milestoneId) as Row;
  const notes = () => t.rows('milestoneNotes') as Row[];
  const openMergeAsks = () => notes().filter((note) => note.addedBy === MERGE_ASK_AUTHOR && note.open === true);
  const mergedNotes = () => notes().filter((note) => note.addedBy === MERGE_NOTE_AUTHOR).map((note) => String(note.body));
  const feed = () => (t.rows('agentEvents') as Row[]).map((event) => String(event.summary));
  const tasks = () => (t.rows('tasks') as Row[]).filter((task) => task.milestoneId === milestoneId);
  const moves = () =>
    (t.rows('activity') as Row[]).filter((entry) => entry.type === 'milestone.status').length;
  const named = (name: string) => t.scheduled.filter((call) => call.name === name);
  const attempts = () => named('merges:dispatch').map((call) => (call.args as { attempt: number }).attempt);
  const pressShip = (as: 'peter' | 'staff' = 'peter') => t.call<{ attempt: number; wrote: boolean }>(ship, { milestoneId }, { as });
  const move = (status: string, as: 'peter' | 'staff' = 'staff') =>
    t.call<{ wrote: boolean }>(setStatus, { milestoneId, status }, { as });
  const send = (fields: Row) => t.call<Wrote>(report, { milestoneId, attempt: 1, prNumber: 231, ...fields });
  const githubMerged = () =>
    t.call<{ wrote: boolean }>(applyInbound, {
      source: 'github',
      deliveryId: 'merged-231',
      milestone: { kind: 'pull', branch: BRANCH, repo: REPO, prUrl: PR, prNumber: 231, sha: 'c'.repeat(40), merged: true },
      items: [],
    });
  const bounded = () => {
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
  };
  return { t, orgId, projectId, milestoneId, row, openMergeAsks, mergedNotes, feed, tasks, moves, named, attempts, pressShip, move, send, githubMerged, bounded };
}

describe('Shipped merges the pull request, end to end', () => {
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

  it('Ship, started, merged: Ready to Ship until the merge lands, then Shipped for good', async () => {
    const world = seed();
    await world.pressShip();
    await world.send({ event: 'started', url: LOG });
    // The milestone is not Shipped until the workflow says the code is on main.
    assert.equal(world.row().status, 'Ready to Ship');
    assert.equal(world.row().mergeRunStatus, 'running');
    assert.equal(world.row().mergedAt, undefined);
    assert.equal(world.moves(), 0);
    await assert.rejects(world.move('Building'), refusedWith(SHIP_RUNNING));

    await world.send({ event: 'merged', sha: SHA, url: LOG });
    assert.equal(world.row().status, 'Shipped');
    assert.equal(world.row().mergeCommit, SHA);
    assert.equal(world.moves(), 1);
    assert.deepEqual(world.mergedNotes(), [MERGED_LINE]);
    // The runner that ran it is told to remove its copies of the branch.
    assert.deepEqual(
      (world.t.rows('branchCleanups') as Row[]).map((entry) => [entry.runnerId, entry.branch, entry.repo]),
      [['studio-mini', BRANCH, REPO]],
    );
    // Merged cannot be undone from the Portal, and there is nothing left to retry.
    for (const status of ['Ready to Ship', 'Building', 'Parked']) {
      await assert.rejects(world.move(status, 'peter'), refusedWith(SHIP_MERGED_LOCKED));
    }
    await assert.rejects(world.pressShip(), refusedWith(SHIP_NOT_READY));
    await assert.rejects(world.t.call(retryShip, { milestoneId: world.milestoneId }, { as: 'peter' }), refusedWith(SHIP_NO_RETRY));
    // Nothing in the whole trip started a deploy.
    assert.deepEqual(world.t.scheduled.filter((call) => call.name.startsWith('deploys:') && call.name !== 'deploys:refreshMain'), []);
    world.bounded();
  });

  it('a conflict comes back through Building: the task, Ready to Ship again, and the second Ship merges', async () => {
    const world = seed();
    await world.pressShip();
    await world.send({ event: 'started', url: LOG });
    await world.send({ event: 'failed', kind: 'conflict', url: LOG });
    assert.equal(world.row().status, 'Building');
    assert.equal(world.row().mergedAt, undefined);
    assert.equal(world.openMergeAsks().length, 0);
    assert.deepEqual(world.t.rows('branchCleanups'), []);
    const fix = world.tasks().find((task) => task.name === MERGE_FIX_TASK);
    assert.ok(fix, 'the task that brings the branch up to date');

    // The failed run locks nothing: the milestone is the runner's again. Ship is not offered from Building.
    await assert.rejects(world.pressShip(), refusedWith(SHIP_NOT_READY));
    await assert.rejects(world.move('Shipped'), refusedWith(SHIP_ONLY_PETER));
    assert.deepEqual(world.attempts(), [1]);

    // Back at Ready to Ship with the task still open, Ship is refused and starts nothing.
    await world.move('Ready to Ship');
    await assert.rejects(world.pressShip(), (error: unknown) => error instanceof PortalAuthError);
    assert.deepEqual(world.attempts(), [1]);
    assert.equal(world.row().mergeRunStatus, 'failed');

    // The runner brings the branch up to date and finishes the task. Peter ships again.
    await world.t.db.patch(String(fix._id), { status: 'Done', isDone: true });
    const second = await world.pressShip();
    assert.equal(second.attempt, 2);
    assert.equal(world.row().status, 'Ready to Ship');
    assert.equal(world.row().mergeRunStatus, 'dispatching');
    assert.equal(world.row().mergeRunFailureKind, undefined);
    assert.deepEqual(world.attempts(), [1, 2]);

    // What is left of the first attempt changes nothing: its late failure and its timeout.
    assert.deepEqual(await world.send({ event: 'failed', kind: 'checks' }), { ok: true, wrote: false });
    assert.deepEqual(await world.t.call(expire, { milestoneId: world.milestoneId, attempt: 1 }), { wrote: false });
    assert.equal(world.row().mergeRunStatus, 'dispatching');

    await world.send({ event: 'merged', attempt: 2, sha: SHA, url: LOG });
    assert.equal(world.row().status, 'Shipped');
    assert.equal(world.row().mergeRunStatus, undefined);
    assert.deepEqual(world.mergedNotes(), [MERGED_LINE]);
    assert.equal(world.t.rows('branchCleanups').length, 1);
    // One task was added for the one failure, and it stays Done.
    assert.equal(world.tasks().filter((task) => task.name === MERGE_FIX_TASK).length, 1);
    // The timeout of the attempt that merged writes nothing.
    assert.deepEqual(await world.t.call(expire, { milestoneId: world.milestoneId, attempt: 2 }), { wrote: false });
    world.bounded();
  });

  it('a second conflict adds a second task', async () => {
    const world = seed();
    await world.pressShip();
    await world.send({ event: 'failed', kind: 'conflict' });
    for (const task of world.tasks()) await world.t.db.patch(String(task._id), { status: 'Done', isDone: true });
    await world.move('Ready to Ship');
    await world.pressShip();
    await world.send({ event: 'failed', attempt: 2, kind: 'checks', reason: 'Lint failed on the branch merged with main.' });
    assert.equal(world.row().status, 'Building');
    const fixes = world.tasks().filter((task) => task.name === MERGE_FIX_TASK);
    assert.equal(fixes.length, 2);
    assert.deepEqual(fixes.map((task) => task.isDone), [true, false]);
    world.bounded();
  });

  it('did not start, Retry, no report, Retry, merged: one open Ask at a time, closed by the merge', async () => {
    const world = seed();
    await world.pressShip();
    await world.t.call(failDispatch, { milestoneId: world.milestoneId, attempt: 1 });
    assert.equal(world.row().status, 'Ready to Ship');
    assert.equal(world.openMergeAsks().length, 1);
    // A failed run that is not the branch's fault locks nothing either.
    await world.move('Building');
    await world.move('Ready to Ship');
    assert.equal(world.openMergeAsks().length, 1);

    await world.t.call(retryShip, { milestoneId: world.milestoneId }, { as: 'peter' });
    assert.equal(world.openMergeAsks().length, 0);
    await world.send({ event: 'started', attempt: 2, url: LOG });
    await world.t.call(expire, { milestoneId: world.milestoneId, attempt: 2 });
    assert.equal(world.row().mergeRunFailureKind, 'no_report');
    assert.equal(world.openMergeAsks().length, 1);

    await world.t.call(retryShip, { milestoneId: world.milestoneId }, { as: 'peter' });
    assert.deepEqual(world.attempts(), [1, 2, 3]);
    await world.send({ event: 'merged', attempt: 3, sha: SHA, url: LOG });
    assert.equal(world.row().status, 'Shipped');
    assert.equal(world.openMergeAsks().length, 0);
    assert.deepEqual(world.mergedNotes(), [MERGED_LINE]);
    assert.deepEqual(world.tasks().map((task) => task.name), ['Build it']);
    world.bounded();
  });

  it('merged on GitHub while a failed run waits on Peter: Shipped, the run cleared and its Ask closed', async () => {
    const world = seed();
    await world.pressShip();
    await world.t.call(failDispatch, { milestoneId: world.milestoneId, attempt: 1 });
    assert.equal(world.openMergeAsks().length, 1);

    await world.githubMerged();
    assert.equal(world.row().status, 'Shipped');
    assert.equal(typeof world.row().mergedAt, 'number');
    assert.equal(world.row().mergeRunStatus, undefined);
    // The run was not active, so this merge was not the Portal's.
    assert.deepEqual(world.feed().filter((line) => line.includes('erged')), [GITHUB_LINE]);
    assert.deepEqual(world.mergedNotes(), []);
    // Nothing is left for Peter to retry.
    assert.equal(world.openMergeAsks().length, 0);
    await assert.rejects(world.t.call(retryShip, { milestoneId: world.milestoneId }, { as: 'peter' }), refusedWith(SHIP_NO_RETRY));
    await assert.rejects(world.move('Building', 'peter'), refusedWith(SHIP_MERGED_LOCKED));
    world.bounded();
  });

  it('merged on GitHub with a task still open, while a failed run waits on Peter: stored, the run cleared and its Ask closed', async () => {
    const world = seed();
    await world.pressShip();
    await world.t.call(failDispatch, { milestoneId: world.milestoneId, attempt: 1 });
    assert.equal(world.openMergeAsks().length, 1);
    seedTask(world.t, world.orgId, world.projectId, {
      name: 'One more thing',
      stage: 'Building',
      source: 'portal-milestone',
      milestoneId: world.milestoneId,
      status: 'To Do',
    });

    // The open task keeps it from shipping, but the pull request is merged: there is nothing to retry.
    await world.githubMerged();
    assert.equal(world.row().status, 'Ready to Ship');
    assert.equal(typeof world.row().mergedAt, 'number');
    assert.equal(world.row().mergeRunStatus, undefined);
    assert.equal(world.row().mergeRunFailureKind, undefined);
    assert.equal(world.openMergeAsks().length, 0);
    await assert.rejects(world.t.call(retryShip, { milestoneId: world.milestoneId }, { as: 'peter' }), refusedWith(SHIP_NO_RETRY));
    world.bounded();
  });

  it('merged on GitHub with a task still open, while the merge runs: the status is no longer locked and the timeout opens no Ask', async () => {
    const world = seed();
    await world.pressShip();
    await world.send({ event: 'started', url: LOG });
    seedTask(world.t, world.orgId, world.projectId, {
      name: 'One more thing',
      stage: 'Building',
      source: 'portal-milestone',
      milestoneId: world.milestoneId,
      status: 'To Do',
    });

    await world.githubMerged();
    assert.equal(world.row().status, 'Ready to Ship');
    assert.equal(world.row().mergeRunStatus, undefined);
    assert.deepEqual(await world.t.call(expire, { milestoneId: world.milestoneId, attempt: 1 }), { wrote: false });
    assert.equal(world.openMergeAsks().length, 0);
    // The workflow's report still adds the merge commit.
    await world.send({ event: 'merged', sha: SHA, url: LOG });
    assert.equal(world.row().mergeCommit, SHA);
    assert.equal((await world.move('Building')).wrote, true);
    world.bounded();
  });

  it('merged on GitHub after a conflict sent it to Building: stored, and Shipped once the task is Done', async () => {
    const world = seed();
    await world.pressShip();
    await world.send({ event: 'failed', kind: 'conflict' });
    assert.equal(world.row().status, 'Building');

    // The fix task is still open, so the merge is stored and the milestone does not ship yet.
    await world.githubMerged();
    assert.equal(world.row().status, 'Building');
    assert.equal(typeof world.row().mergedAt, 'number');

    // With the merge on record it is no longer an open pull request: any staff member can close it.
    for (const task of world.tasks()) await world.t.db.patch(String(task._id), { status: 'Done', isDone: true });
    await world.move('Shipped');
    assert.equal(world.row().status, 'Shipped');
    assert.equal(world.row().mergeRunStatus, undefined);
    await assert.rejects(world.move('Building', 'peter'), refusedWith(SHIP_MERGED_LOCKED));
    world.bounded();
  });
});
