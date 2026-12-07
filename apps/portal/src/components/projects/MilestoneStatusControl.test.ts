import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MilestoneStatus } from '@convex/_lib/milestoneStatus';
import type { BuildingPhase } from '@convex/_lib/designGate';
import { TileStatusControl } from './MilestoneStatusControl';

// The test runner compiles JSX to React.createElement, so React has to be in scope.
Object.assign(globalThis, { React });

type Opts = { bare?: boolean; status?: MilestoneStatus; ship?: boolean; phase?: BuildingPhase | null };

const render = ({ bare = false, status = 'Ready to Ship', ship = true, phase = null }: Opts = {}) =>
  renderToStaticMarkup(
    createElement(TileStatusControl, {
      status,
      open: false,
      onToggle: () => undefined,
      playTo: null,
      onPlay: () => undefined,
      shipPlay: ship,
      onShipPlay: ship ? () => undefined : undefined,
      bare,
      phase,
    }),
  );

const controlClass = (html: string) => {
  const m = html.match(/<div class="([^"]*)" data-testid="milestone-status-control"/);
  assert.ok(m, 'status control root renders');
  return m[1].split(/\s+/);
};

// The span that holds the status label inside the trigger button.
const labelStyle = (html: string) => {
  const trigger = html.slice(html.indexOf('data-testid="milestone-status-chip"'));
  const m = trigger.match(/<span style="(flex:1 1 auto[^"]*)"/);
  assert.ok(m, 'label span renders');
  return m[1];
};

describe('TileStatusControl fits play inside the control', () => {
  it('bare fills the status box: w-full, no lg:w-max, no lg:min-w-[174px]', () => {
    const cls = controlClass(render({ bare: true }));
    assert.ok(cls.includes('w-full'));
    assert.ok(cls.includes('min-w-0'));
    assert.ok(!cls.includes('lg:w-max'));
    assert.ok(!cls.includes('lg:min-w-[174px]'));
  });

  it('bare with shipPlay still renders the play button after the label button', () => {
    const html = render({ bare: true });
    const label = html.indexOf('data-testid="milestone-status-chip"');
    const play = html.indexOf('data-testid="milestone-status-play"');
    assert.ok(label >= 0, 'label button renders');
    assert.ok(play > label, 'play renders after the label button');
    // On Ready to Ship the play replaces the chevron.
    assert.doesNotMatch(html, /data-testid="milestone-status-chevron"/);
  });

  it('the label span keeps overflow hidden and an ellipsis', () => {
    for (const bare of [true, false]) {
      const style = labelStyle(render({ bare }));
      assert.match(style, /min-width:0/);
      assert.match(style, /overflow:hidden/);
      assert.match(style, /text-overflow:ellipsis/);
    }
  });

  it('the longest Building label truncates in the label span and the chevron never shrinks', () => {
    const html = render({ bare: true, status: 'Building', ship: false, phase: 'design-approval' });
    const style = labelStyle(html);
    assert.match(style, /overflow:hidden/);
    assert.match(style, /text-overflow:ellipsis/);
    assert.match(html, /data-testid="milestone-status-chevron" style="display:inline-flex;flex:0 0 auto"/);
  });

  it('outlined (not bare) keeps its 174px minimum', () => {
    const cls = controlClass(render({ bare: false }));
    assert.ok(cls.includes('w-full'));
    assert.ok(cls.includes('lg:w-max'));
    assert.ok(cls.includes('lg:min-w-[174px]'));
    assert.match(render({ bare: false }), /data-testid="milestone-status-play"/);
  });
});
