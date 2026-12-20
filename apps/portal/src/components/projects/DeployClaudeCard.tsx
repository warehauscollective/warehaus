'use client';

import type { CSSProperties, ReactNode } from 'react';
import type { DeployClaudeActionKind, DeployClaudeCopy, DeployClaudeTone } from '@convex/_lib/deployClaude';
import { Icon } from '@/components/ui/Icon';
import { OutlineButton, PrimaryButton } from '@/components/ui/primitives';
import { MILESTONE_PARAM } from '@/lib/nav/portalLink';
import { BuildingIndicator } from './BuildingIndicator';
import { feedTime } from './MilestoneRunFeed';

const mono: CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 12, lineHeight: '18px', color: 'var(--muted)', margin: 0 };
const body: CSSProperties = { fontSize: 14, lineHeight: '21px', color: 'var(--fg)', margin: 0 };

export const DOT: Record<Exclude<DeployClaudeTone, 'live' | 'queued'>, string> = {
  muted: 'var(--muted)',
  fg: 'var(--fg)',
  danger: 'var(--danger)',
  accent: 'var(--accent)',
  warning: 'var(--warning)',
};

/** A 6px dot in the tone, or the Building indicator for a run that is live or queued. */
export function ToneDot({ tone }: { tone: DeployClaudeTone }) {
  if (tone === 'live' || tone === 'queued') return <BuildingIndicator state={tone} />;
  return <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: 999, flex: '0 0 auto', background: DOT[tone] }} />;
}

function CategoryPill({ label, tone }: NonNullable<DeployClaudeCopy['category']>) {
  return (
    <span
      data-testid="deploy-claude-category"
      className="inline-flex items-center"
      style={{ ...mono, color: 'var(--fg)', gap: 6, border: '1px solid var(--border)', borderRadius: 999, padding: '3px 10px 3px 8px', whiteSpace: 'nowrap' }}
    >
      <ToneDot tone={tone} />
      {label}
    </span>
  );
}

/**
 * The card under a failed deploy. On a failed web deploy it is TROUBLESHOOT &
 * FIX: the first press (Troubleshoot & fix), the diagnosis as a run with Stop
 * run, the plan with Approve fix, Retry on a transient outage, the steps for
 * Peter and the open Deploy fix. A failed Mac app release keeps the CLAUDE
 * card (Resolve with Claude). In the panel on the project page it has no
 * header and opens with `intro`; in the modal the footer carries Approve fix
 * and Retry, so `hide` leaves them out of the card.
 */
export function DeployClaudeCard({
  copy,
  narrow,
  busy,
  pending,
  hide = [],
  header = true,
  intro,
  testId = 'deploy-claude',
  onAction,
  onOpenMilestone,
}: {
  copy: DeployClaudeCopy;
  narrow: boolean;
  busy: boolean;
  /** The card action in flight, so its button shows the spinner. */
  pending: DeployClaudeActionKind | null;
  hide?: readonly DeployClaudeActionKind[];
  header?: boolean;
  intro?: ReactNode;
  testId?: string;
  onAction: (kind: DeployClaudeActionKind) => void;
  onOpenMilestone: (id: string) => void;
}) {
  const { fix } = copy;
  const action = copy.action && !hide.includes(copy.action.kind) ? copy.action : null;
  const actionTestId = action
    ? `deploy-${action.kind === 'resolve' ? 'resolve' : action.kind === 'approve' ? 'approve-fix' : action.kind === 'stop' ? 'stop-run' : 'troubleshoot-retry'}`
    : undefined;
  return (
    <section
      aria-label={copy.heading === 'CLAUDE' ? 'Claude' : 'Troubleshoot & fix'}
      data-testid={testId}
      data-claude-state={copy.state}
      className="flex flex-col gap-3"
      style={{ border: '1px solid var(--border)', borderRadius: 14, padding: '14px 16px 16px', overflowWrap: 'anywhere' }}
    >
      {intro}
      {header ? (
        <div className="flex items-center justify-between gap-2">
          <span style={mono}>{copy.heading}</span>
          {copy.category ? <CategoryPill {...copy.category} /> : null}
        </div>
      ) : null}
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
      {copy.plan ? (
        <div data-testid="deploy-claude-plan" className="flex flex-col gap-1">
          <span style={mono}>PLAN</span>
          <p style={{ ...body, whiteSpace: 'pre-line' }}>{copy.plan}</p>
        </div>
      ) : null}
      {copy.files.length > 0 ? (
        <div data-testid="deploy-claude-files" className="flex flex-col gap-1">
          <span style={mono}>FILES IT EXPECTS TO CHANGE</span>
          <ul className="flex flex-col" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 4 }}>
            {copy.files.map((file) => (
              <li key={file} style={{ ...mono, color: 'var(--fg)' }}>
                {file}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {copy.next ? (
        <div data-testid="deploy-claude-next" className="flex flex-col gap-1">
          <span style={mono}>{copy.next.label}</span>
          <p style={{ ...body, whiteSpace: 'pre-line' }}>{copy.next.text}</p>
        </div>
      ) : null}
      {fix ? (
        <div data-testid="deploy-claude-fix" className="flex flex-col items-start gap-1">
          {copy.heading === 'CLAUDE' ? <span style={mono}>FIX MILESTONE</span> : null}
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
      {action ? (
        <div className="flex">
          {action.kind === 'stop' || copy.heading === 'CLAUDE' ? (
            <OutlineButton
              testId={actionTestId}
              nowrap
              height={42}
              paddingInline={16}
              className={narrow ? 'w-full' : undefined}
              disabled={busy}
              loading={pending === action.kind}
              onClick={() => onAction(action.kind)}
            >
              {action.label}
            </OutlineButton>
          ) : (
            <PrimaryButton
              testId={actionTestId}
              height={42}
              paddingInline={16}
              className={narrow ? 'w-full' : 'shrink-0'}
              disabled={busy}
              loading={pending === action.kind}
              onClick={() => onAction(action.kind)}
            >
              {action.label}
            </PrimaryButton>
          )}
        </div>
      ) : null}
      <p style={mono}>{copy.note}</p>
    </section>
  );
}
