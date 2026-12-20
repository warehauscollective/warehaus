import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { findPageScroller, headerBorderFromScroll, pageHeaderCompactFromScroll } from './headerScroll';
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
