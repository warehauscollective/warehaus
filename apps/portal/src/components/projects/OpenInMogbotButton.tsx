'use client';

import { useEffect, useId, useState, type CSSProperties, type MouseEvent } from 'react';
import { Icon } from '@/components/ui/Icon';
import { useShell } from '@/lib/shell';

/**
 * Molecule/OpenInMogbot (Figma 1530:18876): State=default | run-in-progress |
 * touch-warning, at 1440 and 390. Staff who connected Mogbot get it on the
 * milestone tile and the Overview; the server sends `mogbotUrl` only to them
 * (docs/mogbot.md), so the caller renders this only when that link is set.
 */
export const OPEN_IN_MOGBOT = 'Open in Mogbot';
/** The 390 label. */
export const OPEN_IN_MOGBOT_NARROW = 'Mogbot';
/** Hover tooltip while a run is going (State=run-in-progress). */
export const MOGBOT_RUN_TOOLTIP = 'A run is going. Pushing from Mogbot now may conflict.';
/** The one line a touch shows before the link opens (State=touch-warning). */
export const MOGBOT_TOUCH_WARNING = 'Run going: pushing may conflict. Tap again to open.';

/** The tap after a warning must come within this long, or the warning shows again. */
const WARNING_HOLD_MS = 8_000;

export type MogbotClickAction = 'warn' | 'open';

/**
 * What a click does. While a run is going, the first tap on a touch screen
 * shows the warning and the next one opens. A mouse click always opens; its
 * warning is the hover tooltip.
 */
export function mogbotClickAction({ runActive, touch, warned }: { runActive: boolean; touch: boolean; warned: boolean }): MogbotClickAction {
  return runActive && touch && !warned ? 'warn' : 'open';
}

/** Whether a click came from touch: the pointer said so, or the device's main pointer is coarse. */
export function isTouchClick(pointerType: string | undefined, coarsePointer: boolean): boolean {
  return pointerType === 'touch' || pointerType === 'pen' || coarsePointer;
}

function coarsePointer(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

const LINK_STYLE: CSSProperties = {
  boxSizing: 'border-box',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 8,
  height: 32,
  padding: '6px 10px',
  border: '1px solid var(--border-2)',
  borderRadius: 9,
  background: 'transparent',
  color: 'var(--muted)',
  fontFamily: 'var(--font-mono), ui-monospace, monospace',
  fontSize: 11,
  lineHeight: '17px',
  letterSpacing: '0.04em',
  whiteSpace: 'nowrap',
  textDecoration: 'none',
  cursor: 'pointer',
};

const TOOLTIP_STYLE: CSSProperties = {
  position: 'absolute',
  top: 'calc(100% + 6px)',
  left: 0,
  zIndex: 20,
  padding: '4px 8px',
  borderRadius: 6,
  background: 'var(--surface-2)',
  color: 'var(--muted)',
  fontFamily: 'var(--font-mono), ui-monospace, monospace',
  fontSize: 10,
  lineHeight: '13px',
  whiteSpace: 'nowrap',
  pointerEvents: 'none',
};

/**
 * A normal <a href="mogbot://…">. Inside the Mac app the click first asks the
 * shell through useShell().openExternal; when the shell takes it the link's
 * own navigation is cancelled, otherwise the link opens as it would in a
 * browser. The page never calls the native bridge itself.
 */
export function OpenInMogbotButton({
  url,
  runActive,
  narrow,
  className,
}: {
  url: string;
  runActive: boolean;
  narrow: boolean;
  className?: string;
}) {
  const shell = useShell();
  const tipId = useId();
  const [hover, setHover] = useState(false);
  const [warned, setWarned] = useState(false);

  useEffect(() => {
    if (!warned) return;
    const timer = window.setTimeout(() => setWarned(false), WARNING_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [warned]);

  useEffect(() => {
    if (!runActive) setWarned(false);
  }, [runActive]);

  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    const pointerType = (event.nativeEvent as PointerEvent).pointerType;
    const touch = isTouchClick(pointerType, coarsePointer());
    if (mogbotClickAction({ runActive, touch, warned }) === 'warn') {
      event.preventDefault();
      setWarned(true);
      return;
    }
    setWarned(false);
    if (shell.openExternal(url)) event.preventDefault();
  };

  const showTip = runActive && hover && !warned;
  return (
    <div
      data-testid="open-in-mogbot"
      data-state={warned ? 'touch-warning' : runActive ? 'run-in-progress' : 'default'}
      className={className}
      style={{ position: 'relative', display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6, maxWidth: '100%' }}
    >
      <a
        data-testid="milestone-open-in-mogbot"
        href={url}
        onClick={onClick}
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse') setHover(true);
        }}
        onPointerLeave={() => setHover(false)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
        aria-label={narrow ? OPEN_IN_MOGBOT : undefined}
        aria-describedby={runActive ? tipId : undefined}
        className="focus-visible:[--tw-outline-style:solid] focus-visible:outline-2 focus-visible:outline-[var(--info)] focus-visible:outline-offset-2"
        style={LINK_STYLE}
      >
        <Icon name="Code" />
        <span>{narrow ? OPEN_IN_MOGBOT_NARROW : OPEN_IN_MOGBOT}</span>
        {runActive ? <Icon name="Warning2" size="sm" data-testid="mogbot-run-warning-icon" /> : null}
      </a>
      {runActive ? (
        <span id={tipId} role="tooltip" data-testid="mogbot-run-tooltip" hidden={!showTip} style={TOOLTIP_STYLE}>
          {MOGBOT_RUN_TOOLTIP}
        </span>
      ) : null}
      {warned ? (
        <p role="status" data-testid="mogbot-touch-warning" className="flex items-start" style={{ margin: 0, gap: 6, fontSize: 12, lineHeight: '16px', color: 'var(--muted)' }}>
          <Icon name="Warning2" size="sm" style={{ flex: '0 0 auto', marginTop: 1 }} />
          {MOGBOT_TOUCH_WARNING}
        </p>
      ) : null}
    </div>
  );
}
