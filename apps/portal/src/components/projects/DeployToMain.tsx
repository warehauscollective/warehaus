'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import { useSearchParams } from 'next/navigation';
import { api } from '@convex/_generated/api';
import type { Id } from '@convex/_generated/dataModel';
import type { CSSProperties } from 'react';
import {
  deployChipCopy,
  deployFixture,
  deployFixtureState,
  deployPanelCopy,
  type DeployChipCopy,
  type DeployPanelCopy,
  type DeploySummary,
  type DeployTargetKey,
} from '@convex/_lib/deploy';
import type { DeployClaudeActionKind } from '@convex/_lib/deployClaude';
import { Icon } from '@/components/ui/Icon';
import { useSafeQuery } from '@/hooks/useSafeQuery';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import { clearSearchParam } from '@/lib/nav/clearSearchParam';
import { DeployClaudeCard, ToneDot } from './DeployClaudeCard';
import { DeployModal } from './DeployModal';
import { MilestoneListButton } from './milestoneChrome';

type Outcome = { ok: true } | { ok: false; error: string };

/** The query key that opens the Deploy modal on the project page, from a Deploy fix milestone's back-link. */
export const DEPLOY_MODAL_PARAM = 'deployModal';

const panelMono: CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 12, lineHeight: '18px', color: 'var(--muted)', margin: 0 };

/**
 * The Troubleshoot & fix panel under the Deploy to main row (Figma
 * Organism/DeployToMain, the panel): the cause, the run line with View GitHub
 * run, then the state. A failed web deploy and a failed Mac app release get
 * the same card. Any staff member gets the same panel.
 */
export function DeployTroubleshootPanel({
  panel,
  narrow,
  busy,
  pending,
  onAction,
  onOpenMilestone,
}: {
  panel: DeployPanelCopy;
  narrow: boolean;
  busy: boolean;
  pending: DeployClaudeActionKind | null;
  onAction: (kind: DeployClaudeActionKind) => void;
  onOpenMilestone: (id: string) => void;
}) {
  return (
    <div style={{ width: narrow ? '100%' : 560, maxWidth: '100%' }}>
      <DeployClaudeCard
        testId="deploy-panel"
        copy={panel.card}
        narrow={narrow}
        busy={busy}
        pending={pending}
        header={false}
        onAction={onAction}
        onOpenMilestone={onOpenMilestone}
        intro={
          <>
            <p data-testid="deploy-panel-cause" style={{ fontSize: 14, lineHeight: '21px', color: 'var(--fg)', margin: 0 }}>
              {panel.cause}
            </p>
            <div className="flex flex-wrap items-center" style={{ columnGap: 12, rowGap: 4 }}>
              <span data-testid="deploy-panel-run" style={panelMono}>
                {panel.runLine}
              </span>
              {panel.link ? (
                <a
                  data-testid="deploy-panel-run-link"
                  href={panel.link.href}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center"
                  style={{ gap: 4, fontSize: 14, lineHeight: '21px', color: 'var(--fg)', textDecoration: 'underline', textUnderlineOffset: 3 }}
                >
                  {panel.link.label}
                  <Icon name="ExportSquare" />
                </a>
              ) : null}
            </div>
            {panel.urgent ? (
              <p data-testid="deploy-panel-urgent" style={{ ...panelMono, color: 'var(--danger)' }}>
                {panel.urgent}
              </p>
            ) : null}
          </>
        }
      />
    </div>
  );
}

/**
 * The counter pill (Figma Organism/DeployToMain, Counter). A failed deploy
 * carries a 6px dot in its state's tone, and Diagnosing the Building
 * indicator. With `onOpen` it is a button that opens the Deploy modal, which
 * is how staff other than Peter see it, read-only.
 */
export function DeployCounter({ copy, onOpen }: { copy: DeployChipCopy; onOpen?: () => void }) {
  const Tag = onOpen ? 'button' : 'span';
  return (
    <Tag
      data-testid="deploy-counter"
      data-deploy-state={copy.state}
      role={onOpen ? undefined : 'status'}
      type={onOpen ? 'button' : undefined}
      onClick={onOpen}
      aria-label={onOpen ? `${copy.label}. Open the Deploy modal` : undefined}
      style={{
        background: 'none',
        cursor: onOpen ? 'pointer' : 'default',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        boxSizing: 'border-box',
        padding: '5px 10px',
        borderRadius: 999,
        border: '1px solid var(--border)',
        fontFamily: 'var(--font-geist), var(--font-body)',
        fontSize: 12,
        fontWeight: 500,
        lineHeight: '16px',
        color: 'var(--fg)',
        whiteSpace: 'nowrap',
      }}
    >
      {copy.tone ? <ToneDot tone={copy.tone} /> : null}
      {copy.label}
    </Tag>
  );
}

/**
 * Staff-only Deploy to main on the project header (ADR-0009): how many Shipped
 * milestones are not deployed, and for Peter the button. The button and the
 * counter open the detailed Deploy modal (DeployModal), which starts a run with
 * the ticked targets or retries a failed one. Other staff open it read-only.
 * One reactive query; on mount it asks the server to compare `main` once.
 * Fixture previews read `?deploy=` (ready, mac-off, mac-forced, mac-only,
 * mac-only-zero, running, running-mac, failed, failed-mac,
 * failed-mac-web-done, partly, resolve-queued, resolving, plan-ready,
 * diagnosed, needs-peter, diagnosed-transient, fix-pr, resolve-failed,
 * read-only, and idle, loose, none for the counter; any of them with `-staff`
 * for staff other than Peter) and `?deployModal=open`, and make no query.
 * On a failed deploy, web or Mac app release, a Troubleshoot & fix panel sits
 * under the row, with Approve fix (`deployResolutions.approveFix`) on a plan
 * and Troubleshoot & fix (`deployResolutions.request`) before a diagnosis.
 * Live, `?deployModal=open` (the Deploy fix milestone's back-link) opens the
 * modal once.
 * Renders nothing for a client or on a project with no deploy set up. With
 * nothing waiting it stays: "0 to deploy" and, for Peter, a disabled button.
 */
export function DeployToMain({
  projectId,
  staff,
  fixtures,
  live,
  hostSlug,
  onOpenMilestone,
}: {
  projectId: string;
  staff: boolean;
  fixtures: boolean;
  live: boolean;
  hostSlug?: string;
  /** Opens the fix milestone's tile on the project page. */
  onOpenMilestone: (milestoneId: string) => void;
}) {
  const params = useSearchParams();
  const narrow = useMaxWidth(767);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<DeployClaudeActionKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fixtureOpened, setFixtureOpened] = useState(false);
  const querying = staff && live && !fixtures;
  const query = useSafeQuery<DeploySummary | null>(
    api.deploys.summary,
    querying ? { projectId: projectId as Id<'projects'>, hostSlug } : 'skip',
  );
  const check = useMutation(api.deploys.check);
  const start = useMutation(api.deploys.start);
  const retry = useMutation(api.deploys.retry);
  const retryMac = useMutation(api.deploys.retryMac);
  const resolve = useMutation(api.deployResolutions.request);
  const approveFix = useMutation(api.deployResolutions.approveFix);
  const stopResolve = useMutation(api.deployResolutions.stop);

  const checkedFor = useRef<string | null>(null);
  const hasTarget = query.data != null;
  useEffect(() => {
    if (!querying || !hasTarget || checkedFor.current === projectId) return;
    checkedFor.current = projectId;
    // A failed compare leaves the stored list as it was; the counter still shows.
    void check({ projectId: projectId as Id<'projects'>, hostSlug }).catch(() => undefined);
  }, [querying, hasTarget, projectId, hostSlug, check]);

  const modalParam = staff ? params.get(DEPLOY_MODAL_PARAM) : null;
  useEffect(() => {
    if (modalParam !== 'open' || fixtureOpened) return;
    setOpen(true);
    setFixtureOpened(true);
    // Live, the back-link opens the modal once; a reload does not open it again.
    if (!fixtures) clearSearchParam(DEPLOY_MODAL_PARAM);
  }, [modalParam, fixtureOpened, fixtures]);

  if (!staff) return null;
  const view = fixtures ? deployFixture(deployFixtureState(params.get('deploy'))) : query.data;
  const chip = deployChipCopy(view);
  if (!view || !chip) return null;
  const close = () => {
    if (busy) return;
    setOpen(false);
    setError(null);
  };
  const run = async (action: () => Promise<Outcome>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = fixtures ? ({ ok: true } as Outcome) : await action();
      if (!result.ok) setError(result.error);
    } catch (failed) {
      setError(failed instanceof Error ? failed.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const startRun = (targets: DeployTargetKey[]) => {
    if (!view.isPeter || view.run || !view.sha) return;
    const sha = view.sha;
    void run(() => start({ projectId: projectId as Id<'projects'>, sha, targets, hostSlug }) as Promise<Outcome>);
  };
  const failedRunId = view.run?.status === 'failed' ? (view.run.id as Id<'deployRuns'>) : null;
  // Any staff member can retry a transient outage; every other Retry is Peter's (deployRetryRefusal on the server).
  const transient = view.resolution?.status === 'done' && view.resolution.category === 'transient';
  const retryRun = () => {
    if (!failedRunId || !(view.isPeter || transient)) return;
    const runId = failedRunId;
    void run(() => retry({ runId, hostSlug }) as Promise<Outcome>);
  };
  const retryMacRun = () => {
    if (!view.isPeter || !failedRunId) return;
    const runId = failedRunId;
    void run(() => retryMac({ runId, hostSlug }) as Promise<Outcome>);
  };
  /** The card's presses. Troubleshoot & fix, Approve fix and Stop run are open to any staff member. */
  const act = (kind: DeployClaudeActionKind) => {
    if (busy || !failedRunId) return;
    if (kind === 'retry') {
      retryRun();
      return;
    }
    const runId = failedRunId;
    const call =
      kind === 'resolve'
        ? () => resolve({ runId, hostSlug }) as Promise<Outcome>
        : kind === 'approve'
          ? () => approveFix({ runId, hostSlug }) as Promise<Outcome>
          : () => stopResolve({ runId, hostSlug }) as Promise<Outcome>;
    setPending(kind);
    void run(call).finally(() => setPending(null));
  };
  const panel = deployPanelCopy(view, narrow);
  const openMilestone = (id: string) => {
    close();
    onOpenMilestone(id);
  };
  // Idle opens only once `main` is compared: then it is a Mac app only release
  // from the deployed commit. Before that only the counter shows.
  const openable = chip.state !== 'idle' || view.sha != null;
  return (
    <div className="flex min-w-0 flex-col items-start gap-3">
    <div data-testid="deploy-to-main" data-deploy-state={chip.state} className="flex items-center gap-2">
      <DeployCounter copy={chip} onOpen={openable ? () => setOpen(true) : undefined} />
      {chip.button ? (
        <span style={{ opacity: chip.button.disabled ? 0.5 : 1 }}>
          <MilestoneListButton
            tone="outline"
            disabled={chip.button.disabled}
            onClick={() => {
              if (chip.button?.disabled) return;
              setOpen(true);
            }}
          >
            {chip.button.label}
          </MilestoneListButton>
        </span>
      ) : null}
    </div>
      {panel ? (
        <DeployTroubleshootPanel panel={panel} narrow={narrow} busy={busy} pending={pending} onAction={act} onOpenMilestone={onOpenMilestone} />
      ) : null}
      {error && !open ? (
        <p role="alert" data-testid="deploy-panel-error" style={{ color: 'var(--danger-text)', fontSize: 14, lineHeight: '21px', margin: 0 }}>
          {error}
        </p>
      ) : null}
      {open && openable ? (
        <DeployModal
          key={`${view.run?.id ?? 'confirm'}-${view.sha ?? ''}`}
          view={view}
          narrow={narrow}
          busy={busy}
          pending={pending}
          error={error}
          onClose={close}
          onStart={startRun}
          onRetry={retryRun}
          onRetryMac={retryMacRun}
          onAction={act}
          onOpenMilestone={openMilestone}
        />
      ) : null}
    </div>
  );
}
