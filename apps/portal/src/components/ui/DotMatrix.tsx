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
 *
 * Milestone Idea and Planning icon and animations (2026-12-06): the triangle
 * loaders (registry items `dotm-triangle-*`, same source and licence as above)
 * for the Idea, Planning and Awaiting Go statuses. `DotMatrixTriangle` draws
 * the registry's ten-dot staggered triangle (`TRIANGLE_CELLS` in
 * `loaders/loaders/dotm-triangle-*.tsx`), picks one triangle loader at random
 * per mount, loops it while `active`, and otherwise holds every dot at full
 * opacity in `--fg`. The registry drives these loaders from a JS step clock;
 * here each one is a shared keyframe (sampled from the item's opacity formula,
 * in `src/styles/global.css` as `dmxt-*`) plus a per-dot delay (the dot's
 * phase in the item's path, ring, band or angle), so they run on CSS alone.
 * Fifteen of the twenty items map onto that model and are vendored. Five do
 * not, because their dots do not share one waveform shifted in time, and are
 * left out: Row Sweep (dotm-triangle-5, a ping-pong scan), Braille Beat (6, a
 * fill and reset sequence), Wing Metronome (8, wings in antiphase with a
 * crossover apex), Tripod Handoff (15, three blended hubs) and Updraft (16, a
 * front that oscillates).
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

/* ------------------------------------------------------------------------- */
/* Triangle loaders (registry items `dotm-triangle-*`).                       */
/* ------------------------------------------------------------------------- */

/**
 * The registry's triangle mask on its 7x7 grid, row-major: a staggered
 * 1-2-3-4 triangle. Index 4, cell (3,3), is the heart.
 */
export const DOT_MATRIX_TRIANGLE_CELLS: readonly (readonly [row: number, col: number])[] = [
  [1, 3],
  [2, 2],
  [2, 4],
  [3, 1],
  [3, 3],
  [3, 5],
  [4, 0],
  [4, 2],
  [4, 4],
  [4, 6],
];
const TRI_HEART = 4;

export type DotMatrixTriangleAnimation =
  | 'core-spokes'
  | 'altitude-wave'
  | 'corner-bounce'
  | 'vertex-chase'
  | 'oblique-weave'
  | 'corona-tier'
  | 'column-rake'
  | 'shelf-descent'
  | 'skew-drift'
  | 'serpent-zip'
  | 'pillar-sweep'
  | 'infinity-trace'
  | 'hollow-shell'
  | 'pivot-ray'
  | 'twin-perimeter';

export type DotMatrixTriangleAnimationSpec = {
  slug: DotMatrixTriangleAnimation;
  title: string;
  /** The registry item the motion comes from. */
  registry: string;
  /** One loop of the shared keyframe, in whole ms (the item's cycle at speed 1). */
  duration: number;
  /**
   * Per-dot delay in whole ms, in `DOT_MATRIX_TRIANGLE_CELLS` order: when in
   * the loop the dot reaches the keyframe's 0%. Always 0 to duration - 1.
   */
  delays: readonly number[];
  /** A dot the item holds at a fixed opacity instead of animating (the heart). */
  hold?: { index: number; opacity: number };
};

type Cell = readonly [row: number, col: number];
const TAU = Math.PI * 2;
const wrap = (fraction: number) => ((fraction % 1) + 1) % 1;

/** Delays from each dot's phase, a fraction of the loop. */
const phased = (duration: number, phase: (cell: Cell, index: number) => number) =>
  DOT_MATRIX_TRIANGLE_CELLS.map((cell, index) => Math.round(wrap(phase(cell, index)) * duration) % duration);

/** Phase along a path of cells: each step is 1 / path length of the loop, times `laps`. */
const along = (path: readonly Cell[], laps = 1) => (cell: Cell) => {
  const at = path.findIndex(([r, c]) => r === cell[0] && c === cell[1]);
  return at < 0 ? 0 : (at / path.length) * laps;
};

/** Angle of a cell around the heart, as a fraction of a turn. */
const turn = ([r, c]: Cell) => Math.atan2(r - 3, c - 3) / TAU;

/** `PERIMETER_PATH` in dotm-triangle-1, -4 and -20: apex, down the left edge, along the base, up the right. */
const PERIMETER: readonly Cell[] = [
  [1, 3],
  [2, 2],
  [3, 1],
  [4, 0],
  [4, 2],
  [4, 4],
  [4, 6],
  [3, 5],
  [2, 4],
];
/** dotm-triangle-10 `COLUMN_RAKE_PATH`. */
const COLUMN_RAKE: readonly Cell[] = [
  [4, 0],
  [3, 1],
  [4, 2],
  [2, 2],
  [3, 3],
  [1, 3],
  [4, 4],
  [2, 4],
  [4, 6],
  [3, 5],
];
/** dotm-triangle-13 `SERPENT_PATH`. */
const SERPENT: readonly Cell[] = [
  [4, 0],
  [4, 2],
  [4, 4],
  [4, 6],
  [3, 5],
  [3, 3],
  [3, 1],
  [2, 2],
  [2, 4],
  [1, 3],
];
/** dotm-triangle-17 `INFINITY_PATH`. */
const INFINITY: readonly Cell[] = [
  [4, 0],
  [3, 1],
  [2, 2],
  [1, 3],
  [2, 4],
  [3, 5],
  [4, 6],
  [4, 4],
  [3, 3],
  [4, 2],
];
/** dotm-triangle-9 `buildBfsRingFromCenter`: 8-neighbour steps from the heart (0 to 3). */
const CORONA_RING: Record<string, number> = {
  '3,3': 0,
  '2,2': 1,
  '2,4': 1,
  '4,2': 1,
  '4,4': 1,
  '1,3': 2,
  '3,1': 2,
  '3,5': 2,
  '4,0': 3,
  '4,6': 3,
};

export const DOT_MATRIX_TRIANGLE_ANIMATIONS: readonly DotMatrixTriangleAnimationSpec[] = [
  {
    slug: 'core-spokes',
    title: 'Core Spokes',
    registry: 'dotm-triangle-1',
    // One head round the perimeter per 1650ms cycle, five-step tail; the heart sits at 0.24.
    duration: 1650,
    delays: phased(1650, along(PERIMETER)),
    hold: { index: TRI_HEART, opacity: 0.24 },
  },
  {
    slug: 'altitude-wave',
    title: 'Altitude Wave',
    registry: 'dotm-triangle-2',
    // pulse(progress + (4 - row) x 0.13) over a 1550ms cycle: higher rows lead.
    duration: 1550,
    delays: phased(1550, ([r]) => -(4 - r) * 0.13),
  },
  {
    slug: 'corner-bounce',
    title: 'Corner Bounce',
    registry: 'dotm-triangle-3',
    // A beam through the heart turns once per 1650ms; a dot lights as the beam crosses its angle.
    duration: 1650,
    delays: phased(1650, turn),
    hold: { index: TRI_HEART, opacity: 0.94 },
  },
  {
    slug: 'vertex-chase',
    title: 'Vertex Chase',
    registry: 'dotm-triangle-4',
    // Three heads a third of the 1450ms cycle apart, so each dot repeats every 483ms.
    duration: 483,
    delays: phased(483, along(PERIMETER, 3)),
    hold: { index: TRI_HEART, opacity: 0.06 },
  },
  {
    slug: 'oblique-weave',
    title: 'Oblique Weave',
    registry: 'dotm-triangle-7',
    // cos((row + col) x 0.55 - t x 1.35) on a 2200ms cycle: one band every 2200 / 1.35 ms.
    duration: 1630,
    delays: phased(1630, ([r, c]) => ((r + c) * 0.55) / TAU),
  },
  {
    slug: 'corona-tier',
    title: 'Corona Tier',
    registry: 'dotm-triangle-9',
    // Rings out from the heart, a third of the 1800ms cycle per ring.
    duration: 1800,
    delays: phased(1800, ([r, c]) => (CORONA_RING[`${r},${c}`] ?? 0) / 3),
  },
  {
    slug: 'column-rake',
    title: 'Column Rake',
    registry: 'dotm-triangle-10',
    // One head along the rake path per 1750ms cycle, four-step tail.
    duration: 1750,
    delays: phased(1750, along(COLUMN_RAKE)),
  },
  {
    slug: 'shelf-descent',
    title: 'Shelf Descent',
    registry: 'dotm-triangle-11',
    // Manhattan tiers down from the apex, a sixth of the 1400ms cycle per tier.
    duration: 1400,
    delays: phased(1400, ([r, c]) => (Math.abs(r - 1) + Math.abs(c - 3)) / 6),
  },
  {
    slug: 'skew-drift',
    title: 'Skew Drift',
    registry: 'dotm-triangle-12',
    // cos((row - col) x 0.62 - t x 1.45) on a 2300ms cycle: one band every 2300 / 1.45 ms.
    duration: 1586,
    delays: phased(1586, ([r, c]) => ((r - c) * 0.62) / TAU),
  },
  {
    slug: 'serpent-zip',
    title: 'Serpent Zip',
    registry: 'dotm-triangle-13',
    // A head with a 4.25-cell soft trail along the serpent path per 1400ms cycle.
    duration: 1400,
    delays: phased(1400, along(SERPENT)),
  },
  {
    slug: 'pillar-sweep',
    title: 'Pillar Sweep',
    registry: 'dotm-triangle-14',
    // A vertical beam at phase x 7.2 - 0.35 crosses columns 0 to 6 per 1500ms cycle.
    duration: 1500,
    delays: phased(1500, ([, c]) => (c + 0.35) / 7.2),
  },
  {
    slug: 'infinity-trace',
    title: 'Infinity Trace',
    registry: 'dotm-triangle-17',
    // A head with a 4.35-cell soft trail along the figure-eight path per 1500ms cycle.
    duration: 1500,
    delays: phased(1500, along(INFINITY)),
  },
  {
    slug: 'hollow-shell',
    title: 'Hollow Shell',
    registry: 'dotm-triangle-18',
    // Every shell dot breathes together on a 1600ms cycle; the heart stays at 0.1.
    duration: 1600,
    delays: phased(1600, () => 0),
    hold: { index: TRI_HEART, opacity: 0.1 },
  },
  {
    slug: 'pivot-ray',
    title: 'Pivot Ray',
    registry: 'dotm-triangle-19',
    // A ray from the heart turns once per 1400ms; the heart holds near its pulse midpoint.
    duration: 1400,
    delays: phased(1400, turn),
    hold: { index: TRI_HEART, opacity: 0.49 },
  },
  {
    slug: 'twin-perimeter',
    title: 'Twin Perimeter',
    registry: 'dotm-triangle-20',
    // Two heads half the 1800ms cycle apart round the perimeter, so each dot repeats every 900ms.
    duration: 900,
    delays: phased(900, along(PERIMETER, 2)),
    hold: { index: TRI_HEART, opacity: 0.2 },
  },
];

const TRIANGLE_BY_SLUG = new Map(DOT_MATRIX_TRIANGLE_ANIMATIONS.map((spec) => [spec.slug, spec]));

/** One of the triangle loaders, uniformly; never a 3x3 one. `random` is injectable for tests. */
export function pickDotMatrixTriangleAnimation(random: () => number = Math.random): DotMatrixTriangleAnimation {
  const count = DOT_MATRIX_TRIANGLE_ANIMATIONS.length;
  const index = Math.min(count - 1, Math.max(0, Math.floor(random() * count)));
  return DOT_MATRIX_TRIANGLE_ANIMATIONS[index]!.slug;
}

/**
 * Dot size and whole-pixel dot positions for the triangle in a `size` px
 * square. The dot is a sixth of the frame, rounded; columns sit at a sixth of
 * the remaining width (rounded, so the triangle stays mirror-symmetric), rows
 * at the equilateral height of one column step, and the triangle is centred
 * vertically on a whole pixel. 12px: 2px dots, base row gaps 1, 2, 1. 14px:
 * 2px dots, 2px gaps.
 */
export function triangleLayout(size: number): { dot: number; points: readonly { x: number; y: number }[] } {
  const dot = Math.max(1, Math.round(size / 6));
  const step = Math.max(0, (size - dot) / 6);
  const rowStep = Math.max(dot + 1, Math.round(step * Math.sqrt(3)));
  const top = Math.max(0, Math.floor((size - (3 * rowStep + dot)) / 2));
  const points = DOT_MATRIX_TRIANGLE_CELLS.map(([r, c]) => ({ x: Math.round(c * step), y: top + (r - 1) * rowStep }));
  return { dot, points };
}

/**
 * The triangle dot matrix for the Idea, Planning and Awaiting Go statuses.
 * Picks one triangle loader on the client after mount (the server markup and
 * first client render carry none, so hydration matches), unless `animation`
 * forces one. While `active` it loops that loader; when not active, or under
 * prefers-reduced-motion, every dot holds at full opacity in `--fg`
 * (`data-still`). Decorative: the parent carries the role and label.
 */
export function DotMatrixTriangle({
  size = 12,
  active = false,
  animation,
  className,
}: {
  size?: number;
  active?: boolean;
  animation?: DotMatrixTriangleAnimation;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const [picked, setPicked] = useState<DotMatrixTriangleAnimation | null>(null);
  useEffect(() => {
    if (!animation) setPicked(pickDotMatrixTriangleAnimation());
  }, [animation]);
  const isStill = !active || reduced;
  const slug = animation ?? picked;
  const spec = !isStill && slug ? TRIANGLE_BY_SLUG.get(slug) : undefined;
  const { dot, points } = triangleLayout(size);
  const style = {
    width: size,
    height: size,
    color: 'var(--fg)',
    '--dmx-dot': `${dot}px`,
    ...(spec ? { '--dmx-duration': `${spec.duration}ms` } : {}),
  } as CSSProperties;
  return (
    <span
      className={className ? `dmx dmx-tri ${className}` : 'dmx dmx-tri'}
      data-testid="dot-matrix-triangle"
      data-shape="triangle"
      data-animation={spec?.slug}
      data-still={isStill ? 'true' : undefined}
      aria-hidden="true"
      style={style}
    >
      {points.map((point, index) => {
        const held = spec?.hold?.index === index;
        const dotStyle: Record<string, string | number> = { left: point.x, top: point.y };
        if (spec && held) dotStyle['--dmx-hold'] = spec.hold!.opacity;
        // A negative delay starts every dot mid-loop at its own phase, so no dot waits on the keyframe's 0%.
        else if (spec) dotStyle['--dmx-delay'] = `${spec.delays[index]! - spec.duration}ms`;
        return (
          <span
            key={index}
            className={held ? 'dmx-dot dmx-dot-hold' : 'dmx-dot'}
            style={dotStyle as CSSProperties}
          />
        );
      })}
    </span>
  );
}
