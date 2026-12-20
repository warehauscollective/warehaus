import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  findPageScroller,
  headerBorderFromScroll,
  pageHeaderActionsMode,
  pageHeaderCompactFromScroll,
  pageHeaderTransition,
} from './headerScroll';
import { PageHeader } from './PageHeader';

Object.assign(globalThis, { React });

function marked(id: string) {
  return { id, hasAttribute: (name: string) => name === 'data-page-scroll' };
}

describe('phone header border scroll', () => {
  it('reads the marked page scroller and ignores a horizontal tab strip', () => {
    const pane = marked('pane');
    const strip = { id: 'tabs', hasAttribute: () => false };
    const page = marked('page');
    const picked = findPageScroller([pane, page]);
    assert.equal(picked, page);

    assert.equal(headerBorderFromScroll({ eventTarget: strip, scrollTop: 0 }), null);
    assert.equal(headerBorderFromScroll({ eventTarget: page, scrollTop: 0 }), false);
    assert.equal(headerBorderFromScroll({ eventTarget: page, scrollTop: 12 }), true);
    assert.equal(
      headerBorderFromScroll({ eventTarget: marked('table'), scrollTop: 0, previousScrollTop: 0 }),
      null,
    );
  });
});

describe('Page header pinned on scroll', () => {
  it('is sticky with the dock blur and no border before the page scrolls', () => {
    const html = renderToStaticMarkup(
      createElement(PageHeader, { eyebrow: 'Warehaus', title: 'Activity', tabs: createElement('nav', null, 'tabs') }),
    );
    const header = html.match(/<header[^>]*>/)?.[0] ?? '';
    assert.match(header, /data-testid="workspace-title"/);
    assert.match(header, /(?:^|\s|")sticky(?:\s|")/);
    assert.match(header, /lg:top-0/);
    assert.match(header, /max-lg:top-14/);
    assert.match(header, /backdrop-blur-2xl/);
    assert.match(header, /background:var\(--nav-bg\)/);
    assert.match(header, /border-bottom:1px solid transparent/);
    assert.match(header, /data-scrolled="false"/);
    assert.match(header, /data-state="full"/);
    assert.match(html, /<h1[^>]*>Activity<\/h1>/);
    assert.match(html, /<nav>tabs<\/nav>/);
  });

  it('turns the border on from the page scroller only, not a tab strip', () => {
    const page = marked('page');
    const strip = { id: 'tabs', hasAttribute: () => false };
    assert.equal(headerBorderFromScroll({ eventTarget: strip, scrollTop: 40 }), null);
    assert.equal(headerBorderFromScroll({ eventTarget: page, scrollTop: 1, previousScrollTop: 0 }), true);
    assert.equal(headerBorderFromScroll({ eventTarget: page, scrollTop: 0, previousScrollTop: 1 }), false);
  });

  it('goes compact past the distance and grows back near the top without flicker', () => {
    const desktop = (compact: boolean, scrollTop: number) =>
      pageHeaderCompactFromScroll({ compact, scrollTop, phone: false });
    const phone = (compact: boolean, scrollTop: number) =>
      pageHeaderCompactFromScroll({ compact, scrollTop, phone: true });
    assert.equal(desktop(false, 95), false);
    assert.equal(desktop(false, 96), true);
    assert.equal(desktop(true, 60), true);
    assert.equal(desktop(true, 47), false);
    assert.equal(phone(false, 64), true);
    assert.equal(phone(true, 40), true);
    assert.equal(phone(true, 31), false);
  });
});

describe('Page header full-to-compact', () => {
  it('animates the change in 200 ms and switches without animating under reduce motion', () => {
    assert.equal(pageHeaderTransition(true), 'none');
    const motion = pageHeaderTransition(false);
    assert.match(motion, /opacity 200ms ease-out/);
    assert.match(motion, /max-width 200ms ease-out/);
  });

  it('keeps at most two actions inline from 1280, otherwise moves them all into More', () => {
    assert.equal(pageHeaderActionsMode({ count: 1, windowWidth: 1440, phone: false }), 'inline');
    assert.equal(pageHeaderActionsMode({ count: 2, windowWidth: 1280, phone: false }), 'inline');
    assert.equal(pageHeaderActionsMode({ count: 2, windowWidth: 1279, phone: false }), 'more');
    // Project page: runner chip, Deploy to main and New milestone.
    assert.equal(pageHeaderActionsMode({ count: 3, windowWidth: 1920, phone: false }), 'more');
    assert.equal(pageHeaderActionsMode({ count: 0, windowWidth: 1440, phone: false }), 'none');
  });

  it('never pins actions on phones', () => {
    assert.equal(pageHeaderActionsMode({ count: 1, windowWidth: 390, phone: true }), 'none');
    assert.equal(pageHeaderActionsMode({ count: 3, windowWidth: 1023, phone: true }), 'none');
  });

  it('lets the full header scroll away and pins the tab row at the top of the page scroller', () => {
    const html = renderToStaticMarkup(
      createElement(PageHeader, {
        testId: 'project-page-header',
        breadcrumb: createElement('nav', null, 'trail'),
        full: createElement('h1', null, 'Warehaus Portal'),
        compact: createElement('span', null, 'lead'),
        tabs: createElement('div', { role: 'tablist' }, 'tabs'),
        compactActions: [{ id: 'new-milestone', label: 'New milestone', onSelect: () => {} }],
      }),
    );
    const full = html.match(/<div[^>]*data-testid="project-page-header"[^>]*>/)?.[0] ?? '';
    assert.doesNotMatch(full, /sticky/);
    const pinned = html.match(/<div[^>]*data-testid="project-page-header-pinned"[^>]*>/)?.[0] ?? '';
    assert.match(pinned, /(?:^|\s|")sticky(?:\s|")/);
    assert.match(pinned, /top-0/);
    assert.match(pinned, /backdrop-blur-2xl/);
    assert.match(pinned, /background:var\(--nav-bg\)/);
    assert.match(pinned, /data-state="full"/);
    assert.match(html, /<h1>Warehaus Portal<\/h1>/);
    assert.match(html, /role="tablist"/);
    // The compact lead waits, hidden, until the page scrolls past the distance.
    const lead = html.match(/<div[^>]*data-testid="page-header-compact-lead"[^>]*>/)?.[0] ?? '';
    assert.match(lead, /aria-hidden="true"/);
    assert.match(lead, /inert/);
  });
});
