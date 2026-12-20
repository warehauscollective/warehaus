'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import { useSearchParams } from 'next/navigation';
import { api } from '@convex/_generated/api';
import type { Id } from '@convex/_generated/dataModel';
import {
  deployChipCopy,
  deployFixture,
  deployFixtureState,
  type DeployChipCopy,
  type DeploySummary,
  type DeployTargetKey,
} from '@convex/_lib/deploy';
import { useSafeQuery } from '@/hooks/useSafeQuery';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import { DeployModal } from './DeployModal';
import { MilestoneListButton } from './milestoneChrome';

type Outcome = { ok: true } | { ok: false; error: string };

/**
 * The counter pill (Figma Organism/DeployToMain, Counter). Failed carries a
 * danger dot. With `onOpen` it is a button that opens the Deploy modal, which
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
      {copy.state === 'failed' || copy.state === 'partly' ? (
        <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 999, background: 'var(--danger)' }} />
      ) : null}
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
 * failed-mac-web-done, resolve-queued, resolving, diagnosed,
 * diagnosed-transient, fix-pr, resolve-failed, read-only, and idle, loose, none for the counter) and
 * `?deployModal=open`, and make no query.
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
  const [resolving, setResolving] = useState(false);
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

  const checkedFor = useRef<string | null>(null);
  const hasTarget = query.data != null;
  useEffect(() => {
    if (!querying || !hasTarget || checkedFor.current === projectId) return;
    checkedFor.current = projectId;
    // A failed compare leaves the stored list as it was; the counter still shows.
    void check({ projectId: projectId as Id<'projects'>, hostSlug }).catch(() => undefined);
  }, [querying, hasTarget, projectId, hostSlug, check]);

  const fixtureModal = fixtures ? params.get('deployModal') : null;
  useEffect(() => {
    if (!fixtureModal || fixtureOpened) return;
    setOpen(true);
    setFixtureOpened(true);
  }, [fixtureModal, fixtureOpened]);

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
  const retryRun = () => {
    if (!view.isPeter || view.run?.status !== 'failed') return;
    const runId = view.run.id as Id<'deployRuns'>;
    void run(() => retry({ runId, hostSlug }) as Promise<Outcome>);
  };
  const retryMacRun = () => {
    if (!view.isPeter || view.run?.status !== 'failed') return;
    const runId = view.run.id as Id<'deployRuns'>;
    void run(() => retryMac({ runId, hostSlug }) as Promise<Outcome>);
  };
  const resolveRun = () => {
    if (busy || !view.isPeter || view.run?.status !== 'failed') return;
    const runId = view.run.id as Id<'deployRuns'>;
    setResolving(true);
    void run(() => resolve({ runId, hostSlug }) as Promise<Outcome>).finally(() => setResolving(false));
  };
  // Idle opens only once `main` is compared: then it is a Mac app only release
  // from the deployed commit. Before that only the counter shows.
  const openable = chip.state !== 'idle' || view.sha != null;
  return (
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
      {open && openable ? (
        <DeployModal
          key={`${view.run?.id ?? 'confirm'}-${view.sha ?? ''}`}
          view={view}
          narrow={narrow}
          busy={busy}
          resolving={resolving}
          error={error}
          onClose={close}
          onStart={startRun}
          onRetry={retryRun}
          onRetryMac={retryMacRun}
          onResolve={resolveRun}
          onOpenMilestone={(id) => {
            close();
            onOpenMilestone(id);
          }}
        />
      ) : null}
    </div>
  );
}
