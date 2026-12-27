/**
 * Milestone reconciler (ADR-0013) through real task changes on the in-memory
 * ctx: whoever finishes the last task, a Building milestone reaches Ready to
 * Ship through the Status change gate, and nothing else moves.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { v } from 'convex/values';
import { internalMutation } from '../_generated/server';
import type { Doc } from '../_generated/dataModel';
import { memoryCtx } from './memoryCtx.testkit';
import { seedContact, seedMilestoneWorld } from './seedRows.testkit';
import { applyPulledTaskChange, applyTaskChangeBatch, applyTaskChanges, type TaskChange, type TaskChangeOptions } from './taskChange';
import { BACK_TO_BUILDING_NONE_OPEN, BACK_TO_BUILDING_NOT_READY, TOO_MANY_TASKS_NOTE, backToBuilding, readyLine } from './milestoneReconciler';
import { MILESTONE_TASK_SET_CAP } from './milestoneTaskSet';

const AT = 1_800_000_000_000;
const DONE: TaskChange[] = [{ field: 'status', status: 'Done' }];

const change = internalMutation({
  args: { taskId: v.id('tasks'), changes: v.any(), options: v.any() },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (!task) throw new Error('Task not found');
    return applyTaskChanges(ctx, task, args.changes as TaskChange[], args.options as TaskChangeOptions);
  },
});

const changeBatch = internalMutation({
  args: { taskIds: v.array(v.id('tasks')), options: v.any() },
  handler: async (ctx, args) => {
    const items = [];
    for (const taskId of args.taskIds) {
      const task = await ctx.db.get(taskId);
      if (!task) throw new Error('Task not found');
      items.push({ task, changes: DONE });
    }
    return applyTaskChangeBatch(ctx, items, args.options as TaskChangeOptions);
  },
});

const pull = internalMutation({
  args: { taskId: v.id('tasks'), patch: v.any() },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (!task) throw new Error('Task not found');
    await applyPulledTaskChange(ctx, task, args.patch as Partial<Doc<'tasks'>>, AT);
  },
});

const back = internalMutation({
  args: { milestoneId: v.id('milestones') },
  handler: async (ctx, args) => {
    const milestone = await ctx.db.get(args.milestoneId);
    if (!milestone) throw new Error('Milestone not found');
    return backToBuilding(ctx, milestone, { actorName: 'Staff', at: AT });
  },
});

function world(fields: Record<string, unknown> = {}) {
  const t = memoryCtx();
  const w = seedMilestoneWorld(t, fields);
  let n = 0;
  const task = (fields: Record<string, unknown> = {}) => {
    n += 1;
    return w.task({ notionPageId: `portal-milestone:m:${n}`, source: 'portal-milestone', status: 'In Progress', ...fields });
  };
  const run = (taskId: string, options: Partial<TaskChangeOptions> = {}, changes: TaskChange[] = DONE) =>
    t.call(change, { taskId, changes, options: { actor: 'staff', cause: 'person', actorId: 'retry', at: AT, ...options } });
  const milestone = () => t.row(w.milestoneId) as Doc<'milestones'>;
  const readyLines = () =>
    (t.rows('agentEvents') as Doc<'agentEvents'>[]).filter((row) => row.summary.startsWith('All tasks done')).map((row) => row.summary);
  return { t, ...w, task, run, milestone, readyLines };
}

describe('milestone reconciler', () => {
  it('a person finishing the last task moves Building to Ready to Ship, credited by name', async () => {
    const w = world();
    w.task({ status: 'Done', isDone: true });
    const last = w.task();
    const peter = seedContact(w.t, w.orgId, { name: 'Peter', role: 'Warehaus Staff' });
    await w.run(last, { actorId: peter });
    assert.equal(w.milestone().status, 'Ready to Ship');
    assert.deepEqual(w.readyLines(), [readyLine('Peter')]);
  });

  it('leaves Building while a task is still open', async () => {
    const w = world();
    const a = w.task();
    w.task();
    await w.run(a);
    assert.equal(w.milestone().status, 'Building');
    assert.deepEqual(w.readyLines(), []);
  });

  it('Parked tasks do not hold the milestone', async () => {
    const w = world();
    w.task({ stage: 'Parked' });
    const last = w.task();
    await w.run(last, { actor: 'runner', cause: 'runner', actorId: 'runner:studio-mini' });
    assert.equal(w.milestone().status, 'Ready to Ship');
    assert.deepEqual(w.readyLines(), [readyLine('Runner studio-mini')]);
  });

  it('a runner batch moves it once', async () => {
    const w = world();
    const a = w.task();
    const b = w.task();
    await w.t.call(changeBatch, { taskIds: [a, b], options: { actor: 'runner', cause: 'runner', actorId: 'runner:r1', at: AT } });
    assert.equal(w.milestone().status, 'Ready to Ship');
    assert.deepEqual(w.readyLines(), [readyLine('Runner r1')]);
  });

  it('a Notion pull that finishes the last task credits Notion', async () => {
    const w = world();
    const last = w.task({ notionPageId: 'page-n1', source: undefined, lastEditedTime: '2026-12-27T10:00:00.000Z' });
    await w.t.call(pull, { taskId: last, patch: { status: 'Done', isDone: true } });
    assert.equal(w.milestone().status, 'Ready to Ship');
    assert.deepEqual(w.readyLines(), [readyLine('Notion')]);
  });

  it('a subtask finishing reconciles the milestone its parent task is linked to', async () => {
    const w = world();
    const parent = w.task({ status: 'Done', isDone: true });
    const sub = w.t.seed('tasks', {
      orgId: w.orgId,
      projectId: w.projectId,
      notionPageId: 'portal-milestone:sub:1',
      source: 'portal-milestone',
      lastSyncedAt: 0,
      name: 'Subtask',
      status: 'In Progress',
      isDone: false,
      publishToWarehaus: false,
      parentTaskId: parent,
    });
    assert.equal(w.milestone().status, 'Building');
    await w.run(sub, { actor: 'api', actorId: 'grok-bot' });
    assert.equal(w.milestone().status, 'Ready to Ship');
    assert.deepEqual(w.readyLines(), [readyLine('grok-bot')]);
  });

  it('only moves forward: a Ready to Ship milestone that gains an open task stays', async () => {
    const w = world({ status: 'Ready to Ship' });
    const a = w.task({ status: 'Done', isDone: true });
    await w.run(a, {}, [{ field: 'status', status: 'To Do' }]);
    assert.equal(w.milestone().status, 'Ready to Ship');
  });

  it('moves nothing during an active merge run', async () => {
    const w = world({ mergeRunStatus: 'running' });
    const last = w.task();
    await w.run(last);
    assert.equal(w.milestone().status, 'Building');
    assert.deepEqual(w.readyLines(), []);
  });

  it('closeout moves nothing: Mark complete decides the status', async () => {
    const w = world();
    const last = w.task();
    await w.run(last, { actor: 'closeout', cause: 'closeout', actorId: 'peter' });
    assert.equal(w.milestone().status, 'Building');
  });

  it('over the cap it stays in Building and leaves the note once', async () => {
    const w = world();
    for (let i = 0; i < MILESTONE_TASK_SET_CAP; i += 1) w.task({ status: 'Done', isDone: true });
    const last = w.task();
    await w.run(last);
    await w.run(last, {}, [{ field: 'status', status: 'To Do' }]);
    assert.equal(w.milestone().status, 'Building');
    const notes = (w.t.rows('milestoneNotes') as unknown as { body: string }[]).filter((ask) => ask.body === TOO_MANY_TASKS_NOTE);
    assert.equal(notes.length, 1);
  });
});

describe('Back to Building', () => {
  it('moves a Ready to Ship milestone with an open task back to Building, with no Ask on Peter', async () => {
    const w = world({ status: 'Ready to Ship' });
    w.task({ status: 'Done', isDone: true });
    w.task();
    const moved = await w.t.call(back, { milestoneId: w.milestoneId });
    assert.equal((moved as { ok: boolean }).ok, true);
    assert.equal(w.milestone().status, 'Building');
    const asks = (w.t.rows('milestoneNotes') as unknown as { open?: boolean }[]).filter((ask) => ask.open === true);
    assert.equal(asks.length, 0);
  });

  it('refuses when every task is done', async () => {
    const w = world({ status: 'Ready to Ship' });
    w.task({ status: 'Done', isDone: true });
    const moved = await w.t.call(back, { milestoneId: w.milestoneId });
    assert.deepEqual(moved, { ok: false, reason: BACK_TO_BUILDING_NONE_OPEN });
    assert.equal(w.milestone().status, 'Ready to Ship');
  });

  it('refuses a milestone that is not Ready to Ship', async () => {
    const w = world();
    w.task();
    const moved = await w.t.call(back, { milestoneId: w.milestoneId });
    assert.deepEqual(moved, { ok: false, reason: BACK_TO_BUILDING_NOT_READY });
    assert.equal(w.milestone().status, 'Building');
  });
});
