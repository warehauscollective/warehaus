import type { CSSProperties, ReactNode } from 'react';

/**
 * Page width: how wide page content runs and where it sits in the window.
 * Fills the window up to 1920px, then stays centred with equal space on both
 * sides. The side margins (16 under 640, 24 from 640, 40 from 1024) live on
 * `.page-width` in global.css. See docs/design/page-width-and-header.md.
 */
export const PAGE_WIDTH_CLASS = 'page-width mx-auto w-full max-w-[1920px]';

/** Reading width: long text and forms keep about 720px, aligned left inside the Page width. */
export const READING_WIDTH_CLASS = 'reading-width w-full max-w-[720px]';

function join(base: string, extra?: string): string {
  return extra ? `${base} ${extra}` : base;
}

export function PageWidth({
  className,
  style,
  children,
}: {
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}) {
  return (
    <div className={join(PAGE_WIDTH_CLASS, className)} style={style} data-page-width="">
      {children}
    </div>
  );
}

export function ReadingWidth({ className, children }: { className?: string; children?: ReactNode }) {
  return (
    <div className={join(READING_WIDTH_CLASS, className)} data-reading-width="">
      {children}
    </div>
  );
}
