/**
 * The ship states in the Portal (ADR-0009 A6 and A8, Portal milestone Shipped
 * status trigger): the confirm step, the Merging lock, the failed merge and
 * the disabled Shipped option, for Peter and for other staff, on the tile and
 * on the milestone page.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ConvexProvider, ConvexReactClient } from 'convex/react';
import type { MilestoneRoadmapView } from '@convex/_lib/milestones';
import {
  MERGE_DID_NOT_START,
  MERGE_FAILED,
  SHIP_CONFIRM_NOTE,
  SHIP_CONFIRM_TITLE,
  SHIP_DEPLOY_NOTE,
  SHIP_MERGING,
  SHIP_ON_MAIN_NOTE,
  SHIP_ONLY_PETER,
  SHIP_PETER_ONLY_TAG,
  SHIP_RETRY,
  SHIP_VIEW_LOG,
} from '@convex/_lib/shipMerge';
import { SHIP_FIXTURE_STATES, applyFixtureMilestonePreview, shipPreviewIsPeter } from '@/lib/data/milestoneRoadmap';
import { MilestoneListCard } from './MilestoneListCard';
import { ShipConfirm, ShipNote, statusTriggerLabel } from './MilestoneStatusControl';
import { MilestoneDetailView } from './ProjectRoadmap';
import { StatusMenu } from './milestoneDetailsEdit';

Object.assign(globalThis, { React });

const idle = async () => undefined;
const noop = () => undefined;
const PR = 'https://github.com/warehauscollective/warehaus/pull/212';
const LOG = 'https://github.com/warehauscollective/warehaus/actions/runs/1';

const base = {
  id: 'm-ship',
  name: 'Client portal approvals',
  objective: 'Review card, approvals and the Approve & deploy confirm.',
  goals: [],
  status: 'Building',
  approval: 'unreviewed',
  note: null,
  approverName: null,
  decidedAt: null,
  publishToWarehaus: true,
  resources: [],
  openCount: 1,
  doneCount: 0,
  canClose: false,
  countIsDecision: false,
  rows: [
    { id: 't-1', name: 'Build it', status: 'In progress', isDone: false, stage: 'Building', resourceCount: 0, children: [] },
  ],
  createdAt: Date.UTC(2026, 10, 2),
} as MilestoneRoadmapView;

/** The first tile in a `?ship=<state>` fixture. */
function fixture(state: string): MilestoneRoadmapView {
  return applyFixtureMilestonePreview([base], `?ship=${state}`)[0]!;
}

function tile(milestone: MilestoneRoadmapView, options: { isPeter: boolean; staff?: boolean; shipPreview?: string; stagePreview?: string }): string {
  return renderToStaticMarkup(
    createElement(MilestoneListCard, {
      milestone,
      staff: options.staff ?? true,
      isPeter: options.isPeter,
      fixtures: true,
      onOpen: noop,
      onShip: idle,
      onRetryShip: idle,
      shipPreview: options.shipPreview ?? null,
      stagePreview: options.stagePreview ?? null,
    }),
  );
}

// Never connects: a static render only needs a client in context for the live review card.
const convex = new ConvexReactClient('https://example.convex.cloud');

function page(milestone: MilestoneRoadmapView, options: { isPeter: boolean; staff?: boolean; preview?: string }): string {
  return renderToStaticMarkup(
    createElement(
      ConvexProvider,
      { client: convex },
      createElement(MilestoneDetailView, {
        milestone,
        project: { id: 'p-1', name: 'Warehaus Portal' },
        tasks: [],
        staff: options.staff ?? true,
        fixtures: true,
        isPeter: options.isPeter,
        preview: options.preview ?? null,
        moveTargets: [],
        activity: [],
        resourceChoices: [],
        onBack: noop,
        onFixture: noop,
        mutations: { save: idle, setPublish: idle, attachTask: idle, detachTask: idle },
      }),
    ),
  );
}

describe('ship fixtures', () => {
  it('has a fixture for every ship state, each with an open pull request and its tasks Done', () => {
    for (const state of SHIP_FIXTURE_STATES) {
      const milestone = fixture(state);
      assert.equal(milestone.prUrl, PR, state);
      assert.equal(milestone.canClose, true, state);
      assert.equal(milestone.openCount, 0, state);
    }
    assert.equal(fixture('confirm').status, 'Ready to Ship');
    assert.equal(fixture('confirm').mergeRun, undefined);
    assert.deepEqual(fixture('merging').mergeRun, { state: 'merging' });
    assert.deepEqual(fixture('failed').mergeRun, { state: 'failed', reason: MERGE_DID_NOT_START, logUrl: LOG });
    assert.equal(fixture('shipped').status, 'Shipped');
    assert.deepEqual(fixture('shipped').mergeRun, { state: 'merged', deployable: true });
    assert.equal(fixture('shipped').deploy, 'not-deployed');
  });

  it('shows locked and the -staff states as other staff, the rest as Peter', () => {
    assert.equal(shipPreviewIsPeter('confirm'), true);
    assert.equal(shipPreviewIsPeter('failed'), true);
    assert.equal(shipPreviewIsPeter('locked'), false);
    assert.equal(shipPreviewIsPeter('failed-staff'), false);
    assert.equal(shipPreviewIsPeter(null), false);
  });
});

describe('statusTriggerLabel', () => {
  it('reads Merging… while the merge runs, even while a move saves', () => {
    assert.equal(statusTriggerLabel({ status: 'Ready to Ship', mergeRun: { state: 'merging' } }), SHIP_MERGING);
    assert.equal(statusTriggerLabel({ status: 'Ready to Ship', saving: true, mergeRun: { state: 'merging' } }), SHIP_MERGING);
  });

  it('reads the status with an ellipsis while a move saves', () => {
    assert.equal(statusTriggerLabel({ status: 'Building', saving: true }), 'Building…');
  });

  it('reads the status otherwise, including after a failed or finished merge', () => {
    assert.equal(statusTriggerLabel({ status: 'Planning' }), 'Planning');
    assert.equal(statusTriggerLabel({ status: 'Ready to Ship', mergeRun: null }), 'Ready to Ship');
    assert.equal(
      statusTriggerLabel({ status: 'Ready to Ship', mergeRun: { state: 'failed', reason: MERGE_DID_NOT_START } }),
      'Ready to Ship',
    );
    assert.equal(statusTriggerLabel({ status: 'Shipped', mergeRun: { state: 'merged', deployable: true } }), 'Shipped');
  });
});

describe('ShipNote', () => {
  it('draws nothing with no merge in hand', () => {
    assert.equal(renderToStaticMarkup(createElement(ShipNote, { run: null })), '');
  });

  it('draws nothing while the merge runs: the status trigger reads Merging…', () => {
    assert.equal(renderToStaticMarkup(createElement(ShipNote, { run: { state: 'merging' }, onRetry: noop })), '');
  });

  it('shows the failed merge with its reason, the log link and Retry for Peter', () => {
    const html = renderToStaticMarkup(
      createElement(ShipNote, { run: { state: 'failed', reason: MERGE_DID_NOT_START, logUrl: LOG }, onRetry: noop }),
    );
    assert.ok(html.includes(MERGE_FAILED));
    assert.ok(html.includes(MERGE_DID_NOT_START));
    assert.match(html, new RegExp(`<a[^>]*data-testid="ship-log"[^>]*href="${LOG}"[^>]*>${SHIP_VIEW_LOG}</a>`));
    assert.match(html, new RegExp(`data-testid="ship-retry"[^>]*>${SHIP_RETRY}</button>`));
  });

  it('gives other staff the failed merge with no Retry', () => {
    const html = renderToStaticMarkup(createElement(ShipNote, { run: { state: 'failed', reason: MERGE_DID_NOT_START, logUrl: LOG } }));
    assert.ok(html.includes(MERGE_DID_NOT_START));
    assert.ok(html.includes('ship-log'));
    assert.equal(html.includes('ship-retry'), false);
  });

  it('leaves the log link out until the workflow has one', () => {
    const html = renderToStaticMarkup(createElement(ShipNote, { run: { state: 'failed', reason: MERGE_DID_NOT_START }, onRetry: noop }));
    assert.equal(html.includes('ship-log'), false);
  });

  it('shows why a retry did not start', () => {
    const html = renderToStaticMarkup(
      createElement(ShipNote, { run: { state: 'failed', reason: MERGE_DID_NOT_START }, onRetry: noop, error: 'A merge is already running' }),
    );
    assert.match(html, /role="alert"[^>]*>A merge is already running</);
  });

  it('points a merged milestone at Deploy to main, or says only that it is on main', () => {
    const deploys = renderToStaticMarkup(createElement(ShipNote, { run: { state: 'merged', deployable: true } }));
    assert.ok(deploys.includes(SHIP_DEPLOY_NOTE));
    const plain = renderToStaticMarkup(createElement(ShipNote, { run: { state: 'merged', deployable: false } }));
    assert.ok(plain.includes(SHIP_ON_MAIN_NOTE));
    assert.equal(plain.includes('Deploy to main'), false);
  });
});

describe('ShipConfirm', () => {
  const html = (props: Record<string, unknown> = {}) =>
    renderToStaticMarkup(
      createElement(ShipConfirm, { milestoneName: 'Client portal approvals', prUrl: PR, onCancel: noop, onConfirm: noop, cover: true, ...props }),
    );

  it('names the milestone, links the pull request and says what the merge does', () => {
    const body = html();
    assert.ok(body.includes(SHIP_CONFIRM_TITLE));
    assert.ok(body.includes('Client portal approvals merges into main. Shipping counts as your approval.'));
    assert.match(body, new RegExp(`<a[^>]*data-testid="ship-confirm-pull"[^>]*href="${PR}"[^>]*>PR #212</a> into main · squash, branch deleted`));
    assert.ok(body.includes('Type check, lint and tests on the merged code'));
    assert.ok(body.includes(SHIP_CONFIRM_NOTE));
    assert.match(body, /data-testid="milestone-ship-submit"[^>]*>Ship</);
    assert.ok(body.includes('Cancel'));
  });

  it('locks both buttons while the merge starts and shows a refusal', () => {
    const busy = html({ busy: true });
    assert.match(busy, /<button[^>]*disabled=""[^>]*data-testid="milestone-ship-submit"[^>]*>Merging…</);
    const refused = html({ error: 'Shipping from the Portal is not set up yet' });
    assert.match(refused, /role="alert"[^>]*>Shipping from the Portal is not set up yet</);
  });
});

describe('StatusMenu Shipped option', () => {
  const menu = (props: Record<string, unknown>) =>
    renderToStaticMarkup(createElement(StatusMenu, { current: 'Ready to Ship', canClose: true, onPick: noop, onClose: noop, ...props }));
  const shipped = (html: string) => /<button[^>]*role="option"[^>]*>(?:(?!<\/button>).)*Shipped(?:(?!<\/button>).)*<\/button>/.exec(html)?.[0] ?? '';

  it('is disabled for other staff with PETER ONLY and Only Peter can ship', () => {
    for (const sheet of [false, true]) {
      const html = menu({ peterOnly: true, sheet });
      assert.match(shipped(html), /aria-disabled="true"/);
      assert.ok(shipped(html).includes(SHIP_PETER_ONLY_TAG));
      assert.ok(shipped(html).includes('data-icon="Lock"'));
      assert.match(html, new RegExp(`data-testid="milestone-status-hint"[^>]*>${SHIP_ONLY_PETER}<`));
    }
  });

  it('says Only Peter can ship even while tasks are open', () => {
    const html = menu({ peterOnly: true, canClose: false, openCount: 2 });
    assert.ok(shipped(html).includes(SHIP_PETER_ONLY_TAG));
    assert.equal(shipped(html).includes('2 OPEN'), false);
    assert.ok(html.includes(SHIP_ONLY_PETER));
  });

  it('stays a plain pick for Peter and on a milestone with no pull request', () => {
    const html = menu({ peterOnly: false });
    assert.equal(/aria-disabled/.test(shipped(html)), false);
    assert.equal(html.includes(SHIP_PETER_ONLY_TAG), false);
    assert.equal(html.includes(SHIP_ONLY_PETER), false);
  });
});

describe('milestone tile ship states', () => {
  it('opens the confirm step for Peter', () => {
    const html = tile(fixture('confirm'), { isPeter: true, shipPreview: 'confirm' });
    assert.ok(html.includes('milestone-ship-confirm'));
    assert.ok(html.includes('PR #212'));
    assert.equal(html.includes('data-testid="ship-note"'), false);
  });

  it('never opens the confirm step for other staff', () => {
    const html = tile(fixture('confirm'), { isPeter: false, shipPreview: 'confirm' });
    assert.equal(html.includes('milestone-ship-confirm'), false);
  });

  it('disables Shipped for other staff in the open menu', () => {
    const html = tile(fixture('locked'), { isPeter: false, stagePreview: 'menu' });
    assert.ok(html.includes(SHIP_PETER_ONLY_TAG));
    assert.ok(html.includes(SHIP_ONLY_PETER));
    const peter = tile(fixture('locked'), { isPeter: true, stagePreview: 'menu' });
    assert.equal(peter.includes(SHIP_PETER_ONLY_TAG), false);
  });

  it('keeps the plain pick on a milestone with no pull request', () => {
    const { prUrl: _prUrl, ...noPull } = fixture('locked');
    const html = tile(noPull as MilestoneRoadmapView, { isPeter: false, stagePreview: 'menu' });
    assert.equal(html.includes(SHIP_PETER_ONLY_TAG), false);
    assert.equal(html.includes(SHIP_ONLY_PETER), false);
  });

  for (const isPeter of [true, false]) {
    const who = isPeter ? 'Peter' : 'other staff';

    it(`locks the status and reads Merging… for ${who}`, () => {
      const html = tile(fixture('merging'), { isPeter, stagePreview: 'menu' });
      assert.match(html, new RegExp(`data-testid="milestone-status-chip"[^>]*>.*?data-testid="ship-merging"[^>]*>${SHIP_MERGING}<`));
      assert.ok(html.includes('data-testid="ship-merging-glyph"'));
      // The trigger reads Merging…, so no note sits below it.
      assert.equal(html.includes('data-testid="ship-note"'), false);
      assert.match(html, /data-testid="milestone-status-control"[^>]*data-locked="true"/);
      assert.match(html, /data-testid="milestone-status-chip"[^>]*aria-disabled="true"/);
      assert.match(html, /data-status="Ready to Ship"/);
      // The menu does not open while the merge runs, even when asked to.
      assert.equal(html.includes('milestone-status-menu'), false);
      assert.equal(html.includes('ship-retry'), false);
    });

    it(`shows the failed merge with its reason and log link for ${who}`, () => {
      const html = tile(fixture('failed'), { isPeter });
      assert.ok(html.includes(MERGE_FAILED));
      assert.ok(html.includes(MERGE_DID_NOT_START));
      assert.ok(html.includes(`href="${LOG}"`));
      assert.match(html, /data-status="Ready to Ship"/);
      assert.equal(html.includes('data-locked'), false);
      assert.equal(html.includes('data-testid="ship-retry"'), isPeter);
    });

    it(`shows the on-main line next to the deploy mark for ${who}`, () => {
      const html = tile(fixture('shipped'), { isPeter });
      assert.ok(html.includes(SHIP_DEPLOY_NOTE));
      assert.match(html, /data-testid="deploy-mark"[^>]*data-deploy="not-deployed"/);
      assert.match(html, /data-status="Shipped"/);
    });
  }

  it('shows a client none of it', () => {
    for (const state of ['merging', 'failed', 'shipped']) {
      const html = tile(fixture(state), { isPeter: false, staff: false, shipPreview: 'confirm' });
      assert.equal(html.includes('ship-note'), false, state);
      assert.equal(html.includes('milestone-ship-confirm'), false, state);
      assert.equal(html.includes(PR), false, state);
    }
  });
});

describe('play on Ready to Ship in the ship fixtures', () => {
  const play = (html: string) => /<button[^>]*data-testid="milestone-status-play"[^>]*>/.exec(html)?.[0] ?? '';

  for (const [where, render, chevron] of [
    ['tile', (m: MilestoneRoadmapView, isPeter: boolean) => tile(m, { isPeter }), 'milestone-status-chevron'],
    ['page', (m: MilestoneRoadmapView, isPeter: boolean) => page(m, { isPeter, preview: 'ship' }), 'milestone-status-edit-chevron'],
  ] as const) {
    it(`${where}: shows the play to Shipped in place of the chevron, live for Peter`, () => {
      const html = render(fixture('confirm'), true);
      assert.match(play(html), /data-next="Shipped"/);
      assert.match(play(html), /aria-label="Move to Shipped"/);
      assert.equal(/aria-disabled/.test(play(html)), false);
      assert.equal(html.includes(`data-testid="${chevron}"`), false);
    });

    it(`${where}: disables it with Only Peter can ship for other staff`, () => {
      const html = render(fixture('locked'), false);
      assert.match(play(html), /aria-disabled="true"/);
      assert.match(html, new RegExp(`data-testid="milestone-status-play-tip"[^>]*>${SHIP_ONLY_PETER}<`));
      assert.equal(html.includes(`data-testid="${chevron}"`), false);
    });

    it(`${where}: hides it while the merge runs`, () => {
      assert.equal(play(render(fixture('merging'), true)), '');
    });
  }
});

describe('milestone page ship states', () => {
  it('opens the confirm step for Peter only', () => {
    assert.ok(page(fixture('confirm'), { isPeter: true, preview: 'ship-confirm' }).includes('milestone-ship-confirm'));
    assert.equal(page(fixture('confirm'), { isPeter: false, preview: 'ship-confirm' }).includes('milestone-ship-confirm'), false);
  });

  for (const isPeter of [true, false]) {
    const who = isPeter ? 'Peter' : 'other staff';

    it(`reads Merging… for ${who}`, () => {
      const html = page(fixture('merging'), { isPeter });
      assert.match(html, new RegExp(`data-testid="milestone-status"[^>]*>${SHIP_MERGING}<`));
      assert.ok(html.includes('data-testid="ship-merging-glyph"'));
      assert.equal(html.includes('data-testid="ship-note"'), false);
    });

    it(`shows the failed merge for ${who}, with Retry for Peter alone`, () => {
      const html = page(fixture('failed'), { isPeter });
      assert.ok(html.includes(MERGE_DID_NOT_START));
      assert.ok(html.includes(`href="${LOG}"`));
      assert.equal(html.includes('data-testid="ship-retry"'), isPeter);
    });

    it(`shows the on-main line for ${who}`, () => {
      const html = page(fixture('shipped'), { isPeter });
      assert.ok(html.includes(SHIP_DEPLOY_NOTE));
      assert.match(html, /data-testid="deploy-mark"/);
    });
  }

  it('shows a client none of it', () => {
    const html = page(fixture('failed'), { isPeter: false, staff: false });
    assert.equal(html.includes('ship-note'), false);
    assert.equal(html.includes(MERGE_FAILED), false);
  });
});
