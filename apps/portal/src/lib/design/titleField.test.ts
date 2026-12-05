import assert from 'node:assert/strict';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it } from 'node:test';
import { submitTitle, titleKeyAction } from './titleField';

Object.assign(globalThis, { React });
const { QuickAdd } = await import('@/components/tasks/TaskBoard');
const { LOOP_ADD, MilestoneLoopView, fixtureLoopModel } = await import('@/components/projects/MilestoneLoop');

describe('task title fields', () => {
  it('renders the Loop add field as a one-row textarea with its label and placeholder', () => {
    const model = fixtureLoopModel('drafted');
    assert.ok(model);
    const view = renderToStaticMarkup(createElement(MilestoneLoopView, { model, onAdd: async () => true }));
    assert.match(view, new RegExp(`<textarea[^>]*aria-label="${LOOP_ADD}"`));
    assert.match(view, new RegExp(`<textarea[^>]*placeholder="${LOOP_ADD}"`));
    assert.match(view, /<textarea[^>]*rows="1"/);
    assert.match(view, /white-space:pre-wrap/);
    assert.match(view, /overflow-wrap:anywhere/);
    assert.equal(/<input[^>]*aria-label="Add a task/.test(view), false);
  });

  it('renders the board QuickAdd as a labelled, auto-growing textarea', () => {
    const view = renderToStaticMarkup(createElement(QuickAdd, { onClose: () => undefined, onSave: async () => ({ ok: true }) }));
    assert.match(view, /<label[^>]*for="quick-add-title"[^>]*>Task title<\/label>/);
    assert.match(view, /<textarea[^>]*id="quick-add-title"/);
    assert.match(view, /<textarea[^>]*rows="1"/);
    assert.match(view, /white-space:pre-wrap/);
    assert.equal(view.includes('<input'), false);
  });

  it('trims the title before saving and clears after success', async () => {
    const saved: string[] = [];
    const result = await submitTitle('  Ship the favicon  ', async (title) => {
      saved.push(title);
      return true;
    });
    assert.deepEqual(saved, ['Ship the favicon']);
    assert.deepEqual(result, { outcome: 'saved', next: '' });
  });

  it('ignores an empty or blank title', async () => {
    let calls = 0;
    const result = await submitTitle('   \n ', async () => {
      calls += 1;
      return true;
    });
    assert.equal(calls, 0);
    assert.equal(result.outcome, 'empty');
  });

  it('keeps the text when the save fails or throws', async () => {
    const failed = await submitTitle('Long title', async () => false);
    assert.deepEqual(failed, { outcome: 'failed', next: 'Long title' });
    const thrown = await submitTitle('Long title', async () => {
      throw new Error('offline');
    });
    assert.deepEqual(thrown, { outcome: 'failed', next: 'Long title' });
  });

  it('maps Enter to submit, Shift+Enter to a new line and Escape to escape', () => {
    assert.equal(titleKeyAction({ key: 'Enter' }), 'submit');
    assert.equal(titleKeyAction({ key: 'Enter', shiftKey: true }), 'newline');
    assert.equal(titleKeyAction({ key: 'Escape' }), 'escape');
    assert.equal(titleKeyAction({ key: 'Enter', isComposing: true }), null);
    assert.equal(titleKeyAction({ key: 'a' }), null);
  });
});
