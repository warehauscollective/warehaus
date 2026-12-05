/**
 * Drift TL, vendored from Dot Matrix (registry item `dotm-3x3-3`).
 * Source: https://dotmatrix.zzzzshawn.cloud/  Repo: https://github.com/zzzzshawn/matrix
 *
 * Copyright (c) 2026 dot-matrix contributors.
 * Used under the dot-matrix license (https://github.com/zzzzshawn/matrix/blob/main/LICENSE):
 * use in commercial and non-commercial products is permitted; publishing or
 * selling this component as a standalone reusable component is not.
 *
 * Trimmed to the one animation the Portal uses: the 3x3 diagonal wave from the
 * top-left corner, retimed to the Figma spec on Atom/Indicator/Building
 * (1302:28943, milestone Building Dot Matrix, 2026-12-05): three diagonal
 * bands, unlit 0.5, lit 1.0, a 1200ms cycle at speed 1 with bands 200ms apart
 * and a 400ms rest before the sweep repeats. The keyframes and timing live in
 * `src/styles/global.css` under `.dmx-drift`. The still frame (reduced motion)
 * is Figma's still-drift: every dot at full opacity.
 */
'use client';

import { useEffect, useState, type CSSProperties } from 'react';

const N = 3;
/** Playback speed. The CSS cycle is 1200ms / speed; Figma times it at 1. */
const SPEED = 1;
/** Still-frame opacity of the brightest dots, from Figma's still-drift frame. */
const STILL_PEAK = 1;
/** Lowest still-frame opacity. Figma's still-drift lights every dot fully. */
const STILL_FLOOR = 1;

/**
 * The diagonal band of a dot, 0 (top-left) to 2 (bottom-right), as in Figma:
 * band 0 = dots 1-1, 1-2, 2-1; band 1 = 1-3, 2-2, 3-1; band 2 = 2-3, 3-2, 3-3.
 * The CSS delays each band by band x 200ms.
 */
export function driftPath(index: number): number {
  const row = Math.floor(index / N);
  const col = index % N;
  const diagonal = row + col;
  return diagonal <= 1 ? 0 : diagonal === 2 ? 1 : 2;
}

/** Still-frame opacity: Figma's still-drift frame, never below the floor. */
export function driftStillOpacity(index: number): number {
  return Math.round(Math.max(STILL_FLOOR, (driftPath(index) / 2) * STILL_PEAK) * 100) / 100;
}

/**
 * Dot, gap and inset for a grid `size` px square, all whole pixels so no dot
 * lands on a half pixel and blurs. Figma draws dots a quarter of the frame
 * with gaps of half a dot (3px dots, 1.5px gaps at 12px); here the dot is a
 * quarter of the frame rounded, kept small enough to leave at least a 1px gap,
 * the gap is the whole pixels left over, and the inset is the whole-pixel
 * margin that centres the grid in the frame (any odd pixel goes right and
 * bottom). 12px: 3px dots, 1px gaps. 14px: 4px dots, 1px gaps.
 */
export function driftLayout(size: number): { dot: number; gap: number; inset: number } {
  const dot = Math.max(1, Math.min(Math.round(size / 4), Math.floor((size - 2) / 3)));
  const gap = Math.max(0, Math.floor((size - 3 * dot) / 2));
  const inset = Math.max(0, Math.floor((size - 3 * dot - 2 * gap) / 2));
  return { dot, gap, inset };
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return reduced;
}

/**
 * The Drift TL dot grid. `color` is a CSS color, usually a token var such as
 * `var(--info)`. Under prefers-reduced-motion, or with `still`, it renders a
 * still dot grid (the CSS also stops the animation under reduced motion, so
 * the server markup never flashes motion). Decorative: the parent carries the
 * role and label.
 */
export function DotMatrixDrift({
  size = 12,
  color = 'currentColor',
  still = false,
  className,
}: {
  size?: number;
  color?: string;
  still?: boolean;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const isStill = still || reduced;
  const { dot, gap, inset } = driftLayout(size);
  const style = {
    width: size,
    height: size,
    gap,
    padding: inset ? `${inset}px 0 0 ${inset}px` : undefined,
    color,
    '--dmx-speed': 1 / SPEED,
    '--dmx-dot': `${dot}px`,
  } as CSSProperties;
  return (
    <span
      className={className ? `dmx-drift ${className}` : 'dmx-drift'}
      data-testid="dot-matrix-drift"
      data-still={isStill ? 'true' : undefined}
      aria-hidden="true"
      style={style}
    >
      {Array.from({ length: N * N }, (_, index) => (
        <span
          key={index}
          className="dmx-drift-dot"
          style={{ '--dmx-path': driftPath(index), '--dmx-still': driftStillOpacity(index) } as CSSProperties}
        />
      ))}
    </span>
  );
}
