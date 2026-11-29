/**
 * Run troubleshooting for bots (decisions 0013 and 0014): the staff API's
 * rerun and stop-run writes use the same rules as the Portal's buttons, and
 * `get_milestone_status` says why a task stopped and what is running it.
 * Through the real handlers, against the in-memory ctx.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { STOP_RUN_PROTOCOL } from '@warehaus/runner-protocol';
import { RERUN_DONE_TASK, claimNext, completeTask } from '../agent';
import { getMilestoneStatus, rerunTask, stopRun } from '../portalApi';
import { RERUN_NOT_NEEDS_INPUT, STOP_NO_RUN, STOP_RUNNER_TOO_OLD } from './agentRun';
import { memoryCtx, type MemoryCtx } from './memoryCtx.testkit';
import { seedMilestone, seedOrg, seedProject, seedTask } from './seedRows.testkit';

const RUNNER = 'peter-mbp';
const REPO = 'warehauscollective/warehaus';
const SOURCE_TASK = 'portal-milestone';

type ApiResult = { status: number; body: Record<string, unknown> };
type Row = Record<string, unknown> & { _id: string };
type StatusTask = {
  id: string;
  status: string;
  cause: string | null;
  reason: string | null;
  currentRun: { id: string; runnerId: string; startedAt: number; aliveAt: number | null; canStop: boolean } | null;
};

const rowOf = (t: MemoryCtx, id: string) => t.row(id) as Row;
const claim = (t: MemoryCtx) =>
  t.call<{ runId: string }>(claimNext, { runnerId: RUNNER, repos: [REPO], signsOfLife: true });
const block = (t: MemoryCtx, runId: string, cause: string, reason: string) =>
  t.call(completeTask, { runnerId: RUNNER, runId, status: 'blocked', cause, reason });

/** A Building milestone with two portal tasks, a registered runner and a staff API token. */
function world(protocolVersion = STOP_RUN_PROTOCOL) {
  const t = memoryCtx();
  const orgId = seedOrg(t, { slug: 'warehaus', companyName: 'Warehaus' });
  const projectId = seedProject(t, orgId, { name: 'Warehaus Portal', agentRepo: REPO });
  const milestoneId = seedMilestone(t, orgId, projectId, {
    name: 'Run troubleshooting',
    status: 'Building',
    branch: 'milestone/run-troubleshooting',
  });
  const taskIds = ['Convex: Blocked cause', 'Board: cause on the card'].map((name, index) =>
    seedTask(t, orgId, projectId, {
      milestoneId,
      name,
      source: SOURCE_TASK,
      notionPageId: `${SOURCE_TASK}:${index}`,
      origin: 'manual',
      milestoneOrder: index,
    }),
  );
  t.seed('agentRunners', { runnerId: RUNNER, windowStart: 0, count: 0, tokenHash: 'hash', registeredAt: 1, protocolVersion });
  const tokenId = t.seed('apiTokens', {
    name: 'claude',
    tokenHash: 'hash-claude',
    tokenPrefix: 'wh_',
    scope: 'read-write',
    createdAt: 0,
    rateLimit: 100,
    rateWindowMs: 60_000,
    windowStartedAt: 0,
    windowCount: 0,
  });
  let keys = 0;
  const ids = () => ({ tokenId, key: `key-${(keys += 1)}`, requestHash: `hash-${keys}`, tokenName: 'claude' });
  return {
    t,
    taskIds,
    rerun: (body: Record<string, unknown>) => t.call<ApiResult>(rerunTask, { ...ids(), ...body }),
    stop: (body: Record<string, unknown>) => t.call<ApiResult>(stopRun, { ...ids(), ...body }),
    status: async () => {
      const result = await t.call<ApiResult>(getMilestoneStatus, { milestoneId });
      assert.equal(result.status, 200);
      return result.body.tasks as StatusTask[];
    },
  };
}

const snapshot = (t: MemoryCtx) => JSON.stringify([t.rows('tasks'), t.rows('agentRuns'), t.rows('milestoneNotes')]);

describe('staff API: get_milestone_status says why a task stopped', () => {
  it('gives a Blocked task its cause and reason, and nothing on a task that is not Blocked', async () => {
    const w = world();
    const run = await claim(w.t);
    await block(w.t, run.runId, 'needs_input', 'Which Figma frame is the card?');
    const [first, second] = await w.status();
    assert.deepEqual([first!.status, first!.cause, first!.reason], ['Blocked', 'needs_input', 'Which Figma frame is the card?']);
    assert.equal(first!.currentRun, null);
    assert.deepEqual([second!.cause, second!.reason, second!.currentRun], [null, null, null]);
  });

  it('names the run going on a task and whether stop_run will work', async () => {
    const current = world();
    const run = await claim(current.t);
    const [first, second] = await current.status();
    assert.equal(first!.currentRun?.id, run.runId);
    assert.equal(first!.currentRun?.runnerId, RUNNER);
    assert.equal(first!.currentRun?.canStop, true);
    assert.equal(second!.currentRun, null);

    const older = world(STOP_RUN_PROTOCOL - 1);
    await claim(older.t);
    assert.equal((await older.status())[0]!.currentRun?.canStop, false);
  });
});

describe('staff API: rerun_task', () => {
  it('puts any Blocked task back in To Do and closes its Ask', async () => {
    const w = world();
    const run = await claim(w.t);
    await block(w.t, run.runId, 'failed', 'The tests failed');
    const result = await w.rerun({ taskId: w.taskIds[0] });
    assert.deepEqual(result, { status: 200, body: { id: w.taskIds[0], status: 'To Do', answered: false } });
    const task = rowOf(w.t, w.taskIds[0]!);
    assert.deepEqual([task.status, task.claimedBy, task.blockedCause], ['To Do', undefined, undefined]);
    assert.equal(w.t.rows('milestoneNotes').filter((note) => note.open === true).length, 0);
    assert.ok(w.t.rows('agentEvents').some((event) => event.summary === 'Task 01 queued to rerun · claude'));
  });

  it('takes an answer only for Needs input, and keeps it with the question under the token name', async () => {
    const w = world();
    const run = await claim(w.t);
    await block(w.t, run.runId, 'needs_input', 'Which Figma frame is the card?');
    const result = await w.rerun({ taskId: w.taskIds[0], answer: 'Use 1106:8680.' });
    assert.equal(result.status, 200);
    assert.equal(result.body.answered, true);
    const stored = rowOf(w.t, w.taskIds[0]!).rerunAnswer as { question: string; answer: string; by: string };
    assert.deepEqual([stored.question, stored.answer, stored.by], ['Which Figma frame is the card?', 'Use 1106:8680.', 'claude']);

    const failed = world();
    const second = await claim(failed.t);
    await block(failed.t, second.runId, 'failed', 'The tests failed');
    const before = snapshot(failed.t);
    const refused = await failed.rerun({ taskId: failed.taskIds[0], answer: 'Try again' });
    assert.deepEqual(refused, { status: 400, body: { error: RERUN_NOT_NEEDS_INPUT } });
    assert.equal(snapshot(failed.t), before);
  });

  it('refuses a Done task and a task that is not Blocked, and writes nothing', async () => {
    const w = world();
    await w.t.db.patch(w.taskIds[1]!, { status: 'Done', isDone: true });
    const before = snapshot(w.t);
    assert.deepEqual(await w.rerun({ taskId: w.taskIds[1] }), { status: 400, body: { error: RERUN_DONE_TASK } });
    assert.equal((await w.rerun({ taskId: w.taskIds[0] })).status, 400);
    assert.equal(snapshot(w.t), before);
  });

  it('replays the first result for the same idempotency key', async () => {
    const w = world();
    const run = await claim(w.t);
    await block(w.t, run.runId, 'failed', 'The tests failed');
    const tokenId = (w.t.rows('apiTokens')[0] as Row)._id;
    const args = { tokenId, key: 'same', requestHash: 'same-hash', tokenName: 'claude', taskId: w.taskIds[0] };
    const first = await w.t.call<ApiResult>(rerunTask, args);
    const again = await w.t.call<ApiResult>(rerunTask, args);
    assert.equal(first.status, 200);
    assert.deepEqual(again, first);
  });
});

describe('staff API: stop_run', () => {
  it('stops the run going on a task and leaves it Blocked as Failed under the token name', async () => {
    const w = world();
    const run = await claim(w.t);
    const result = await w.stop({ taskId: w.taskIds[0] });
    assert.deepEqual(result, { status: 200, body: { id: w.taskIds[0], stopped: true } });
    assert.equal(rowOf(w.t, run.runId).status, 'cancelled');
    const task = rowOf(w.t, w.taskIds[0]!);
    assert.deepEqual([task.status, task.blockedCause, task.blockedReason], ['Blocked', 'failed', 'Stopped by claude']);
    const [first] = await w.status();
    assert.deepEqual([first!.cause, first!.reason, first!.currentRun], ['failed', 'Stopped by claude', null]);

    // A second press: already stopped, nothing written.
    const before = snapshot(w.t);
    assert.deepEqual(await w.stop({ taskId: w.taskIds[0] }), { status: 200, body: { id: w.taskIds[0], stopped: false } });
    assert.equal(snapshot(w.t), before);
  });

  it('is refused when no run is going and on a runner that does not honour stop', async () => {
    const idle = world();
    assert.deepEqual(await idle.stop({ taskId: idle.taskIds[0] }), { status: 409, body: { error: STOP_NO_RUN } });

    const older = world(STOP_RUN_PROTOCOL - 1);
    await claim(older.t);
    const before = snapshot(older.t);
    assert.deepEqual(await older.stop({ taskId: older.taskIds[0] }), { status: 409, body: { error: STOP_RUNNER_TOO_OLD } });
    assert.equal(snapshot(older.t), before);
  });
});
