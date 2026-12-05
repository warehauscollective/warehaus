import type { CSSProperties } from 'react';

/**
 * Shared behaviour for the one-line-that-grows task title fields (the Loop card
 * add form and the board QuickAdd). Enter submits, Shift+Enter adds a new line,
 * Escape clears or closes. Long titles wrap inside the field instead of
 * scrolling sideways.
 */

export type TitleKeyAction = 'submit' | 'newline' | 'escape' | null;

export function titleKeyAction(event: { key: string; shiftKey?: boolean; isComposing?: boolean }): TitleKeyAction {
  if (event.isComposing) return null;
  if (event.key === 'Escape') return 'escape';
  if (event.key !== 'Enter') return null;
  return event.shiftKey ? 'newline' : 'submit';
}

export type SubmitTitleResult = { outcome: 'empty' | 'saved' | 'failed'; next: string };

/**
 * Trims the title, ignores an empty one, and calls `save`. The field clears only
 * when the save reports success; on failure (false or a throw) the text stays.
 */
export async function submitTitle(raw: string, save: (title: string) => Promise<boolean>): Promise<SubmitTitleResult> {
  const title = raw.trim();
  if (!title) return { outcome: 'empty', next: raw };
  let ok = false;
  try {
    ok = await save(title);
  } catch {
    ok = false;
  }
  return ok ? { outcome: 'saved', next: '' } : { outcome: 'failed', next: raw };
}

/** Grow a textarea to fit its content. */
export function autoGrow(element: HTMLTextAreaElement | null) {
  if (!element) return;
  element.style.height = 'auto';
  element.style.height = `${element.scrollHeight}px`;
}

export const titleTextareaStyle: CSSProperties = {
  display: 'block',
  width: '100%',
  minWidth: 0,
  border: 0,
  padding: 0,
  margin: 0,
  background: 'transparent',
  color: 'var(--fg)',
  font: 'inherit',
  fontSize: 14,
  lineHeight: '21px',
  outline: 'none',
  resize: 'none',
  overflow: 'hidden',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
};
