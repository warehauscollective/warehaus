/**
 * Ten 3x3 loaders vendored from Dot Matrix (registry items `dotm-3x3-*`).
 * Source: https://dotmatrix.zzzzshawn.cloud/  Repo: https://github.com/zzzzshawn/matrix
 *
 * Copyright (c) 2026 dot-matrix contributors.
 * Used under the dot-matrix license (https://github.com/zzzzshawn/matrix/blob/main/LICENSE):
 * use in commercial and non-commercial products is permitted; publishing or
 * selling this component as a standalone reusable component is not.
 *
 * Milestone Dot Matrix Animation (2026-12-05): every Portal dot matrix plays
 * one of ten 3x3 loaders, picked at random per mount and looped, in the
 * neutral foreground token (`--fg`: near-black in Light, the light neutral in
 * Dark). The per-dot orders and delay formulas below are taken from the
 * registry source (`loaders/core/grid-paths-3.ts`, `loaders/loaders/dotm-3x3-*.tsx`,
 * `loaders/styles.css`) with the registry's base cycle (1500ms) and each item's
 * default speed folded in. The keyframes, with literal opacities from the
 * registry's 3x3 range (base 0.06, mid 0.32, peak 1), live in
 * `src/styles/global.css` under `.dmx`. Under reduced motion, or with
 * `still`, every dot holds at full opacity (Figma still-drift).
 */
'use client';

import { useEffect, useState, type CSSProperties } from 'react';

const N = 3;
const CELLS = N * N;
/** The registry's base loop (`--dmx-cycle` on `.dmx-matrix-3`). */
const CYCLE_MS = 1500;

export type DotMatrixAnimation =
  | 'core-echo'
  | 'column-flux'
  | 'square-spiral'
  | 'drift-tl'
  | 'drift-tr'
  | 'drift-br'
  | 'drift-bl'
  | 'frame-chase'
  | 'serpent'
  | 'echo-rings';

export type DotMatrixAnimationSpec = {
  slug: DotMatrixAnimation;
  title: string;
  /** The registry item the timing comes from. */
  registry: string;
  /** Per-dot animation delay in whole ms, row-major (index = row * 3 + col). */
  delays: readonly number[];
  /** Row-major index of a dot that runs the core pulse instead (Frame Chase centre). */
  core?: number;
};

const row = (index: number) => Math.floor(index / N);
const col = (index: number) => index % N;
/** Manhattan distance from the centre, 0 to 2 (patterns-3 `manhattanDistance3`). */
const ring = (index: number) => Math.abs(row(index) - 1) + Math.abs(col(index) - 1);

/** grid-paths-3 `buildSpiralInwardOrderToIndexMap3`: clockwise from top-left, inward. */
const SPIRAL_ORDER = [0, 1, 2, 7, 8, 3, 6, 5, 4];
/** grid-paths-3 `buildSnakeOrderToIndexMap3`: rows alternate left-right, right-left. */
const SNAKE_ORDER = [0, 1, 2, 5, 4, 3, 6, 7, 8];
/** grid-paths-3 `buildOuterRingClockwiseOrder3`: the outer ring clockwise; centre is -1. */
const FRAME_ORDER = [0, 1, 2, 7, -1, 3, 6, 5, 4];

/** Diagonal band (0 to 4) per grid-paths-3 `*Path3NormFromIndex` x MAX_DIAGONAL. */
const DIAGONAL: Record<'tl' | 'tr' | 'br' | 'bl', (index: number) => number> = {
  tl: (i) => row(i) + col(i),
  tr: (i) => row(i) + (N - 1 - col(i)),
  br: (i) => 2 * (N - 1) - row(i) - col(i),
  bl: (i) => 2 * (N - 1) - row(i) - (N - 1 - col(i)),
};

const cells = (delay: (index: number) => number) =>
  Array.from({ length: CELLS }, (_, index) => Math.round(Math.max(0, delay(index))));

/** `.dmx-path-3`: delay = norm x 0.19 x cycle / speed; norm = band / 4. Speed 1.15. */
const drift = (corner: keyof typeof DIAGONAL) => cells((i) => (DIAGONAL[corner](i) / 4) * 0.19 * (CYCLE_MS / 1.15));

export const DOT_MATRIX_ANIMATIONS: readonly DotMatrixAnimationSpec[] = [
  {
    slug: 'core-echo',
    title: 'Core Echo',
    registry: 'dotm-3x3-6',
    // `.dmx-center-ripple-3`: ring x 0.11 x cycle / 1.75.
    delays: cells((i) => ring(i) * 0.11 * (CYCLE_MS / 1.75)),
  },
  {
    slug: 'column-flux',
    title: 'Column Flux',
    registry: 'dotm-3x3-7',
    // `.dmx-path-3` with norm = col / 2, speed 1.75.
    delays: cells((i) => (col(i) / 2) * 0.19 * (CYCLE_MS / 1.75)),
  },
  {
    slug: 'square-spiral',
    title: 'Square Spiral',
    registry: 'dotm-3x3-1',
    // `.dmx-spiral-snake-3`: spiral order x 0.038 x cycle / 1.15.
    delays: cells((i) => SPIRAL_ORDER[i]! * 0.038 * (CYCLE_MS / 1.15)),
  },
  { slug: 'drift-tl', title: 'Drift TL', registry: 'dotm-3x3-3', delays: drift('tl') },
  { slug: 'drift-tr', title: 'Drift TR', registry: 'dotm-3x3-2', delays: drift('tr') },
  { slug: 'drift-br', title: 'Drift BR', registry: 'dotm-3x3-4', delays: drift('br') },
  { slug: 'drift-bl', title: 'Drift BL', registry: 'dotm-3x3-5', delays: drift('bl') },
  {
    slug: 'frame-chase',
    title: 'Frame Chase',
    registry: 'dotm-3x3-10',
    // `.dmx-frame-chase-3`: ring order x 0.09 x cycle / 1.75. The centre runs `.dmx-core-pulse-3`.
    delays: cells((i) => FRAME_ORDER[i]! * 0.09 * (CYCLE_MS / 1.75)),
    core: 4,
  },
  {
    slug: 'serpent',
    title: 'Serpent',
    registry: 'dotm-3x3-9',
    // `.dmx-snake-path-3`: snake order x 0.085 x cycle / 1.75.
    delays: cells((i) => SNAKE_ORDER[i]! * 0.085 * (CYCLE_MS / 1.75)),
  },
  {
    slug: 'echo-rings',
    title: 'Echo Rings',
    registry: 'dotm-3x3-15',
    // `.dmx-ripple-echo-3`: (ring x 0.1 + parity x 0.02) x cycle / 1.75.
    delays: cells((i) => (ring(i) * 0.1 + (ring(i) % 2) * 0.02) * (CYCLE_MS / 1.75)),
  },
];

const BY_SLUG = new Map(DOT_MATRIX_ANIMATIONS.map((spec) => [spec.slug, spec]));

/** One of the ten, uniformly. `random` is injectable for tests. */
export function pickDotMatrixAnimation(random: () => number = Math.random): DotMatrixAnimation {
  const index = Math.min(DOT_MATRIX_ANIMATIONS.length - 1, Math.floor(random() * DOT_MATRIX_ANIMATIONS.length));
  return DOT_MATRIX_ANIMATIONS[index]!.slug;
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
 * The 3x3 dot matrix. Picks one of the ten animations on the client after
 * mount (the server markup and first client render carry none, so hydration
 * matches), unless `animation` forces one. Always the neutral `--fg` token.
 * Under prefers-reduced-motion, or with `still`, it renders a still grid (the
 * CSS also stops the animation under reduced motion). Decorative: the parent
 * carries the role and label.
 */
export function DotMatrix({
  size = 12,
  still = false,
  animation,
  className,
}: {
  size?: number;
  still?: boolean;
  animation?: DotMatrixAnimation;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const [picked, setPicked] = useState<DotMatrixAnimation | null>(null);
  useEffect(() => {
    if (!animation) setPicked(pickDotMatrixAnimation());
  }, [animation]);
  const slug = animation ?? picked;
  const spec = slug ? BY_SLUG.get(slug) : undefined;
  const isStill = still || reduced;
  const { dot, gap, inset } = driftLayout(size);
  const style = {
    width: size,
    height: size,
    gap,
    padding: inset ? `${inset}px 0 0 ${inset}px` : undefined,
    color: 'var(--fg)',
    '--dmx-dot': `${dot}px`,
  } as CSSProperties;
  return (
    <span
      className={className ? `dmx ${className}` : 'dmx'}
      data-testid="dot-matrix"
      data-animation={spec?.slug}
      data-still={isStill ? 'true' : undefined}
      aria-hidden="true"
      style={style}
    >
      {Array.from({ length: CELLS }, (_, index) => (
        <span
          key={index}
          className={spec?.core === index ? 'dmx-dot dmx-dot-core' : 'dmx-dot'}
          style={spec && spec.core !== index ? ({ '--dmx-delay': `${spec.delays[index]}ms` } as CSSProperties) : undefined}
        />
      ))}
    </span>
  );
}
