'use client';

import { Icon } from '@/components/ui/Icon';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { PortalModal } from '@/components/ui/PortalModal';
import { useMaxWidth } from '@/lib/design/useMaxWidth';

export const ACTION_MENU_WIDTH = 280;
const GAP = 8;

/**
 * Right-align the panel to the trigger so it sits on the card's right edge.
 * Flip above when it does not fit below, then keep it inside the viewport.
 */
export function actionMenuBox(input: {
  trigger: { top: number; bottom: number; right: number };
  menu: { width: number; height: number };
  viewport: { width: number; height: number };
}): { top: number; left: number; placement: 'up' | 'down' } {
  const { trigger, menu, viewport } = input;
  const below = viewport.height - trigger.bottom - GAP;
  const above = trigger.top - GAP;
  const placement = below < menu.height && above >= menu.height ? 'up' : 'down';
  const rawTop = placement === 'up' ? trigger.top - GAP - menu.height : trigger.bottom + GAP;
  const top = Math.min(Math.max(rawTop, GAP), Math.max(GAP, viewport.height - menu.height - GAP));
  const left = Math.min(Math.max(trigger.right - menu.width, GAP), Math.max(GAP, viewport.width - menu.width - GAP));
  return { top, left, placement };
}

const itemStyle: CSSProperties = {
  width: '100%',
  padding: 10,
  border: 0,
  borderRadius: 12,
  background: 'transparent',
  color: 'var(--fg)',
  font: 'inherit',
  fontSize: 14,
  lineHeight: '21px',
  textAlign: 'left',
  cursor: 'pointer',
};

const hintStyle: CSSProperties = {
  margin: '8px 10px',
  fontFamily: 'var(--font-mono)',
  fontSize: 12,
  lineHeight: '18px',
  color: 'var(--muted)',
};

const FOCUS =
  'focus-visible:[--tw-outline-style:solid] focus-visible:outline-2 focus-visible:outline-[var(--info)] focus-visible:outline-offset-2';

export type ActionMenuItem<Id extends string = string> = {
  id: Id;
  label: string;
  /** Red, for a removal. */
  danger?: boolean;
  disabled?: boolean;
};

export function ActionMenuItems<Id extends string>({
  items,
  hint,
  sheet,
  itemTestId = 'action-item',
  onAction,
}: {
  items: readonly ActionMenuItem<Id>[];
  hint?: string | null;
  sheet: boolean;
  itemTestId?: string;
  onAction: (id: Id) => void;
}) {
  return (
    <>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          data-testid={`${itemTestId}-${item.id}`}
          onClick={(event) => {
            event.stopPropagation();
            onAction(item.id);
          }}
          className={`overflow-menu-item ${FOCUS}`}
          style={{
            ...itemStyle,
            ...(sheet ? { padding: '12px 10px' } : {}),
            ...(item.danger ? { color: 'var(--danger)' } : {}),
            ...(item.disabled ? { opacity: 0.4, cursor: 'not-allowed' } : {}),
          }}
        >
          {item.label}
        </button>
      ))}
      {hint ? (
        <p data-testid="overflow-hint" style={hintStyle}>
          {hint}
        </p>
      ) : null}
    </>
  );
}

/**
 * The "…" menu for an item on a card or row: a popover at 1440, a bottom sheet
 * at 390. Shared by the closeout OverflowMenu and the source link rows.
 */
export function ActionMenu<Id extends string>({
  title,
  label,
  items,
  hint = null,
  onAction,
  disabled = false,
  open: controlledOpen,
  onOpenChange,
  renderSheet = true,
  testId = 'action-menu',
  itemTestId = 'action-item',
  sheetTestId = 'action-sheet',
  data,
}: {
  /** What the item is, such as Milestone: the sheet's heading and the menu's name. */
  title: string;
  /** The item's name, for the trigger's accessible name. */
  label: string;
  items: readonly ActionMenuItem<Id>[];
  hint?: string | null;
  onAction: (id: Id) => void;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** False when the caller shows the phone sheet itself, in place of its own dialog. */
  renderSheet?: boolean;
  testId?: string;
  itemTestId?: string;
  sheetTestId?: string;
  data?: Record<`data-${string}`, string>;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  };
  const phone = useMaxWidth(767);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const menuId = useId();
  const popover = open && !phone;

  useLayoutEffect(() => {
    setHost(document.body);
  }, []);

  useLayoutEffect(() => {
    if (!popover) return;
    const menu = menuRef.current;
    const trigger = triggerRef.current;
    if (!menu || !trigger) return;
    const place = () => {
      const rect = trigger.getBoundingClientRect();
      const box = actionMenuBox({
        trigger: { top: rect.top, bottom: rect.bottom, right: rect.right },
        menu: { width: ACTION_MENU_WIDTH, height: menu.offsetHeight },
        viewport: { width: window.innerWidth, height: window.innerHeight },
      });
      menu.style.top = `${box.top}px`;
      menu.style.left = `${box.left}px`;
      menu.dataset.placement = box.placement;
    };
    place();
    menu.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus({ preventScroll: true });
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [popover, host]);

  useEffect(() => {
    if (!popover) return;
    const onPointer = (event: PointerEvent) => {
      const node = event.target;
      if (!(node instanceof Node)) return;
      if (menuRef.current?.contains(node) || triggerRef.current?.contains(node)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [popover]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus({ preventScroll: true });
  };
  const choose = (id: Id) => {
    close(false);
    onAction(id);
  };
  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === 'Tab') {
      close(false);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])];
    if (items.length === 0) return;
    const index = items.indexOf(document.activeElement as HTMLElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    items[(index + step + items.length) % items.length]?.focus();
  };

  const list = (sheet: boolean) => (
    <>
      <ActionMenuItems items={items} hint={hint} sheet={sheet} itemTestId={itemTestId} onAction={choose} />
    </>
  );

  const panel = popover ? (
    <div
      ref={menuRef}
      id={menuId}
      role="menu"
      aria-label={`${title} actions`}
      className="ds-scope"
      data-testid={`${testId}-panel`}
      data-menu-layer=""
      {...data}
      onKeyDown={onMenuKey}
      onClick={(event) => event.stopPropagation()}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: ACTION_MENU_WIDTH,
        zIndex: 90,
        boxSizing: 'border-box',
        padding: 6,
        background: 'var(--surface)',
        border: '1px solid var(--border-2)',
        borderRadius: 18,
        boxShadow: '0 16px 40px rgba(0,0,0,0.5)',
      }}
    >
      {list(false)}
    </div>
  ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`overflow-trigger ${FOCUS}`}
        data-testid={testId}
        data-open={open ? 'true' : 'false'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={popover ? menuId : undefined}
        aria-label={`More actions for ${label}`}
        disabled={disabled}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(!open);
        }}
      >
        <Icon name="More" size="sm" />
      </button>
      {panel ? (host ? createPortal(panel, host) : panel) : null}
      {open && phone && renderSheet ? (
        <ActionSheet title={title} data={data} testId={sheetTestId} onClose={() => close(true)}>
          {list(true)}
        </ActionSheet>
      ) : null}
    </>
  );
}

/** The 390 bottom sheet. PortalModal 603:1199 over Overlay / Scrim 603:1163. */
export function ActionSheet({
  title,
  data,
  testId = 'action-sheet',
  onClose,
  children,
}: {
  title: string;
  data?: Record<`data-${string}`, string>;
  testId?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <PortalModal
      testId={testId}
      scrimTestId={`${testId}-scrim`}
      label={title}
      onClose={onClose}
      narrow
      sheet="bottom"
      showFooter={false}
    >
      <div
        role="menu"
        aria-label={`${title} actions`}
        {...data}
        onClick={(event) => event.stopPropagation()}
        style={{ padding: '4px 12px calc(82px + env(safe-area-inset-bottom, 0px))' }}
      >
        <div className="mb-1 flex items-center px-2 py-2">
          <h2 style={{ fontSize: 20, lineHeight: '30px', fontWeight: 600 }}>{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className={`ml-auto rounded-[9px] px-3 py-2 ${FOCUS}`}
            style={{ background: 'none', border: 0, color: 'var(--muted)', font: 'inherit', fontSize: 14, lineHeight: '21px', cursor: 'pointer' }}
          >
            Close
          </button>
        </div>
        {children}
      </div>
    </PortalModal>
  );
}
