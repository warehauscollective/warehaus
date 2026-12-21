'use client';

import { useReducedMotion } from 'motion/react';
import type { Transition, Variants } from 'motion/react';

/**
 * Shared motion presets for the Portal (motion.dev, `motion/react`).
 * Base speed and ease match the design tokens (`--speed` 180ms,
 * `--ease` cubic-bezier(0.2, 0.7, 0.2, 1)) in packages/tokens.
 */

/** Durations in seconds. */
export const MOTION_DURATION = {
  /** Press feedback, label swaps. */
  fast: 0.12,
  /** Token `--speed`. Fades, tab content. */
  base: 0.18,
  /** Modals, page and tile-to-page transitions. */
  slow: 0.28,
} as const;

/** Cubic-bezier easings. */
export const MOTION_EASE = {
  /** Token `--ease`. */
  standard: [0.2, 0.7, 0.2, 1],
  /** Leaving the screen. */
  exit: [0.4, 0, 1, 1],
} as const satisfies Record<string, readonly [number, number, number, number]>;

/** Springs for things that move or scale. */
export const MOTION_SPRING = {
  /** Button press. */
  press: { type: 'spring', stiffness: 600, damping: 32, mass: 0.6 },
  /** Modal and sheet entry. */
  modal: { type: 'spring', stiffness: 420, damping: 34, mass: 0.9 },
  /** Shared layout (tile into full view, tab indicator). */
  layout: { type: 'spring', stiffness: 380, damping: 36 },
} as const satisfies Record<string, Transition>;

export const MOTION_TRANSITION = {
  fast: { duration: MOTION_DURATION.fast, ease: MOTION_EASE.standard },
  base: { duration: MOTION_DURATION.base, ease: MOTION_EASE.standard },
  slow: { duration: MOTION_DURATION.slow, ease: MOTION_EASE.standard },
  exit: { duration: MOTION_DURATION.fast, ease: MOTION_EASE.exit },
} as const satisfies Record<string, Transition>;

/** How far a page rises as it fades in, in px. */
export const PAGE_RISE_PX = 8;

/** Scale applied by `whileTap` on buttons. */
export const PRESS_SCALE = 0.97;

export const fadeVariants: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: MOTION_TRANSITION.base },
  exit: { opacity: 0, transition: MOTION_TRANSITION.exit },
};

export const scaleVariants: Variants = {
  initial: { opacity: 0, scale: 0.96 },
  animate: { opacity: 1, scale: 1, transition: MOTION_SPRING.modal },
  exit: { opacity: 0, scale: 0.98, transition: MOTION_TRANSITION.exit },
};

/** How far a dialog panel rises as it opens, in px. */
export const MODAL_RISE_PX = 24;

/**
 * Dialog panel: rises from 24px below its place while it fades in, and
 * drops back down as it fades out.
 */
export const modalRiseVariants: Variants = {
  initial: { opacity: 0, y: MODAL_RISE_PX },
  animate: { opacity: 1, y: 0, transition: MOTION_SPRING.modal },
  exit: { opacity: 0, y: MODAL_RISE_PX, transition: MOTION_TRANSITION.exit },
};

/**
 * The scrim's live blur. global.css reads it in `backdrop-filter`, falling
 * back to the `--scrim-blur` token, so motion can run the blur up and down.
 */
export const SCRIM_BLUR_VAR = '--scrim-blur-live';
/** Blur at the start of an open and the end of a close. */
export const SCRIM_BLUR_FROM = '2px';
/** Blur once open: the theme token. Motion resolves it on the element. */
export const SCRIM_BLUR_TO = 'var(--scrim-blur)';

/** Scrim: fades in while its blur runs from 2px up to the token, then back. */
export const scrimVariants: Variants = {
  initial: { opacity: 0, [SCRIM_BLUR_VAR]: SCRIM_BLUR_FROM },
  animate: { opacity: 1, [SCRIM_BLUR_VAR]: SCRIM_BLUR_TO, transition: MOTION_TRANSITION.slow },
  exit: { opacity: 0, [SCRIM_BLUR_VAR]: SCRIM_BLUR_FROM, transition: MOTION_TRANSITION.exit },
};

/** Reduced-motion scrim: opacity only. The CSS drops the blur there. */
export const reducedScrimVariants: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: MOTION_DURATION.fast } },
  exit: { opacity: 0, transition: { duration: MOTION_DURATION.fast } },
};

export const pageVariants: Variants = {
  initial: { opacity: 0, y: PAGE_RISE_PX },
  animate: { opacity: 1, y: 0, transition: MOTION_TRANSITION.slow },
  exit: { opacity: 0, y: -4, transition: MOTION_TRANSITION.exit },
};

/** Reduced-motion fallback: opacity only, no movement. */
export const reducedVariants: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: MOTION_DURATION.fast } },
  exit: { opacity: 0, transition: { duration: MOTION_DURATION.fast } },
};

/**
 * True when the user asked for reduced motion. `useReducedMotion` returns
 * null before it knows (server render); treat that as no preference.
 */
export function useReducedMotionSafe(): boolean {
  return useReducedMotion() === true;
}
