'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { Icon } from '@/components/ui/Icon';
import {
  findPageScroller,
  headerBorderFromScroll,
  pageHeaderActionsMode,
  pageHeaderCompactFromScroll,
  pageHeaderTransition,
} from './headerScroll';

/** Pinned look: the dock's see-through fill and blur (PortalDock.tsx). */
export const PAGE_HEADER_CLASS =
  'page-header sticky z-10 flex shrink-0 flex-col backdrop-blur-2xl max-lg:top-14 lg:top-0 max-lg:pt-6 lg:pt-[var(--s-5)]';

const PAGE_HEADER_MOTION = 'transition-[border-color] duration-200 ease-out motion-reduce:transition-none';

/** Pinned row of a page whose header scrolls away: sticky at the top of its page scroller. */
export const PAGE_HEADER_PINNED_CLASS = 'page-header sticky top-0 z-10 flex shrink-0 flex-col backdrop-blur-2xl';

const PHONE_QUERY = '(max-width: 1023.98px)';
const REDUCE_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function matches(query: string): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(query).matches
    : false;
}

function isPhone(): boolean {
  return matches(PHONE_QUERY);
}

/** One action of the compact row: a button inline, or an item in the More menu. */
export type PageHeaderAction = {
  id: string;
  label: string;
  onSelect: () => void;
  /** Checked when the row renders; false leaves the action out. */
  available?: () => boolean;
};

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
  /**
   * Full-to-compact mode. The full header (breadcrumb, `full` or the title
   * block) scrolls away with the page, and a pinned row holds the tabs. Once
   * the page scrolls past the compact distance this lead (breadcrumb and
   * title) and `compactActions` join the pinned row on desktop. Render the
   * header inside the page scroller (`[data-page-scroll]`), as a direct child
   * of the page's content column so the pinned row can stick.
   */
  compact?: ReactNode;
  /** Full header body in compact mode, in place of the title and actions layout. */
  full?: ReactNode;
  /** Desktop compact row actions: inline when they fit, otherwise one More menu. */
  compactActions?: readonly PageHeaderAction[];
  /** Things the full header shows on the right (runner chip included). Defaults to the action count. */
  actionCount?: number;
  onCompactChange?: (compact: boolean) => void;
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
  full,
  compactActions,
  actionCount,
  onCompactChange,
  testId = 'workspace-title',
  className,
  style,
}: PageHeaderProps) {
  if (compact != null) {
    return (
      <PinnedPageHeader
        breadcrumb={breadcrumb}
        full={full ?? <TitleBlock title={title} titleLines={titleLines} actions={actions} hasLead={false} eyebrow={eyebrow} />}
        lead={compact}
        tabs={tabs}
        compactActions={compactActions ?? []}
        actionCount={actionCount}
        onCompactChange={onCompactChange}
        testId={testId}
        className={className}
        style={style}
      />
    );
  }
  return (
    <FullPageHeader
      breadcrumb={breadcrumb}
      eyebrow={eyebrow}
      title={title}
      titleLines={titleLines}
      actions={actions}
      tabs={tabs}
      testId={testId}
      className={className}
      style={style}
    />
  );
}

function FullPageHeader({
  breadcrumb,
  eyebrow,
  title,
  titleLines = 1,
  actions,
  tabs,
  testId,
  className,
  style,
}: Omit<PageHeaderProps, 'compact' | 'full' | 'compactActions' | 'actionCount' | 'onCompactChange'>) {
  const ref = useRef<HTMLElement>(null);
  const scrolled = usePageScrolled(ref, null);

  return (
    <header
      ref={ref}
      className={`${PAGE_HEADER_CLASS} ${PAGE_HEADER_MOTION}${className ? ` ${className}` : ''}`}
      data-testid={testId}
      data-page-header=""
      data-scrolled={scrolled ? 'true' : 'false'}
      data-state="full"
      style={{
        background: 'var(--nav-bg)',
        paddingBottom: 'var(--s-4)',
        borderBottom: `1px solid ${scrolled ? 'var(--nav-border)' : 'transparent'}`,
        ...style,
      }}
    >
      <TitleBlock
        breadcrumb={breadcrumb}
        eyebrow={eyebrow}
        title={title}
        titleLines={titleLines}
        actions={actions}
        hasLead={Boolean(breadcrumb)}
      />
      {tabs ? <div className="min-w-0 pt-4">{tabs}</div> : null}
    </header>
  );
}

/**
 * Watches the page scroller for the header at `ref`: the header's own
 * scroller when it sits inside one, else the marked scroller in its tab
 * panel. Returns whether the page has scrolled; `onScrollTop` sees every
 * vertical scroll of that scroller.
 */
function usePageScrolled(
  ref: { current: HTMLElement | null },
  onScrollTop: ((scrollTop: number) => void) | null,
): boolean {
  const [scrolled, setScrolled] = useState(false);
  const scrollTopRef = useRef(onScrollTop);
  scrollTopRef.current = onScrollTop;

  useEffect(() => {
    const header = ref.current;
    // Minimal test DOMs have no closest(); there is no scroller to watch there.
    if (!header || typeof header.closest !== 'function') return;
    const own = header.closest<HTMLElement>('[data-page-scroll]');
    const root = own ?? header.closest('[role="tabpanel"]') ?? header.parentElement;
    if (!root) return;
    const tops = new WeakMap<EventTarget, number>();
    const marked = own ? [own] : Array.from(root.querySelectorAll<HTMLElement>('[data-page-scroll]'));
    for (const node of marked) tops.set(node, node.scrollTop);
    const start = (own ?? findPageScroller(marked))?.scrollTop ?? 0;
    setScrolled(start > 0);
    scrollTopRef.current?.(start);
    const onScroll = (event: Event) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (own && target !== own) return;
      const scrollTop = target?.scrollTop ?? 0;
      const next = headerBorderFromScroll({
        eventTarget: target,
        scrollTop,
        previousScrollTop: target ? tops.get(target) ?? null : null,
      });
      if (target?.hasAttribute('data-page-scroll')) tops.set(target, scrollTop);
      if (next == null) return;
      setScrolled(next);
      scrollTopRef.current?.(scrollTop);
    };
    const options = { capture: true, passive: true } as const;
    root.addEventListener('scroll', onScroll, options);
    return () => root.removeEventListener('scroll', onScroll, options);
  }, [ref]);

  return scrolled;
}

function TitleBlock({
  breadcrumb,
  eyebrow,
  title,
  titleLines = 1,
  actions,
  hasLead,
}: {
  breadcrumb?: ReactNode;
  eyebrow?: ReactNode;
  title?: ReactNode;
  titleLines?: 1 | 2;
  actions?: ReactNode;
  hasLead: boolean;
}) {
  return (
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
              marginTop: hasLead ? 10 : eyebrow ? '0.35rem' : 0,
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
  );
}

function useWindowState(): { width: number; phone: boolean; reduceMotion: boolean } {
  const [state, setState] = useState(() => ({ width: 1440, phone: false, reduceMotion: false }));
  useEffect(() => {
    const read = () => ({
      width: window.innerWidth,
      phone: isPhone(),
      reduceMotion: matches(REDUCE_MOTION_QUERY),
    });
    const update = () =>
      setState((prev) => {
        const next = read();
        return prev.width === next.width && prev.phone === next.phone && prev.reduceMotion === next.reduceMotion
          ? prev
          : next;
      });
    update();
    window.addEventListener('resize', update);
    const motion = typeof window.matchMedia === 'function' ? window.matchMedia(REDUCE_MOTION_QUERY) : null;
    motion?.addEventListener('change', update);
    return () => {
      window.removeEventListener('resize', update);
      motion?.removeEventListener('change', update);
    };
  }, []);
  return state;
}

/**
 * Full-to-compact Page header (project and milestone pages). The full part
 * scrolls away; the pinned row keeps the tabs and, once compact, the lead
 * and the actions (desktop). Phones pin only the tabs: the back row lives in
 * the phone top bar (phoneTopBar.ts) and actions scroll away.
 */
function PinnedPageHeader({
  breadcrumb,
  full,
  lead,
  tabs,
  compactActions,
  actionCount,
  onCompactChange,
  testId,
  className,
  style,
}: {
  breadcrumb?: ReactNode;
  full: ReactNode;
  lead: ReactNode;
  tabs?: ReactNode;
  compactActions: readonly PageHeaderAction[];
  actionCount?: number;
  onCompactChange?: (compact: boolean) => void;
  testId: string;
  className?: string;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [isCompact, setIsCompact] = useState(false);
  const compactRef = useRef(false);
  const changeRef = useRef(onCompactChange);
  changeRef.current = onCompactChange;
  const scrolled = usePageScrolled(ref, (scrollTop) => {
    const next = pageHeaderCompactFromScroll({ compact: compactRef.current, scrollTop, phone: isPhone() });
    if (next === compactRef.current) return;
    compactRef.current = next;
    setIsCompact(next);
    changeRef.current?.(next);
  });
  const { width, phone, reduceMotion } = useWindowState();
  const transition = pageHeaderTransition(reduceMotion);
  const actions = compactActions.filter((action) => action.available?.() ?? true);
  const mode = pageHeaderActionsMode({
    count: Math.max(actionCount ?? 0, actions.length),
    windowWidth: width,
    phone,
  });
  const showActions = isCompact && actions.length > 0 && mode !== 'none';

  return (
    <>
      <div
        className={`flex min-w-0 flex-col gap-6${className ? ` ${className}` : ''}`}
        data-testid={testId}
        data-page-header-full=""
        style={style}
      >
        {breadcrumb}
        {full}
      </div>
      <div
        ref={ref}
        className={`${PAGE_HEADER_PINNED_CLASS} ${PAGE_HEADER_MOTION}`}
        data-testid={`${testId}-pinned`}
        data-page-header=""
        data-scrolled={scrolled ? 'true' : 'false'}
        data-state={isCompact ? 'compact' : 'full'}
        style={{
          background: 'var(--nav-bg)',
          borderBottom: `1px solid ${scrolled ? 'var(--nav-border)' : 'transparent'}`,
        }}
      >
        {/* lg:pr-8 keeps the compact actions clear of the fixed Notices bell (NoticeBell, 20px from the window edge). */}
        <div className="flex min-h-12 min-w-0 items-center gap-4 py-1 lg:min-h-16 lg:py-2 lg:pr-8">
          <div
            className="hidden min-w-0 shrink items-center overflow-hidden lg:flex"
            data-testid="page-header-compact-lead"
            aria-hidden={!isCompact}
            inert={!isCompact}
            style={{
              flex: isCompact ? '0 1 auto' : '0 0 0px',
              // At most 48% of the row so the tabs keep room at 1440; the title truncates first.
              maxWidth: isCompact ? 'min(560px, 48%)' : 0,
              opacity: isCompact ? 1 : 0,
              transition,
            }}
          >
            {lead}
          </div>
          {tabs ? <div className="min-w-0 flex-1">{tabs}</div> : <div className="flex-1" />}
          {actions.length > 0 && !phone ? (
            <div
              className="hidden shrink-0 items-center gap-2 lg:flex"
              data-testid="page-header-compact-actions"
              data-actions={showActions ? mode : 'none'}
              aria-hidden={!showActions}
              inert={!showActions}
              style={{ opacity: showActions ? 1 : 0, transition }}
            >
              {mode === 'inline' ? (
                actions.map((action) => (
                  <CompactActionButton key={action.id} label={action.label} onClick={action.onSelect} />
                ))
              ) : (
                <PageHeaderMore actions={actions} />
              )}
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}

function CompactActionButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex shrink-0 items-center justify-center"
      style={{
        height: 36,
        padding: '0 14px',
        borderRadius: 9,
        border: '1px solid var(--border-2)',
        background: 'transparent',
        color: 'var(--fg)',
        fontFamily: 'var(--font-geist), var(--font-body)',
        fontSize: 13,
        fontWeight: 500,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </button>
  );
}

/** Atom/Trigger/More at the right end of the compact row, with the actions in full-header order. */
function PageHeaderMore({ actions }: { actions: readonly PageHeaderAction[] }) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    wrap.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Node && wrap.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  const onKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = Array.from(wrap.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    if (items.length === 0) return;
    event.preventDefault();
    const index = items.findIndex((item) => item === document.activeElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    items[(index + step + items.length) % items.length]?.focus();
  };

  return (
    <div ref={wrap} className="relative" onKeyDown={onKey}>
      <button
        ref={trigger}
        type="button"
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-testid="page-header-more"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center justify-center"
        style={{
          width: 36,
          height: 36,
          borderRadius: 9,
          border: '1px solid var(--border-2)',
          background: open ? 'var(--surface-2)' : 'transparent',
          color: 'var(--fg)',
          cursor: 'pointer',
        }}
      >
        <Icon name="More" size="sm" />
      </button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label="More actions"
          data-testid="page-header-more-menu"
          className="absolute right-0 z-20 flex flex-col"
          style={{
            top: 'calc(100% + 8px)',
            minWidth: 200,
            padding: 6,
            borderRadius: 14,
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            boxShadow: '0 12px 32px rgba(0, 0, 0, 0.24)',
          }}
        >
          {actions.map((action) => (
            <button
              key={action.id}
              type="button"
              role="menuitem"
              data-testid={`page-header-more-${action.id}`}
              onClick={() => {
                setOpen(false);
                action.onSelect();
              }}
              style={{
                width: '100%',
                padding: '10px 12px',
                border: 0,
                borderRadius: 10,
                background: 'transparent',
                color: 'var(--fg)',
                fontFamily: 'var(--font-geist), var(--font-body)',
                fontSize: 14,
                lineHeight: '21px',
                textAlign: 'left',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
