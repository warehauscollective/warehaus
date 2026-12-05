import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { WRITEBACK_OFF_ERROR } from '@warehaus/portal-sync';
import { submitNewTask } from './NewTaskControl';

const project = { id: 'p1', name: 'Warehaus Internal', orgId: 'org1', notionPageId: 'notion-p1' };

function recorder() {
  const calls: { createTask: unknown[]; addTask: unknown[] } = { createTask: [], addTask: [] };
  return {
    calls,
    createTask: async (args: unknown) => {
      calls.createTask.push(args);
      return { ok: true as const };
    },
    addTask: async (args: unknown) => {
      calls.addTask.push(args);
      return 'task1';
    },
  };
}

describe('dashboard New task', () => {
  it('creates a Portal-owned task with milestones.addTask when write-back is off', async () => {
    const { calls, createTask, addTask } = recorder();
    const note = await submitNewTask({
      writebackEnabled: false,
      hostSlug: 'warehaus',
      project,
      milestoneId: 'm1',
      title: '  Add a favicon  ',
      status: '',
      due: '',
      createTask,
      addTask,
    });
    assert.equal(note, null);
    assert.notEqual(note, WRITEBACK_OFF_ERROR);
    assert.deepEqual(calls.addTask, [{ hostSlug: 'warehaus', milestoneId: 'm1', title: 'Add a favicon' }]);
    assert.equal(calls.createTask.length, 0);
  });

  it('shows the server error, never the write-back error, when addTask fails', async () => {
    const note = await submitNewTask({
      writebackEnabled: false,
      project,
      milestoneId: 'm1',
      title: 'Add a favicon',
      status: '',
      due: '',
      createTask: async () => ({ ok: true as const }),
      addTask: async () => {
        throw new Error('A Shipped milestone takes no new tasks.');
      },
    });
    assert.ok(note);
    assert.notEqual(note, WRITEBACK_OFF_ERROR);
    assert.match(note, /Shipped milestone takes no new tasks|Could not create the task/);
  });

  it('keeps tasks.createTask when write-back is on', async () => {
    const { calls, createTask, addTask } = recorder();
    const note = await submitNewTask({
      writebackEnabled: true,
      project,
      milestoneId: 'm1',
      title: 'Add a favicon',
      status: 'In Progress',
      due: '2026-12-10',
      createTask,
      addTask,
    });
    assert.equal(note, null);
    assert.equal(calls.addTask.length, 0);
    assert.equal(calls.createTask.length, 1);
    const args = calls.createTask[0] as Record<string, unknown>;
    assert.equal(args.name, 'Add a favicon');
    assert.equal(args.milestoneId, 'm1');
    assert.equal(args.orgId, 'org1');
    assert.equal(args.projectNotionId, 'notion-p1');
    assert.equal(args.status, 'In Progress');
    assert.equal(args.date, '2026-12-10');
  });

  it('shows the createTask error in the note', async () => {
    const note = await submitNewTask({
      writebackEnabled: true,
      project,
      milestoneId: 'm1',
      title: 'Add a favicon',
      status: '',
      due: '',
      createTask: async () => ({ ok: false as const, error: 'Notion refused the write.' }),
      addTask: async () => 'unused',
    });
    assert.equal(note, 'Notion refused the write.');
  });

  it('no longer refuses with the write-back error in the form', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('./NewTaskControl.tsx', import.meta.url), 'utf8');
    assert.equal(source.includes('WRITEBACK_OFF_ERROR'), false);
    assert.match(source, /useMutation\(api\.milestones\.addTask\)/);
  });
});
