import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  TILE_ORIGIN_TTL_MS,
  TILE_SCALE_MAX,
  TILE_SCALE_MIN,
  clearTileOrigin,
  rememberTileOrigin,
  routeEnter,
  takeTileOrigin,
  tileGrowFrom,
} from './routeTransition';

describe('route transition rules', () => {
  it('does nothing on the first key or the same key', () => {
    assert.equal(routeEnter({ prevKey: null, nextKey: 'list', tabActive: true, hasTile: true }), 'none');
    assert.equal(routeEnter({ prevKey: 'list', nextKey: 'list', tabActive: true, hasTile: false }), 'none');
  });

  it('fades in and rises on a route change inside the visible tab', () => {
    assert.equal(routeEnter({ prevKey: 'list', nextKey: 'project:p1', tabActive: true, hasTile: false }), 'page');
    assert.equal(routeEnter({ prevKey: 'project:p1', nextKey: 'list', tabActive: true, hasTile: false }), 'page');
  });

  it('grows from a clicked tile', () => {
    assert.equal(routeEnter({ prevKey: 'list', nextKey: 'project:p1', tabActive: true, hasTile: true }), 'tile');
  });

  it('leaves a tab change to the swipe track unless a tile opened it', () => {
    assert.equal(routeEnter({ prevKey: 'list', nextKey: 'project:p1', tabActive: false, hasTile: false }), 'skip');
    assert.equal(routeEnter({ prevKey: 'list', nextKey: 'project:p1', tabActive: false, hasTile: true }), 'wait');
  });

  it('hands the motion to the task modal when suppressed', () => {
    assert.equal(
      routeEnter({ prevKey: 'list', nextKey: 'project:p1', tabActive: true, hasTile: true, suppress: true }),
      'skip',
    );
  });
});

describe('tile origin', () => {
  it('is taken once', () => {
    rememberTileOrigin({ left: 10, top: 20, width: 300, height: 90 }, 1000);
    assert.deepEqual(takeTileOrigin(1100), { left: 10, top: 20, width: 300, height: 90 });
    assert.equal(takeTileOrigin(1100), null);
  });

  it('expires', () => {
    rememberTileOrigin({ left: 0, top: 0, width: 10, height: 10 }, 1000);
    assert.equal(takeTileOrigin(1000 + TILE_ORIGIN_TTL_MS + 1), null);
    rememberTileOrigin({ left: 0, top: 0, width: 10, height: 10 }, 1000);
    clearTileOrigin();
    assert.equal(takeTileOrigin(1001), null);
  });

  it('grows from the tile centre with a clamped scale', () => {
    const surface = { left: 100, top: 50, width: 1000, height: 800 };
    const row = tileGrowFrom({ left: 100, top: 250, width: 1000, height: 90 }, surface);
    assert.deepEqual(row, { originX: 500, originY: 245, scale: TILE_SCALE_MAX });
    const small = tileGrowFrom({ left: 300, top: 100, width: 200, height: 60 }, surface);
    assert.equal(small.scale, TILE_SCALE_MIN);
    assert.equal(small.originX, 300);
    assert.equal(small.originY, 80);
  });

  it('keeps the origin inside the surface', () => {
    const grow = tileGrowFrom({ left: -500, top: 5000, width: 100, height: 40 }, { left: 0, top: 0, width: 400, height: 300 });
    assert.equal(grow.originX, 0);
    assert.equal(grow.originY, 300);
  });
});
