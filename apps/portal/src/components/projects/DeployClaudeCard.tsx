'use client';

import type { CSSProperties } from 'react';
import type { DeployClaudeCopy, DeployClaudeTone } from '@convex/_lib/deployClaude';
import { Icon } from '@/components/ui/Icon';
import { OutlineButton } from '@/components/ui/primitives';
import { MILESTONE_PARAM } from '@/lib/nav/portalLink';
import { BuildingIndicator } from './BuildingIndicator';
import { feedTime } from './MilestoneRunFeed';

const mono: CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 12, lineHeight: '18px', color: 'var(--muted)', margin: 0 };
const body: CSSProperties = { fontSize: 14, lineHeight: '21px', color: 'var(--fg)', margin: 0 };

const DOT: Record<Exclude<DeployClaudeTone, 'live' | 'queued'>, string> = { muted: 'var(--muted)', fg: 'var(--fg)', danger: 'var(--danger)' };

function CategoryPill({ label, tone }: NonNullable<DeployClaudeCopy['category']>) {
  return (
    <span
      data-testid="deploy-claude-category"
      className="inline-flex items-center"
      style={{ ...mono, color: 'var(--fg)', gap: 6, border: '1px solid var(--border)', borderRadius: 999, padding: '3px 10px 3px 8px', whiteSpace: 'nowrap' }}
    >
      {tone === 'live' || tone === 'queued' ? (
        <BuildingIndicator state={tone} />
      ) : (
        <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: 999, background: DOT[tone] }} />
      )}
      {label}
    </span>
  );
}

/**
 * The CLAUDE card under a failed deploy: Resolve with Claude, the run in
 * progress, or the diagnosis. It asks for a diagnosis and opens the fix
 * milestone, and can do nothing else.
 */
export function DeployClaudeCard({
  copy,
  narrow,
  busy,
  resolving,
  onResolve,
  onOpenMilestone,
}: {
  copy: DeployClaudeCopy;
  narrow: boolean;
  busy: boolean;
  resolving: boolean;
  onResolve: () => void;
  onOpenMilestone: (id: string) => void;
}) {
  const { fix } = copy;
  return (
    <section
      aria-label="Claude"
      data-testid="deploy-claude"
      data-claude-state={copy.state}
      className="flex flex-col gap-3"
      style={{ border: '1px solid var(--border)', borderRadius: 14, padding: '14px 16px 16px', overflowWrap: 'anywhere' }}
    >
      <div className="flex items-center justify-between gap-2">
        <span style={mono}>CLAUDE</span>
        {copy.category ? <CategoryPill {...copy.category} /> : null}
      </div>
      {copy.feed.length > 0 ? (
        <div data-testid="deploy-claude-feed" role="status" className="flex flex-col">
          {copy.feed.map((event) => (
            <div key={event.text} className="flex items-start gap-3" style={{ padding: '4px 0' }}>
              <span style={{ ...mono, width: narrow ? 60 : 72, flex: '0 0 auto' }}>{feedTime(event.at)}</span>
              <span className="min-w-0 flex-1" style={body}>
                {event.text}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {copy.failure ? (
        <p data-testid="deploy-claude-failure" style={{ ...mono, color: 'var(--danger)' }}>
          {copy.failure}
        </p>
      ) : null}
      {copy.body ? <p style={{ ...body, whiteSpace: 'pre-line' }}>{copy.body}</p> : null}
      {copy.button ? (
        <div className="flex">
          <OutlineButton
            testId="deploy-resolve"
            nowrap
            height={42}
            paddingInline={16}
            className={narrow ? 'w-full' : undefined}
            disabled={busy}
            loading={resolving}
            onClick={onResolve}
          >
            {copy.button}
          </OutlineButton>
        </div>
      ) : null}
      {copy.next ? (
        <div data-testid="deploy-claude-next" className="flex flex-col gap-1">
          <span style={mono}>NEXT</span>
          <p style={{ ...body, whiteSpace: 'pre-line' }}>{copy.next}</p>
        </div>
      ) : null}
      {fix ? (
        <div data-testid="deploy-claude-fix" className="flex flex-col items-start gap-1">
          <span style={mono}>FIX MILESTONE</span>
          <a
            href={`?${MILESTONE_PARAM}=${encodeURIComponent(fix.id)}`}
            className="inline-flex items-center gap-1"
            style={{ ...body, textDecoration: 'underline', textUnderlineOffset: 3 }}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) return;
              event.preventDefault();
              onOpenMilestone(fix.id);
            }}
          >
            {fix.name}
            <Icon name="ExportSquare" />
          </a>
          <span style={mono}>{fix.line}</span>
        </div>
      ) : null}
      <p style={mono}>{copy.note}</p>
    </section>
  );
}
