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
  SLOT_NOT_FIGMA,
  type SourceLink,
} from '@convex/_lib/sourceLinks';
import {
  ADD_LINK,
  OTHER_LINKS_EMPTY,
  OTHER_LINKS_EMPTY_STAFF,
  OtherLinksPanel,
  ProjectSourceLinksView,
  sourceLinkDraftDecision,
  sourceLinkHost,
  sourceLinkMenuItems,
  swappedIds,
  type SourceLinkHandlers,
} from './ProjectSourceLinks';
import {
  ADD_ANOTHER_FILE,
  ADD_DESIGN_SYSTEM,
  BUILT_FROM,
  FIGMA_FILES_NONE,
  FigmaFilesPanel,
  NO_FILE_YET,
  builtCells,
  fileDraftDecision,
  fileMenuItems,
} from './FigmaFiles';
import { ProjectResources } from './roadmapParts';
import { CHANGE_ON_DETAILS } from './ProjectContext';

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
  onSetSlot: async () => undefined,
};

const SYSTEM: SourceLink = { id: 's', url: 'https://www.figma.com/design/sys/System', kind: 'figma', name: 'System file', designSystem: true };
const file = (id: string, slot: 'app' | 'website' | 'marketing'): SourceLink => ({
  id,
  url: `https://www.figma.com/design/${id}/F`,
  kind: 'figma',
  name: `File ${id}`,
  slot,
});

const count = (html: string, needle: string) => html.split(needle).length - 1;

describe('project source links', () => {
  it('shows staff the links in no slot, with their controls', () => {
    const html = renderToStaticMarkup(createElement(OtherLinksPanel, { links: [SYSTEM, ...LINKS], handlers, narrow: false }));
    assert.match(html, new RegExp(ADD_LINK));
    assert.equal(count(html, 'data-testid="source-link-row"'), 2);
    assert.equal(count(html, 'data-testid="source-link-controls"'), 2);
    assert.match(html, /2 links/);
    assert.match(html, /Every Portal screen/);
    assert.match(html, /Doc · docs\.example\.com/);
    assert.equal(html.includes('System file'), false);
    assert.equal(html.includes('data-readonly'), false);
  });

  it('shows clients both sections read-only', () => {
    const html = renderToStaticMarkup(createElement(ProjectSourceLinksView, { links: [SYSTEM, file('a', 'app'), ...LINKS] }));
    assert.equal(count(html, 'data-readonly="true"'), 2);
    for (const control of [ADD_LINK, ADD_ANOTHER_FILE, NO_FILE_YET, 'source-link-controls', 'figma-file-menu']) {
      assert.equal(html.includes(control), false, control);
    }
    assert.equal(count(html, 'data-testid="figma-file-slot-card"'), 2);
  });

  it('disables every Add at the cap and says why', () => {
    const full: SourceLink[] = Array.from({ length: SOURCE_LINK_LIMIT }, (_, i) => ({
      id: `l${i}`,
      url: `https://example.com/${i}`,
      kind: 'other',
      name: `Link ${i}`,
    }));
    const html = renderToStaticMarkup(createElement(ProjectSourceLinksView, { links: full, handlers, narrow: false }));
    assert.equal(count(html, SOURCE_LINK_LIMIT_REACHED), 2);
    for (const id of ['source-link-add', 'figma-file-add', 'figma-file-add-designSystem', 'figma-file-add-website']) {
      const at = html.indexOf(`data-testid="${id}"`);
      assert.match(html.slice(html.lastIndexOf('<button', at), html.indexOf('</button>', at)), /disabled/, id);
    }
  });

  it('shows an empty state, with the staff hint only for staff', () => {
    const staff = renderToStaticMarkup(createElement(OtherLinksPanel, { links: [], handlers, narrow: false }));
    const client = renderToStaticMarkup(createElement(OtherLinksPanel, { links: [] }));
    assert.match(staff, new RegExp(OTHER_LINKS_EMPTY));
    assert.match(client, new RegExp(OTHER_LINKS_EMPTY));
    assert.equal(staff.includes(OTHER_LINKS_EMPTY_STAFF), true);
    assert.equal(client.includes(OTHER_LINKS_EMPTY_STAFF), false);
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

  it('lists the other links read-only in Context > Resources, with no old Figma or Docs rows', () => {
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

  it('offers the empty Design system slot and the other slots on a Figma link', () => {
    const labels = (link: SourceLink, hasSystem: boolean) => sourceLinkMenuItems(link, 1, 3, hasSystem).map((item) => item.label);
    const rest = ['Copy link', 'Move up', 'Move down', 'Edit link', 'Remove link'];
    const built = ['Use as App file', 'Use as Website file', 'Use as Marketing file'];
    assert.deepEqual(labels(LINKS[0], false), ['Use as Design system file', ...built, ...rest]);
    assert.deepEqual(labels(LINKS[0], true), [...built, ...rest]);
    assert.deepEqual(labels(LINKS[1], false), rest);
    const locked = (index: number) => sourceLinkMenuItems(LINKS[1], index, 3, true).filter((item) => item.disabled).map((item) => item.id);
    assert.deepEqual([locked(0), locked(1), locked(2)], [['up'], [], ['down']]);
  });

  it('moves a link past its neighbour in the panel, leaving files where they are', () => {
    assert.deepEqual(swappedIds([LINKS[0], SYSTEM, LINKS[1]], 'a', 'b'), ['b', 's', 'a']);
  });
});

describe('Figma files section', () => {
  const render = (links: SourceLink[], staff = true) =>
    renderToStaticMarkup(createElement(FigmaFilesPanel, { links, narrow: false, ...(staff ? { handlers } : {}) }));

  it('asks for the required Design system file and offers each empty slot', () => {
    const html = render([]);
    assert.match(html, /REQUIRED/);
    assert.match(html, new RegExp(ADD_DESIGN_SYSTEM));
    assert.match(html, /0 files/);
    assert.equal(count(html, 'data-empty="true"'), 4);
    assert.equal(count(html, NO_FILE_YET), 3);
  });

  it('shows the Design system first, then every built file, and an empty slot only for a kind with none', () => {
    const links = [file('m1', 'marketing'), file('m2', 'marketing'), file('a', 'app'), SYSTEM];
    assert.deepEqual(builtCells(links, true).map((cell) => cell.link?.id ?? cell.slot), ['a', 'website', 'm1', 'm2']);
    const html = render(links);
    assert.match(html, /4 files/);
    const order = ['System file', BUILT_FROM, 'File a', NO_FILE_YET, 'File m1', 'File m2', ADD_ANOTHER_FILE].map((text) => html.indexOf(text));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
    assert.equal(order.includes(-1), false);
  });

  it('lets every file but the Design system be removed', () => {
    assert.deepEqual(fileMenuItems('website').map((item) => item.label), ['Open in Figma', 'Copy link', 'Change file', 'Rename', 'Remove file']);
    assert.deepEqual(fileMenuItems('designSystem').map((item) => item.label), ['Open in Figma', 'Copy link', 'Change file', 'Rename']);
  });

  it('checks the link and the name before saving', () => {
    assert.deepEqual(fileDraftDecision({ url: 'https://example.com', name: ' ' }), {
      ok: false,
      errors: { url: SLOT_NOT_FIGMA, name: SOURCE_LINK_NAME_REQUIRED },
    });
    assert.deepEqual(fileDraftDecision({ url: ` ${SYSTEM.url} `, name: ' System ', note: 'Kept' }), {
      ok: true,
      input: { url: SYSTEM.url, kind: 'figma', name: 'System', note: 'Kept' },
    });
  });

  it('read-only shows only filled slots, or says there are none', () => {
    const html = render([SYSTEM, file('a', 'app')], false);
    assert.equal(count(html, 'data-testid="figma-file-slot-card"'), 2);
    assert.equal(html.includes('<button'), false);
    assert.match(render(LINKS, false), new RegExp(FIGMA_FILES_NONE));
  });

  it('is changed on Project details, never in the Context tab', () => {
    const source = read('./ProjectContext.tsx');
    assert.match(source, /footer=\{/);
    assert.ok(CHANGE_ON_DETAILS);
    assert.equal(source.includes('handlers='), false);
    assert.equal(source.includes('setProjectDesignSystemUrl'), false);
  });
});
