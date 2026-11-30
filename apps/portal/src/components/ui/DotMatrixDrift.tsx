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
 * top-left corner (`createDiagonalWave3Component(..., 'tl-br')`), with its
 * `dmx-ripple-3` keyframes, 1500ms cycle and default speed 1.15. The timing and
 * opacity steps live in `src/styles/global.css` under `.dmx-drift`.
 */
'use client';

import { useEffect, useState, type CSSProperties } from 'react';

const N = 3;
/** Drift TL's default speed. The CSS cycle is 1500ms / speed. */
const SPEED = 1.15;
/** Still-frame opacity of the brightest band, from the source's idle frame. */
const STILL_PEAK = 0.88;
/** Floor so the top-left dot still reads in the still frame. */
const STILL_FLOOR = 0.16;

/** The diagonal band of a dot, 0 (top-left) to 1 (bottom-right). */
export function driftPath(index: number): number {
  const row = Math.floor(index / N);
  const col = index % N;
  return (row + col) / (2 * (N - 1));
}

/** Still-frame opacity: the idle gradient from the source, with a visible floor. */
export function driftStillOpacity(index: number): number {
  return Math.round(Math.max(STILL_FLOOR, driftPath(index) * STILL_PEAK) * 100) / 100;
}

/** Dot and gap for a grid `size` px square: four dots across, gaps half a dot. */
export function driftLayout(size: number): { dot: number; gap: number } {
  const dot = size / 4;
  return { dot, gap: dot / 2 };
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
  const { dot, gap } = driftLayout(size);
  const style = {
    width: size,
    height: size,
    gap,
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
