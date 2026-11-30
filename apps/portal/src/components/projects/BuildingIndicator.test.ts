import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { runnerHealthCopy } from '@convex/_lib/runnerHealth';
import { DotMatrixDrift, driftLayout, driftPath, driftStillOpacity } from '@/components/ui/DotMatrixDrift';
import { BuildingIndicator } from './BuildingIndicator';
import { RunnerStatusChip, runnerHealthFixture } from './RunnerStatus';

// The test runner compiles JSX to React.createElement, so React has to be in scope.
Object.assign(globalThis, { React });

const NOW = 1_800_000_000_000;
const indicator = (state: 'live' | 'queued' | 'blocked' | 'stalled', still = false) =>
  renderToStaticMarkup(createElement(BuildingIndicator, { state, still }));
const dots = (html: string) => html.match(/class="dmx-drift-dot"/g)?.length ?? 0;

describe('BuildingIndicator', () => {
  it('live renders the Drift TL grid in info blue, animated, with role and label kept', () => {
    const html = indicator('live');
    assert.match(html, /role="img"/);
    assert.match(html, /aria-label="Building now"/);
    assert.match(html, /data-state="live"/);
    assert.match(html, /data-testid="dot-matrix-drift"/);
    assert.match(html, /color:var\(--info\)/);
    assert.equal(dots(html), 9);
    assert.doesNotMatch(html, /data-still/);
    assert.doesNotMatch(html, /building-indicator-dot/);
  });

  for (const [state, label] of [
    ['queued', 'Queued'],
    ['blocked', 'Blocked'],
    ['stalled', 'Stalled'],
  ] as const) {
    it(`${state} keeps the plain dot`, () => {
      const html = indicator(state);
      assert.match(html, /role="img"/);
      assert.match(html, new RegExp(`aria-label="${label}"`));
      assert.match(html, /class="building-indicator-dot"/);
      assert.doesNotMatch(html, /dot-matrix-drift/);
    });
  }

  it('live under reduced motion is a still grid', () => {
    const html = indicator('live', true);
    assert.match(html, /data-still="true"/);
    assert.equal(dots(html), 9);
  });
});

describe('DotMatrixDrift', () => {
  it('bands run from the top-left to the bottom-right', () => {
    assert.deepEqual(
      Array.from({ length: 9 }, (_, i) => driftPath(i)),
      [0, 0.25, 0.5, 0.25, 0.5, 0.75, 0.5, 0.75, 1],
    );
  });

  it('the still frame is a top-left to bottom-right gradient with a visible floor', () => {
    const still = Array.from({ length: 9 }, (_, i) => driftStillOpacity(i));
    assert.deepEqual(still, [0.16, 0.22, 0.44, 0.22, 0.44, 0.66, 0.44, 0.66, 0.88]);
    const html = renderToStaticMarkup(createElement(DotMatrixDrift, { size: 12, color: 'var(--info)', still: true }));
    assert.match(html, /--dmx-still:0.16/);
    assert.match(html, /--dmx-still:0.88/);
    assert.match(html, /aria-hidden="true"/);
  });

  it('a 12px grid is 3px dots with 1.5px gaps', () => {
    assert.deepEqual(driftLayout(12), { dot: 3, gap: 1.5 });
  });

  it('the stylesheet stops the animation under reduced motion and drops the old pulse', () => {
    const css = readFileSync(new URL('../../styles/global.css', import.meta.url), 'utf8');
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.dmx-drift-dot \{\s*animation: none;/);
    assert.doesNotMatch(css, /building-pulse/);
  });
});

describe('RunnerStatusChip', () => {
  const chip = (state: 'working' | 'ready') =>
    renderToStaticMarkup(createElement(RunnerStatusChip, { copy: runnerHealthCopy(runnerHealthFixture(state, NOW), NOW), compact: true }));

  it('uses Drift TL while the runner is working', () => {
    const html = chip('working');
    assert.match(html, /data-testid="dot-matrix-drift"/);
    assert.match(html, /data-runner-dot="warning"/);
    assert.match(html, /color:var\(--warning\)/);
    assert.doesNotMatch(html, /<circle/);
  });

  it('keeps the dot glyph otherwise', () => {
    const html = chip('ready');
    assert.doesNotMatch(html, /dot-matrix-drift/);
    assert.match(html, /data-runner-dot="ready"/);
  });
});
