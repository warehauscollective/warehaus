/**
 * Branch cleanup after a merge, the Convex side: a merged milestone that is
 * Shipped queues one row per runner that ran it, the runner reads its rows on
 * a claim or a ping, and its report removes the row and writes the feed line.
 * Through the real handlers, against the in-memory ctx.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cleanupRequests, runnerClient } from '@warehaus/runner-protocol';
import { branchCleanup, touchRunner } from '../agent';
import { agentHttp } from '../agentHttp';
import { report } from '../merges';
import { markComplete } from '../milestones';
import { applyInbound } from '../sync/inbound';
import {
  BRANCH_CLEANED_LINE,
  BRANCH_CLEANUP_LIST,
  BRANCH_CLEANUP_STATUS_INVALID,
  BRANCH_KEPT_REASON_REQUIRED,
  branchKeptLine,
} from './branchCleanupStore';
import { memoryCtx, type MemoryCtx, type RunCall } from './memoryCtx.testkit';
import { seedMilestone, seedOrg, seedProject, seedTask } from './seedRows.testkit';
import { sha256Hex } from './tokenCrypto';

const RUNNER = 'peter-mbp';
const OTHER = 'studio-mini';
const REPO = 'warehauscollective/warehaus';
const BRANCH = 'milestone/shipped-status-trigger';
const PR = `https://github.com/${REPO}/pull/231`;
const SHA = 'd'.repeat(40);
const SECRET = 'runner-secret-for-tests';

type Row = Record<string, unknown>;
type Touch = { ok: boolean; cleanup?: Array<{ milestoneId: string; repo: string; branch: string; mergedAt: number }> };
type Word = { ok: boolean; wrote?: boolean; status?: number; error?: string };

async function world(milestone: Row = {}, runners: string[] = [RUNNER], project: Row = {}) {
  const t = memoryCtx();
  const orgId = seedOrg(t, { companyName: 'Warehaus' });
  const projectId = seedProject(t, orgId, { name: 'Warehaus Portal', agentRepo: REPO, ...project });
  const milestoneId = seedMilestone(t, orgId, projectId, {
    name: 'Shipped status trigger',
    status: 'Ready to Ship',
    branch: BRANCH,
    prUrl: PR,
    mergeRunStatus: 'running',
    mergeRunAttempt: 1,
    mergeRunStartedAt: 1,
    ...milestone,
  });
  const taskId = seedTask(t, orgId, projectId, {
    name: 'Build it',
    stage: 'Building',
    source: 'portal-milestone',
    milestoneId,
    status: 'Done',
    isDone: true,
  });
  for (const [index, runnerId] of runners.entries()) {
    // Two runs each: a runner is queued once however many runs it had.
    for (const startedAt of [10 + index, 20 + index]) {
      t.seed('agentRuns', { orgId, milestoneId, taskId, kind: 'task', runnerId, tool: 'claude_code', mode: 'headless', status: 'succeeded', startedAt });
    }
  }
  for (const runnerId of [RUNNER, OTHER]) {
    t.seed('agentRunners', { runnerId, windowStart: 0, count: 0, tokenHash: await sha256Hex(SECRET), registeredAt: 1 });
  }
  const touch = async (runnerId = RUNNER) => t.call<Touch>(touchRunner, { runnerId, tokenHash: await sha256Hex(SECRET), protocolVersion: 5 });
  const merged = () => t.call<{ ok: boolean; wrote: boolean }>(report, { milestoneId, attempt: 1, prNumber: 231, event: 'merged', sha: SHA });
  const say = (fields: Row, runnerId = RUNNER) => t.call<Word>(branchCleanup, { runnerId, milestoneId, ...fields });
  const queued = () => t.rows('branchCleanups') as Row[];
  const feed = () => (t.rows('agentEvents') as Row[]).map((event) => String(event.summary));
  return { t, orgId, projectId, milestoneId, touch, merged, say, queued, feed };
}

function assertBounded(t: MemoryCtx) {
  assert.deepEqual(t.reads.unbounded(), []);
  assert.deepEqual(t.reads.unindexed(), []);
}

describe('Branch cleanup after a merge', () => {
  it('lists a merged, Shipped milestone branch to each runner that ran it', async () => {
    const w = await world({}, [RUNNER, OTHER]);
    assert.equal((await w.touch()).cleanup, undefined);
    await w.merged();
    const row = w.t.row(w.milestoneId) as Row;
    assert.equal(row.status, 'Shipped');
    assert.equal(typeof row.mergedAt, 'number');
    assert.equal(w.queued().length, 2);
    const expected = [{ milestoneId: w.milestoneId, repo: REPO, branch: BRANCH, mergedAt: row.mergedAt }];
    assert.deepEqual((await w.touch(RUNNER)).cleanup, expected);
    assert.deepEqual((await w.touch(OTHER)).cleanup, expected);
    // What the Portal lists is what the runner accepts.
    assert.deepEqual(cleanupRequests(await w.touch()), expected);
    assertBounded(w.t);
  });

  it('lists nothing to a runner that never ran the milestone', async () => {
    const w = await world({}, [OTHER]);
    await w.merged();
    assert.equal((await w.touch(RUNNER)).cleanup, undefined);
    assert.equal((await w.touch(OTHER)).cleanup?.length, 1);
  });

  it('never queues a milestone with no recorded merge', async () => {
    // Closed with Mark complete, no pull request: Shipped, and the branch is left alone.
    const w = await world({ prUrl: undefined, mergeRunStatus: undefined, mergeRunAttempt: undefined, mergeRunStartedAt: undefined });
    await w.t.call(markComplete, { milestoneId: w.milestoneId, expectedStatus: 'Ready to Ship' }, { as: 'staff' });
    const row = w.t.row(w.milestoneId) as Row;
    assert.equal(row.status, 'Shipped');
    assert.equal(row.mergedAt, undefined);
    assert.deepEqual(w.queued(), []);
    assert.equal((await w.touch()).cleanup, undefined);
    // A report for it is a no-op, not a way in.
    assert.deepEqual(await w.say({ status: 'cleaned', removed: true }), { ok: true, wrote: false });
    assert.equal(w.feed().includes(BRANCH_CLEANED_LINE), false);
  });

  it('queues nothing for a branch that is not milestone/<slug>, or a project with no repository', async () => {
    const odd = await world({ branch: 'main' });
    await odd.merged();
    assert.deepEqual(odd.queued(), []);
    const bare = await world({}, [RUNNER], { agentRepo: undefined });
    await bare.merged();
    assert.deepEqual(bare.queued(), []);
  });

  it('queues a merge that GitHub reports, and once only when the report follows', async () => {
    const w = await world({ mergeRunStatus: undefined, mergeRunAttempt: undefined, mergeRunStartedAt: undefined });
    await w.t.call(applyInbound, {
      source: 'github',
      deliveryId: 'merged-231',
      milestone: { kind: 'pull', branch: BRANCH, repo: REPO, prUrl: PR, prNumber: 231, sha: 'c'.repeat(40), merged: true },
      items: [],
    });
    assert.equal((w.t.row(w.milestoneId) as Row).status, 'Shipped');
    assert.equal(w.queued().length, 1);
    await w.merged();
    assert.equal(w.queued().length, 1);
  });

  it('cleaned removes the row and posts one feed line; a second cleanup is a no-op', async () => {
    const w = await world();
    await w.merged();
    assert.deepEqual(await w.say({ status: 'cleaned', removed: true }), { ok: true, wrote: true });
    assert.deepEqual(w.queued(), []);
    assert.equal(w.feed().filter((line) => line === BRANCH_CLEANED_LINE).length, 1);
    assert.equal(BRANCH_CLEANED_LINE, 'Branch cleaned up · code is on main');
    assert.equal((await w.touch()).cleanup, undefined);
    const before = JSON.stringify([w.t.rows('branchCleanups'), w.t.rows('agentEvents'), w.t.row(w.milestoneId)]);
    assert.deepEqual(await w.say({ status: 'cleaned', removed: true }), { ok: true, wrote: false });
    assert.equal(JSON.stringify([w.t.rows('branchCleanups'), w.t.rows('agentEvents'), w.t.row(w.milestoneId)]), before);
    assertBounded(w.t);
  });

  it('a runner with nothing left to remove clears its row without a feed line', async () => {
    const w = await world({}, [RUNNER, OTHER]);
    await w.merged();
    await w.say({ status: 'cleaned' }, OTHER);
    assert.equal(w.feed().includes(BRANCH_CLEANED_LINE), false);
    // The other runner's row is its own.
    assert.deepEqual(w.queued().map((row) => row.runnerId), [RUNNER]);
  });

  it('kept leaves the row, says why once, and says a new reason again', async () => {
    const w = await world();
    await w.merged();
    const dirty = 'The worktree has uncommitted changes';
    assert.deepEqual(await w.say({ status: 'kept', reason: dirty }), { ok: true, wrote: true });
    assert.deepEqual(await w.say({ status: 'kept', reason: dirty }), { ok: true, wrote: false });
    assert.equal(w.feed().filter((line) => line === branchKeptLine(RUNNER, dirty)).length, 1);
    assert.equal(w.queued().length, 1);
    assert.equal((await w.touch()).cleanup?.length, 1);
    await w.say({ status: 'kept', reason: 'The branch is still on origin' });
    assert.equal(w.feed().includes(branchKeptLine(RUNNER, 'The branch is still on origin')), true);
    // Then the worktree is cleaned up after all.
    await w.say({ status: 'cleaned', removed: true });
    assert.deepEqual(w.queued(), []);
  });

  it('masks a credential in a kept reason and refuses a bad report', async () => {
    const w = await world();
    await w.merged();
    await w.say({ status: 'kept', reason: 'fetch failed for https://x-access-token:ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com/o/r' });
    assert.equal(w.feed().some((line) => line.includes('ghp_abcdefghijklmnopqrstuvwxyz0123456789')), false);
    const noReason = await w.say({ status: 'kept' });
    assert.deepEqual([noReason.ok, noReason.status, noReason.error], [false, 400, BRANCH_KEPT_REASON_REQUIRED]);
    const odd = await w.say({ status: 'deleted' });
    assert.deepEqual([odd.ok, odd.status, odd.error], [false, 400, BRANCH_CLEANUP_STATUS_INVALID]);
    assert.equal(w.queued().length, 1);
  });

  it('keeps the list short', async () => {
    const w = await world();
    for (let index = 0; index < BRANCH_CLEANUP_LIST + 3; index += 1) {
      w.t.seed('branchCleanups', {
        orgId: w.orgId,
        milestoneId: w.milestoneId,
        runnerId: RUNNER,
        repo: REPO,
        branch: `milestone/old-${index}`,
        mergedAt: 1,
        createdAt: index,
      });
    }
    const listed = (await w.touch()).cleanup ?? [];
    assert.equal(listed.length, BRANCH_CLEANUP_LIST);
    assert.equal(listed[0]!.branch, 'milestone/old-0');
    assertBounded(w.t);
  });

  it('carries the list on a ping and a claim, and lands the report on its mutation', async () => {
    const t = memoryCtx();
    const item = { milestoneId: 'm1', repo: REPO, branch: BRANCH, mergedAt: 5 };
    const calls: RunCall[] = [];
    const respond = (call: RunCall) => {
      calls.push(call);
      if (call.name.endsWith('touchRunner')) return { ok: true, registered: true, cleanup: [item] };
      if (call.name.endsWith('claimNext')) return { ok: true, resumed: false, kind: 'none' };
      return { ok: true, wrote: true };
    };
    const client = runnerClient({
      url: 'https://portal.test/',
      token: SECRET,
      runnerId: RUNNER,
      fetch: ((url: string, init: RequestInit) => t.callHttp(agentHttp, new Request(url, init), { respond })) as typeof fetch,
    });
    assert.deepEqual(cleanupRequests(await client.ping()), [item]);
    assert.deepEqual(cleanupRequests(await client.claim({ mode: 'headless', repos: [REPO] })), [item]);
    await client.branchCleanup({ milestoneId: 'm1', status: 'cleaned', removed: true });
    await client.branchCleanup({ milestoneId: 'm1', status: 'kept', reason: 'The worktree has uncommitted changes' });
    const landed = calls.filter((call) => call.name.endsWith('branchCleanup')).map((call) => call.args);
    assert.deepEqual(landed, [
      { runnerId: RUNNER, milestoneId: 'm1', status: 'cleaned', removed: true },
      { runnerId: RUNNER, milestoneId: 'm1', status: 'kept', reason: 'The worktree has uncommitted changes' },
    ]);
  });
});
