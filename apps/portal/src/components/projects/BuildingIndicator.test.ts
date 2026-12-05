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
  it('three Figma bands run from the top-left to the bottom-right', () => {
    assert.deepEqual(
      Array.from({ length: 9 }, (_, i) => driftPath(i)),
      [0, 0, 1, 0, 1, 2, 1, 2, 2],
    );
  });

  it('the still frame is Figma still-drift: every dot at full opacity', () => {
    const still = Array.from({ length: 9 }, (_, i) => driftStillOpacity(i));
    assert.deepEqual(still, [1, 1, 1, 1, 1, 1, 1, 1, 1]);
    const html = renderToStaticMarkup(createElement(DotMatrixDrift, { size: 12, color: 'var(--info)', still: true }));
    assert.equal(html.match(/--dmx-still:1/g)?.length, 9);
    assert.match(html, /aria-hidden="true"/);
  });

  it('runs at speed 1 so the CSS cycle is the Figma 1200ms', () => {
    const html = renderToStaticMarkup(createElement(DotMatrixDrift, { size: 12, color: 'var(--info)' }));
    assert.match(html, /--dmx-speed:1[;"]/);
  });

  it('lays the grid out in whole pixels: 12px is 3px dots and 1px gaps, 14px is 4px dots and 1px gaps', () => {
    assert.deepEqual(driftLayout(12), { dot: 3, gap: 1, inset: 0 });
    assert.deepEqual(driftLayout(14), { dot: 4, gap: 1, inset: 0 });
    assert.deepEqual(driftLayout(16), { dot: 4, gap: 2, inset: 0 });
    for (let size = 6; size <= 32; size++) {
      const { dot, gap, inset } = driftLayout(size);
      for (const value of [dot, gap, inset]) assert.ok(Number.isInteger(value), `${size}px: ${value} is not a whole pixel`);
      assert.ok(gap >= 1, `${size}px: dots touch`);
      assert.ok(inset + 3 * dot + 2 * gap <= size, `${size}px: grid overflows`);
    }
  });

  it('renders whole-pixel dots and gaps at the board card size', () => {
    const html = renderToStaticMarkup(createElement(DotMatrixDrift, { size: 14, color: 'var(--info)' }));
    assert.match(html, /--dmx-dot:4px/);
    assert.match(html, /gap:1px/);
    assert.doesNotMatch(html, /\d\.\d+px/);
  });

  it('the stylesheet start-aligns the grid so no dot sits on a half pixel', () => {
    const css = readFileSync(new URL('../../styles/global.css', import.meta.url), 'utf8');
    const drift = css.match(/\.dmx-drift \{([^}]*)\}/)?.[1] ?? '';
    assert.match(drift, /justify-content: start;/);
    assert.match(drift, /align-content: start;/);
    assert.doesNotMatch(drift, /overflow/);
    const indicator = css.match(/\.building-indicator \{([^}]*)\}/)?.[1] ?? '';
    assert.doesNotMatch(indicator, /overflow|opacity/);
  });

  it('the stylesheet runs one ripple per full cycle at the Figma timing and opacities', () => {
    const css = readFileSync(new URL('../../styles/global.css', import.meta.url), 'utf8');
    const drift = css.match(/\.dmx-drift \{([^}]*)\}/)?.[1] ?? '';
    assert.match(drift, /--dmx-cycle: 1200ms;/);
    assert.match(drift, /--dmx-band-step: 200ms;/);
    const base = Number(drift.match(/--dmx-opacity-base: ([\d.]+);/)?.[1]);
    assert.ok(base >= 0.5, `unlit dots at ${base}, Figma says 0.5`);
    assert.match(drift, /--dmx-opacity-peak: 1;/);
    assert.match(
      css,
      /animation: dmx-ripple-3 calc\(var\(--dmx-cycle\) \* var\(--dmx-speed, 1\)\) cubic-bezier\(0\.42, 0, 0\.58, 1\) infinite;/,
    );
    assert.match(css, /animation-delay: calc\(var\(--dmx-path, 0\) \* var\(--dmx-band-step\) \* var\(--dmx-speed, 1\)\);/);
    // Rise 150ms, hold 100ms, fall 150ms of the 1200ms cycle, then rest.
    const frames = css.match(/@keyframes dmx-ripple-3 \{([\s\S]*?)\n\}/)?.[1] ?? '';
    assert.match(frames, /0%,\s*33\.333%,\s*100% \{\s*opacity: var\(--dmx-opacity-base\);/);
    assert.match(frames, /12\.5%,\s*20\.833% \{\s*opacity: var\(--dmx-opacity-peak\);/);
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
