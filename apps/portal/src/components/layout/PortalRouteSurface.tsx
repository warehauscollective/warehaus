'use client';

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from 'react';
import { animate } from 'motion/react';
import type { PortalTab } from '@warehaus/logic/portal';
import { usePortalTab } from '@/components/providers/PortalTabProvider';
import {
  MOTION_DURATION,
  MOTION_SPRING,
  MOTION_TRANSITION,
  PAGE_RISE_PX,
  useReducedMotionSafe,
} from '@/lib/design/motion';
import {
  TILE_ORIGIN_TTL_MS,
  rememberTileOrigin,
  routeEnter,
  takeTileOrigin,
  tileGrowFrom,
  type Rect,
} from '@/lib/design/routeTransition';

type Publish = (key: string, options: { suppress: boolean }) => void;

const RouteSurfaceContext = createContext<Publish | null>(null);

/** Remember a clicked tile so the view it opens grows out of it. */
export function rememberTileElement(element: Element | null): void {
  if (!element) return;
  rememberTileOrigin(element.getBoundingClientRect());
}

/**
 * Tab content calls this with the view it shows (list, project id, resource
 * id). A change animates the tab's surface. `suppress` hands the motion to
 * something else, such as the task modal.
 */
export function useRouteSurfaceKey(key: string, options: { suppress?: boolean } = {}): void {
  const publish = useContext(RouteSurfaceContext);
  const suppress = options.suppress === true;
  useLayoutEffect(() => {
    publish?.(key, { suppress });
  }, [publish, key, suppress]);
}

/**
 * Wraps one tab panel's content. The sidebar, dock and shell stay outside,
 * so the chrome stays still. Route changes inside the visible tab fade in and
 * rise; a tile click grows the view from the tile. A tab change belongs to
 * the swipe track and is not animated here, except when a tile on another
 * tab opened this view. No remount: the content keeps its state and scroll.
 */
export function PortalRouteSurface({ tab, children }: { tab: PortalTab; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const { activeTab, panelRefs } = usePortalTab();
  const reduced = useReducedMotionSafe();
  const live = useRef({
    key: null as string | null,
    active: activeTab === tab,
    reduced,
    waiting: null as { tile: Rect; at: number } | null,
    stop: null as (() => void) | null,
    timer: 0,
  });

  const release = useCallback(() => {
    const state = live.current;
    state.waiting = null;
    if (state.timer) window.clearTimeout(state.timer);
    state.timer = 0;
  }, []);

  const run = useCallback(
    (kind: 'page' | 'tile', tile: Rect | null) => {
      const el = ref.current;
      if (!el) return;
      live.current.stop?.();
      const reset = () => {
        el.style.opacity = '';
        el.style.transform = '';
        el.style.transformOrigin = '';
      };
      let controls: ReturnType<typeof animate>;
      if (live.current.reduced) {
        controls = animate(el, { opacity: [0, 1] }, { duration: MOTION_DURATION.fast });
      } else if (kind === 'tile' && tile) {
        const rect = el.getBoundingClientRect();
        // While the tab is still switching the panel sits off screen; measure
        // where the surface lands once the track pins it.
        const panel = panelRefs[tab]?.current;
        const track = panel?.parentElement;
        const shift = panel && track ? track.getBoundingClientRect().left - panel.getBoundingClientRect().left : 0;
        const grow = tileGrowFrom(tile, {
          left: rect.left + shift,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        });
        el.style.transformOrigin = `${grow.originX}px ${grow.originY}px`;
        controls = animate(
          el,
          { opacity: [0, 1], scale: [grow.scale, 1] },
          { scale: MOTION_SPRING.layout, opacity: MOTION_TRANSITION.base },
        );
      } else {
        controls = animate(el, { opacity: [0, 1], y: [PAGE_RISE_PX, 0] }, MOTION_TRANSITION.slow);
      }
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (live.current.stop === stop) live.current.stop = null;
        reset();
      };
      const stop = () => {
        controls.stop();
        finish();
      };
      live.current.stop = stop;
      void controls.then(finish);
    },
    [panelRefs, tab],
  );

  const publish = useCallback<Publish>(
    (key, { suppress }) => {
      const state = live.current;
      const prevKey = state.key;
      if (prevKey === key) return;
      state.key = key;
      const tile = prevKey === null ? null : takeTileOrigin();
      if (state.waiting && ref.current) ref.current.style.opacity = '';
      release();
      const enter = routeEnter({ prevKey, nextKey: key, tabActive: state.active, hasTile: tile !== null, suppress });
      if (enter === 'page') run('page', null);
      else if (enter === 'tile') run('tile', tile);
      else if (enter === 'wait' && tile) {
        state.waiting = { tile, at: Date.now() };
        // Hide now so the view never flashes in before its tab shows.
        if (ref.current) ref.current.style.opacity = '0';
        // A held view whose tab never shows must not stay hidden.
        state.timer = window.setTimeout(() => {
          if (!live.current.waiting) return;
          release();
          if (ref.current) ref.current.style.opacity = '';
        }, TILE_ORIGIN_TTL_MS);
      }
    },
    [release, run],
  );

  // Runs after the content's publish in the same commit, so publish sees the
  // tab as it was before this render.
  useLayoutEffect(() => {
    const state = live.current;
    state.reduced = reduced;
    state.active = activeTab === tab;
    const waiting = state.waiting;
    if (!waiting) return;
    if (Date.now() - waiting.at > TILE_ORIGIN_TTL_MS) {
      release();
      if (ref.current) ref.current.style.opacity = '';
      return;
    }
    if (state.active) {
      release();
      run('tile', waiting.tile);
    }
  }, [activeTab, tab, reduced, release, run]);

  useLayoutEffect(() => {
    const state = live.current;
    return () => {
      state.stop?.();
      if (state.timer) window.clearTimeout(state.timer);
    };
  }, []);

  return (
    <RouteSurfaceContext.Provider value={publish}>
      <div ref={ref} data-route-surface={tab} className="flex min-h-0 min-w-0 flex-1 flex-col">
        {children}
      </div>
    </RouteSurfaceContext.Provider>
  );
}
