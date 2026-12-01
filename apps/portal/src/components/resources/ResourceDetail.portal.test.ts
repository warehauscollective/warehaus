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

describe('Files & links on a Portal resource', () => {
  const attachments = [
    { id: 'a2', kind: 'link', title: null, url: 'https://www.figma.com/file/x', filename: null, mimeType: null, byteSize: null, sortOrder: 1 },
    { id: 'a1', kind: 'file', title: null, url: 'https://files.example/a1', filename: 'Guidelines.pdf', mimeType: 'application/pdf', byteSize: 2.4 * 1024 * 1024, sortOrder: 0 },
  ];

  it('gives clients file downloads and link rows in order, read-only', () => {
    const html = render({ portal: true, body, staff: false, attachments });
    assert.match(html, /data-testid="portal-resource-files"/);
    assert.ok(html.indexOf('Guidelines.pdf') < html.indexOf('figma.com'));
    assert.match(html, /data-testid="resource-attachment-download"/);
    assert.match(html, /download="Guidelines.pdf"/);
    assert.match(html, /PDF · 2.4 MB/);
    assert.match(html, /data-testid="resource-attachment-open"/);
    assert.match(html, /rel="noopener noreferrer"/);
    assert.doesNotMatch(html, /resource-attachment-remove|resource-attachments-editor/);
  });

  it('shows an empty state when there are no files or links', () => {
    const html = render({ portal: true, body, attachments: [] }, () => {});
    assert.match(html, /data-testid="resource-attachments-empty"/);
    assert.match(html, /Use Edit to upload files or add links/);
  });

  it('leaves Notion resources without a Files & links section', () => {
    const html = render({ portal: false, description: 'Summary: hi' });
    assert.doesNotMatch(html, /portal-resource-files/);
  });
});

describe('attachments editor', async () => {
  const { ResourceAttachmentsEditor } = await import('./ResourceAttachments');
  const ops = { uploadFile: async () => {}, addLink: async () => {}, remove: async () => {}, reorder: async () => {} };

  it('offers drop, pick and add link, and says new files upload on save', () => {
    const html = renderToStaticMarkup(createElement(ResourceAttachmentsEditor, { resourceId: null, saved: [], ops }));
    assert.match(html, /data-testid="resource-attachments-drop"/);
    assert.match(html, /data-testid="resource-attachments-choose"/);
    assert.match(html, /type="file"/);
    assert.match(html, /data-testid="resource-attachments-add-link"/);
    assert.match(html, /uploads when you save/);
  });

  it('lists saved rows with reorder and remove on a saved resource', () => {
    const saved = [
      { id: 'a1', kind: 'file' as const, title: null, url: 'https://f/a1', filename: 'a.pdf', mimeType: null, byteSize: 10, sortOrder: 0 },
      { id: 'a2', kind: 'link' as const, title: 'Brief', url: 'https://x.com', filename: null, mimeType: null, byteSize: null, sortOrder: 1 },
    ];
    const html = renderToStaticMarkup(createElement(ResourceAttachmentsEditor, { resourceId: 'r1', saved, ops }));
    assert.equal(html.match(/data-testid="resource-attachment-row"/g)?.length, 2);
    assert.match(html, /aria-label="Move a.pdf up" data-testid="resource-attachment-up" disabled=""/);
    assert.match(html, /aria-label="Move Brief down" data-testid="resource-attachment-down" disabled=""/);
    assert.match(html, /aria-label="Remove Brief"/);
    assert.doesNotMatch(html, /uploads when you save/);
  });
});
