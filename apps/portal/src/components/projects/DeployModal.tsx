'use client';

import { useState, type CSSProperties, type ReactNode } from 'react';
import {
  deployDialogCopy,
  type DeployDialogCopy,
  type DeployMacBox,
  type DeployStepRow,
  type DeploySummary,
  type DeployTargetKey,
} from '@convex/_lib/deploy';
import { Icon } from '@/components/ui/Icon';
import { PortalModal } from '@/components/ui/PortalModal';
import type { DeployClaudeActionKind } from '@convex/_lib/deployClaude';
import { DeployClaudeCard } from './DeployClaudeCard';
import { ButtonSpinner, OutlineButton, PortalCheckbox, PrimaryButton } from '@/components/ui/primitives';

/*
 * The detailed Deploy modal (Figma Organism/ConfirmFrame, Kind=deploy-main;
 * spec docs/design/deploy-modal.md). Deploy to main on the project page opens
 * it. It covers only the deploy about to run or running: history stays in the
 * Deploys tab. Staff other than Peter see it read-only; clients never get it.
 */

const mono: CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 12, lineHeight: '18px', color: 'var(--muted)' };
const body: CSSProperties = { fontSize: 14, lineHeight: '21px', color: 'var(--fg)', margin: 0 };
const card: CSSProperties = { border: '1px solid var(--border)', borderRadius: 14, padding: '4px 16px' };
const linkStyle: CSSProperties = { color: 'inherit', textDecoration: 'underline', textUnderlineOffset: 3, display: 'inline-flex', alignItems: 'center', gap: 4 };

function Row({ label, labelWidth, first, children, testId }: { label: string; labelWidth: number; first: boolean; children: ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} className="flex gap-3" style={{ padding: '12px 0', borderTop: first ? 'none' : '1px solid var(--border)' }}>
      <span style={{ ...mono, width: labelWidth, flex: '0 0 auto' }}>{label}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-2" style={{ overflowWrap: 'anywhere' }}>
        {children}
      </div>
    </div>
  );
}

/**
 * "Also release the Mac app" under MAC APP RELEASE. Never greyed for Peter:
 * he can tick it with no changes to force a release. Other staff see it at 70%
 * and cannot tick it.
 */
function MacBox({ box, readOnly, onToggle }: { box: DeployMacBox; readOnly: boolean; onToggle: (on: boolean) => void }) {
  return (
    <label
      data-testid="deploy-mac-box"
      data-ticked={box.ticked ? 'true' : 'false'}
      data-disabled={box.disabled ? 'true' : 'false'}
      className="flex items-start gap-3"
      style={{
        border: `1px solid ${box.ticked && !box.disabled ? 'var(--fg)' : 'var(--border)'}`,
        borderRadius: 12,
        padding: '12px 14px',
        opacity: readOnly ? 0.7 : 1,
        cursor: box.disabled ? 'default' : 'pointer',
        minWidth: 0,
      }}
    >
      <PortalCheckbox checked={box.ticked} disabled={box.disabled} onChange={onToggle} />
      <span className="flex min-w-0 flex-col">
        <span style={{ ...body, fontWeight: 500 }}>{box.label}</span>
        <span style={mono}>{box.caption}</span>
      </span>
    </label>
  );
}

function StepIcon({ state }: { state: DeployStepRow['state'] }) {
  const box: CSSProperties = { width: 16, height: 16, flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' };
  if (state === 'done') return <span style={box}><Icon name="TickCircle" color="fg" /></span>;
  if (state === 'failed') return <span style={box}><Icon name="CloseCircle" color="danger" /></span>;
  if (state === 'running') return <span style={{ ...box, color: 'var(--fg)' }}><ButtonSpinner /></span>;
  return <span style={box} />;
}

function Note({ note }: { note: NonNullable<DeployDialogCopy['note']> }) {
  return (
    <p data-testid="deploy-note" className="flex items-start gap-2" style={{ ...mono, margin: 0 }}>
      <span style={{ flex: '0 0 auto', marginTop: 1 }}>
        <Icon name={note.icon} color="muted" />
      </span>
      <span>{note.text}</span>
    </p>
  );
}

/** The modal body without the dialog chrome, so it renders in tests. */
export function DeployModalContent({
  copy,
  narrow,
  busy,
  pending = null,
  error,
  onClose,
  onPrimary,
  onToggle,
  onAction,
  onOpenMilestone,
}: {
  copy: DeployDialogCopy;
  narrow: boolean;
  busy: boolean;
  /** The card action in flight. Troubleshoot & fix and Stop run spin in the card; the rest spin in the footer. */
  pending?: DeployClaudeActionKind | null;
  error: string | null;
  onClose: () => void;
  onPrimary: () => void;
  onToggle: (on: boolean) => void;
  onAction: (kind: DeployClaudeActionKind) => void;
  onOpenMilestone: (id: string) => void;
}) {
  const inCard = pending === 'resolve' || pending === 'stop';
  const confirm = copy.confirm;
  const run = copy.run;
  const labelWidth = run ? (narrow ? 104 : 120) : narrow ? 92 : 120;
  return (
    <div data-deploy-dialog={copy.state} data-read-only={copy.readOnly ? 'true' : 'false'}>
      <div className="flex flex-col px-6" style={{ padding: '8px 24px 16px', gap: 14 }}>
        <p data-testid="deploy-lead" style={body}>
          {copy.lead}
        </p>
        {copy.notice ? (
          <p
            data-testid="deploy-read-only"
            className="flex items-center gap-2"
            style={{ ...body, fontWeight: 500, background: 'var(--surface-2)', borderRadius: 10, padding: '10px 12px' }}
          >
            <Icon name="Lock" color="fg" />
            {copy.notice}
          </p>
        ) : null}
        {confirm ? (
          <>
            <div className="flex flex-col gap-2">
              <span style={mono}>MAC APP RELEASE</span>
              <MacBox box={confirm.mac} readOnly={copy.readOnly} onToggle={onToggle} />
            </div>
            <div data-testid="deploy-rows" style={card}>
              <Row label="MILESTONES" labelWidth={labelWidth} first testId="deploy-milestones">
                {confirm.milestones.length === 0 ? <span style={body}>{confirm.noMilestones}</span> : null}
                {confirm.milestones.map((milestone) => (
                  <span key={milestone.name} className={narrow ? 'flex flex-col gap-1' : 'flex flex-wrap items-center gap-x-2'} style={body}>
                    <span>{milestone.name}</span>
                    {milestone.href ? (
                      <a href={milestone.href} target="_blank" rel="noreferrer" style={{ ...linkStyle, ...mono }}>
                        PR #{milestone.pr}
                        <Icon name="ExportSquare" size="xs" />
                      </a>
                    ) : null}
                  </span>
                ))}
              </Row>
              <Row label="COMMITS" labelWidth={labelWidth} first={false} testId="deploy-commits">
                {narrow ? (
                  <span style={body}>
                    {confirm.range}
                    <br />
                    {confirm.count}
                  </span>
                ) : (
                  <span style={body}>
                    {confirm.range} · {confirm.count}
                  </span>
                )}
              </Row>
              {confirm.parts ? (
              <Row label="WHAT CHANGES" labelWidth={labelWidth} first={false} testId="deploy-parts">
                {confirm.parts.map((part) => (
                  <span key={part.key} data-part={part.key} data-changes={part.changes ? 'true' : 'false'} className="flex items-center gap-2">
                    <span
                      aria-hidden
                      style={{ width: 6, height: 6, borderRadius: 999, flex: '0 0 auto', background: part.changes ? 'var(--accent)' : 'var(--faint)' }}
                    />
                    <span style={{ ...body, flex: '1 1 auto' }}>{part.label}</span>
                    <span style={mono}>{part.status}</span>
                  </span>
                ))}
              </Row>
              ) : null}
              <Row label="VERSION" labelWidth={labelWidth} first={false} testId="deploy-mac-version">
                <span style={body}>{confirm.version}</span>
              </Row>
            </div>
          </>
        ) : null}
        {run ? (
          <>
            <span data-testid="deploy-run-line" style={mono}>
              {run.line}
            </span>
            <div data-testid="deploy-steps" style={card}>
              {run.steps.map((step, index) => (
                <div
                  key={step.step}
                  data-testid={`deploy-step-${step.step}`}
                  data-step-state={step.state}
                  className="flex items-center gap-3"
                  style={{ padding: '12px 0', borderTop: index === 0 ? 'none' : '1px solid var(--border)' }}
                >
                  <span style={{ ...mono, width: labelWidth, flex: '0 0 auto' }}>{step.label}</span>
                  <StepIcon state={step.state} />
                  <span
                    style={{
                      ...body,
                      flex: '1 1 auto',
                      fontWeight: step.state === 'failed' ? 500 : 400,
                      color: step.state === 'failed' ? 'var(--danger)' : step.state === 'skipped' || step.state === 'not-started' ? 'var(--muted)' : 'var(--fg)',
                    }}
                  >
                    {step.status}
                  </span>
                </div>
              ))}
            </div>
            {run.reason ? (
              <p data-testid="deploy-mac-reason" style={{ ...mono, margin: 0, color: 'var(--danger)' }}>
                {run.reason}
              </p>
            ) : null}
            {run.link ? (
              <a data-testid="deploy-run-link" href={run.link.href} target="_blank" rel="noreferrer" style={{ ...linkStyle, ...body }}>
                {run.link.label}
                <Icon name="ExportSquare" />
              </a>
            ) : null}
          </>
        ) : null}
        {copy.note ? <Note note={copy.note} /> : null}
        {copy.claude ? (
          <DeployClaudeCard
            copy={copy.claude}
            narrow={narrow}
            busy={busy}
            pending={inCard ? pending : null}
            hide={['approve', 'retry']}
            onAction={onAction}
            onOpenMilestone={onOpenMilestone}
          />
        ) : null}
      </div>
      {error ? (
        <p role="alert" data-testid="deploy-error" className="mx-6 mb-2" style={{ color: 'var(--danger-text)', fontSize: 14, lineHeight: '21px' }}>
          {error}
        </p>
      ) : null}
      <div className="flex flex-nowrap items-center justify-end gap-2 border-t px-6 py-4" style={{ borderColor: 'var(--border)' }}>
        <OutlineButton nowrap height={42} paddingInline={16} disabled={busy} onClick={onClose} testId="deploy-cancel">
          {copy.cancel}
        </OutlineButton>
        {copy.primary ? (
          <PrimaryButton
            testId="deploy-confirm"
            className="shrink-0"
            height={42}
            paddingInline={16}
            loading={copy.primary.loading || (busy && !inCard)}
            disabled={busy || copy.primary.disabled}
            onClick={onPrimary}
          >
            {copy.primary.label}
          </PrimaryButton>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The detailed Deploy modal. It reads the summary the project page already
 * holds, keeps the ticked targets, and hands Deploy to main and Retry back to
 * DeployToMain, which calls `deploys.start`, `deploys.retry` and, for a
 * failed Mac app release, `deploys.retryMac` (Retry Mac release, Peter only).
 * On a failed web deploy the TROUBLESHOOT & FIX card asks for a diagnosis,
 * and the footer approves its plan or opens the Deploy fix while it is open.
 * A failed Mac app release keeps the CLAUDE card.
 */
export function DeployModal({
  view,
  narrow,
  busy,
  pending,
  error,
  onClose,
  onStart,
  onRetry,
  onRetryMac,
  onAction,
  onOpenMilestone,
}: {
  view: DeploySummary;
  narrow: boolean;
  busy: boolean;
  pending?: DeployClaudeActionKind | null;
  error: string | null;
  onClose: () => void;
  onStart: (targets: DeployTargetKey[]) => void;
  onRetry: () => void;
  onRetryMac: () => void;
  /**
   * The card's presses: Troubleshoot & fix (`deployResolutions.request`),
   * Approve fix (`deployResolutions.approveFix`), Stop run
   * (`deployResolutions.stop`) and Retry on a transient outage.
   */
  onAction: (kind: DeployClaudeActionKind) => void;
  onOpenMilestone: (id: string) => void;
}) {
  const [ticked, setTicked] = useState<boolean>(view.defaultTargets.includes('mac'));
  const copy = deployDialogCopy(view, narrow, ticked);
  const toggle = (on: boolean) => {
    if (copy.readOnly || busy) return;
    setTicked(on);
  };
  const primary = () => {
    if (!copy.primary || copy.primary.disabled) return;
    if (copy.footer === 'open-fix' && copy.fixMilestoneId) onOpenMilestone(copy.fixMilestoneId);
    else if (copy.footer === 'approve') onAction('approve');
    // Staff other than Peter get a footer only for a transient outage's Retry.
    else if (copy.readOnly && copy.footer !== 'retry') return;
    else if (copy.confirm) onStart(copy.confirm.targets);
    else if (copy.state === 'failed') onRetry();
    else if (copy.state === 'failed-mac') onRetryMac();
  };
  return (
    <PortalModal
      testId="deploy-dialog"
      scrimTestId="deploy-scrim"
      label={copy.title}
      header="default"
      width={640}
      narrow={narrow}
      sheet={narrow ? 'bottom' : 'center'}
      sheetClearance={narrow ? '67px' : undefined}
      focusCancel
      blueFocus
      showFooter={false}
      locked={busy}
      onClose={onClose}
    >
      <DeployModalContent
        copy={copy}
        narrow={narrow}
        busy={busy}
        pending={pending}
        error={error}
        onClose={onClose}
        onPrimary={primary}
        onToggle={toggle}
        onAction={onAction}
        onOpenMilestone={onOpenMilestone}
      />
    </PortalModal>
  );
}
