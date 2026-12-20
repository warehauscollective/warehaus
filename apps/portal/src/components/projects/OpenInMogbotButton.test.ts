import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  MOGBOT_RUN_TOOLTIP,
  MOGBOT_TOUCH_WARNING,
  OPEN_IN_MOGBOT,
  OPEN_IN_MOGBOT_NARROW,
  OpenInMogbotButton,
  isTouchClick,
  mogbotClickAction,
} from './OpenInMogbotButton';

Object.assign(globalThis, { React });

const MOGBOT = 'mogbot://open?repo=warehauscollective%2Fwarehaus&branch=milestone%2Fx';

function render(props: { runActive: boolean; narrow: boolean }) {
  return renderToStaticMarkup(createElement(OpenInMogbotButton, { url: MOGBOT, ...props }));
}

describe('Open in Mogbot button', () => {
  it('uses the copy of the approved frames (Molecule/OpenInMogbot), character for character', () => {
    assert.equal(OPEN_IN_MOGBOT, 'Open in Mogbot');
    assert.equal(OPEN_IN_MOGBOT_NARROW, 'Mogbot');
    assert.equal(MOGBOT_RUN_TOOLTIP, 'A run is going. Pushing from Mogbot now may conflict.');
    assert.equal(MOGBOT_TOUCH_WARNING, 'Run going: pushing may conflict. Tap again to open.');
  });

  it('renders a plain link to the mogbot:// URL that opens in place', () => {
    const html = render({ runActive: false, narrow: false });
    const link = /<a [^>]*href="([^"]+)"[^>]*>/.exec(html);
    assert.ok(link, 'link');
    assert.equal(link[1]?.replaceAll('&amp;', '&'), MOGBOT);
    assert.equal(/target=/.test(link[0]), false);
    assert.match(html, />Open in Mogbot</);
    assert.match(html, /data-state="default"/);
    assert.equal(html.includes('mogbot-run-tooltip'), false);
    assert.equal(html.includes('mogbot-touch-warning'), false);
  });

  it('shows the short label at 390 and keeps the full name for screen readers', () => {
    const html = render({ runActive: false, narrow: true });
    assert.match(html, /><span>Mogbot<\/span>/);
    assert.match(html, /aria-label="Open in Mogbot"/);
  });

  it('while a run is going carries the warning icon and a hidden tooltip the link describes itself with', () => {
    const html = render({ runActive: true, narrow: false });
    assert.match(html, /data-state="run-in-progress"/);
    assert.match(html, /data-testid="mogbot-run-warning-icon"/);
    const tip = /<span id="([^"]+)" role="tooltip" data-testid="mogbot-run-tooltip" hidden=""[^>]*>([^<]+)<\/span>/.exec(html);
    assert.ok(tip, 'tooltip');
    assert.equal(tip[2], MOGBOT_RUN_TOOLTIP);
    assert.ok(html.includes(`aria-describedby="${tip[1]}"`));
  });

  it('warns on the first tap during a run, then opens; a mouse click and a quiet milestone always open', () => {
    assert.equal(mogbotClickAction({ runActive: true, touch: true, warned: false }), 'warn');
    assert.equal(mogbotClickAction({ runActive: true, touch: true, warned: true }), 'open');
    assert.equal(mogbotClickAction({ runActive: true, touch: false, warned: false }), 'open');
    assert.equal(mogbotClickAction({ runActive: false, touch: true, warned: false }), 'open');
  });

  it('treats touch, pen or a coarse main pointer as a tap', () => {
    assert.equal(isTouchClick('touch', false), true);
    assert.equal(isTouchClick('pen', false), true);
    assert.equal(isTouchClick('mouse', true), true);
    assert.equal(isTouchClick('mouse', false), false);
    assert.equal(isTouchClick(undefined, false), false);
  });

  it('opens through useShell, never the native bridge, and never reads the user agent', () => {
    const source = readFileSync(new URL('./OpenInMogbotButton.tsx', import.meta.url), 'utf8');
    assert.match(source, /shell\.openExternal\(url\)/);
    assert.equal(source.includes(['@warehaus', 'native-bridge'].join('/')), false);
    assert.equal(source.includes('postToShell'), false);
    assert.equal(/userAgent/.test(source), false);
  });
});
