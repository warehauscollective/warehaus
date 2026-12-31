'use client';

import type { ReactNode } from 'react';
import { closeoutMenuItems } from '@convex/_lib/closeout';
import {
  ACTION_MENU_WIDTH,
  ActionMenu,
  ActionMenuItems,
  ActionSheet,
  actionMenuBox,
  type ActionMenuItem,
} from '@/components/ui/ActionMenu';
import { MENU_ARCHIVE, MENU_MARK_COMPLETE, MENU_RESTORE, MILESTONE_MENU_HINT } from './closeoutCopy';

export type OverflowTarget = 'milestone' | 'task';
export type OverflowState = 'open' | 'complete' | 'archived';
export type OverflowAction = 'complete' | 'archive' | 'restore';

const ITEM_LABEL: Record<OverflowAction, string> = {
  complete: MENU_MARK_COMPLETE,
  archive: MENU_ARCHIVE,
  restore: MENU_RESTORE,
};

export const OVERFLOW_MENU_WIDTH = ACTION_MENU_WIDTH;
export const overflowMenuBox = actionMenuBox;

const targetTitle = (target: OverflowTarget) => (target === 'milestone' ? 'Milestone' : 'Task');
const menuItems = (state: OverflowState): ActionMenuItem<OverflowAction>[] =>
  closeoutMenuItems(state).map((id) => ({ id, label: ITEM_LABEL[id] }));
const menuHint = (target: OverflowTarget, state: OverflowState) =>
  target === 'milestone' && state === 'open' ? MILESTONE_MENU_HINT : null;

/**
 * OverflowMenu, Figma 1036:8439. The sixth Core menu, beside StatusMenu.
 * A 28×28 "…" trigger over the shared ActionMenu. An open item offers Mark
 * complete and Archive. A completed or archived item offers Restore alone.
 * Staff only: the caller does not render this for a client.
 */
export function OverflowMenu({
  target,
  state,
  testId = 'overflow-menu',
  ...rest
}: {
  target: OverflowTarget;
  state: OverflowState;
  /** The item's name, for the trigger's accessible name. */
  label: string;
  onAction: (action: OverflowAction) => void;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** False when the caller shows the phone sheet itself, in place of its own dialog. */
  renderSheet?: boolean;
  testId?: string;
}) {
  return (
    <ActionMenu
      {...rest}
      title={targetTitle(target)}
      items={menuItems(state)}
      hint={menuHint(target, state)}
      testId={testId}
      itemTestId="overflow-item"
      sheetTestId="overflow-sheet"
      data={{ 'data-target': target, 'data-state': state }}
    />
  );
}

/** The 390 bottom sheet, for a caller that shows it in its own dialog stack. */
export function OverflowSheet({
  target,
  state,
  onClose,
  children,
}: {
  target: OverflowTarget;
  state: OverflowState;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <ActionSheet title={targetTitle(target)} testId="overflow-sheet" data={{ 'data-target': target, 'data-state': state }} onClose={onClose}>
      {children}
    </ActionSheet>
  );
}

/** The sheet's items, for a caller that shows the sheet in its own dialog stack. */
export function OverflowSheetItems({
  target,
  state,
  onAction,
}: {
  target: OverflowTarget;
  state: OverflowState;
  onAction: (action: OverflowAction) => void;
}) {
  return <ActionMenuItems items={menuItems(state)} hint={menuHint(target, state)} sheet itemTestId="overflow-item" onAction={onAction} />;
}
