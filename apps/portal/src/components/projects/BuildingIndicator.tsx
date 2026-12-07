'use client';

import { useEffect, useState } from 'react';
import {
  buildRunState,
  buildRunSuffix,
  clientBuildRunState,
  type BuildRunFacts,
  type BuildRunState,
} from '@convex/_lib/buildRun';
import { BUILDING_PHASE_SUFFIX, type BuildingPhase } from '@convex/_lib/designGate';
import { DotMatrix, DotMatrixTriangle } from '@/components/ui/DotMatrix';

/** How often a tile rechecks the clock, so a quiet run turns Stalled without a new query result. */
export const BUILD_CLOCK_TICK_MS = 30_000;

/**
 * The time now, ticking every 30 seconds while `active`. Convex queries do not
 * rerun as time passes, so Stalled (5 minutes without a sign of life) is
 * worked out here from the run's `aliveAt`.
 */
export function useNow(active: boolean, tickMs = BUILD_CLOCK_TICK_MS): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), tickMs);
    return () => window.clearInterval(id);
  }, [active, tickMs]);
  return now;
}

/**
 * The Building indicator state for a milestone. Null unless it is Building.
 * Clients only ever get live or null (decision 0012).
 */
export function useBuildRunState(
  status: string,
  facts: BuildRunFacts | null | undefined,
  staff: boolean,
): BuildRunState | null {
  const now = useNow(status === 'Building' && Boolean(facts?.running && facts.aliveAt != null));
  const state = buildRunState(status, facts, now);
  return staff ? state : clientBuildRunState(state);
}

const STATE_LABEL: Record<BuildRunState, string> = {
  live: 'Building now',
  queued: 'Queued',
  blocked: 'Blocked',
  stalled: 'Stalled',
};

/**
 * Figma Atom/Indicator/Building (1302:28943). Every state is the 3x3 dot
 * matrix in the neutral foreground, never a circle. Live and Queued run a
 * random loader; Blocked and Stalled hold the still grid. Reduced motion holds
 * it still too (`still` forces it). The state reads from the label and the
 * " · Queued" style suffix.
 */
export function BuildingIndicator({ state, size = 12, still = false }: { state: BuildRunState; size?: number; still?: boolean }) {
  return (
    <span
      className="building-indicator"
      data-testid="building-indicator"
      data-state={state}
      role="img"
      aria-label={STATE_LABEL[state]}
      style={{ width: size, height: size }}
    >
      <DotMatrix size={size} still={still || state === 'blocked' || state === 'stalled'} />
    </span>
  );
}

/**
 * The status icon for Building with no run, Ready to Ship, Shipped and Parked:
 * the still 3x3 dot matrix, named by the status. No status shows a circle.
 */
export function StatusDotMatrix({ status, size = 12 }: { status: string; size?: number }) {
  return (
    <span
      className="building-indicator"
      data-testid="status-dot-matrix"
      role="img"
      aria-label={status}
      style={{ width: size, height: size }}
    >
      <DotMatrix size={size} still />
    </span>
  );
}

/**
 * The status icon for Idea, Planning and Awaiting Go: the triangle of dots.
 * Active (a planning run queued or running) loops one triangle animation,
 * picked at random on mount. Otherwise every dot is held solid in --fg.
 */
export function StatusTriangleIndicator({
  active,
  size = 12,
  status = 'Planning',
}: {
  active: boolean;
  size?: number;
  /** The accessible name when not active. */
  status?: string;
}) {
  return (
    <span
      className="building-indicator"
      data-testid="status-triangle"
      data-active={active ? 'true' : undefined}
      role="img"
      aria-label={active ? 'Planning now' : status}
      style={{ width: size, height: size }}
    >
      <DotMatrixTriangle size={size} active={active} />
    </span>
  );
}

/**
 * " · Queued" after the status. Hidden below 768px, where the dot alone
 * carries the state (Figma 390 frames).
 */
export function BuildRunSuffix({ state }: { state: BuildRunState | null }) {
  const suffix = buildRunSuffix(state);
  if (!suffix) return null;
  return (
    <span className="building-suffix" data-testid="building-suffix" style={{ color: 'var(--muted)' }}>
      {` · ${suffix}`}
    </span>
  );
}

/**
 * " · Designs" or " · Waiting on design approval" after Building, from the
 * design gate. Staff only. Plain Build shows nothing. Unlike the run suffix it
 * stays at 390, where the label truncates.
 */
export function BuildingPhaseSuffix({ status, phase }: { status: string; phase?: BuildingPhase | null }) {
  const suffix = status === 'Building' && phase ? BUILDING_PHASE_SUFFIX[phase] : null;
  if (!suffix) return null;
  return (
    <span data-testid="building-phase" data-phase={phase ?? undefined} style={{ color: 'var(--muted)' }}>
      {` · ${suffix}`}
    </span>
  );
}

