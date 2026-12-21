'use client';

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { BuildingIndicator, StatusDotMatrix, StatusTriangleIndicator } from './BuildingIndicator';
import { scrollActiveIntoView, sectionEdgeFades, sectionEdgeMask, type EdgeFade } from '@/components/layout/sectionEdgeFade';
import { NavBreadcrumb } from '@/components/nav/NavBreadcrumb';
import { OutlineButton, PrimaryButton } from '@/components/ui/primitives';
import {
  dialogTabBoundary,
  focusShouldReturnToDialog,
  isolateOutsideDialog,
  MENU_ERROR_ID,
  nextTabIndex,
  tabIds,
} from './milestoneGuards';
import { TAB_PILL_HOST, TabPill, useTabPillId } from '@/components/ui/tabMotion';
import { PANEL_VARIANTS, scrimMotion, useUnmountExit, type PanelMotion } from '@/components/ui/PortalModal';
import { useReducedMotionSafe } from '@/lib/design/motion';
import { motion } from 'motion/react';

export function Panel({
  children,
  testId,
}: {
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section
      data-testid={testId}
      style={{
        background: 'var(--surface)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--panel-radius, 12px)',
        padding: 24,
      }}
    >
      {children}
    </section>
  );
}

export function FieldLabel({ children }: { children: ReactNode }) {
  return (
    <p className="ds-mono" style={{ fontSize: 10, lineHeight: '15px', color: 'var(--muted)' }}>
      {children}
    </p>
  );
}

export function FieldValue({ children }: { children: ReactNode }) {
  return (
    <p style={{ marginTop: 4, fontFamily: 'var(--font-body)', fontSize: 14, fontWeight: 400, lineHeight: '21px', color: 'var(--fg)' }}>
      {children}
    </p>
  );
}

/**
 * Plain status pill. Clients see this on a milestone tile: no chevron, no
 * menu, no play. Staff get `TileStatusControl` instead.
 */
export function StatusChip({
  label,
  live = false,
  triangle = false,
  active = false,
  testId = 'milestone-status-chip',
}: {
  label: string;
  testId?: string;
  /** Idea, Planning and Awaiting Go: the triangle of dots instead of the still dot matrix. */
  triangle?: boolean;
  /** The triangle loops while a planning run is queued or running. Solid otherwise. */
  active?: boolean;
  /** A Building milestone with a run going. Clients see only this, never Queued or Blocked. */
  live?: boolean;
}) {
  return (
    <span
      className="ds-mono inline-flex shrink-0 items-center self-start whitespace-nowrap"
      data-testid={testId}
      data-build-state={live ? 'live' : undefined}
      style={{
        boxSizing: 'border-box',
        width: 'auto',
        height: 24,
        gap: 8,
        border: '1px solid var(--border-2)',
        borderRadius: 999,
        padding: '4px 12px',
        fontSize: 11,
        lineHeight: 'normal',
        letterSpacing: '0.44px',
        color: 'var(--fg)',
        background: 'transparent',
      }}
    >
      {live ? (
        <BuildingIndicator state="live" />
      ) : triangle ? (
        <StatusTriangleIndicator active={active} status={label} />
      ) : (
        <StatusDotMatrix status={label} />
      )}
      {label}
    </span>
  );
}

export function TabRow({
  tabs,
  active,
  onChange,
  label,
  idPrefix,
}: {
  tabs: { id: string; label: string }[];
  active: string;
  onChange: (id: string) => void;
  label: string;
  idPrefix: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const pillId = useTabPillId(idPrefix);
  const [fade, setFade] = useState<EdgeFade>({ leading: 0, trailing: 0 });
  const tabKey = tabs.map((tab) => tab.id).join('|');
  useEffect(() => {
    const node = scroller.current;
    if (!node) return;
    scrollActiveIntoView(node, { activeSelector: '[aria-selected="true"]' });
  }, [active, tabKey]);
  useEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const update = () => setFade(sectionEdgeFades(node, { activeSelector: '[aria-selected="true"]' }));
    update();
    node.addEventListener('scroll', update, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(node);
    window.addEventListener('resize', update);
    return () => {
      node.removeEventListener('scroll', update);
      observer?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [active, tabKey]);
  const mask = sectionEdgeMask(fade);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const index = tabs.findIndex((tab) => tab.id === active);
    const next = nextTabIndex(index, tabs.length, event.key);
    if (next == null) return;
    event.preventDefault();
    const nextTab = tabs[next];
    onChange(nextTab.id);
    scroller.current?.querySelector<HTMLButtonElement>(`#${tabIds(idPrefix, nextTab.id).tab}`)?.focus();
  };
  return (
    <div className="min-w-0 max-w-full">
      <div
        ref={scroller}
        className="flex min-w-0 flex-nowrap gap-2 overflow-x-auto"
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        style={{
          scrollbarWidth: 'none',
          ...(mask ? { maskImage: mask, WebkitMaskImage: mask } : {}),
        }}
      >
      {tabs.map((tab) => {
        const selected = tab.id === active;
        const ids = tabIds(idPrefix, tab.id);
        return (
          <button
            key={tab.id}
            id={ids.tab}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={ids.panel}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            className={`shrink-0 whitespace-nowrap ${TAB_PILL_HOST}`}
            style={{
              boxSizing: 'border-box',
              height: 42,
              background: 'transparent',
              color: selected ? 'var(--accent-fg)' : 'var(--muted)',
              border: 0,
              borderRadius: 9,
              padding: '12px 16px',
              fontFamily: 'var(--font-geist), var(--font-body)',
              fontSize: 14,
              fontWeight: 500,
              lineHeight: 'normal',
              cursor: 'pointer',
            }}
          >
            {selected ? <TabPill layoutId={pillId} style={{ background: 'var(--accent)' }} /> : null}
            <span>{tab.label}</span>
          </button>
        );
      })}
      </div>
    </div>
  );
}

export function PageHeading({
  title,
  subtitle,
  action,
  testId,
  measure = false,
  alignAction = false,
  status,
}: {
  title: string;
  subtitle: ReactNode;
  /** Status pill after the title (milestone Page header). Wraps under it when the title is long. */
  status?: ReactNode;
  action?: ReactNode;
  testId?: string;
  /** Desktop title column from the 1440 milestone list. The action sits 24px after it. */
  measure?: boolean;
  /** Keep the 30px title and place the action 24px after the 820px column. */
  alignAction?: boolean;
}) {
  const column = measure || alignAction;
  const heading = (
    <h1
      data-testid={testId}
      style={{
        fontFamily: 'var(--font-geist), var(--font-body)',
        fontSize: measure || alignAction ? undefined : 30,
        lineHeight: measure || alignAction ? undefined : '45px',
        fontWeight: 600,
        color: 'var(--fg)',
      }}
      className={measure ? 'text-[28px] leading-[42px] lg:text-[30px] lg:leading-[45px]' : alignAction ? 'portal-detail-title' : undefined}
    >
      {title}
    </h1>
  );
  return (
    <div className={column ? 'flex flex-col items-start gap-6 lg:flex-row lg:items-start' : 'flex flex-col items-start gap-4 md:flex-row md:items-start md:justify-between'}>
      <div className={measure ? 'flex min-w-0 w-full flex-col gap-6 lg:w-[820px] lg:gap-1' : alignAction ? 'flex min-w-0 w-full flex-col lg:w-[820px]' : 'min-w-0 flex-1'}>
        {status ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2" data-testid="page-heading-title-row">
            {heading}
            {status}
          </div>
        ) : (
          heading
        )}
        <p
          className={alignAction ? 'portal-detail-subtitle' : undefined}
          style={{
            ...(alignAction ? {} : { marginTop: measure ? 0 : 4 }),
            fontFamily: 'var(--font-geist), var(--font-body)',
            fontSize: 14,
            lineHeight: '21px',
            color: 'var(--muted)',
          }}
        >
          {subtitle}
        </p>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

/** Filled and outline controls from the milestone list. 14px medium, 12×16, radius 9. */
export function MilestoneListButton({
  children,
  onClick,
  tone = 'fill',
  disabled = false,
}: {
  children: ReactNode;
  onClick?: () => void;
  tone?: 'fill' | 'outline';
  /** Stays focusable (aria-disabled) and ignores clicks. */
  disabled?: boolean;
}) {
  const fill = tone === 'fill';
  return (
    <button
      type="button"
      onClick={disabled ? undefined : onClick}
      aria-disabled={disabled || undefined}
      className="inline-flex shrink-0 items-center justify-center"
      style={{
        background: fill ? 'var(--accent)' : 'transparent',
        color: fill ? 'var(--accent-fg)' : 'var(--fg)',
        boxSizing: 'border-box',
        height: fill ? 42 : 44,
        border: fill ? 0 : '1px solid var(--border-2)',
        borderRadius: 9,
        padding: '12px 16px',
        fontFamily: 'var(--font-geist), var(--font-body)',
        fontSize: 14,
        fontWeight: 500,
        lineHeight: 'normal',
        cursor: disabled ? 'not-allowed' : 'pointer',
      }}
    >
      {children}
    </button>
  );
}

export function GhostButton({
  children,
  onClick,
  disabled,
  testId,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      disabled={disabled}
      style={{
        background: 'transparent',
        color: 'var(--muted)',
        border: 0,
        borderRadius: 9,
        padding: '12px 16px',
        fontFamily: 'var(--font-body)',
        fontSize: 14,
        fontWeight: 500,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.55 : 1,
      }}
    >
      {children}
    </button>
  );
}

export function StateCard({
  kicker,
  title,
  body,
  action,
  tone = 'neutral',
  testId,
}: {
  kicker: string;
  title: string;
  body: string;
  action?: ReactNode;
  tone?: 'neutral' | 'danger' | 'warning';
  testId?: string;
}) {
  const background =
    tone === 'danger'
      ? 'color-mix(in oklab, var(--danger) 14%, var(--surface))'
      : tone === 'warning'
        ? 'color-mix(in oklab, var(--warning) 14%, var(--surface))'
        : 'var(--surface)';
  return (
    <article
      data-testid={testId}
      className="flex flex-col items-start gap-4"
      style={{
        background,
        border: '1px solid var(--border)',
        borderRadius: 'var(--panel-radius, 12px)',
        padding: 24,
        minHeight: 220,
      }}
    >
      <p className="ds-mono" style={{ fontSize: 10, lineHeight: '15px', letterSpacing: '0.06em', color: 'var(--muted)' }}>
        {kicker}
      </p>
      <h2 style={{ fontSize: 23, lineHeight: '35px', fontWeight: 500 }}>{title}</h2>
      <p style={{ fontSize: 15, lineHeight: '23px', color: 'var(--muted)', maxWidth: 520 }}>{body}</p>
      {action}
    </article>
  );
}

/**
 * Phone stage confirm body. Figma 809:14549 is one sheet: title, the question,
 * and the move/publish footer (Cancel beside Move to <stage>). No second panel.
 * A parent PortalModal already draws the grabber, so hideGrabber drops it.
 */
export function StageConfirmSheet({
  stage,
  onCancel,
  onConfirm,
  hideGrabber = false,
}: {
  stage: string;
  onCancel: () => void;
  onConfirm: () => void;
  /** The shared sheet already draws the grabber. */
  hideGrabber?: boolean;
}) {
  const reduced = useReducedMotionSafe();
  // Inside a PortalModal the shared sheet already slides in, so the body stays put.
  const sheetMotion: PanelMotion | null = hideGrabber ? null : reduced ? 'reduced' : 'bottom';
  return (
    <motion.div
      data-testid="stage-confirm-sheet"
      data-modal-panel={sheetMotion ? '' : undefined}
      variants={sheetMotion ? PANEL_VARIANTS[sheetMotion] : undefined}
      initial={sheetMotion ? 'initial' : false}
      animate={sheetMotion ? 'animate' : undefined}
      style={
        hideGrabber
          ? undefined
          : {
              background: 'var(--surface)',
              color: 'var(--fg)',
              borderTop: '1px solid var(--border-2)',
              borderTopLeftRadius: 28,
              borderTopRightRadius: 28,
            }
      }
    >
      {hideGrabber ? null : (
        <div className="flex justify-center pt-2" aria-hidden="true">
          <span style={{ width: 36, height: 4, borderRadius: 2, background: 'var(--border-2)' }} />
        </div>
      )}
      <div className="flex items-center" style={{ padding: '16px 24px' }}>
        <h2 className="type-heading" style={{ flex: '1 1 auto', margin: 0, fontSize: 20, lineHeight: '30px', fontWeight: 600 }}>{`Move to ${stage}`}</h2>
        <button
          type="button"
          onClick={onCancel}
          style={{
            flex: '0 0 auto',
            background: 'none',
            border: 0,
            borderRadius: 9,
            color: 'var(--muted)',
            font: 'inherit',
            fontSize: 14,
            fontWeight: 500,
            lineHeight: '21px',
            padding: '12px 16px',
            cursor: 'pointer',
          }}
        >
          Close
        </button>
      </div>
      <p style={{ margin: 0, padding: '8px 24px', fontSize: 14, lineHeight: '21px' }}>{`Move this task to ${stage}?`}</p>
      <div className="flex flex-nowrap items-center justify-end gap-2 border-t px-6 pt-4" style={{ borderColor: 'var(--border)', paddingBottom: 24 }}>
        <span className="ml-auto flex shrink-0 flex-nowrap items-center gap-2">
          <OutlineButton nowrap height={42} paddingInline={16} onClick={onCancel}>
            Cancel
          </OutlineButton>
          <PrimaryButton className="shrink-0" height={42} paddingInline={16} onClick={onConfirm}>
            {`Move to ${stage}`}
          </PrimaryButton>
        </span>
      </div>
    </motion.div>
  );
}

export function MilestoneDialog({
  title,
  onClose,
  children,
  testId,
  phone,
  hint,
  footer,
  onConfirm,
  contained = false,
  cover = false,
  confirmOnEnter = false,
  trapFocus = true,
  hideClose = false,
  actionsRow = false,
  hideChromeBelow = false,
  spinner = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
  /** Force the phone sheet or the desktop dialog. Omit to follow the viewport. */
  phone?: boolean;
  hint?: string;
  footer?: ReactNode;
  onConfirm?: () => void;
  /** Stay in the parent flow. The live dialog is a fixed overlay. */
  contained?: boolean;
  /** Cover the parent frame so the scrim sits on the page behind it. */
  cover?: boolean;
  /** Plain Enter confirms. Text fields still insert a newline. */
  confirmOnEnter?: boolean;
  trapFocus?: boolean;
  /** Phone confirm has no second close control. */
  hideClose?: boolean;
  /** Phone confirm keeps Cancel and Approve side by side. */
  actionsRow?: boolean;
  /** Live approve confirm hides the hint and Close below the desktop breakpoint. */
  hideChromeBelow?: boolean;
  /** Spinner beside the title while an approval is saving. */
  spinner?: boolean;
}) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const onConfirmRef = useRef(onConfirm);
  onCloseRef.current = onClose;
  onConfirmRef.current = onConfirm;
  useEffect(() => {
    if (!trapFocus) return;
    const overlay = overlayRef.current;
    const node = dialogRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const release = overlay ? isolateOutsideDialog(overlay) : () => undefined;
    const focusable = () =>
      node
        ? [...node.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href]')].filter(
            (element) => !element.hasAttribute('disabled'),
          )
        : [];
    const first = focusable()[0];
    (first ?? node)?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        onConfirmRef.current?.();
        return;
      }
      if (confirmOnEnter && event.key === 'Enter' && !event.shiftKey && !event.altKey) {
        const target = event.target;
        if (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type !== 'button')) return;
        event.preventDefault();
        onConfirmRef.current?.();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = focusable();
      if (items.length === 0) return;
      const boundary = dialogTabBoundary({
        shiftKey: event.shiftKey,
        atFirst: document.activeElement === items[0],
        atLast: document.activeElement === items[items.length - 1],
      });
      if (boundary === 'first') {
        event.preventDefault();
        items[0].focus({ preventScroll: true });
      } else if (boundary === 'last') {
        event.preventDefault();
        items[items.length - 1].focus({ preventScroll: true });
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!overlay) return;
      const target = event.target;
      const inside = target instanceof Node && overlay.contains(target);
      if (!focusShouldReturnToDialog({ targetInsideDialog: inside })) return;
      const items = focusable();
      (items[0] ?? node)?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('focusin', onFocusIn);
      release();
      previous?.focus({ preventScroll: true });
    };
  }, [trapFocus, confirmOnEnter]);

  const sheet = phone === true;
  const responsive = phone == null;
  const overlayClass = [
    'ds-scope flex justify-center overflow-y-auto',
    cover ? 'absolute inset-0' : contained ? 'relative min-h-[280px]' : 'fixed inset-0',
    sheet ? 'items-end' : responsive ? 'items-end md:items-center md:p-6' : 'items-center p-6',
  ].join(' ');
  const panelClass = [
    'flex w-full flex-col',
    sheet ? 'rounded-t-[28px]' : responsive ? 'rounded-t-[28px] md:max-w-[640px] md:rounded-[28px] md:shadow-[0_16px_48px_rgba(0,0,0,0.24)]' : 'max-w-[640px] rounded-[28px]',
  ].join(' ');
  const showGrabber = sheet || responsive;
  const reduced = useReducedMotionSafe();
  // The phone sheet slides up from the edge. The desktop and responsive
  // dialogs rise 24px as they fade in, the same as PortalModal.
  const panelMotion: PanelMotion = reduced ? 'reduced' : sheet ? 'bottom' : 'center';
  // A contained dialog sits in the page flow, so a leaving copy would shift it.
  useUnmountExit(overlayRef, panelMotion, () => contained);

  return (
    <motion.div
      ref={overlayRef}
      className={`${overlayClass} portal-modal-scrim`}
      data-portal-scrim=""
      variants={scrimMotion(panelMotion)}
      initial="initial"
      animate="animate"
      style={{
        zIndex: cover ? 2 : contained ? 1 : 80,
        pointerEvents: 'auto',
      }}
    >
      <motion.div
        ref={dialogRef}
        variants={PANEL_VARIANTS[panelMotion]}
        initial="initial"
        animate="animate"
        data-modal-panel=""
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        data-testid={testId}
        className={panelClass}
        style={{
          background: 'var(--surface)',
          color: 'var(--fg)',
          border: '1px solid var(--border-2)',
          ...(phone === false ? { boxShadow: 'var(--modal-shadow)' } : sheet ? { boxShadow: 'none' } : {}),
        }}
      >
        {showGrabber ? (
          <div className={responsive ? 'flex justify-center pt-2 md:hidden' : 'flex justify-center pt-2'} aria-hidden="true">
            <span style={{ width: 36, height: 4, borderRadius: 2, background: 'var(--border-2)' }} />
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-4 px-6 pt-4">
          <h2 className="type-heading flex items-center gap-3" style={{ fontSize: 20, lineHeight: '30px', fontWeight: 600, margin: 0 }}>
            {spinner ? (
              <>
                <style>{'@keyframes review-spin{to{transform:rotate(360deg)}}'}</style>
                <span
                  aria-hidden="true"
                  style={{
                    width: 18,
                    height: 18,
                    flex: '0 0 auto',
                    borderRadius: '50%',
                    border: '1.5px solid var(--border-2)',
                    borderTopColor: 'var(--fg)',
                    animation: 'review-spin 0.8s linear infinite',
                  }}
                />
              </>
            ) : null}
            {title}
          </h2>
          {hideClose ? null : (
            <button
              type="button"
              className={hideChromeBelow ? 'hidden md:inline' : undefined}
              data-testid="milestone-dialog-close"
              onClick={onClose}
              style={{
                background: 'transparent',
                color: 'var(--fg)',
                border: 0,
                padding: 0,
                fontSize: 14,
                lineHeight: '21px',
                cursor: 'pointer',
              }}
            >
              Close
            </button>
          )}
        </div>
        <div className="px-6 py-4">{children}</div>
        {hint || footer ? (
          <div
            className={sheet && !actionsRow ? 'flex flex-col gap-3 border-t px-6 pt-4' : 'flex flex-wrap items-center justify-between gap-3 border-t px-6 pt-4'}
            style={{ borderColor: 'var(--border)', paddingBottom: sheet ? 24 : 16 }}
          >
            {hint ? (
              <p className={hideChromeBelow ? 'ds-mono hidden md:block' : 'ds-mono'} style={{ margin: 0, fontSize: 12, lineHeight: '18px', color: 'var(--muted)' }}>
                {hint}
              </p>
            ) : (
              <span />
            )}
            <div className={sheet && !actionsRow ? 'flex w-full flex-col gap-2' : 'flex flex-wrap justify-end gap-2'}>{footer}</div>
          </div>
        ) : null}
      </motion.div>
    </motion.div>
  );
}

export function MissingMilestoneApi({
  projectName,
  onBack,
  children,
}: {
  projectName: string;
  onBack?: () => void;
  children: ReactNode;
}) {
  return (
    <section data-testid="project-body" className="flex flex-col gap-6">
      {onBack ? (
        <NavBreadcrumb
          back="always"
          onBack={onBack}
          parent={{ label: 'Projects', onClick: onBack }}
          current={projectName}
        />
      ) : null}
      {children}
    </section>
  );
}

export function MenuActionError({
  error,
  onDismiss,
}: {
  error: string;
  onDismiss: () => void;
}) {
  return (
    <div id={MENU_ERROR_ID} role="alert" data-testid="milestone-error" className="flex flex-col items-start gap-2">
      <p style={{ fontSize: 13, color: 'var(--danger-text)' }}>{error}</p>
      <button type="button" onClick={onDismiss} style={{ font: 'inherit', fontSize: 13, color: 'var(--fg)', background: 'none', border: 0, padding: 0, cursor: 'pointer' }}>
        Dismiss
      </button>
    </div>
  );
}

export const fieldStyle = {
  width: '100%',
  border: '1px solid var(--border)',
  borderRadius: 9,
  background: 'var(--surface-2)',
  color: 'var(--fg)',
  font: 'inherit',
  fontSize: 14,
  lineHeight: '21px',
  padding: '12px 14px',
} as const;
