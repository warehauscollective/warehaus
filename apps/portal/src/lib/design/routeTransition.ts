/**
 * Pure rules for Portal route transitions (no React, no DOM writes).
 *
 * The Portal's route pages render nothing: every tab's content lives in
 * PortalSwipeWorkspace, so a Next `template.tsx` would only animate hidden
 * children. Instead each tab panel wraps its content in PortalRouteSurface,
 * and the content publishes a route key (list, project id, resource id).
 * A key change inside the visible tab animates the surface. A tab change is
 * the swipe track's job, so it never animates here unless a tile was clicked.
 */

export type Rect = { left: number; top: number; width: number; height: number };

/** A clicked tile older than this no longer drives a transition. */
export const TILE_ORIGIN_TTL_MS = 800;

/** Smallest and largest starting scale for the tile-to-full-view grow. */
export const TILE_SCALE_MIN = 0.88;
export const TILE_SCALE_MAX = 0.97;

let lastTile: { rect: Rect; at: number } | null = null;

/** Record the tile the user just clicked, so the next view grows from it. */
export function rememberTileOrigin(rect: Rect, now: number = Date.now()): void {
  lastTile = { rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }, at: now };
}

/** Take the clicked tile once. Returns null when none or when it is stale. */
export function takeTileOrigin(now: number = Date.now()): Rect | null {
  const tile = lastTile;
  lastTile = null;
  if (!tile || now - tile.at > TILE_ORIGIN_TTL_MS || now < tile.at) return null;
  return tile.rect;
}

/** Drop a remembered tile without using it. */
export function clearTileOrigin(): void {
  lastTile = null;
}

export type RouteEnter = 'none' | 'skip' | 'wait' | 'page' | 'tile';

/**
 * What a surface does when its content publishes a key.
 * - none: first key or same key, nothing changed.
 * - skip: changed, but another surface owns the motion (a modal, or the tab swipe).
 * - wait: changed in a tab that is not active yet, from a tile click; run when the tab shows.
 * - page: fade in and rise.
 * - tile: grow from the clicked tile.
 */
export function routeEnter({
  prevKey,
  nextKey,
  tabActive,
  hasTile,
  suppress = false,
}: {
  prevKey: string | null;
  nextKey: string;
  tabActive: boolean;
  hasTile: boolean;
  suppress?: boolean;
}): RouteEnter {
  if (prevKey === null || prevKey === nextKey) return 'none';
  if (suppress) return 'skip';
  if (!tabActive) return hasTile ? 'wait' : 'skip';
  return hasTile ? 'tile' : 'page';
}

/**
 * Transform origin (relative to the surface) and starting scale so the surface
 * appears to grow out of the clicked tile. The scale is clamped so a small
 * row does not shrink the whole page to a speck.
 */
export function tileGrowFrom(tile: Rect, surface: Rect): { originX: number; originY: number; scale: number } {
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  const originX = clamp(tile.left + tile.width / 2 - surface.left, 0, Math.max(0, surface.width));
  const originY = clamp(tile.top + tile.height / 2 - surface.top, 0, Math.max(0, surface.height));
  const ratio = surface.width > 0 ? tile.width / surface.width : 1;
  const scale = clamp(Number.isFinite(ratio) ? ratio : 1, TILE_SCALE_MIN, TILE_SCALE_MAX);
  return { originX, originY, scale };
}
