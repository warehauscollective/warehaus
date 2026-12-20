'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { findPageScroller, headerBorderFromScroll, pageHeaderCompactFromScroll } from './headerScroll';

/** Pinned look: the dock's see-through fill and blur (PortalDock.tsx). */
export const PAGE_HEADER_CLASS =
  'page-header sticky z-10 flex shrink-0 flex-col backdrop-blur-2xl max-lg:top-14 lg:top-0 max-lg:pt-6 lg:pt-[var(--s-5)]';

const PAGE_HEADER_MOTION = 'transition-[border-color] duration-200 ease-out motion-reduce:transition-none';

const PHONE_QUERY = '(max-width: 1023.98px)';

function isPhone(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(PHONE_QUERY).matches
    : false;
}

/**
 * Page header: the breadcrumb, title and tabs at the top of a page, pinned
 * while you scroll. Its bottom border shows only once the page scroller
 * (`[data-page-scroll]`) has scrolled. With `compact` set, the header swaps
 * to that row once the page scrolls past the compact distance and grows back
 * near the top. See docs/design/page-width-and-header.md.
 */
export type PageHeaderProps = {
  /** Nested-route trail. Replaces the eyebrow when set. */
  breadcrumb?: ReactNode;
  eyebrow?: ReactNode;
  title?: ReactNode;
  /** 2 clamps a long title to two lines. The default stays one line. */
  titleLines?: 1 | 2;
  actions?: ReactNode;
  tabs?: ReactNode;
  /** The compact pinned row, shown once the page has scrolled. */
  compact?: ReactNode;
  testId?: string;
  className?: string;
  style?: CSSProperties;
};

export function PageHeader({
  breadcrumb,
  eyebrow,
  title,
  titleLines = 1,
  actions,
  tabs,
  compact,
  testId = 'workspace-title',
  className,
  style,
}: PageHeaderProps) {
  const ref = useRef<HTMLElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [isCompact, setIsCompact] = useState(false);
  const compactRef = useRef(false);
  const hasCompact = compact != null;

  useEffect(() => {
    const header = ref.current;
    if (!header) return;
    const root = header.closest('[role="tabpanel"]') ?? header.parentElement;
    if (!root) return;
    const tops = new WeakMap<EventTarget, number>();
    const marked = Array.from(root.querySelectorAll<HTMLElement>('[data-page-scroll]'));
    for (const node of marked) tops.set(node, node.scrollTop);
    const apply = (scrollTop: number, border: boolean) => {
      setScrolled(border);
      if (!hasCompact) return;
      const next = pageHeaderCompactFromScroll({ compact: compactRef.current, scrollTop, phone: isPhone() });
      if (next === compactRef.current) return;
      compactRef.current = next;
      setIsCompact(next);
    };
    const start = findPageScroller(marked)?.scrollTop ?? 0;
    apply(start, start > 0);
    const onScroll = (event: Event) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const scrollTop = target?.scrollTop ?? 0;
      const next = headerBorderFromScroll({
        eventTarget: target,
        scrollTop,
        previousScrollTop: target ? tops.get(target) ?? null : null,
      });
      if (target?.hasAttribute('data-page-scroll')) tops.set(target, scrollTop);
      if (next == null) return;
      apply(scrollTop, next);
    };
    const options = { capture: true, passive: true } as const;
    root.addEventListener('scroll', onScroll, options);
    return () => root.removeEventListener('scroll', onScroll, options);
  }, [hasCompact]);

  const showCompact = hasCompact && isCompact;

  return (
    <header
      ref={ref}
      className={`${PAGE_HEADER_CLASS} ${PAGE_HEADER_MOTION}${className ? ` ${className}` : ''}`}
      data-testid={testId}
      data-page-header=""
      data-scrolled={scrolled ? 'true' : 'false'}
      data-state={showCompact ? 'compact' : 'full'}
      style={{
        background: 'var(--nav-bg)',
        paddingBottom: 'var(--s-4)',
        borderBottom: `1px solid ${scrolled || showCompact ? 'var(--nav-border)' : 'transparent'}`,
        ...style,
      }}
    >
      {showCompact ? (
        compact
      ) : (
        <>
          <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              {breadcrumb ? (
                breadcrumb
              ) : eyebrow ? (
                <p
                  className="ds-mono"
                  style={{
                    fontSize: 'var(--t-xs)',
                    textTransform: 'uppercase',
                    letterSpacing: '0.16em',
                    color: 'var(--muted)',
                  }}
                >
                  {eyebrow}
                </p>
              ) : null}
              {title != null ? (
                <h1
                  className={
                    titleLines === 2
                      ? 'portal-page-title type-display normal-case'
                      : 'portal-page-title type-display truncate normal-case'
                  }
                  style={{
                    fontSize: 'clamp(1.5rem, 1.2rem + 1vw, 2rem)',
                    marginTop: breadcrumb ? 10 : eyebrow ? '0.35rem' : 0,
                    lineHeight: 1.15,
                    minWidth: 0,
                    maxWidth: '100%',
                    ...(titleLines === 2
                      ? {
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical' as const,
                          overflow: 'hidden',
                        }
                      : {}),
                  }}
                >
                  {title}
                </h1>
              ) : null}
            </div>
            {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
          </div>
          {tabs ? <div className="min-w-0 pt-4">{tabs}</div> : null}
        </>
      )}
    </header>
  );
}
