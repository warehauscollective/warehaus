import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { runnerHealthCopy } from '@convex/_lib/runnerHealth';
import { DOT_MATRIX_ANIMATIONS, DotMatrix, driftLayout, pickDotMatrixAnimation } from '@/components/ui/DotMatrix';
import { BuildingIndicator, StatusTriangleIndicator } from './BuildingIndicator';
import { StatusChip } from './milestoneChrome';
import { TileStatusControl, planningActive, usesTriangle } from './MilestoneStatusControl';
import { milestoneTileStatus } from './milestoneTile';
import type { MilestoneStatus } from '@convex/_lib/milestoneStatus';
import { RunnerStatusChip, runnerHealthFixture } from './RunnerStatus';

// The test runner compiles JSX to React.createElement, so React has to be in scope.
Object.assign(globalThis, { React });

const NOW = 1_800_000_000_000;
const indicator = (state: 'live' | 'queued' | 'blocked' | 'stalled', still = false) =>
  renderToStaticMarkup(createElement(BuildingIndicator, { state, still }));
const dots = (html: string) => html.match(/class="dmx-dot( dmx-dot-core)?"/g)?.length ?? 0;
const css = () => readFileSync(new URL('../../styles/global.css', import.meta.url), 'utf8');

describe('BuildingIndicator', () => {
  it('live renders the dot matrix in the neutral foreground, with role and label kept', () => {
    const html = indicator('live');
    assert.match(html, /role="img"/);
    assert.match(html, /aria-label="Building now"/);
    assert.match(html, /data-state="live"/);
    assert.match(html, /data-testid="dot-matrix"/);
    assert.match(html, /color:var\(--fg\)/);
    assert.doesNotMatch(html, /--info/);
    assert.equal(dots(html), 9);
    assert.doesNotMatch(html, /data-still/);
    assert.doesNotMatch(html, /building-indicator-dot/);
  });

  it('queued runs the same animated dot matrix as live, never a ring', () => {
    const html = indicator('queued');
    assert.match(html, /role="img"/);
    assert.match(html, /aria-label="Queued"/);
    assert.match(html, /data-testid="dot-matrix"/);
    assert.equal(dots(html), 9);
    assert.doesNotMatch(html, /data-still/);
    assert.doesNotMatch(html, /building-indicator-dot/);
  });

  for (const [state, label] of [
    ['blocked', 'Blocked'],
    ['stalled', 'Stalled'],
  ] as const) {
    it(`${state} holds the still dot matrix, never a circle`, () => {
      const html = indicator(state);
      assert.match(html, /role="img"/);
      assert.match(html, new RegExp(`aria-label="${label}"`));
      assert.match(html, /data-testid="dot-matrix"/);
      assert.match(html, /data-still="true"/);
      assert.equal(dots(html), 9);
      assert.doesNotMatch(html, /building-indicator-dot/);
    });
  }

  it('the stylesheet has no circle indicator left', () => {
    assert.doesNotMatch(css(), /building-indicator-dot/);
  });

  it('live under reduced motion is a still grid', () => {
    const html = indicator('live', true);
    assert.match(html, /data-still="true"/);
    assert.equal(dots(html), 9);
  });
});

describe('StatusTriangleIndicator', () => {
  const tri = (active: boolean, status?: string) => renderToStaticMarkup(createElement(StatusTriangleIndicator, { active, status }));

  it('not active holds the triangle solid, named by the status', () => {
    const html = tri(false, 'Idea');
    assert.match(html, /data-testid="status-triangle"/);
    assert.match(html, /role="img"/);
    assert.match(html, /aria-label="Idea"/);
    assert.match(html, /data-testid="dot-matrix-triangle"/);
    assert.match(html, /data-still="true"/);
    assert.match(html, /color:var\(--fg\)/);
    assert.doesNotMatch(html, /data-active/);
  });

  it('active loops the triangle and reads Planning now', () => {
    const html = tri(true, 'Planning');
    assert.match(html, /data-active="true"/);
    assert.match(html, /aria-label="Planning now"/);
    assert.doesNotMatch(html, /data-still/);
  });
});

describe('Status icon for Idea, Planning and Awaiting Go', () => {
  const control = (status: MilestoneStatus, planning?: 'queued' | 'running' | 'blocked', buildState: 'live' | null = null) =>
    renderToStaticMarkup(
      createElement(TileStatusControl, { status, open: false, onToggle: () => undefined, playTo: null, onPlay: () => undefined, planning, buildState }),
    );
  const chip = (status: MilestoneStatus, planning?: 'queued' | 'running' | 'blocked') => {
    const stage = milestoneTileStatus({ status, planning });
    return renderToStaticMarkup(createElement(StatusChip, { label: stage.label, triangle: stage.triangle, active: stage.active }));
  };

  it('usesTriangle is true for exactly the three pre-build statuses', () => {
    const all: MilestoneStatus[] = ['Idea', 'Planning', 'Awaiting Go', 'Building', 'Ready to Ship', 'Shipped', 'Parked'];
    assert.deepEqual(all.filter(usesTriangle), ['Idea', 'Planning', 'Awaiting Go']);
  });

  it('planningActive only on Planning with a queued or running run', () => {
    assert.equal(planningActive('Planning', 'running'), true);
    assert.equal(planningActive('Planning', 'queued'), true);
    assert.equal(planningActive('Planning', 'blocked'), false);
    assert.equal(planningActive('Planning', undefined), false);
    assert.equal(planningActive('Idea', 'running'), false);
    assert.equal(planningActive('Awaiting Go', 'queued'), false);
  });

  for (const render of [control, chip]) {
    const where = render === control ? 'staff control' : 'client chip';

    for (const status of ['Idea', 'Awaiting Go'] as const) {
      it(`${where}: ${status} shows the still triangle`, () => {
        const html = render(status);
        assert.match(html, /data-testid="status-triangle"/);
        assert.match(html, /data-still="true"/);
        assert.doesNotMatch(html, /item-stage\.svg/);
      });
    }

    for (const planning of ['running', 'queued'] as const) {
      it(`${where}: Planning with a ${planning} run animates the triangle`, () => {
        const html = render('Planning', planning);
        assert.match(html, /data-testid="status-triangle"/);
        assert.match(html, /data-active="true"/);
        assert.match(html, /aria-label="Planning now"/);
        assert.doesNotMatch(html, /data-still/);
      });
    }

    it(`${where}: Planning with no run holds the triangle still`, () => {
      const html = render('Planning');
      assert.match(html, /data-testid="status-triangle"/);
      assert.match(html, /data-still="true"/);
      assert.doesNotMatch(html, /data-active/);
    });

    for (const status of ['Building', 'Ready to Ship', 'Shipped', 'Parked'] as const) {
      it(`${where}: ${status} shows the still dot matrix, no circle glyph`, () => {
        const html = render(status);
        assert.match(html, /data-testid="status-dot-matrix"/);
        assert.match(html, new RegExp(`aria-label="${status}"`));
        assert.match(html, /data-still="true"/);
        assert.equal(dots(html), 9);
        assert.doesNotMatch(html, /task-stage|item-stage|\.svg/);
        assert.doesNotMatch(html, /status-triangle/);
      });
    }
  }

  it('staff control: Building with a live run keeps the 3x3 indicator', () => {
    const html = control('Building', undefined, 'live');
    assert.match(html, /data-testid="building-indicator"/);
    assert.equal(dots(html), 9);
    assert.doesNotMatch(html, /status-triangle/);
  });

  for (const state of ['queued', 'blocked', 'stalled'] as const) {
    it(`staff control: Building ${state} shows the dot matrix, no circle`, () => {
      const html = renderToStaticMarkup(
        createElement(TileStatusControl, { status: 'Building', open: false, onToggle: () => undefined, playTo: null, onPlay: () => undefined, buildState: state }),
      );
      assert.match(html, /data-testid="building-indicator"/);
      assert.equal(dots(html), 9);
      assert.doesNotMatch(html, /building-indicator-dot|task-stage/);
    });
  }

  it('client chip: Building live keeps the 3x3 indicator', () => {
    const html = renderToStaticMarkup(createElement(StatusChip, { label: 'Building', live: true }));
    assert.match(html, /data-testid="building-indicator"/);
    assert.doesNotMatch(html, /status-triangle/);
  });
});

describe('DotMatrix', () => {
  const render = (props: Parameters<typeof DotMatrix>[0]) => renderToStaticMarkup(createElement(DotMatrix, props));

  it('offers the ten 3x3 loaders Peter picked, each with nine whole-ms delays', () => {
    assert.deepEqual(
      DOT_MATRIX_ANIMATIONS.map((spec) => spec.title),
      ['Core Echo', 'Column Flux', 'Square Spiral', 'Drift TL', 'Drift TR', 'Drift BR', 'Drift BL', 'Frame Chase', 'Serpent', 'Echo Rings'],
    );
    for (const spec of DOT_MATRIX_ANIMATIONS) {
      assert.equal(spec.delays.length, 9, spec.slug);
      for (const delay of spec.delays) assert.ok(Number.isInteger(delay) && delay >= 0, `${spec.slug}: ${delay}`);
    }
  });

  it('takes the per-dot timing from the registry source', () => {
    const delays = (slug: string) => DOT_MATRIX_ANIMATIONS.find((spec) => spec.slug === slug)!.delays;
    // Drift TL: band (row + col) / 4 x 0.19 x 1500 / 1.15.
    assert.deepEqual(delays('drift-tl'), [0, 62, 124, 62, 124, 186, 124, 186, 248]);
    assert.deepEqual(delays('drift-br'), [248, 186, 124, 186, 124, 62, 124, 62, 0]);
    // Square Spiral: inward clockwise order x 0.038 x 1500 / 1.15.
    assert.deepEqual(delays('square-spiral'), [0, 50, 99, 347, 397, 149, 297, 248, 198]);
    // Core Echo: Manhattan ring x 0.11 x 1500 / 1.75.
    assert.deepEqual(delays('core-echo'), [189, 94, 189, 94, 0, 94, 189, 94, 189]);
    // Serpent: snake order x 0.085 x 1500 / 1.75.
    assert.deepEqual(delays('serpent'), [0, 73, 146, 364, 291, 219, 437, 510, 583]);
  });

  it('picks uniformly across all ten', () => {
    const seen = new Set(DOT_MATRIX_ANIMATIONS.map((_, i) => pickDotMatrixAnimation(() => (i + 0.5) / 10)));
    assert.equal(seen.size, 10);
    assert.equal(pickDotMatrixAnimation(() => 0.9999999), 'echo-rings');
  });

  it('with Math.random stubbed, only returns the ten listed slugs and covers more than one', () => {
    const allowed = new Set([
      'core-echo', 'column-flux', 'square-spiral', 'drift-tl', 'drift-tr',
      'drift-br', 'drift-bl', 'frame-chase', 'serpent', 'echo-rings',
    ]);
    assert.deepEqual(new Set(DOT_MATRIX_ANIMATIONS.map((spec) => spec.slug)), allowed);
    const original = Math.random;
    let seed = 1;
    Math.random = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    try {
      const seen = new Set<string>();
      for (let i = 0; i < 500; i++) {
        const slug = pickDotMatrixAnimation();
        assert.ok(allowed.has(slug), slug);
        seen.add(slug);
      }
      assert.ok(seen.size > 1, `only picked ${[...seen].join(', ')}`);
    } finally {
      Math.random = original;
    }
  });

  it('no inline colour other than the neutral token, for every animation', () => {
    for (const spec of DOT_MATRIX_ANIMATIONS) {
      const html = render({ size: 12, animation: spec.slug });
      const colours = [...html.matchAll(/(?:^|[;"\s])(color|background(?:-color)?|fill|stroke):([^;"]+)/g)].map((m) => m[2]);
      assert.deepEqual([...new Set(colours)], ['var(--fg)'], spec.slug);
    }
  });

  it('server markup carries no animation, so hydration matches the client pick', () => {
    const html = render({ size: 12 });
    assert.match(html, /data-testid="dot-matrix"/);
    assert.doesNotMatch(html, /data-animation/);
    assert.doesNotMatch(html, /--dmx-delay/);
    assert.equal(dots(html), 9);
  });

  it('a forced animation renders its slug and per-dot delays in the neutral foreground', () => {
    const html = render({ size: 12, animation: 'serpent' });
    assert.match(html, /data-animation="serpent"/);
    assert.match(html, /color:var\(--fg\)/);
    assert.match(html, /aria-hidden="true"/);
    assert.equal(html.match(/--dmx-delay:\d+ms/g)?.length, 9);
  });

  it('Frame Chase runs the core pulse on the centre dot', () => {
    const html = render({ size: 12, animation: 'frame-chase' });
    assert.equal(html.match(/class="dmx-dot dmx-dot-core"/g)?.length, 1);
    assert.equal(html.match(/--dmx-delay/g)?.length, 8);
  });

  it('still marks the grid still', () => {
    assert.match(render({ size: 12, still: true, animation: 'drift-tl' }), /data-still="true"/);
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
    const html = render({ size: 14, animation: 'core-echo' });
    assert.match(html, /--dmx-dot:4px/);
    assert.match(html, /gap:1px/);
    assert.doesNotMatch(html, /\d\.\d+px/);
  });

  it('the stylesheet start-aligns the grid so no dot sits on a half pixel', () => {
    const grid = css().match(/\.dmx \{([^}]*)\}/)?.[1] ?? '';
    assert.match(grid, /justify-content: start;/);
    assert.match(grid, /align-content: start;/);
    assert.doesNotMatch(grid, /overflow/);
    const indicator = css().match(/\.building-indicator \{([^}]*)\}/)?.[1] ?? '';
    assert.doesNotMatch(indicator, /overflow|opacity/);
  });

  it('the stylesheet animates every one of the ten on an infinite loop', () => {
    const sheet = css();
    for (const spec of DOT_MATRIX_ANIMATIONS) {
      const rule = new RegExp(`\\.dmx\\[data-animation='${spec.slug}'\\] \\.dmx-dot[^{]*\\{([^}]*)\\}`);
      const body = sheet.match(rule)?.[1] ?? '';
      assert.match(body, /animation-name: dmx-[a-z0-9-]+;/, spec.slug);
      assert.match(body, /animation-duration: \d+ms;/, spec.slug);
      assert.match(body, /animation-iteration-count: infinite;/, spec.slug);
    }
    assert.match(sheet, /\.dmx-dot \{[^}]*animation-delay: var\(--dmx-delay, 0ms\);/);
  });

  it('keyframes use literal opacities across the registry range, never var()', () => {
    const sheet = css();
    for (const name of ['dmx-ripple-3', 'dmx-spiral-snake', 'dmx-center-ripple', 'dmx-ripple-echo']) {
      const frames = sheet.match(new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
      assert.ok(frames, `${name} missing`);
      assert.doesNotMatch(frames, /var\(/, name);
      const values = [...frames.matchAll(/opacity: ([\d.]+);/g)].map((m) => Number(m[1]));
      assert.ok(Math.min(...values) <= 0.06, `${name} floor ${Math.min(...values)}`);
      assert.ok(Math.max(...values) >= 0.98, `${name} peak ${Math.max(...values)}`);
    }
  });

  it('the stylesheet stops the animation under reduced motion and drops the old drift', () => {
    const sheet = css();
    assert.match(sheet, /@media \(prefers-reduced-motion: reduce\) \{\s*\.dmx \.dmx-dot,\s*\.dmx\[data-animation\] \.dmx-dot,?[^{]*\{\s*animation: none;/);
    assert.doesNotMatch(sheet, /dmx-drift|building-pulse/);
  });
});

describe('RunnerStatusChip', () => {
  const chip = (state: 'working' | 'ready') =>
    renderToStaticMarkup(createElement(RunnerStatusChip, { copy: runnerHealthCopy(runnerHealthFixture(state, NOW), NOW), compact: true }));

  it('uses the neutral dot matrix while the runner is working', () => {
    const html = chip('working');
    assert.match(html, /data-testid="dot-matrix"/);
    assert.match(html, /data-runner-dot="warning"/);
    assert.match(html, /color:var\(--fg\)/);
    assert.doesNotMatch(html, /color:var\(--warning\)/);
    assert.doesNotMatch(html, /<circle/);
  });

  it('keeps the dot glyph otherwise', () => {
    const html = chip('ready');
    assert.doesNotMatch(html, /dot-matrix/);
    assert.match(html, /data-runner-dot="ready"/);
  });
});
