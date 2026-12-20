'use client';

import { Icon } from '@/components/ui/Icon';

import type { ReactNode } from 'react';

type Crumb = { label: string; onClick?: () => void; testId: string };

/**
 * Plain milestone trail used by the project page and the milestone detail.
 * Phone shows the back control. Desktop shows the 11px trail.
 * Both use the same hover and focus treatment.
 * Back goes to the parent; the parent restores the tab state you came from.
 * `phoneBack={false}` leaves the phone back control to the phone top bar
 * (pages whose back row joins it, phoneTopBar.ts).
 */
export function ProjectBreadcrumb({
  back,
  trail,
  phoneBack = true,
}: {
  back: { label: string; onClick: () => void };
  trail: Crumb[];
  phoneBack?: boolean;
}) {
  return (
    <>
      {phoneBack ? (
      <button
        type="button"
        className="portal-crumb portal-crumb-back inline-flex items-center justify-start gap-1 lg:hidden"
        data-testid="nav-breadcrumb-back"
        onClick={back.onClick}
        style={{
          minHeight: 44,
          padding: '12px 16px',
          border: 0,
          borderRadius: 9,
          background: 'transparent',
          color: 'var(--muted)',
          fontFamily: 'var(--font-geist), var(--font-body)',
          fontSize: 14,
          fontWeight: 500,
          lineHeight: 'normal',
          cursor: 'pointer',
        }}
      >
        <Icon name="ArrowLeft2" size="sm" />
        {back.label}
      </button>
      ) : null}
      <nav
        aria-label="Breadcrumb"
        data-testid="nav-breadcrumb"
        className="ds-mono hidden min-w-0 lg:block"
        style={{ fontSize: 11, lineHeight: '17px', color: 'var(--muted)', letterSpacing: 0, textTransform: 'none' }}
      >
        {trail.map((item, index) => (
          <span key={item.testId}>
            {index > 0 ? <span aria-hidden> / </span> : null}
            {item.onClick ? (
              <button
                type="button"
                className="portal-crumb"
                data-testid={item.testId}
                onClick={item.onClick}
                style={{
                  font: 'inherit',
                  color: 'inherit',
                  background: 'none',
                  border: 0,
                  padding: 0,
                  cursor: 'pointer',
                }}
              >
                {item.label}
              </button>
            ) : (
              <span data-testid={item.testId}>{item.label}</span>
            )}
          </span>
        ))}
      </nav>
    </>
  );
}

/**
 * Lead of the compact Page header row (desktop): back control, the trail
 * ending with a separator, then the page title (Geist SemiBold 18) and an
 * optional status pill. See docs/design/page-width-and-header.md.
 */
export function CompactPageLead({
  back,
  trail,
  title,
  status,
}: {
  back: { label: string; onClick: () => void };
  trail: Crumb[];
  title: string;
  status?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3" data-testid="page-header-compact-trail">
      <button
        type="button"
        className="portal-crumb inline-flex shrink-0 items-center justify-center"
        aria-label={`Back to ${back.label}`}
        data-testid="nav-compact-back"
        onClick={back.onClick}
        style={{
          width: 32,
          height: 32,
          border: 0,
          borderRadius: 9,
          background: 'transparent',
          color: 'var(--muted)',
          cursor: 'pointer',
        }}
      >
        <Icon name="ArrowLeft2" size="sm" />
      </button>
      <nav
        aria-label="Breadcrumb"
        className="ds-mono shrink-0 whitespace-nowrap"
        style={{ fontSize: 11, lineHeight: '17px', color: 'var(--muted)', letterSpacing: 0, textTransform: 'none' }}
      >
        {trail.map((item) => (
          <span key={item.testId}>
            {item.onClick ? (
              <button
                type="button"
                className="portal-crumb"
                data-testid={item.testId}
                onClick={item.onClick}
                style={{ font: 'inherit', color: 'inherit', background: 'none', border: 0, padding: 0, cursor: 'pointer' }}
              >
                {item.label}
              </button>
            ) : (
              <span data-testid={item.testId}>{item.label}</span>
            )}
            <span aria-hidden> / </span>
          </span>
        ))}
      </nav>
      <p
        className="min-w-0 truncate"
        data-testid="page-header-compact-title"
        style={{
          margin: 0,
          fontFamily: 'var(--font-geist), var(--font-body)',
          fontSize: 18,
          lineHeight: '27px',
          fontWeight: 600,
          color: 'var(--fg)',
        }}
      >
        {title}
      </p>
      {status ? <span className="shrink-0">{status}</span> : null}
    </div>
  );
}
