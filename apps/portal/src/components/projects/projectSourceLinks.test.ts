import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  SOURCE_LINK_LIMIT,
  SOURCE_LINK_LIMIT_REACHED,
  SOURCE_LINK_NAME_REQUIRED,
  SOURCE_LINK_URL_INVALID,
  type SourceLink,
} from '@convex/_lib/sourceLinks';
import {
  ADD_SOURCE_LINK,
  MAIN_SOURCE,
  ProjectSourceLinksView,
  SOURCE_LINKS_EMPTY,
  SOURCE_LINKS_EMPTY_STAFF,
  sourceLinkDraftDecision,
  sourceLinkHost,
  type SourceLinkHandlers,
} from './ProjectSourceLinks';
import { ProjectResources } from './roadmapParts';

// The test runner compiles JSX to React.createElement, so React has to be in scope.
Object.assign(globalThis, { React });

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const LINKS: SourceLink[] = [
  { id: 'a', url: 'https://www.figma.com/design/abc/Studio', kind: 'figma', name: 'Studio file', note: 'Every Portal screen' },
  { id: 'b', url: 'https://docs.example.com/spec', kind: 'doc', name: 'Spec' },
];

const handlers: SourceLinkHandlers = {
  onAdd: async () => undefined,
  onUpdate: async () => undefined,
  onRemove: async () => undefined,
  onReorder: async () => undefined,
};

const count = (html: string, needle: string) => html.split(needle).length - 1;

describe('project source links', () => {
  it('shows staff the add, edit, remove and reorder controls', () => {
    const html = renderToStaticMarkup(createElement(ProjectSourceLinksView, { links: LINKS, handlers, narrow: false }));
    assert.match(html, new RegExp(ADD_SOURCE_LINK));
    assert.equal(count(html, 'data-testid="source-link-row"'), 2);
    assert.equal(count(html, 'data-testid="source-link-controls"'), 2);
    assert.equal(count(html, 'data-testid="source-link-up"'), 2);
    assert.equal(count(html, 'data-testid="source-link-edit"'), 2);
    assert.equal(count(html, 'data-testid="source-link-remove"'), 2);
    assert.equal(count(html, 'data-testid="source-link-main"'), 1);
    assert.match(html, new RegExp(MAIN_SOURCE));
    assert.match(html, /Studio file/);
    assert.match(html, /Every Portal screen/);
    assert.match(html, /figma\.com/);
    assert.equal(html.includes('data-readonly'), false);
  });

  it('shows clients the plain list, read-only', () => {
    const html = renderToStaticMarkup(createElement(ProjectSourceLinksView, { links: LINKS, readOnly: true, handlers }));
    assert.match(html, /data-readonly="true"/);
    assert.equal(html.includes(ADD_SOURCE_LINK), false);
    assert.equal(html.includes('source-link-controls'), false);
    assert.equal(html.includes('source-link-edit'), false);
    assert.equal(html.includes('source-link-remove'), false);
    assert.equal(count(html, 'data-testid="source-link-row"'), 2);
    assert.match(html, new RegExp(MAIN_SOURCE));
  });

  it('disables Add at the cap and says why', () => {
    const full: SourceLink[] = Array.from({ length: SOURCE_LINK_LIMIT }, (_, i) => ({
      id: `l${i}`,
      url: `https://example.com/${i}`,
      kind: 'other',
      name: `Link ${i}`,
    }));
    const html = renderToStaticMarkup(createElement(ProjectSourceLinksView, { links: full, handlers, narrow: false }));
    assert.match(html, new RegExp(SOURCE_LINK_LIMIT_REACHED));
    const add = html.slice(html.lastIndexOf('<button', html.indexOf('data-testid="source-link-add"')), html.indexOf('</button>', html.indexOf('data-testid="source-link-add"')));
    assert.match(add, /disabled/);
    const under = renderToStaticMarkup(createElement(ProjectSourceLinksView, { links: LINKS, handlers, narrow: false }));
    assert.equal(under.includes(SOURCE_LINK_LIMIT_REACHED), false);
  });

  it('shows an empty state, with the staff hint only for staff', () => {
    const staff = renderToStaticMarkup(createElement(ProjectSourceLinksView, { links: [], handlers, narrow: false }));
    const client = renderToStaticMarkup(createElement(ProjectSourceLinksView, { links: [], readOnly: true }));
    assert.match(staff, new RegExp(SOURCE_LINKS_EMPTY));
    assert.match(client, new RegExp(SOURCE_LINKS_EMPTY));
    assert.equal(staff.includes(SOURCE_LINKS_EMPTY_STAFF.replace('’', '&#x27;')) || staff.includes(SOURCE_LINKS_EMPTY_STAFF), true);
    assert.equal(client.includes('Add the Figma files'), false);
  });

  it('flags a bad URL and a missing name on their fields', () => {
    const both = sourceLinkDraftDecision({ url: 'nope', kind: 'figma', name: ' ', note: '' });
    assert.deepEqual(both, { ok: false, errors: { url: SOURCE_LINK_URL_INVALID, name: SOURCE_LINK_NAME_REQUIRED } });
    const name = sourceLinkDraftDecision({ url: 'https://example.com', kind: 'doc', name: '', note: '' });
    assert.deepEqual(name, { ok: false, errors: { name: SOURCE_LINK_NAME_REQUIRED } });
    const ok = sourceLinkDraftDecision({ url: ' https://example.com/x ', kind: 'doc', name: ' Spec ', note: '' });
    assert.deepEqual(ok, { ok: true, input: { url: 'https://example.com/x', kind: 'doc', name: 'Spec', note: null } });
  });

  it('shows the host without www', () => {
    assert.equal(sourceLinkHost('https://www.figma.com/design/x'), 'figma.com');
    assert.equal(sourceLinkHost('https://docs.example.com/a'), 'docs.example.com');
  });

  it('lists the source links read-only in Context > Resources, with no old Figma or Docs rows', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectResources, {
        project: { id: 'p', name: 'P', liveUrl: 'https://live.example.com', sourceLinks: LINKS },
      }),
    );
    assert.match(html, /Live site/);
    assert.match(html, /Studio file/);
    assert.match(html, /data-readonly="true"/);
    assert.equal(html.includes('source-link-controls'), false);
    assert.equal(/<a[^>]*>Figma<\/a>/.test(html), false);
    assert.equal(/<a[^>]*>Docs<\/a>/.test(html), false);
    const roadmap = read('./roadmapParts.tsx');
    assert.equal(roadmap.includes('figmaLink'), false);
    assert.equal(roadmap.includes('docsUrl'), false);
  });

  it('lets everyone see the list on Project details and only staff edit it', () => {
    const page = read('../pages/ProjectsContent.tsx');
    const block = page.slice(page.indexOf('<ProjectSourceLinks'), page.indexOf('/>', page.indexOf('<ProjectSourceLinks')));
    assert.match(block, /readOnly=\{!isStaff\}/);
    assert.match(block, /links=\{openProject\.sourceLinks \?\? \[\]\}/);
  });
});
