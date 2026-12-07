'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import { nextStatus, statusOptionLock, type MilestoneStatus } from '@convex/_lib/milestoneStatus';
import { userFacingErrorMessage } from '@convex/_lib/userFacingError';
import { shippedLockedReason } from '@convex/_lib/closeout';
import { TaskGlyph } from '@/components/tasks/TaskGlyph';
import { Icon } from '@/components/ui/Icon';
import { PortalToast } from '@/components/ui/PortalToast';
import type { BuildRunState } from '@convex/_lib/buildRun';
import { BuildingIndicator, BuildingPhaseSuffix, BuildRunSuffix, StatusTriangleIndicator } from './BuildingIndicator';
import { DotMatrix } from '@/components/ui/DotMatrix';
import type { BuildingPhase } from '@convex/_lib/designGate';
import type { DeployMark } from '@convex/_lib/deploy';
import { DeploySuffix } from './DeploySuffix';
import type { MergeRunView } from '@convex/_lib/milestones';
import {
  MERGE_FAILED,
  SHIP_BUTTON,
  SHIP_CONFIRM_CHECKS,
  SHIP_CONFIRM_CHECKS_LINE,
  SHIP_CONFIRM_MERGES,
  SHIP_CONFIRM_MERGES_TAIL,
  SHIP_CONFIRM_NOTE,
  SHIP_CONFIRM_TITLE,
  SHIP_DEPLOY_NOTE,
  SHIP_FAILED,
  SHIP_MERGING,
  SHIP_ON_MAIN_NOTE,
  SHIP_ONLY_PETER,
  SHIP_RETRY,
  SHIP_VIEW_LOG,
  shipConfirmLead,
  shipPick,
  shipPullLabel,
} from '@convex/_lib/shipMerge';
import { PortalModal } from '@/components/ui/PortalModal';
import { OutlineButton, PrimaryButton } from '@/components/ui/primitives';

/**
 * The status box geometry. The tile's status control (and the status and
 * approve box around it) has STATUS_BOX_RADIUS corners. Every button inside
 * sits STATUS_BOX_INSET in from the edge and takes STATUS_BUTTON_RADIUS, so
 * its corners are concentric with the box. Play, Approve, Approve designs,
 * the Figma link, Request design changes, grill and ShipNote's Retry all use
 * them.
 */
export const STATUS_BOX_RADIUS = 9;
export const STATUS_BOX_INSET = 4;
export const STATUS_BUTTON_RADIUS = STATUS_BOX_RADIUS - STATUS_BOX_INSET;
/** The tile status control's height, border included. */
const STATUS_CONTROL_HEIGHT = 34;

/** Sets the play box radius (`.milestone-play-box` reads `--status-button-radius`). */
export function statusButtonRadiusVar(radius: number = STATUS_BUTTON_RADIUS): CSSProperties {
  return { ['--status-button-radius' as string]: `${radius}px` } as CSSProperties;
}

/** Shown on the control after a failed save. The status has already rolled back. */
export const STATUS_SAVE_ERROR = 'Couldn’t save. Nothing changed.';
/** The Undo toast stays this long. */
export const STATUS_TOAST_MS = 6000;

export function statusMovedMessage(status: MilestoneStatus): string {
  return `Moved to ${status}`;
}

/**
 * What the status trigger reads, on the tile and the milestone page. While a
 * merge runs the trigger itself reads "Merging…" (no note below it); while a
 * move saves it reads the status with an ellipsis; otherwise the status.
 */
export function statusTriggerLabel({
  status,
  saving = false,
  mergeRun,
}: {
  status: MilestoneStatus;
  saving?: boolean;
  mergeRun?: MergeRunView | null;
}): string {
  if (mergeRun?.state === 'merging') return SHIP_MERGING;
  if (saving) return `${status}…`;
  return status;
}

/** The live glyph in the status trigger while a merge runs: the Building dot matrix. */
export function MergingGlyph({ size = 12 }: { size?: number }) {
  return (
    <span className="building-indicator" data-testid="ship-merging-glyph" data-state="live" aria-hidden style={{ width: size, height: size }}>
      <DotMatrix size={size} />
    </span>
  );
}

/** Tooltip on the play button. */
export function statusPlayTip(next: MilestoneStatus): string {
  return `Next: ${next}`;
}

/** Accessible name of the play button. */
export function statusPlayLabel(next: MilestoneStatus): string {
  return `Move to ${next}`;
}

/**
 * Why the play on Ready to Ship is disabled, or null when Shipped can be
 * picked. Play there is the Shipped pick, so it follows the menu's rules:
 * "Only Peter can ship" on an open pull request for other staff, and the open
 * tasks while the milestone cannot close.
 */
export function shipPlayLock({
  canClose,
  openCount = 0,
  peterOnly,
}: {
  canClose: boolean;
  openCount?: number;
  peterOnly: boolean;
}): string | null {
  if (peterOnly) return SHIP_ONLY_PETER;
  if (statusOptionLock('Shipped', canClose)) return shippedLockedReason(openCount);
  return null;
}

/** Idea, Planning and Awaiting Go show the triangle of dots instead of a glyph. */
export function usesTriangle(status: MilestoneStatus): boolean {
  return status === 'Idea' || status === 'Planning' || status === 'Awaiting Go';
}

/** The triangle animates only while a planning run is queued or running on a Planning milestone. */
export function planningActive(status: MilestoneStatus, planning?: MilestonePlanning | null): boolean {
  return status === 'Planning' && (planning === 'queued' || planning === 'running');
}

/** The staff-only planning job state on a milestone view. */
export type MilestonePlanning = 'queued' | 'running' | 'blocked';

/** The leading icon for a status that is not showing the Building indicator. */
export function MilestoneStatusIcon({ status, planning = null }: { status: MilestoneStatus; planning?: MilestonePlanning | null }) {
  if (usesTriangle(status)) return <StatusTriangleIndicator active={planningActive(status, planning)} status={status} />;
  return <TaskGlyph src={milestoneStatusGlyph(status)} size={12} />;
}

export function milestoneStatusGlyph(status: MilestoneStatus): string {
  if (status === 'Shipped') return '/icons/task-stage-shipped.svg';
  if (status === 'Planning' || status === 'Idea') return '/icons/item-stage.svg';
  return '/icons/task-stage.svg';
}

/**
 * Optimistic status moves for one milestone. The control shows the new status
 * at once. A failed save rolls back to the stored status and sets the error.
 * Play ends with an Undo toast. A menu pick does not.
 *
 * `onAdvance` and `onSet` receive the status the caller last saw, so the
 * server can reject a move made on a stale value.
 */
export function useMilestoneStatusMoves({
  status,
  onAdvance,
  onSet,
  canClose = false,
}: {
  status: MilestoneStatus;
  onAdvance: (expected: MilestoneStatus) => void | Promise<unknown>;
  onSet: (next: MilestoneStatus, expected: MilestoneStatus) => void | Promise<unknown>;
  /** True when every task that is not Parked is Done, so Shipped can be picked. */
  canClose?: boolean;
}) {
  const [optimistic, setOptimistic] = useState<MilestoneStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ from: MilestoneStatus; to: MilestoneStatus } | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    if (!busy.current) setOptimistic(null);
  }, [status]);

  /** Resolves true after a save, false when another save is in flight. Rejects on failure. */
  const run = async (next: MilestoneStatus, action: () => void | Promise<unknown>): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true;
    setSaving(true);
    setError(null);
    setOptimistic(next);
    try {
      await action();
      return true;
    } catch (err) {
      setError(userFacingErrorMessage(err, STATUS_SAVE_ERROR));
      throw err;
    } finally {
      busy.current = false;
      setSaving(false);
      setOptimistic(null);
    }
  };

  const play = () => {
    const next = nextStatus(status);
    if (!next) return;
    const from = status;
    setToast(null);
    void run(next, () => onAdvance(from))
      .then((saved) => {
        if (saved) setToast({ from, to: next });
      })
      .catch(() => undefined);
  };

  /** Menu pick. Shipped stays locked until the milestone can close. The current status does nothing. */
  const pick = (next: MilestoneStatus): Promise<boolean> => {
    if (statusOptionLock(next, canClose) || next === status) return Promise.resolve(false);
    setToast(null);
    return run(next, () => onSet(next, status));
  };

  const undo = () => {
    const last = toast;
    if (!last) return;
    setToast(null);
    void run(last.from, () => onSet(last.from, last.to)).catch(() => undefined);
  };

  const shown = optimistic ?? status;
  const toastNode: ReactNode = toast ? (
    <PortalToast
      kind="moved"
      testId="milestone-status-toast"
      message={statusMovedMessage(toast.to)}
      onUndo={undo}
      onDismiss={() => setToast(null)}
      autoHideMs={STATUS_TOAST_MS}
    />
  ) : null;

  return {
    /** The status on screen: the optimistic one while a save is in flight. */
    shown,
    saving,
    error,
    clearError: () => setError(null),
    /** The next status play moves to. Null hides the button. Hidden while saving. */
    playTo: saving ? null : nextStatus(shown),
    /**
     * Play on Ready to Ship: the Shipped pick, client side. It never calls
     * `onAdvance` (the server play stops at Ready to Ship). The caller routes
     * it through its Shipped pick so the lock, Peter-only and confirm rules
     * apply. Hidden while saving.
     */
    shipPlay: !saving && shown === 'Ready to Ship',
    play,
    pick,
    toast: toastNode,
  };
}

/**
 * The play button. Its own target beside the menu trigger: 24px, and a 44px
 * hit area on phones (see `.milestone-play` in global.css). Enter and Space
 * advance, as on any button.
 */
export function StatusPlayButton({
  next,
  onPlay,
  disabled = null,
}: {
  next: MilestoneStatus;
  onPlay: () => void;
  /** Why the move cannot be made. Set, the button stays focusable, does nothing, and its tip reads the reason. */
  disabled?: string | null;
}) {
  const tipId = useId();
  return (
    <span className="milestone-play-wrap">
      <button
        type="button"
        className="milestone-play"
        data-testid="milestone-status-play"
        data-next={next}
        aria-label={statusPlayLabel(next)}
        aria-disabled={disabled ? true : undefined}
        aria-describedby={disabled ? tipId : undefined}
        onClick={(event) => {
          event.stopPropagation();
          if (disabled) return;
          onPlay();
        }}
      >
        <span className="milestone-play-box">
          <Icon name="Play" size="2xs" />
        </span>
      </button>
      <span id={tipId} role="tooltip" className="milestone-play-tip ds-mono" data-testid="milestone-status-play-tip">
        {disabled ?? statusPlayTip(next)}
      </span>
    </span>
  );
}

const tileLabel: CSSProperties = {
  flex: '1 1 auto',
  minWidth: 0,
  display: 'inline-flex',
  alignItems: 'center',
  gap: 8,
  height: '100%',
  border: 0,
  padding: 0,
  background: 'transparent',
  fontSize: 12,
  lineHeight: 1.2,
  letterSpacing: '0.48px',
  fontWeight: 500,
  textAlign: 'left',
  whiteSpace: 'nowrap',
  cursor: 'pointer',
};

/**
 * Staff status control on the milestone tile. The label and chevron open the
 * menu. Play is a separate button. Clients never get this: they see the plain
 * pill (`StatusChip`).
 */
export function TileStatusControl({
  status,
  saving = false,
  open,
  onToggle,
  playTo,
  onPlay,
  shipPlay = false,
  onShipPlay,
  shipPlayDisabled = null,
  buttonRef,
  bare = false,
  buildState = null,
  phase = null,
  deploy = null,
  locked: lockedProp = false,
  planning = null,
  mergeRun = null,
}: {
  /** Staff only. The planning job: queued or running animates the Planning triangle. */
  planning?: MilestonePlanning | null;
  /** A merge is running: the status cannot change and the menu does not open. */
  locked?: boolean;
  /** Staff only. While it is merging the trigger reads "Merging…" and stays locked. */
  mergeRun?: MergeRunView | null;
  status: MilestoneStatus;
  saving?: boolean;
  open: boolean;
  onToggle: () => void;
  playTo: MilestoneStatus | null;
  onPlay: () => void;
  /** Ready to Ship: play is the Shipped pick and replaces the chevron. */
  shipPlay?: boolean;
  onShipPlay?: () => void;
  /** Why Shipped cannot be picked. Disables the play with this tip. */
  shipPlayDisabled?: string | null;
  buttonRef?: Ref<HTMLButtonElement>;
  /** Inside the status and approve box, which draws the outline itself. */
  bare?: boolean;
  /** The Building indicator. Null unless the milestone is Building. */
  buildState?: BuildRunState | null;
  /** The design gate's Building phase. Staff only. */
  phase?: BuildingPhase | null;
  /** Staff only. The deploy mark after Shipped. */
  deploy?: DeployMark | null;
}) {
  const merging = mergeRun?.state === 'merging';
  const locked = lockedProp || merging;
  const indicator = buildState && !saving && !merging ? buildState : null;
  const plain = saving || merging;
  const showShip = shipPlay && !locked && onShipPlay != null;
  const showPlay = (playTo != null && !locked) || showShip;
  return (
    <div
      // Bare, it fills the fixed-width status box and the label truncates, so
      // the chevron and play never get pushed past the box's edge.
      className={bare ? 'milestone-status-control ds-mono w-full min-w-0' : 'milestone-status-control ds-mono w-full lg:ml-auto lg:w-max lg:min-w-[174px]'}
      data-testid="milestone-status-control"
      data-status={status}
      data-build-state={indicator ?? undefined}
      data-locked={locked ? 'true' : undefined}
      data-merging={merging ? 'true' : undefined}
      style={{
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        // Bare, the box around it draws the border and the inset, so the
        // label and play land where they would on the outlined control.
        height: bare ? STATUS_CONTROL_HEIGHT - 2 - 2 * STATUS_BOX_INSET : STATUS_CONTROL_HEIGHT,
        padding: bare
          ? showPlay ? `0 0 0 ${12 - STATUS_BOX_INSET}px` : `0 ${12 - STATUS_BOX_INSET}px`
          : showPlay ? `${STATUS_BOX_INSET}px ${STATUS_BOX_INSET}px ${STATUS_BOX_INSET}px 12px` : `${STATUS_BOX_INSET}px 12px`,
        border: bare ? 0 : '1px solid var(--border-2)',
        borderRadius: bare ? 0 : STATUS_BOX_RADIUS,
        background: bare ? 'transparent' : 'var(--surface)',
        ...statusButtonRadiusVar(),
      }}
    >
      <button
        type="button"
        ref={buttonRef}
        className="ds-mono"
        data-testid="milestone-status-chip"
        data-milestone-status-trigger=""
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-disabled={locked ? true : undefined}
        onClick={locked ? undefined : onToggle}
        style={{ ...tileLabel, color: status === 'Parked' ? 'var(--muted)' : 'var(--fg)', cursor: locked ? 'default' : 'pointer' }}
      >
        {merging ? (
          <MergingGlyph />
        ) : indicator ? (
          <BuildingIndicator state={indicator} />
        ) : (
          <MilestoneStatusIcon status={status} planning={planning} />
        )}
        <span
          role={merging ? 'status' : undefined}
          data-testid={merging ? 'ship-merging' : undefined}
          style={{ flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          {statusTriggerLabel({ status, saving, mergeRun })}
          {plain ? null : <BuildingPhaseSuffix status={status} phase={phase} />}
          {plain ? null : <DeploySuffix status={status} mark={deploy} />}
          <BuildRunSuffix state={indicator} />
        </span>
        {showShip ? null : (
          <span className="text-[var(--muted)]" aria-hidden data-testid="milestone-status-chevron" style={{ display: 'inline-flex', flex: '0 0 auto' }}>
            <Icon name="ArrowDown2" size="xs" />
          </span>
        )}
      </button>
      {showShip ? (
        <StatusPlayButton next="Shipped" onPlay={onShipPlay} disabled={shipPlayDisabled} />
      ) : playTo && !locked ? (
        <StatusPlayButton next={playTo} onPlay={onPlay} />
      ) : null}
    </div>
  );
}

/** The milestone fields the ship states read. All staff only: a client view carries none of them. */
export type ShipMilestone = {
  name: string;
  status: MilestoneStatus;
  prUrl?: string | null;
  mergeRun?: MergeRunView | null;
};

/**
 * Ship from the status control (ADR-0009 decision 8, A1, A6 and A8). Picking
 * Shipped on a milestone with an open pull request opens the confirm step for
 * Peter; other staff find the option disabled. While the merge runs the
 * status is locked. `onShip` and `onRetry` reject when the server refuses.
 */
export function useShip({
  milestone,
  staff,
  isPeter,
  onShip,
  onRetry,
  openConfirm = false,
}: {
  milestone: ShipMilestone;
  staff: boolean;
  isPeter: boolean;
  onShip?: () => void | Promise<unknown>;
  onRetry?: () => void | Promise<unknown>;
  /** Fixture QA opens the confirm step without a click. */
  openConfirm?: boolean;
}) {
  const [confirming, setConfirming] = useState(openConfirm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const run = staff ? milestone.mergeRun ?? null : null;
  const pick = staff ? shipPick({ status: milestone.status, prUrl: milestone.prUrl, isPeter }) : 'plain';
  useEffect(() => {
    if (openConfirm) setConfirming(true);
  }, [openConfirm]);

  const confirm = () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    void Promise.resolve()
      .then(() => onShip?.())
      .then(() => setConfirming(false))
      .catch((err) => setError(userFacingErrorMessage(err, SHIP_FAILED)))
      .finally(() => setBusy(false));
  };
  const retry = () => {
    if (retrying) return;
    setRetrying(true);
    setRetryError(null);
    void Promise.resolve()
      .then(() => onRetry?.())
      .catch((err) => setRetryError(userFacingErrorMessage(err, SHIP_FAILED)))
      .finally(() => setRetrying(false));
  };

  return {
    /** The merge run to draw under the status. Null for clients. */
    run,
    /** True while the merge runs: no menu, no play, no status change. */
    locked: run?.state === 'merging',
    /** What picking Shipped does for this person. */
    pick,
    /** True when the Shipped option is disabled with "Only Peter can ship". */
    peterOnly: pick === 'peter-only',
    confirming: confirming && pick === 'confirm' && run?.state !== 'merging',
    busy,
    error,
    /** Opens the confirm step. False when Shipped is the plain move, so the caller saves it as before. */
    open: () => {
      if (pick !== 'confirm') return false;
      setError(null);
      setConfirming(true);
      return true;
    },
    close: () => {
      if (!busy) setConfirming(false);
    },
    confirm,
    retrying,
    retryError,
    /** Retry is Peter's alone, as the server's is. */
    retry: isPeter && onRetry ? retry : undefined,
  };
}

const shipNoteText: CSSProperties = {
  margin: 0,
  width: '100%',
  fontFamily: 'var(--font-mono), ui-monospace, monospace',
  fontSize: 12,
  fontWeight: 400,
  lineHeight: 1.4,
  letterSpacing: '0.48px',
  overflowWrap: 'anywhere',
};

const shipNoteBox: CSSProperties = {
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: 6,
  width: '100%',
  padding: 12,
  background: 'var(--surface-2)',
  color: 'var(--fg)',
};

/**
 * What sits under the status after a merge run (Figma 1357:9811 and
 * 1357:9826): the failed merge with its reason, the log link and Retry, or the
 * on-main line that points to Deploy to main. Nothing while it is merging: the
 * status trigger itself reads "Merging…" (`statusTriggerLabel`).
 * Staff only. Retry shows for Peter alone.
 */
export function ShipNote({
  run,
  onRetry,
  retrying = false,
  error = null,
}: {
  run: MergeRunView | null | undefined;
  onRetry?: () => void;
  retrying?: boolean;
  error?: string | null;
}) {
  if (!run || run.state === 'merging') return null;
  return (
    <div data-testid="ship-note" data-ship-state={run.state} style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
      <div style={shipNoteBox}>
        {run.state === 'failed' ? (
          <>
            <p data-testid="ship-failed" style={{ ...shipNoteText, color: 'var(--danger)' }}>
              {MERGE_FAILED}
            </p>
            <p data-testid="ship-failed-reason" style={shipNoteText}>
              {run.reason}
            </p>
            {run.logUrl ? (
              <a
                data-testid="ship-log"
                href={run.logUrl}
                target="_blank"
                rel="noreferrer"
                style={{ ...shipNoteText, color: 'var(--fg)', textDecoration: 'underline', textUnderlinePosition: 'from-font' }}
              >
                {SHIP_VIEW_LOG}
              </a>
            ) : null}
          </>
        ) : null}
        {run.state === 'merged' ? (
          <p data-testid="ship-on-main" style={shipNoteText}>
            {run.deployable ? SHIP_DEPLOY_NOTE : SHIP_ON_MAIN_NOTE}
          </p>
        ) : null}
      </div>
      {run.state === 'failed' && onRetry ? (
        <button
          type="button"
          data-testid="ship-retry"
          disabled={retrying}
          onClick={onRetry}
          style={{
            boxSizing: 'border-box',
            width: '100%',
            padding: '12px 16px',
            border: '1px solid var(--border-2)',
            borderRadius: STATUS_BUTTON_RADIUS,
            background: 'transparent',
            color: 'var(--fg)',
            fontFamily: 'var(--font-geist), var(--font-body)',
            fontSize: 14,
            fontWeight: 500,
            lineHeight: 'normal',
            whiteSpace: 'nowrap',
            cursor: retrying ? 'default' : 'pointer',
            opacity: retrying ? 0.55 : 1,
          }}
        >
          {SHIP_RETRY}
        </button>
      ) : null}
      {run.state === 'failed' && error ? (
        <p role="alert" data-testid="ship-retry-error" style={{ margin: 0, color: 'var(--danger-text)', fontSize: 13, lineHeight: '18px' }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

const shipSummaryLabel: CSSProperties = {
  width: 120,
  flex: '0 0 auto',
  fontFamily: 'var(--font-mono), ui-monospace, monospace',
  fontSize: 12,
  lineHeight: '18px',
  color: 'var(--muted)',
};

/**
 * The confirm step (Figma 1306:32500, Organism/ConfirmFrame/Body Kind=ship):
 * the milestone name, the pull request link, what the merge runs, and that it
 * does not deploy and cannot be undone. Peter only.
 */
export function ShipConfirm({
  milestoneName,
  prUrl,
  busy = false,
  error = null,
  onCancel,
  onConfirm,
  narrow = false,
  cover = false,
}: {
  milestoneName: string;
  prUrl: string | null | undefined;
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
  /** The phone sheet. */
  narrow?: boolean;
  /** Fixture dialog stays inside its frame instead of covering the page. */
  cover?: boolean;
}) {
  const inline = narrow ? 16 : 24;
  return (
    <PortalModal
      testId="milestone-ship-confirm"
      label={SHIP_CONFIRM_TITLE}
      onClose={onCancel}
      narrow={narrow}
      sheet="bottom"
      header="compact"
      blueFocus
      showFooter={false}
      cover={cover}
      focusCancel
      locked={busy}
      onConfirm={onConfirm}
      confirmOnEnter
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: `8px ${inline}px` }}>
        <p data-testid="ship-confirm-lead" style={{ margin: 0, fontSize: 14, lineHeight: '21px' }}>
          {shipConfirmLead(milestoneName)}
        </p>
        <div style={{ border: '1px solid var(--border)', borderRadius: 14, padding: '4px 16px' }}>
          <div className="flex items-start gap-3 py-3">
            <span style={shipSummaryLabel}>{SHIP_CONFIRM_MERGES}</span>
            <span style={{ flex: '1 1 0', minWidth: 0, fontSize: 14, lineHeight: '21px' }}>
              {prUrl ? (
                <a
                  data-testid="ship-confirm-pull"
                  href={prUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: 'var(--fg)', textDecoration: 'underline', textUnderlinePosition: 'from-font' }}
                >
                  {shipPullLabel(prUrl)}
                </a>
              ) : (
                shipPullLabel(prUrl)
              )}
              {SHIP_CONFIRM_MERGES_TAIL}
            </span>
          </div>
          <div className="flex items-start gap-3 py-3" style={{ borderTop: '1px solid var(--border)' }}>
            <span style={shipSummaryLabel}>{SHIP_CONFIRM_CHECKS}</span>
            <span style={{ flex: '1 1 0', minWidth: 0, fontSize: 14, lineHeight: '21px' }}>{SHIP_CONFIRM_CHECKS_LINE}</span>
          </div>
        </div>
        <div className="flex items-start gap-2" style={{ color: 'var(--muted)' }}>
          <span style={{ display: 'inline-flex', paddingTop: 2 }}>
            <Icon name="InfoCircle" size="sm" color="muted" />
          </span>
          <p
            data-testid="ship-confirm-note"
            style={{ margin: 0, flex: '1 1 0', minWidth: 0, fontFamily: 'var(--font-mono), ui-monospace, monospace', fontSize: 12, lineHeight: '18px' }}
          >
            {SHIP_CONFIRM_NOTE}
          </p>
        </div>
        {error ? (
          <p role="alert" data-testid="ship-confirm-error" style={{ margin: 0, color: 'var(--danger-text)', fontSize: 14, lineHeight: '21px' }}>
            {error}
          </p>
        ) : null}
      </div>
      <div
        className="flex flex-nowrap items-center justify-end gap-2"
        style={{ marginTop: 8, borderTop: '1px solid var(--border)', padding: narrow ? `16px ${inline}px 24px` : `16px ${inline}px` }}
      >
        <OutlineButton nowrap height={42} paddingInline={16} disabled={busy} onClick={onCancel}>
          Cancel
        </OutlineButton>
        <PrimaryButton testId="milestone-ship-submit" className="shrink-0" height={42} paddingInline={16} disabled={busy} onClick={onConfirm}>
          {busy ? SHIP_MERGING : SHIP_BUTTON}
        </PrimaryButton>
      </div>
    </PortalModal>
  );
}
