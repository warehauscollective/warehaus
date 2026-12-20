'use client';

/**
 * Under a Deploy fix milestone's header (Figma P03, Deploy fix header): a 6px
 * danger dot, "Fixes the failed deploy of <sha> · <Failed or Partly
 * deployed> · <date>" and View the failed deploy, which opens the project
 * page with the Deploy modal. At 390 the link sits under the line. Staff only.
 */
export function DeployFixBackLink({ line, label, narrow, onOpen }: { line: string; label: string; narrow: boolean; onOpen: () => void }) {
  return (
    <div
      data-testid="milestone-deploy-fix"
      className={narrow ? 'flex flex-col items-start gap-1' : 'flex flex-wrap items-center'}
      style={narrow ? undefined : { columnGap: 12, rowGap: 4 }}
    >
      <span className="inline-flex items-center" style={{ gap: 8 }}>
        <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: 999, flex: '0 0 auto', background: 'var(--danger)' }} />
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, lineHeight: '18px', color: 'var(--muted)' }}>{line}</span>
      </span>
      <button
        type="button"
        data-testid="milestone-deploy-fix-link"
        onClick={onOpen}
        style={{
          background: 'none',
          border: 'none',
          padding: 0,
          cursor: 'pointer',
          fontSize: 14,
          lineHeight: '21px',
          color: 'var(--fg)',
          textDecoration: 'underline',
          textUnderlineOffset: 3,
        }}
      >
        {label}
      </button>
    </div>
  );
}
