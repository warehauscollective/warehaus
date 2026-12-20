/**
 * The page scroller is the element marked `data-page-scroll`.
 * A tab strip is not marked, so its scroll does not move the header line.
 */

export function findPageScroller<T>(markedInTreeOrder: readonly T[]): T | null {
  return markedInTreeOrder.length > 0 ? markedInTreeOrder[markedInTreeOrder.length - 1] ?? null : null;
}

export function headerBorderFromScroll(input: {
  eventTarget: { hasAttribute?: (name: string) => boolean } | null;
  scrollTop: number;
  /** Same value means this event did not move vertically, so the line stays. */
  previousScrollTop?: number | null;
}): boolean | null {
  if (!input.eventTarget?.hasAttribute?.('data-page-scroll')) return null;
  if (input.previousScrollTop != null && input.scrollTop === input.previousScrollTop) return null;
  return input.scrollTop > 0;
}

/** Scroll distances for the full-to-compact Page header (docs/design/page-width-and-header.md). */
export const PAGE_HEADER_COMPACT_AT = { desktop: 96, phone: 64 } as const;
export const PAGE_HEADER_FULL_UNDER = { desktop: 48, phone: 32 } as const;

/**
 * Whether the Page header is compact after a scroll. The gap between the two
 * distances stops it flickering at the threshold.
 */
export function pageHeaderCompactFromScroll(input: {
  compact: boolean;
  scrollTop: number;
  phone: boolean;
}): boolean {
  const size = input.phone ? 'phone' : 'desktop';
  if (input.compact) return input.scrollTop >= PAGE_HEADER_FULL_UNDER[size];
  return input.scrollTop >= PAGE_HEADER_COMPACT_AT[size];
}
