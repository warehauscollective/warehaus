import assert from 'node:assert/strict';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it } from 'node:test';

Object.assign(globalThis, { React });
const { ResourceDetail } = await import('./ResourceDetail');
const { resourceEditorCanSave } = await import('./ResourceEditorSheet');

const body = JSON.stringify({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Final brand guidelines' }] }],
});

function render(resource: Record<string, unknown>, onEdit?: () => void) {
  return renderToStaticMarkup(
    createElement(ResourceDetail, {
      resource: { id: 'r1', name: 'Brand handoff', staff: true, ...resource },
      tasks: [],
      tasksLoading: false,
      onOpenTask: () => {},
      onEdit,
    }),
  );
}

describe('resource detail for Portal resources', () => {
  it('shows content, the draft notice and Edit to staff', () => {
    const html = render({ portal: true, body, publishToWarehaus: false, clientName: 'Northwind' }, () => {});
    assert.match(html, /data-portal-resource/);
    assert.match(html, /Final brand guidelines/);
    assert.match(html, /data-testid="portal-draft-notice"/);
    assert.match(html, /data-testid="edit-resource"/);
    assert.doesNotMatch(html, /Open full notes in Notion/);
  });

  it('gives clients the content read-only, with no Edit or draft notice', () => {
    const html = render({ portal: true, body, staff: false, publishToWarehaus: undefined }, () => {});
    assert.match(html, /Final brand guidelines/);
    assert.doesNotMatch(html, /edit-resource/);
    assert.doesNotMatch(html, /portal-draft-notice/);
  });

  it('keeps Notion-synced resources read-only', () => {
    const html = render({ portal: false, type: 'Meeting notes', publishToWarehaus: true }, () => {});
    assert.doesNotMatch(html, /data-testid="edit-resource"/);
    assert.match(html, /disabled=""[^>]*data-testid="edit-recap"/);
  });
});

describe('resource editor save gate', () => {
  it('needs a title and a client, and not while saving', () => {
    assert.equal(resourceEditorCanSave({ title: 'A', orgId: 'c1' }, false), true);
    assert.equal(resourceEditorCanSave({ title: '  ', orgId: 'c1' }, false), false);
    assert.equal(resourceEditorCanSave({ title: 'A', orgId: '' }, false), false);
    assert.equal(resourceEditorCanSave({ title: 'A', orgId: 'c1' }, true), false);
  });
});
