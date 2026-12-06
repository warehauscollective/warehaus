import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DOT_MATRIX_ANIMATIONS,
  DOT_MATRIX_TRIANGLE_ANIMATIONS,
  DOT_MATRIX_TRIANGLE_CELLS,
  DotMatrix,
  DotMatrixTriangle,
  pickDotMatrixTriangleAnimation,
  triangleLayout,
} from './DotMatrix';

// The test runner compiles JSX to React.createElement, so React has to be in scope.
Object.assign(globalThis, { React });

const css = () => readFileSync(new URL('../../styles/global.css', import.meta.url), 'utf8');
const triangleSlugs = new Set(DOT_MATRIX_TRIANGLE_ANIMATIONS.map((spec) => spec.slug));
const gridSlugs = DOT_MATRIX_ANIMATIONS.map((spec) => spec.slug);

describe('DotMatrix triangle loaders', () => {
  it('lists triangle registry items only, with unique slugs', () => {
    assert.equal(DOT_MATRIX_TRIANGLE_ANIMATIONS.length, 15);
    assert.equal(triangleSlugs.size, DOT_MATRIX_TRIANGLE_ANIMATIONS.length);
    for (const spec of DOT_MATRIX_TRIANGLE_ANIMATIONS) {
      assert.match(spec.registry, /^dotm-triangle-\d+$/);
      assert.ok(!gridSlugs.includes(spec.slug as never), `${spec.slug} clashes with a 3x3 slug`);
    }
  });

  it('pick only ever returns a triangle slug, at random 0 and 0.999 and across the range', () => {
    assert.equal(pickDotMatrixTriangleAnimation(() => 0), DOT_MATRIX_TRIANGLE_ANIMATIONS[0]!.slug);
    assert.equal(pickDotMatrixTriangleAnimation(() => 0.999), DOT_MATRIX_TRIANGLE_ANIMATIONS.at(-1)!.slug);
    for (let i = 0; i < 100; i += 1) {
      const slug = pickDotMatrixTriangleAnimation(() => i / 100);
      assert.ok(triangleSlugs.has(slug), `${slug} is not a triangle slug`);
    }
    const seen = new Set(DOT_MATRIX_TRIANGLE_ANIMATIONS.map((_, i, all) => pickDotMatrixTriangleAnimation(() => (i + 0.5) / all.length)));
    assert.equal(seen.size, DOT_MATRIX_TRIANGLE_ANIMATIONS.length, 'the pick is uniform over every triangle loader');
  });

  it('every delays array matches the dot count and sits inside one loop', () => {
    assert.equal(DOT_MATRIX_TRIANGLE_CELLS.length, 10);
    for (const spec of DOT_MATRIX_TRIANGLE_ANIMATIONS) {
      assert.equal(spec.delays.length, DOT_MATRIX_TRIANGLE_CELLS.length, spec.slug);
      for (const delay of spec.delays) {
        assert.ok(Number.isInteger(delay) && delay >= 0 && delay < spec.duration, `${spec.slug} delay ${delay}`);
      }
      if (spec.hold) assert.ok(spec.hold.index >= 0 && spec.hold.index < DOT_MATRIX_TRIANGLE_CELLS.length);
    }
  });

  it('lays the triangle out on whole pixels, mirror-symmetric, inside 12 and 14', () => {
    for (const size of [12, 14]) {
      const { dot, points } = triangleLayout(size);
      assert.equal(points.length, 10);
      assert.ok(Number.isInteger(dot) && dot >= 2);
      for (const { x, y } of points) {
        assert.ok(Number.isInteger(x) && Number.isInteger(y));
        assert.ok(x >= 0 && y >= 0 && x + dot <= size && y + dot <= size, `${size}: ${x},${y}`);
      }
      // Mirror: dot i and its partner across the apex column add up to the same width.
      const span = points[6]!.x + points[9]!.x;
      assert.equal(points[0]!.x * 2, span);
      assert.equal(points[3]!.x + points[5]!.x, span);
      // Dots in a row never touch.
      for (const [a, b] of [[1, 2], [3, 4], [4, 5], [6, 7], [7, 8], [8, 9]] as const) {
        assert.ok(points[b]!.x - points[a]!.x > dot, `${size}: dots ${a} and ${b} touch`);
      }
    }
  });

  it('inactive renders ten solid dots with the still marker and no 3x3 slug', () => {
    for (const size of [12, 14]) {
      const html = renderToStaticMarkup(createElement(DotMatrixTriangle, { size }));
      assert.match(html, /data-testid="dot-matrix-triangle"/);
      assert.match(html, /data-still="true"/);
      assert.match(html, /color:var\(--fg\)/);
      assert.doesNotMatch(html, /data-animation=/);
      assert.equal(html.match(/class="dmx-dot"/g)?.length, 10);
      for (const slug of gridSlugs) assert.doesNotMatch(html, new RegExp(`'?${slug}'?"`));
    }
  });

  it('inactive with a forced animation still holds, and active with one loops it', () => {
    const idle = renderToStaticMarkup(createElement(DotMatrixTriangle, { animation: 'core-spokes' }));
    assert.match(idle, /data-still="true"/);
    assert.doesNotMatch(idle, /data-animation=/);
    assert.doesNotMatch(idle, /--dmx-delay/);

    const live = renderToStaticMarkup(createElement(DotMatrixTriangle, { active: true, animation: 'core-spokes' }));
    assert.doesNotMatch(live, /data-still/);
    assert.match(live, /data-animation="core-spokes"/);
    assert.match(live, /--dmx-duration:1650ms/);
    assert.equal(live.match(/--dmx-delay:-?\d+ms/g)?.length, 9);
    assert.match(live, /class="dmx-dot dmx-dot-hold"[^>]*--dmx-hold:0.24/);
  });

  it('active with no forced animation renders nothing picked on the server, so hydration matches', () => {
    const html = renderToStaticMarkup(createElement(DotMatrixTriangle, { active: true }));
    assert.doesNotMatch(html, /data-animation=/);
    assert.doesNotMatch(html, /data-still/);
  });

  it('the 3x3 dot matrix is unchanged: nine dots, no triangle shape', () => {
    const html = renderToStaticMarkup(createElement(DotMatrix, { animation: 'serpent' }));
    assert.match(html, /data-testid="dot-matrix"/);
    assert.match(html, /data-animation="serpent"/);
    assert.doesNotMatch(html, /dmx-tri|data-shape/);
    assert.equal(html.match(/class="dmx-dot"/g)?.length, 9);
  });

  it('global.css has a keyframe and a rule per triangle loader, a still rule and reduced motion', () => {
    const sheet = css();
    for (const { slug } of DOT_MATRIX_TRIANGLE_ANIMATIONS) {
      assert.match(sheet, new RegExp(`@keyframes dmxt-${slug} \\{`));
      assert.match(sheet, new RegExp(`\\.dmx-tri\\[data-animation='${slug}'\\] \\.dmx-dot \\{\\s*animation-name: dmxt-${slug};`));
    }
    assert.match(sheet, /\.dmx-tri\[data-still\] \.dmx-dot,\s*\.dmx-tri\[data-still\] \.dmx-dot-hold \{\s*animation: none;\s*opacity: 1;/);
    const reduced = sheet.slice(sheet.indexOf('@media (prefers-reduced-motion: reduce) {\n  .dmx .dmx-dot'));
    assert.match(reduced, /^@media \(prefers-reduced-motion: reduce\) \{[^}]*\.dmx-tri\[data-animation\] \.dmx-dot-hold \{\s*animation: none;\s*opacity: 1;/);
  });
});
