'use client';

import { useId, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotionConfig, type Variants } from 'motion/react';
import { MOTION_DURATION, MOTION_EASE, MOTION_SPRING, useReducedMotionSafe } from '@/lib/design/motion';

/**
 * Class for a tab that hosts a TabPill. It makes the tab `position: relative`
 * and lifts every element child above the pill (global.css). Bare text does
 * not lift, so wrap a text label in a span.
 */
export const TAB_PILL_HOST = 'tab-pill-host';

/**
 * Reduced motion from the device or from a surrounding
 * `<MotionConfig reducedMotion="always">`.
 */
function useTabReducedMotion(): boolean {
  const device = useReducedMotionSafe();
  const config = useReducedMotionConfig();
  return device || config === true;
}

/** How far a tab panel shifts as it cross-fades, in px. */
export const TAB_PANEL_SHIFT_PX = 4;

/**
 * One layoutId per tablist instance, so the pill never jumps from one list
 * to another (two boards on a page, the dock and a sub tab row).
 */
export function useTabPillId(name: string): string {
  return `${name}-pill-${useId()}`;
}

/**
 * The sliding active background of a tab. Render it inside the selected tab
 * only; motion moves it between tabs through the shared layoutId. The tab
 * takes TAB_PILL_HOST so labels of every tab paint above the pill as it
 * slides past. Reduced motion: instant.
 */
export function TabPill({
  layoutId,
  className,
  style,
}: {
  layoutId: string;
  className?: string;
  style?: CSSProperties;
}) {
  const reduced = useTabReducedMotion();
  const pillStyle: CSSProperties = {
    position: 'absolute',
    inset: 0,
    zIndex: 0,
    pointerEvents: 'none',
    borderRadius: 'inherit',
    ...style,
  };
  // Reduced motion: a plain span, so the pill jumps with no layout measuring.
  if (reduced) return <span aria-hidden data-tab-pill="" className={className} style={pillStyle} />;
  return (
    <motion.span
      aria-hidden
      data-tab-pill=""
      layoutId={layoutId}
      transition={MOTION_SPRING.layout}
      className={className}
      style={pillStyle}
    />
  );
}

/**
 * Direction of travel between tabs: 1 moving right, -1 moving left. Derived
 * in render (React's "store the previous value" pattern), no effect.
 */
export function useTabDirection(index: number): 1 | -1 {
  const [previous, setPrevious] = useState(index);
  const [direction, setDirection] = useState<1 | -1>(1);
  if (index !== previous) {
    setPrevious(index);
    setDirection(index >= previous ? 1 : -1);
  }
  return direction;
}

const panelVariants: Variants = {
  initial: (direction: 1 | -1) => ({ opacity: 0, x: TAB_PANEL_SHIFT_PX * direction }),
  animate: {
    opacity: 1,
    x: 0,
    transition: { duration: MOTION_DURATION.base, ease: MOTION_EASE.standard },
  },
  exit: (direction: 1 | -1) => ({
    opacity: 0,
    x: -TAB_PANEL_SHIFT_PX * direction,
    transition: { duration: MOTION_DURATION.fast, ease: MOTION_EASE.exit },
  }),
};

type PanelProps = Omit<
  HTMLAttributes<HTMLDivElement>,
  'onAnimationStart' | 'onAnimationEnd' | 'onAnimationIteration' | 'onDrag' | 'onDragStart' | 'onDragEnd'
>;

/**
 * Cross-fades a tab panel when `panelKey` changes: the old panel fades out,
 * then the new one fades in with a 4px shift in the direction of travel.
 * No motion on first render. Reduced motion: instant switch.
 */
export function TabPanelFade({
  panelKey,
  direction,
  children,
  ...rest
}: PanelProps & { panelKey: string; direction: 1 | -1; children: ReactNode }) {
  const reduced = useTabReducedMotion();
  if (reduced) {
    return (
      <div key={panelKey} {...rest}>
        {children}
      </div>
    );
  }
  return (
    <AnimatePresence mode="wait" initial={false} custom={direction}>
      <motion.div
        key={panelKey}
        custom={direction}
        variants={panelVariants}
        initial="initial"
        animate="animate"
        exit="exit"
        {...rest}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}
