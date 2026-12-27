/**
 * Task change (ADR-0003) through a real mutation on the in-memory ctx: each
 * change against a Notion task, a portal-owned task and an archived task,
 * with write-back on and off.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { v } from 'convex/values';
import { internalMutation } from '../_generated/server';
import type { Doc, Id } from '../_generated/dataModel';
import { memoryCtx, type MemoryCtx } from './memoryCtx.testkit';
import { seedContact, seedMilestoneWorld, seedOrg, seedProject, seedTask } from './seedRows.testkit';
import {
  CHOOSE_ASSIGNEE,
  EARLIER_WRITE_FAILED,
  PORTAL_TASK_DETAIL,
  PORTAL_TASK_STATUS,
  RESTORE_FIRST,
  TASK_CHANGED_IN_NOTION,
  USE_CALENDAR_DAY,
  applyPulledTaskChange,
  applyTaskChangeBatch,
  applyTaskChanges,
  taskChangeEffects,
  type TaskChange,
  type TaskChangeBatchResult,
  type TaskChangeOptions,
  type TaskChangeResult,
} from './taskChange';

const TIME = '2026-11-20T10:00:00.000Z';
const AT = 1_800_000_000_000;
const PR = 'https://github.com/warehauscollective/warehaus/pull/170';

/** Test-only mutation: the task change runs inside one real mutation, so a throw rolls back. */
const change = internalMutation({
  args: { taskId: v.id('tasks'), changes: v.any(), options: v.any() },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (!task) throw new Error('Task not found');
    return applyTaskChanges(ctx, task, args.changes as TaskChange[], args.options as TaskChangeOptions);
  },
});

/** Test-only mutation: a Notion pull's merged patch on an existing task. */
const pull = internalMutation({
  args: { taskId: v.id('tasks'), patch: v.any() },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (!task) throw new Error('Task not found');
    await applyPulledTaskChange(ctx, task, args.patch as Partial<Doc<'tasks'>>, AT);
  },
});

/** Test-only mutation: one batch over several tasks. */
const changeBatch = internalMutation({
  args: { items: v.any(), options: v.any() },
  handler: async (ctx, args) => {
    const items = [];
    for (const item of args.items as { taskId: Id<'tasks'>; changes: TaskChange[] }[]) {
      const task = await ctx.db.get(item.taskId);
      if (!task) throw new Error('Task not found');
      items.push({ task, changes: item.changes });
    }
    return applyTaskChangeBatch(ctx, items, args.options as TaskChangeOptions);
  },
});

async function withWriteback(on: boolean, fn: () => Promise<void>) {
  const previous = process.env.NOTION_WRITEBACK_ENABLED;
  if (on) process.env.NOTION_WRITEBACK_ENABLED = 'true';
  else delete process.env.NOTION_WRITEBACK_ENABLED;
  try {
    await fn();
  } finally {
    if (previous === undefined) delete process.env.NOTION_WRITEBACK_ENABLED;
    else process.env.NOTION_WRITEBACK_ENABLED = previous;
  }
}

type State = 'notion' | 'portal' | 'archived';

function world(state: State = 'notion', fields: Record<string, unknown> = {}) {
  const t = memoryCtx();
  const orgId = seedOrg(t);
  const projectId = seedProject(t, orgId);
  const base =
    state === 'portal'
      ? { notionPageId: 'portal-milestone:m1:1', source: 'portal-milestone' }
      : { notionPageId: 'page-1', lastEditedTime: TIME };
  const taskId = seedTask(t, orgId, projectId, {
    status: 'In Progress',
    stage: 'Building',
    stageSynced: 'Building',
    priority: 'Low',
    ...base,
    ...(state === 'archived' ? { archivedAt: 1 } : {}),
    ...fields,
  });
  const run = (changes: TaskChange[], options: Partial<TaskChangeOptions> = {}) =>
    t.call<TaskChangeResult>(change, { taskId, changes, options: { actor: 'staff', cause: 'person', actorId: 'contacts:staff', at: AT, ...options } });
  return { t, orgId, taskId, run, task: () => t.row(taskId) as Doc<'tasks'>, outbox: () => t.rows('notionOutbox') };
}

/** Every table, to prove a refused change wrote nothing. */
const snapshot = (t: MemoryCtx) => JSON.stringify([t.rows('tasks'), t.rows('notionOutbox'), t.scheduled]);

/** One row per field: the change, what the row holds after, and the write kind and properties for Notion. */
const FIELD_CASES: Array<{
  name: string;
  change: TaskChange;
  row: Partial<Doc<'tasks'>>;
  stamp: string;
  kind: string;
  properties: Record<string, unknown>;
}> = [
  { name: 'status', change: { field: 'status', status: 'Done' }, row: { status: 'Done', isDone: true }, stamp: 'status', kind: 'task-status', properties: { Status: 'Done' } },
  { name: 'stage', change: { field: 'stage', stage: 'Ready to Ship' }, row: { stage: 'Ready to Ship' }, stamp: 'stage', kind: 'task-stage', properties: { Stage: 'Ready to Ship' } },
  { name: 'date', change: { field: 'date', date: '2026-12-24' }, row: { date: '2026-12-24' }, stamp: 'date', kind: 'task-date', properties: { Date: '2026-12-24' } },
  { name: 'estimate', change: { field: 'estimate', estimate: 'L' }, row: { estimate: 'L' }, stamp: 'estimate', kind: 'task-fields', properties: { Estimate: 'L' } },
  { name: 'priority', change: { field: 'priority', priority: 'High' }, row: { priority: 'High' }, stamp: 'priority', kind: 'task-fields', properties: { Priority: 'High' } },
  { name: 'source', change: { field: 'source', source: 'portal' }, row: { source: 'portal' }, stamp: 'source', kind: 'task-fields', properties: { Source: 'portal' } },
  { name: 'publish', change: { field: 'publishToWarehaus', publishToWarehaus: true }, row: { publishToWarehaus: true }, stamp: 'publishToWarehaus', kind: 'task-fields', properties: { 'Publish to Warehaus': true } },
  { name: 'next action', change: { field: 'nextAction', nextAction: ' Call the client ' }, row: { nextAction: 'Call the client' }, stamp: 'nextAction', kind: 'task-fields', properties: { 'Next Action': 'Call the client' } },
  { name: 'description', change: { field: 'description', description: 'New detail' }, row: { description: 'New detail', descriptionSource: 'property' }, stamp: 'description', kind: 'task-description', properties: { Description: 'New detail' } },
  { name: 'resources', change: { field: 'resources', resourceNotionIds: ['r1', 'r2', 'r1'] }, row: { resourceNotionIds: ['r1', 'r2'] }, stamp: 'resources', kind: 'task-resources', properties: { Resources: ['r1', 'r2'] } },
];

describe('task change: every field against a Notion task', () => {
  for (const c of FIELD_CASES) {
    it(`${c.name}: write-back on saves, stamps and queues one ${c.kind} row`, async () => {
      await withWriteback(true, async () => {
        const w = world();
        const result = await w.run([c.change]);
        assert.equal(result.ok, true, JSON.stringify(result));
        if (!result.ok) return;
        assert.deepEqual([result.wrote, result.notion, result.outboxIds.length], [true, 'queued', 1]);
        for (const [field, value] of Object.entries(c.row)) assert.deepEqual(w.task()[field as keyof Doc<'tasks'>], value, field);
        assert.deepEqual((w.task().fieldStamps as Record<string, unknown>)[c.stamp], { updatedAt: AT, updatedBy: 'contacts:staff' });
        const [row] = w.outbox();
        assert.equal(row.kind, c.kind);
        assert.equal(row.expectedLastEditedTime, TIME);
        assert.equal(row.actorId, 'contacts:staff');
        assert.deepEqual(JSON.parse(String(row.payload)).properties, c.properties);
        assert.deepEqual(w.t.scheduled.map((call) => call.name), ['sync/outboxWork:processOne']);
        assert.deepEqual(w.t.reads.unbounded(), []);
      });
    });

    it(`${c.name}: write-back off still saves and stamps, queues nothing, and says off`, async () => {
      await withWriteback(false, async () => {
        const w = world();
        const result = await w.run([c.change]);
        assert.deepEqual(result, { ok: true, wrote: true, notion: 'off', outboxIds: [] });
        for (const [field, value] of Object.entries(c.row)) assert.deepEqual(w.task()[field as keyof Doc<'tasks'>], value, field);
        assert.ok((w.task().fieldStamps as Record<string, unknown>)[c.stamp]);
        assert.equal(w.outbox().length, 0);
        assert.equal(w.task().stagePendingAt, undefined, 'no pending stage when nothing is queued');
      });
    });
  }
});

describe('task change: portal-owned and archived tasks', () => {
  for (const c of FIELD_CASES) {
    const refusal = c.name === 'description' ? PORTAL_TASK_DETAIL : null;
    it(`${c.name} on a portal-owned task ${refusal ? 'is refused' : 'saves in the portal only'}`, async () => {
      await withWriteback(true, async () => {
        const w = world('portal');
        const before = snapshot(w.t);
        const result = await w.run([c.change]);
        if (refusal) {
          assert.deepEqual(result, { ok: false, code: 'refused', error: refusal });
          assert.equal(snapshot(w.t), before);
          return;
        }
        assert.deepEqual(result, { ok: true, wrote: true, notion: 'portal', outboxIds: [] });
        for (const [field, value] of Object.entries(c.row)) assert.deepEqual(w.task()[field as keyof Doc<'tasks'>], value, field);
        assert.equal(w.outbox().length, 0);
      });
    });

    it(`${c.name} on an archived task is refused and writes nothing`, async () => {
      await withWriteback(true, async () => {
        const w = world('archived');
        const before = snapshot(w.t);
        assert.deepEqual(await w.run([c.change]), { ok: false, code: 'refused', error: RESTORE_FIRST });
        assert.equal(snapshot(w.t), before);
      });
    });
  }

  it('lets closeout set the status of an archived or portal-owned task', async () => {
    await withWriteback(true, async () => {
      const archived = world('archived');
      const done = await archived.run([{ field: 'status', status: 'Done' }], { actor: 'closeout', cause: 'closeout' });
      assert.equal(done.ok && done.notion, 'queued');
      const portal = world('portal');
      const parked = await portal.run([{ field: 'status', status: 'Done' }], { actor: 'closeout', cause: 'closeout' });
      assert.deepEqual(parked, { ok: true, wrote: true, notion: 'portal', outboxIds: [] });
    });
  });

  it('lets staff and the staff API set the status of a portal-owned task, and refuses Notion', async () => {
    await withWriteback(true, async () => {
      for (const actor of ['staff', 'api'] as const) {
        const w = world('portal');
        const result = await w.run([{ field: 'status', status: 'Done' }], { actor });
        assert.deepEqual(result, { ok: true, wrote: true, notion: 'portal', outboxIds: [] }, actor);
        assert.deepEqual([w.task().status, w.task().isDone], ['Done', true], actor);
      }
      const w = world('portal');
      const before = snapshot(w.t);
      const refused = await w.run([{ field: 'status', status: 'Done' }], { actor: 'webhook' });
      assert.deepEqual(refused, { ok: false, code: 'refused', error: PORTAL_TASK_STATUS });
      assert.equal(snapshot(w.t), before);
    });
  });
});

describe('task change: a hand status move releases the runner', () => {
  /** A Portal-only task the runner blocked, with its blocked Ask and one on another task. */
  function blockedWorld(fields: Record<string, unknown> = {}) {
    const t = memoryCtx();
    const w = seedMilestoneWorld(t);
    const held = {
      notionPageId: 'portal-milestone:m1:1',
      source: 'portal-milestone',
      status: 'Blocked',
      claimedBy: 'runner-1',
      claimedAt: 5,
      blockedReason: 'The push to origin failed',
      ...fields,
    };
    const taskId = w.task(held);
    const otherId = w.task({ ...held, notionPageId: 'portal-milestone:m1:2' });
    const ask = (id: string, reason = 'blocked') =>
      t.seed('milestoneNotes', { orgId: w.orgId, milestoneId: w.milestoneId, body: 'Blocked', addedBy: 'runner:runner-1', createdAt: 1, open: true, reason, taskId: id });
    const askId = ask(taskId);
    const otherAskId = ask(otherId);
    const run = (status: string, actor: TaskChangeOptions['actor'] = 'api', cause: TaskChangeOptions['cause'] = 'person') =>
      t.call<TaskChangeResult>(change, { taskId, changes: [{ field: 'status', status }], options: { actor, cause, actorId: 'token:claude', at: AT } });
    const open = (id: string) => (t.row(id) as Doc<'milestoneNotes'>).open === true;
    return { t, run, task: () => t.row(taskId) as Doc<'tasks'>, other: () => t.row(otherId) as Doc<'tasks'>, open, askId, otherAskId };
  }
  const held = (task: Doc<'tasks'>) => [task.claimedBy ?? null, task.claimedAt ?? null, task.blockedReason ?? null];

  it('out of Blocked clears the claim and reason and closes that task\'s blocked Ask only', async () => {
    for (const actor of ['staff', 'api'] as const) {
      const w = blockedWorld();
      assert.equal((await w.run('To Do', actor)).ok, true, actor);
      assert.deepEqual([w.task().status, ...held(w.task())], ['To Do', null, null, null], actor);
      assert.equal(w.open(w.askId), false, actor);
      assert.equal(w.open(w.otherAskId), true, actor);
      assert.deepEqual(held(w.other()), ['runner-1', 5, 'The push to origin failed'], actor);
    }
  });

  it('Done by hand clears the claim and closes the blocked Ask', async () => {
    for (const from of ['Blocked', 'In Progress']) {
      const w = blockedWorld({ status: from });
      assert.equal((await w.run('Done')).ok, true, from);
      assert.deepEqual([w.task().isDone, ...held(w.task())], [true, null, null, null], from);
      assert.equal(w.open(w.askId), false, from);
    }
  });

  it('a move that neither leaves Blocked nor finishes the task keeps the claim and the Ask', async () => {
    const live = blockedWorld({ status: 'In Progress', blockedReason: undefined });
    assert.equal((await live.run('To Do')).ok, true);
    assert.deepEqual(held(live.task()), ['runner-1', 5, null]);
    assert.equal(live.open(live.askId), true);

    const into = blockedWorld({ status: 'To Do' });
    assert.equal((await into.run('Blocked')).ok, true);
    assert.deepEqual(held(into.task()), ['runner-1', 5, 'The push to origin failed']);
    assert.equal(into.open(into.askId), true);
  });

  it('a run that ends hands the task back unless it leaves it Blocked', async () => {
    for (const cause of ['runner', 'sweep'] as const) {
      const back = blockedWorld({ status: 'In Progress', blockedReason: undefined });
      assert.equal((await back.run('To Do', 'staff', cause)).ok, true, cause);
      assert.deepEqual(held(back.task()), [null, null, null], cause);

      const stuck = blockedWorld({ status: 'In Progress', blockedReason: undefined });
      assert.equal((await stuck.run('Blocked', 'staff', cause)).ok, true, cause);
      assert.deepEqual(held(stuck.task()).slice(0, 2), ['runner-1', 5], cause);
      assert.equal(stuck.open(stuck.askId), true, cause);

      const done = blockedWorld();
      assert.equal((await done.run('Done', 'staff', cause)).ok, true, cause);
      assert.deepEqual(held(done.task()), [null, null, null], cause);
      assert.equal(done.open(done.askId), false, cause);
    }
  });
});

describe('task change causes', () => {
  const s = (status: string, isDone = false) => ({ status, isDone });

  it('every cause but a Notion pull writes back', () => {
    for (const cause of ['person', 'runner', 'sweep', 'closeout'] as const) {
      assert.equal(taskChangeEffects(cause, s('To Do'), s('Done', true)).writeBack, true, cause);
    }
    assert.equal(taskChangeEffects('notion_pull', s('To Do'), s('Done', true)).writeBack, false);
  });

  it('closes blocked Asks on Done or leaving Blocked, for every cause', () => {
    for (const cause of ['person', 'runner', 'sweep', 'notion_pull', 'closeout'] as const) {
      assert.equal(taskChangeEffects(cause, s('In Progress'), s('Done', true)).closeBlockedAsks, true, cause);
      assert.equal(taskChangeEffects(cause, s('Blocked'), s('To Do')).closeBlockedAsks, true, cause);
      assert.equal(taskChangeEffects(cause, s('In Progress'), s('To Do')).closeBlockedAsks, false, cause);
      assert.equal(taskChangeEffects(cause, s('To Do'), s('Blocked')).closeBlockedAsks, false, cause);
    }
  });

  it('a Notion pull saves the change, queues nothing and says portal', async () => {
    await withWriteback(true, async () => {
      const w = world();
      const result = await w.run([{ field: 'status', status: 'Done' }], { actor: 'webhook', cause: 'notion_pull' });
      assert.deepEqual(result, { ok: true, wrote: true, notion: 'portal', outboxIds: [] });
      assert.deepEqual([w.task().status, w.task().isDone], ['Done', true]);
      assert.equal(w.outbox().length, 0);
    });
  });

  it('a Notion pull cannot set a portal-owned task\'s status', async () => {
    const w = world('portal');
    const before = snapshot(w.t);
    const refused = await w.run([{ field: 'status', status: 'Done' }], { cause: 'notion_pull' });
    assert.deepEqual(refused, { ok: false, code: 'refused', error: PORTAL_TASK_STATUS });
    assert.equal(snapshot(w.t), before);
  });
});

describe('task change batch', () => {
  function batchWorld() {
    const t = memoryCtx();
    const w = seedMilestoneWorld(t);
    const task = (n: number, fields: Record<string, unknown> = {}) =>
      w.task({ notionPageId: `portal-milestone:m1:${n}`, source: 'portal-milestone', status: 'In Progress', claimedBy: 'runner-1', claimedAt: 5, ...fields });
    const run = (items: { taskId: string; changes: TaskChange[] }[]) =>
      t.call<TaskChangeBatchResult>(changeBatch, { items, options: { actor: 'staff', cause: 'runner', actorId: 'runner:runner-1', at: AT } });
    return { t, task, run, row: (id: string) => t.row(id) as Doc<'tasks'> };
  }
  const done: TaskChange[] = [{ field: 'status', status: 'Done' }];

  it('finishes several tasks as one change and releases the runner on each', async () => {
    const w = batchWorld();
    const a = w.task(1);
    const b = w.task(2);
    const c = w.task(3, { status: 'Done', isDone: true });
    const result = await w.run([{ taskId: a, changes: done }, { taskId: b, changes: done }, { taskId: c, changes: done }]);
    assert.equal(result.ok, true, JSON.stringify(result));
    if (!result.ok) return;
    assert.deepEqual(result.results.map((r) => r.wrote), [true, true, false]);
    for (const id of [a, b]) {
      assert.deepEqual([w.row(id).status, w.row(id).isDone, w.row(id).claimedBy ?? null], ['Done', true, null]);
    }
  });

  it('writes nothing when any task is refused', async () => {
    const w = batchWorld();
    const a = w.task(1);
    const b = w.task(2, { archivedAt: 1 });
    const before = snapshot(w.t);
    const result = await w.run([{ taskId: a, changes: done }, { taskId: b, changes: done }]);
    assert.deepEqual(result, { ok: false, code: 'refused', error: RESTORE_FIRST, taskId: b });
    assert.equal(snapshot(w.t), before);
  });

  it('refuses an empty batch or the same task twice', async () => {
    const w = batchWorld();
    const a = w.task(1);
    assert.equal((await w.run([])).ok, false);
    const twice = await w.run([{ taskId: a, changes: done }, { taskId: a, changes: done }]);
    assert.deepEqual(twice, { ok: false, code: 'invalid', error: 'Each task can change once' });
  });
});

describe('task change: checked whole', () => {
  it('refuses a stale last edit time and writes nothing', async () => {
    await withWriteback(true, async () => {
      const w = world();
      const before = snapshot(w.t);
      const result = await w.run([{ field: 'priority', priority: 'High' }], { expectedLastEditedTime: '2026-11-19T00:00:00.000Z' });
      assert.deepEqual(result, { ok: false, code: 'stale', error: TASK_CHANGED_IN_NOTION });
      assert.equal(snapshot(w.t), before);
    });
  });

  it('writes no field when one change in the list is invalid', async () => {
    await withWriteback(true, async () => {
      const w = world();
      const before = snapshot(w.t);
      const result = await w.run([
        { field: 'priority', priority: 'High' },
        { field: 'date', date: '2026-02-30' },
      ]);
      assert.deepEqual(result, { ok: false, code: 'invalid', error: USE_CALENDAR_DAY });
      assert.equal(snapshot(w.t), before);
    });
  });

  it('writes nothing when every field already holds the value', async () => {
    await withWriteback(true, async () => {
      const w = world();
      const before = snapshot(w.t);
      const result = await w.run([{ field: 'priority', priority: 'Low' }, { field: 'stage', stage: 'Building' }]);
      assert.deepEqual(result, { ok: true, wrote: false, notion: 'portal', outboxIds: [] });
      assert.equal(snapshot(w.t), before);
    });
  });

  it('puts every live field into one task-fields row', async () => {
    await withWriteback(true, async () => {
      const w = world();
      const result = await w.run([
        { field: 'priority', priority: 'High' },
        { field: 'nextAction', nextAction: 'Ship it' },
        { field: 'date', date: null },
      ]);
      assert.equal(result.ok && result.outboxIds.length, 1, 'date was already empty, so only task-fields is queued');
      assert.deepEqual(JSON.parse(String(w.outbox()[0].payload)).properties, { Priority: 'High', 'Next Action': 'Ship it' });
    });
  });

  it('refuses a change whose earlier write under the same key died, and writes nothing', async () => {
    await withWriteback(true, async () => {
      const w = world();
      w.t.seed('notionOutbox', {
        idempotencyKey: `task-status:page-1:Done:${TIME}`,
        kind: 'task-status',
        orgId: w.orgId,
        database: 'tasks',
        notionPageId: 'page-1',
        payload: '{"properties":{"Status":"Done"}}',
        actor: 'staff',
        status: 'dead',
        attempts: 5,
        nextAttemptAt: 0,
        createdAt: 0,
      });
      const before = snapshot(w.t);
      assert.deepEqual(await w.run([{ field: 'status', status: 'Done' }]), { ok: false, code: 'conflict', error: EARLIER_WRITE_FAILED });
      assert.equal(snapshot(w.t), before);
    });
  });

  it('reuses a row still queued under the same key instead of writing a second', async () => {
    await withWriteback(true, async () => {
      const w = world();
      const queuedId = w.t.seed('notionOutbox', {
        idempotencyKey: `task-status:page-1:Done:${TIME}`,
        kind: 'task-status',
        orgId: w.orgId,
        database: 'tasks',
        notionPageId: 'page-1',
        payload: '{"properties":{"Status":"Done"}}',
        actor: 'staff',
        status: 'queued',
        attempts: 0,
        nextAttemptAt: 0,
        createdAt: 0,
      });
      const result = await w.run([{ field: 'status', status: 'Done' }]);
      assert.deepEqual(result.ok && result.outboxIds, [queuedId]);
      assert.equal(w.outbox().length, 1);
      assert.deepEqual(w.t.scheduled, []);
    });
  });
});

describe('task change: stage', () => {
  it('marks the move pending with its base time, link and actor', async () => {
    await withWriteback(true, async () => {
      const w = world();
      await w.run([{ field: 'stage', stage: 'Shipped', pullRequestLink: PR, verifiedMerge: true }]);
      const task = w.task();
      assert.deepEqual(
        [task.stagePendingAt, task.stagePendingBaseEditedTime, task.stageSynced, task.stagePendingPullRequest, task.stagePendingBy],
        [AT, TIME, 'Building', PR, 'contacts:staff'],
      );
    });
  });

  it('a second move keeps the first pending time and replaces the unsent row', async () => {
    await withWriteback(true, async () => {
      const w = world();
      await w.run([{ field: 'stage', stage: 'Planning' }]);
      await w.run([{ field: 'stage', stage: 'Idea' }], { at: AT + 5 });
      assert.equal(w.task().stagePendingAt, AT);
      assert.equal(w.task().stageSynced, 'Building');
      assert.deepEqual(w.outbox().map((row) => JSON.parse(String(row.payload)).properties.Stage), ['Idea']);
    });
  });

  it('moving back to the stage Notion has drops the pending move and the unsent row', async () => {
    await withWriteback(true, async () => {
      const w = world();
      await w.run([{ field: 'stage', stage: 'Planning' }]);
      const back = await w.run([{ field: 'stage', stage: 'Building' }]);
      assert.deepEqual(back, { ok: true, wrote: true, notion: 'portal', outboxIds: [] });
      assert.equal(w.task().stage, 'Building');
      assert.equal(w.task().stagePendingAt, undefined);
      assert.equal(w.task().stagePendingBy, undefined);
      assert.equal(w.outbox().length, 0);
    });
  });

  it('refuses Shipped without a verified merge, and takes it with one', async () => {
    await withWriteback(true, async () => {
      const w = world();
      const refused = await w.run([{ field: 'stage', stage: 'Shipped', pullRequestLink: PR }]);
      assert.equal(refused.ok, false);
      assert.equal(w.outbox().length, 0);
      const shipped = await w.run([{ field: 'stage', stage: 'Shipped', pullRequestLink: PR, verifiedMerge: true }]);
      assert.equal(shipped.ok && shipped.notion, 'queued');
      assert.deepEqual(JSON.parse(String(w.outbox()[0].payload)).properties, { Stage: 'Shipped', 'GitHub Issue/PR': PR });
    });
  });

  it('refuses leaving Shipped', async () => {
    await withWriteback(true, async () => {
      const w = world('notion', { stage: 'Shipped', stageSynced: 'Shipped' });
      const result = await w.run([{ field: 'stage', stage: 'Building' }]);
      assert.equal(result.ok ? 'ok' : result.code, 'refused');
    });
  });
});

describe('task change: assignee', () => {
  it('sets a staff contact on the same client, in the portal only', async () => {
    await withWriteback(true, async () => {
      const w = world();
      const contactId = seedContact(w.t, w.orgId, { role: 'Warehaus Staff', name: 'Maya Chen' }) as Id<'contacts'>;
      const result = await w.run([{ field: 'assignee', assigneeContactId: contactId }]);
      assert.deepEqual(result, { ok: true, wrote: true, notion: 'portal', outboxIds: [], assigneeName: 'Maya Chen' });
      assert.equal(w.task().assigneeContactId, contactId);
      assert.ok(w.task().fieldStamps?.assignee);
    });
  });

  it('refuses a contact who is not staff on this client', async () => {
    await withWriteback(true, async () => {
      const w = world();
      const other = seedOrg(w.t);
      const contactId = seedContact(w.t, other, { role: 'Warehaus Staff' }) as Id<'contacts'>;
      const before = snapshot(w.t);
      assert.deepEqual(await w.run([{ field: 'assignee', assigneeContactId: contactId }]), { ok: false, code: 'invalid', error: CHOOSE_ASSIGNEE });
      assert.equal(snapshot(w.t), before);
    });
  });
});

describe('task change: run fields', () => {
  function runWorld(fields: Record<string, unknown> = {}) {
    const t = memoryCtx();
    const w = seedMilestoneWorld(t);
    const taskId = w.task({ notionPageId: 'portal-milestone:m1:1', source: 'portal-milestone', ...fields });
    const run = (changes: TaskChange[], options: Partial<TaskChangeOptions> = {}) =>
      t.call<TaskChangeResult>(change, { taskId, changes, options: { actor: 'runner', cause: 'runner', actorId: 'runner:r1', at: AT, ...options } });
    return { t, run, task: () => t.row(taskId) as Doc<'tasks'> };
  }

  it('a claim and In Progress are one write, though a runner status move would release the claim', async () => {
    const w = runWorld({ blockedReason: 'old', blockedCause: 'failed' });
    const result = await w.run([
      { field: 'status', status: 'In Progress' },
      { field: 'run', claimedBy: 'r1', blockedReason: null, blockedCause: null },
    ]);
    assert.equal(result.ok && result.wrote, true);
    const task = w.task();
    assert.deepEqual([task.status, task.claimedBy, task.claimedAt, task.blockedReason ?? null, task.blockedCause ?? null], ['In Progress', 'r1', AT, null, null]);
    assert.ok(task.fieldStamps?.status);
  });

  it('writes run fields alone when the status already holds, and nothing when they hold too', async () => {
    const w = runWorld({ status: 'Blocked' });
    const first = await w.run([{ field: 'status', status: 'Blocked' }, { field: 'run', blockedReason: 'Stalled', blockedCause: 'stalled' }], { cause: 'sweep' });
    assert.equal(first.ok && first.wrote, true);
    assert.deepEqual([w.task().blockedReason, w.task().blockedCause], ['Stalled', 'stalled']);
    const again = await w.run([{ field: 'status', status: 'Blocked' }, { field: 'run', blockedReason: 'Stalled', blockedCause: 'stalled' }], { cause: 'sweep' });
    assert.equal(again.ok && again.wrote, false);
  });

  it('keeps the last commit and spends the Rerun answer', async () => {
    const w = runWorld({ status: 'In Progress', claimedBy: 'r1', claimedAt: 5, rerunAnswer: { question: 'q', answer: 'a', by: 'Peter', at: 1 } });
    await w.run([{ field: 'status', status: 'Done' }, { field: 'run', lastCommitSha: 'abc1234', clearRerunAnswer: true }]);
    const task = w.task();
    assert.deepEqual([task.isDone, task.claimedBy ?? null, task.lastCommitSha, task.rerunAnswer ?? null], [true, null, 'abc1234', null]);
  });

  it('is refused from the staff API, a webhook and a Notion pull', async () => {
    for (const options of [{ actor: 'api', cause: 'person' }, { actor: 'webhook', cause: 'person' }, { actor: 'staff', cause: 'notion_pull' }] as const) {
      const w = runWorld();
      const result = await w.run([{ field: 'run', claimedBy: 'r1' }], options);
      assert.equal(result.ok ? 'ok' : result.code, 'refused', options.actor);
      assert.equal(w.task().claimedBy ?? null, null);
    }
  });
});

describe('task change: a Notion pull', () => {
  function pullWorld(fields: Record<string, unknown> = {}) {
    const t = memoryCtx();
    const w = seedMilestoneWorld(t);
    const taskId = w.task({ notionPageId: 'page-pull', lastEditedTime: TIME, status: 'Blocked', claimedBy: 'r1', claimedAt: 5, blockedReason: 'stuck', ...fields });
    const askId = t.seed('milestoneNotes', { orgId: w.orgId, milestoneId: w.milestoneId, body: 'Blocked', addedBy: 'runner:r1', createdAt: 1, open: true, reason: 'blocked', taskId });
    return { t, taskId, askId, task: () => t.row(taskId) as Doc<'tasks'>, open: () => (t.row(askId) as Doc<'milestoneNotes'>).open === true };
  }

  it('Done from Notion releases the claim and closes the blocked Ask, with nothing queued for Notion', async () => {
    await withWriteback(true, async () => {
      const w = pullWorld();
      await w.t.call(pull, { taskId: w.taskId, patch: { status: 'Done', isDone: true, lastSyncedAt: AT } });
      const task = w.task();
      assert.deepEqual([task.status, task.isDone, task.claimedBy ?? null, task.blockedReason ?? null], ['Done', true, null, null]);
      assert.equal(w.open(), false);
      assert.equal(w.t.rows('notionOutbox').length, 0);
    });
  });

  it('a pull that leaves the status as it is keeps the claim and the Ask', async () => {
    const w = pullWorld();
    await w.t.call(pull, { taskId: w.taskId, patch: { status: 'Blocked', isDone: false, name: 'Renamed' } });
    assert.deepEqual([w.task().name, w.task().claimedBy], ['Renamed', 'r1']);
    assert.equal(w.open(), true);
  });

  it('a Done status pulled without isDone is written with isDone, and counts as Done', async () => {
    const w = pullWorld();
    await w.t.call(pull, { taskId: w.taskId, patch: { status: 'Done' } });
    const task = w.task();
    assert.deepEqual([task.status, task.isDone, task.claimedBy ?? null], ['Done', true, null]);
    assert.equal(w.open(), false);
  });
});
