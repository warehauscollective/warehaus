import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  LOCAL_PREVIEW_NOT_RUNNING_STATUS,
  LOCAL_PREVIEW_RECIPE_OFF_REASON,
  LOCAL_PREVIEW_NOT_YOURS,
  LOCAL_PREVIEW_START_AGAIN_REFUSED,
  hostedPreview,
  localPreviewClaimPatch,
  localPreviewReportDecision,
  localPreviewSetupNeeded,
  localPreviewStaffLinkPatch,
  localPreviewStartAgainDecision,
  localPreviewStopPatch,
  localPreviewStopReason,
  readLocalPreviewReport,
  type LocalPreviewRow,
} from './localPreview';

const DEFAULT = 'http://localhost:3100/';

function report(state: string, port?: number, reason?: string) {
  const read = readLocalPreviewReport({ state, port, reason });
  assert.ok(read);
  return read;
}

describe('local preview claim', () => {
  it('a protocol 8 runner becomes the host and the preview starts', () => {
    assert.deepEqual(localPreviewClaimPatch({ status: 'Building' }, { runnerId: 'studio-mini', automatic: true, defaultUrl: DEFAULT }), {
      localPreviewRunnerId: 'studio-mini',
      localPreviewHost: 'studio-mini',
      localPreviewState: 'starting',
      localPreviewReason: undefined,
    });
  });

  it('writes nothing while the same runner starts or runs it', () => {
    for (const state of ['starting', 'live'] as const) {
      const row: LocalPreviewRow = { status: 'Building', localPreviewRunnerId: 'studio-mini', localPreviewState: state };
      assert.equal(localPreviewClaimPatch(row, { runnerId: 'studio-mini', automatic: true, defaultUrl: DEFAULT }), null);
    }
  });

  it('starts again after it stopped, when the milestone is back in Building', () => {
    const row: LocalPreviewRow = { status: 'Building', localPreviewRunnerId: 'studio-mini', localPreviewState: 'stopped', localPreviewReason: 'Milestone moved back to Planning' };
    assert.equal(localPreviewClaimPatch(row, { runnerId: 'studio-mini', automatic: true, defaultUrl: DEFAULT })?.localPreviewState, 'starting');
  });

  it('an older runner gets the default link only when none is stored', () => {
    assert.deepEqual(localPreviewClaimPatch({ status: 'Building' }, { runnerId: 'old', automatic: false, defaultUrl: DEFAULT }), { localPreviewUrl: DEFAULT });
    assert.equal(
      localPreviewClaimPatch({ status: 'Building', localPreviewUrl: 'http://localhost:3200/' }, { runnerId: 'old', automatic: false, defaultUrl: DEFAULT }),
      null,
    );
  });

  it('writes nothing outside Building', () => {
    assert.equal(localPreviewClaimPatch({ status: 'Ready to Ship' }, { runnerId: 'r', automatic: true, defaultUrl: DEFAULT }), null);
  });
});

describe('local preview report', () => {
  const live: LocalPreviewRow = {
    status: 'Building',
    localPreviewRunnerId: 'studio-mini',
    localPreviewState: 'live',
    localPreviewPort: 3101,
    localPreviewUrl: 'http://localhost:3101/',
    localPreviewSource: 'runner',
  };

  it('reads only a real report', () => {
    assert.equal(readLocalPreviewReport({ state: 'running' }), null);
    assert.equal(readLocalPreviewReport({ state: 'live' }), null);
    assert.equal(readLocalPreviewReport({ state: 'live', port: 80 }), null);
    assert.equal(readLocalPreviewReport({ state: 'live', port: 3100.5 }), null);
    assert.deepEqual(readLocalPreviewReport({ state: 'failed', reason: '  npm install\n failed ' }), { state: 'failed', port: null, reason: 'npm install failed' });
  });

  it('writes the state, port and link on the first live report', () => {
    const row: LocalPreviewRow = { status: 'Building', localPreviewRunnerId: 'studio-mini', localPreviewState: 'starting' };
    assert.deepEqual(localPreviewReportDecision(row, 'studio-mini', report('live', 3101)), {
      ok: true,
      patch: { localPreviewState: 'live', localPreviewPort: 3101, localPreviewUrl: 'http://localhost:3101/', localPreviewSource: 'runner' },
    });
  });

  it('writes nothing when nothing changed', () => {
    assert.deepEqual(localPreviewReportDecision(live, 'studio-mini', report('live', 3101)), { ok: true, patch: null });
  });

  it('writes only what changed', () => {
    assert.deepEqual(localPreviewReportDecision(live, 'studio-mini', report('failed', undefined, 'Port in use')), {
      ok: true,
      patch: { localPreviewState: 'failed', localPreviewReason: 'Port in use' },
    });
    assert.deepEqual(localPreviewReportDecision(live, 'studio-mini', report('live', 3102)), {
      ok: true,
      patch: { localPreviewPort: 3102, localPreviewUrl: 'http://localhost:3102/' },
    });
  });

  it('never overwrites a link staff typed by hand', () => {
    const staff: LocalPreviewRow = { ...live, localPreviewState: 'starting', localPreviewUrl: 'http://localhost:3200/', localPreviewSource: 'staff' };
    const decision = localPreviewReportDecision(staff, 'studio-mini', report('live', 3105));
    assert.deepEqual(decision, { ok: true, patch: { localPreviewState: 'live', localPreviewPort: 3105 } });
  });

  it('hears only the runner that hosts the preview', () => {
    assert.deepEqual(localPreviewReportDecision(live, 'other-mac', report('stopped')), { ok: false, status: 403, error: LOCAL_PREVIEW_NOT_YOURS });
    assert.deepEqual(localPreviewReportDecision({ status: 'Building' }, 'studio-mini', report('stopped')), {
      ok: false,
      status: 403,
      error: LOCAL_PREVIEW_NOT_YOURS,
    });
  });

  it('takes no Starting or Live once the milestone left Building and Ready to Ship', () => {
    const parked: LocalPreviewRow = { ...live, status: 'Parked', localPreviewState: 'stopped', localPreviewReason: 'Milestone moved to Parked' };
    assert.deepEqual(localPreviewReportDecision(parked, 'studio-mini', report('live', 3101)), {
      ok: false,
      status: 409,
      error: LOCAL_PREVIEW_NOT_RUNNING_STATUS,
    });
    assert.equal(localPreviewReportDecision(parked, 'studio-mini', report('stopped', undefined, 'Milestone moved to Parked')).ok, true);
  });
});

describe('local preview stops', () => {
  it('a move out of Building and Ready to Ship stops it, with the reason', () => {
    assert.equal(localPreviewStopReason('Building'), null);
    assert.equal(localPreviewStopReason('Ready to Ship'), null);
    assert.equal(localPreviewStopReason('Shipped'), 'Milestone moved to Shipped');
    assert.equal(localPreviewStopReason('Parked'), 'Milestone moved to Parked');
    assert.equal(localPreviewStopReason('Planning'), 'Milestone moved back to Planning');
    assert.equal(localPreviewStopReason('Awaiting Go'), 'Milestone moved back to Awaiting Go');
  });

  it('writes only a Starting or Live preview', () => {
    assert.deepEqual(localPreviewStopPatch({ status: 'Shipped', localPreviewState: 'live' }, 'Runner paused'), {
      localPreviewState: 'stopped',
      localPreviewReason: 'Runner paused',
    });
    assert.equal(localPreviewStopPatch({ status: 'Shipped', localPreviewState: 'stopped' }, 'Runner paused'), null);
    assert.equal(localPreviewStopPatch({ status: 'Shipped', localPreviewState: 'failed' }, 'Runner paused'), null);
    assert.equal(localPreviewStopPatch({ status: 'Shipped' }, 'Runner paused'), null);
  });

  it('a stopped preview leaves the runner list', () => {
    const row = { _id: 'm1', branch: 'milestone/a', status: 'Building', localPreviewState: 'live' as const, localPreviewPort: 3100 };
    assert.deepEqual(hostedPreview(row), { milestoneId: 'm1', branch: 'milestone/a', state: 'live', port: 3100, restartAt: null });
    assert.equal(hostedPreview({ ...row, localPreviewState: 'stopped' }), null);
    assert.equal(hostedPreview({ ...row, status: 'Shipped' }), null);
  });
});

describe('local preview staff actions', () => {
  it('Start again only at Building and Ready to Ship, on a preview that is not running', () => {
    const row: LocalPreviewRow = { status: 'Ready to Ship', localPreviewRunnerId: 'studio-mini', localPreviewState: 'stopped', localPreviewReason: 'Oldest preview stopped' };
    assert.deepEqual(localPreviewStartAgainDecision(row, 5), {
      ok: true,
      patch: { localPreviewState: 'starting', localPreviewReason: undefined, localPreviewRestartAt: 5 },
    });
    assert.deepEqual(localPreviewStartAgainDecision({ ...row, localPreviewState: 'live' }, 5), { ok: true, patch: null });
    assert.deepEqual(localPreviewStartAgainDecision({ ...row, status: 'Parked' }, 5), { ok: false, reason: LOCAL_PREVIEW_START_AGAIN_REFUSED });
    assert.equal(localPreviewStartAgainDecision({ status: 'Building' }, 5).ok, false);
  });

  it('a typed link is the staff link; clearing it hands it back', () => {
    assert.deepEqual(localPreviewStaffLinkPatch('http://localhost:3200/'), { localPreviewUrl: 'http://localhost:3200/', localPreviewSource: 'staff' });
    assert.deepEqual(localPreviewStaffLinkPatch(null), { localPreviewUrl: undefined, localPreviewSource: undefined });
  });
});

describe('local preview None (no local preview for this project)', () => {
  const none: LocalPreviewRow = {
    status: 'Building',
    localPreviewRunnerId: 'studio-mini',
    localPreviewState: 'none',
    localPreviewReason: 'The Runner setup is missing',
  };

  it('reads a None report and writes the state and reason, never a port or link', () => {
    const row: LocalPreviewRow = { status: 'Building', localPreviewRunnerId: 'studio-mini', localPreviewState: 'starting' };
    assert.deepEqual(localPreviewReportDecision(row, 'studio-mini', report('none', undefined, 'The Runner setup is missing')), {
      ok: true,
      patch: { localPreviewState: 'none', localPreviewReason: 'The Runner setup is missing' },
    });
    const stale: LocalPreviewRow = { ...row, localPreviewPort: 3101 };
    const decision = localPreviewReportDecision(stale, 'studio-mini', report('none', undefined, LOCAL_PREVIEW_RECIPE_OFF_REASON));
    assert.ok(decision.ok);
    assert.equal(decision.patch?.localPreviewUrl, undefined);
    assert.deepEqual(localPreviewReportDecision(none, 'studio-mini', report('none', undefined, 'The Runner setup is missing')), { ok: true, patch: null });
  });

  it('takes no None once the milestone left Building and Ready to Ship', () => {
    assert.deepEqual(localPreviewReportDecision({ ...none, status: 'Shipped', localPreviewState: 'stopped' }, 'studio-mini', report('none')), {
      ok: false,
      status: 409,
      error: LOCAL_PREVIEW_NOT_RUNNING_STATUS,
    });
  });

  it('stays in the runner list so the runner checks its setup again', () => {
    const row = { ...none, _id: 'm1', branch: 'milestone/a' };
    assert.deepEqual(hostedPreview(row), { milestoneId: 'm1', branch: 'milestone/a', state: 'none', port: null, restartAt: null });
    assert.equal(hostedPreview({ ...row, status: 'Shipped' }), null);
  });

  it('a claim by the same runner writes nothing; another runner takes it over', () => {
    assert.equal(localPreviewClaimPatch(none, { runnerId: 'studio-mini', automatic: true, defaultUrl: DEFAULT }), null);
    assert.equal(localPreviewClaimPatch(none, { runnerId: 'other', automatic: true, defaultUrl: DEFAULT })?.localPreviewState, 'starting');
  });

  it('stops with the milestone or the runner, so it leaves the runner scan', () => {
    assert.deepEqual(localPreviewStopPatch(none, 'Milestone moved to Shipped'), {
      localPreviewState: 'stopped',
      localPreviewReason: 'Milestone moved to Shipped',
    });
  });

  it('Start again writes nothing: the runner checks the setup by itself', () => {
    assert.deepEqual(localPreviewStartAgainDecision(none, 5), { ok: true, patch: null });
  });

  it('tells a missing setup from a recipe that turns the preview off', () => {
    assert.equal(localPreviewSetupNeeded(LOCAL_PREVIEW_RECIPE_OFF_REASON), false);
    assert.equal(localPreviewSetupNeeded('The Runner setup is missing'), true);
    assert.equal(localPreviewSetupNeeded(null), true);
  });
});
