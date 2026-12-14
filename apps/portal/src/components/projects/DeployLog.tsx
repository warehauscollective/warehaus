'use client';

import { useState, type CSSProperties, type ReactNode } from 'react';
import { useMutation, usePaginatedQuery, type PaginatedQueryReference } from 'convex/react';
import { useSearchParams } from 'next/navigation';
import { api } from '@convex/_generated/api';
import type { Id } from '@convex/_generated/dataModel';
import {
  DEPLOY_LOG_PAGE_SIZE,
  deployFixture,
  deployFixtureState,
  deployLogFixture,
  deployLogFixtureState,
  deployLogRowCopy,
  deployFailedStepName,
  deployStepName,
  deployStepPlan,
  deployStepStatus,
  DEPLOY_RETRY_MAC,
  macReleaseFailed,
  runTargets,
  type DeployLogRow,
  type DeployStep,
  type DeployLogTone,
  type DeploySummary,
} from '@convex/_lib/deploy';
import { PortalPanelBoundary } from '@/components/layout/PortalPanelBoundary';
import { PortalModal } from '@/components/ui/PortalModal';
import { OutlineButton } from '@/components/ui/primitives';
import { useSafeQuery } from '@/hooks/useSafeQuery';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import { MILESTONE_PARAM } from '@/lib/nav/portalLink';

type DeployLogProps = {
  projectId: string;
  staff: boolean;
  fixtures: boolean;
  live: boolean;
  hostSlug?: string;
  /** Opens a released milestone's tile on the project page. */
  onOpenMilestone?: (milestoneId: string) => void;
};

/**
 * True when the staff-only Deploys tab belongs on this project page: staff,
 * and the project has Deploy to main set up. Shares `deploys.summary` with
 * DeployToMain, so it adds no extra read. Fixtures read `?deploy=` (none hides it).
 */
export function useDeploysTab({
  projectId,
  staff,
  fixtures,
  live,
  hostSlug,
  page,
}: {
  projectId: string;
  staff: boolean;
  fixtures: boolean;
  live: boolean;
  hostSlug?: string;
  page: boolean;
}): boolean {
  const params = useSearchParams();
  const querying = staff && page && live && !fixtures;
  const summary = useSafeQuery<DeploySummary | null>(
    api.deploys.summary,
    querying ? { projectId: projectId as Id<'projects'>, hostSlug } : 'skip',
  );
  if (!staff || !page) return false;
  if (fixtures) return deployFixtureState(params.get('deploy')) !== 'none';
  return summary.data != null;
}

export type DeployStepState = 'done' | 'active' | 'failed' | 'waiting';
/** `mac` is the Mac app release as one line: build, sign, notarize and publish. */
export type DeployStepLine = { key: DeployStep | 'mac'; label: string; state: DeployStepState; note: string };

/** "20:14 UTC". */
export function deployClock(at: number): string {
  const date = new Date(at);
  return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')} UTC`;
}

const DONE_NOTE: Record<DeployStep, string> = {
  dispatch: 'Started',
  convex: 'Deployed',
  vercel: 'Built',
  mac_build: 'Built',
  mac_sign: 'Signed',
  mac_notarize: 'Notarized',
  mac_publish: 'Published',
};

/**
 * The steps of one run (dispatch, then Convex and Vercel for Web, then one
 * Mac app line for the Mac app release) and where each stands. The Mac app
 * line covers build, sign, notarize and publish: it reads the verb of the step
 * in hand, "Failed at <Step>" on a failed release, and "Released <version>"
 * once published. Only the start and the finish are stored, so the finish time
 * goes on the last step that completed.
 */
export function deploySteps(row: DeployLogRow): DeployStepLine[] {
  const order: DeployStep[] = ['dispatch', ...deployStepPlan(row.targets)];
  const finished = row.finishedAt != null ? deployClock(row.finishedAt) : null;
  let current: number;
  if (row.status === 'done') current = order.length;
  else if (row.status === 'starting') current = 0;
  else if (row.step) {
    const at = order.indexOf(row.step);
    current = at >= 0 ? at : order.length;
  }
  else current = row.convexDone ? 2 : row.status === 'failed' ? 0 : 1;
  const last = order.length - 1;
  const lines = order.map((key, index) => {
    let state: DeployStepState;
    if (index < current) state = 'done';
    else if (index === current) state = row.status === 'failed' ? 'failed' : 'active';
    else state = 'waiting';
    let note: string;
    if (state === 'failed') note = finished ? `Failed ${finished}` : 'Failed';
    else if (state === 'active') note = key === 'dispatch' ? 'Starting…' : deployStepStatus(key, 'running');
    else if (state === 'waiting') note = row.status === 'failed' ? 'Did not run' : 'Waiting';
    else if (key === 'dispatch') note = `Started ${deployClock(row.startedAt)}`;
    else if (index === last && finished) note = `${DONE_NOTE[key]} ${finished}`;
    else note = DONE_NOTE[key];
    const label = state === 'failed' ? deployFailedStepName(key, row.failureReason) : deployStepName(key);
    return { key, label, state, note } as DeployStepLine;
  });
  const macLines = lines.filter((line) => line.key.startsWith('mac_'));
  if (macLines.length === 0) return lines;
  const failedAt = macLines.find((line) => line.state === 'failed');
  const activeAt = macLines.find((line) => line.state === 'active');
  let mac: DeployStepLine;
  if (failedAt) {
    mac = { key: 'mac', label: 'Mac app', state: 'failed', note: `Failed at ${failedAt.label}` };
  } else if (activeAt) {
    mac = { key: 'mac', label: 'Mac app', state: 'active', note: activeAt.note };
  } else if (macLines.every((line) => line.state === 'done')) {
    const released = row.macVersion ? `Released ${row.macVersion}` : 'Released';
    mac = { key: 'mac', label: 'Mac app', state: 'done', note: finished ? `${released} ${finished}` : released };
  } else {
    mac = { key: 'mac', label: 'Mac app', state: 'waiting', note: macLines[0]!.note };
  }
  return [...lines.filter((line) => !line.key.startsWith('mac_')), mac];
}

/** "Workflow portal-deploy #152" from a GitHub Actions run URL. */
export function workflowLabel(url: string): string {
  const match = /\/actions\/runs\/(\d+)/.exec(url);
  return match ? `Workflow portal-deploy #${match[1]}` : 'Workflow';
}

const mono: CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 12, lineHeight: '18px', color: 'var(--muted)' };
const label: CSSProperties = { ...mono, fontSize: 10, lineHeight: '15px', letterSpacing: '0.04em', textTransform: 'uppercase' };
const body: CSSProperties = { fontSize: 14, lineHeight: '21px', color: 'var(--fg)' };
const panel: CSSProperties = {
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--panel-radius, 12px)',
};
const link: CSSProperties = { color: 'inherit', textDecoration: 'underline', textUnderlineOffset: 3 };

function toneColor(tone: DeployLogTone | DeployStepState): string {
  if (tone === 'success' || tone === 'done') return 'var(--success)';
  if (tone === 'danger' || tone === 'failed') return 'var(--danger)';
  if (tone === 'info' || tone === 'active') return 'var(--info)';
  return 'var(--faint)';
}

function Dot({ tone }: { tone: DeployLogTone | DeployStepState }) {
  return <span aria-hidden="true" style={{ width: 8, height: 8, flex: '0 0 auto', borderRadius: 999, background: toneColor(tone) }} />;
}

function ExternalIcon() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" style={{ flex: '0 0 auto' }}>
      <path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M12 9.5V13a.5.5 0 0 1-.5.5h-8A.5.5 0 0 1 3 13V5a.5.5 0 0 1 .5-.5H7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Chevron({ dir }: { dir: 'up' | 'down' | 'right' }) {
  const d = dir === 'up' ? 'M4 10l4-4 4 4' : dir === 'down' ? 'M4 6l4 4 4-4' : 'M6 4l4 4-4 4';
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" style={{ flex: '0 0 auto', color: 'var(--muted)' }}>
      <path d={d} stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function WorkflowLink({ url, children }: { url: string; children: ReactNode }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2" style={{ ...body, ...link }}>
      {children}
      <ExternalIcon />
    </a>
  );
}

function MilestoneLink({ id, name, onOpen }: { id: string; name: string; onOpen?: (id: string) => void }) {
  return (
    <a
      href={`?${MILESTONE_PARAM}=${encodeURIComponent(id)}`}
      data-testid="deploy-log-milestone"
      className="inline-flex items-center gap-2"
      style={{ ...body, ...link }}
      onClick={(event) => {
        if (!onOpen || event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        onOpen(id);
      }}
    >
      {name}
      <Chevron dir="right" />
    </a>
  );
}

function looseLine(count: number): string {
  return count === 1 ? '1 commit with no milestone' : `${count} commits with no milestone`;
}

/** Released milestones, steps and run facts. The 1440 expanded row and the 390 sheet share it. */
function DeployDetail({
  row,
  narrow,
  onOpenMilestone,
  onRetryMac,
}: {
  row: DeployLogRow;
  narrow: boolean;
  onOpenMilestone?: (id: string) => void;
  /** Retry Mac release, for Peter on the latest run when its Mac app release failed. */
  onRetryMac?: () => void;
}) {
  const steps = deploySteps(row);
  const copy = deployLogRowCopy(row, 0);
  const facts: Array<[string, ReactNode]> = [
    ['Attempt', String(row.attempt)],
    ['Commit', row.sha],
    ['Started by', row.startedBy ?? 'Unknown'],
  ];
  return (
    <div
      data-testid="deploy-log-detail"
      className={narrow ? 'flex flex-col gap-6' : 'grid grid-cols-3 gap-6'}
      style={narrow ? undefined : { background: 'var(--surface-2)', borderRadius: 10, padding: 16 }}
    >
      <div className="flex flex-col gap-2">
        <span style={label}>Released</span>
        {row.milestones.length === 0 ? <span style={mono}>No milestones</span> : null}
        {row.milestones.map((milestone) => (
          <MilestoneLink key={milestone.id} id={milestone.id} name={milestone.name} onOpen={onOpenMilestone} />
        ))}
        {row.looseCount > 0 ? <span style={mono}>{looseLine(row.looseCount)}</span> : null}
      </div>
      <div className="flex flex-col gap-2">
        <span style={label}>Steps</span>
        {steps.map((step) => (
          <div key={step.key} data-testid={`deploy-log-step-${step.key}`} data-step-state={step.state} className="flex items-center gap-2">
            <Dot tone={step.state} />
            <span style={{ ...body, width: 104, flex: '0 0 auto' }}>{step.label}</span>
            <span style={mono}>{step.note}</span>
          </div>
        ))}
        {copy.failure ? (
          <p data-testid="deploy-log-failure" style={{ ...body, margin: 0, color: 'var(--danger-text)' }}>
            {copy.failure}
          </p>
        ) : null}
        {row.status === 'failed' && row.failureReason ? (
          <p data-testid="deploy-log-mac-reason" data-reason-step={row.step ?? 'dispatch'} style={{ ...mono, margin: 0, color: 'var(--danger)' }}>
            {row.failureReason}
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-2">
        <span style={label}>Run</span>
        {facts.map(([key, value]) => (
          <div key={key} className="flex items-center gap-3">
            <span style={{ ...mono, width: 92 }}>{key}</span>
            <span style={body}>{value}</span>
          </div>
        ))}
        {row.workflowUrl ? <WorkflowLink url={row.workflowUrl}>{workflowLabel(row.workflowUrl)}</WorkflowLink> : null}
        {onRetryMac ? (
          <span className="mt-1">
            <OutlineButton testId="deploy-log-retry-mac" nowrap height={42} paddingInline={16} onClick={onRetryMac}>
              {DEPLOY_RETRY_MAC}
            </OutlineButton>
          </span>
        ) : null}
      </div>
    </div>
  );
}

function RowHeadline({ row, summary, release }: { row: DeployLogRow; summary: string; release: string | null }) {
  return (
    <span style={{ ...body, fontWeight: 500 }}>
      {row.sha} · {summary}
      {release ? ` · ${release}` : ''}
    </span>
  );
}

function startedLine(row: DeployLogRow, duration: string, withAttempt: boolean): string {
  const by = row.startedBy ? `${row.startedBy}` : 'Unknown';
  const took = row.finishedAt != null ? `took ${duration}` : duration;
  return `${withAttempt ? 'By' : 'Started by'} ${by} · ${took}${withAttempt ? ` · attempt ${row.attempt}` : ''}`;
}

function WideRow({
  row,
  first,
  open,
  onToggle,
  onOpenMilestone,
  onRetryMac,
  now,
}: {
  row: DeployLogRow;
  first: boolean;
  open: boolean;
  onToggle: () => void;
  onOpenMilestone?: (id: string) => void;
  onRetryMac?: () => void;
  now: number;
}) {
  const copy = deployLogRowCopy(row, now);
  const detailId = `deploy-log-detail-${row.id}`;
  return (
    <li data-testid="deploy-log-row" data-deploy-status={row.status} style={{ borderTop: first ? 'none' : '1px solid var(--border)', padding: '20px 0' }}>
      <div className="grid items-start gap-4" style={{ gridTemplateColumns: '156px 128px minmax(0, 1fr) auto' }}>
        <div className="flex flex-col">
          <span style={mono}>{copy.started}</span>
          <span style={mono}>Attempt {row.attempt}</span>
        </div>
        <span className="flex items-center gap-2" style={body} data-testid="deploy-log-status">
          <Dot tone={copy.tone} />
          {copy.status}
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <RowHeadline row={row} summary={copy.summary} release={copy.release?.wide ?? null} />
          <span style={mono}>{startedLine(row, copy.duration, false)}</span>
          {copy.failure ? <span style={{ ...body, color: 'var(--danger-text)' }}>{copy.failure}</span> : null}
        </div>
        <div className="flex items-center gap-4">
          {row.workflowUrl ? <WorkflowLink url={row.workflowUrl}>View workflow</WorkflowLink> : null}
          <button
            type="button"
            aria-expanded={open}
            aria-controls={detailId}
            aria-label={open ? `Hide deploy ${row.sha}` : `Show deploy ${row.sha}`}
            data-testid="deploy-log-toggle"
            onClick={onToggle}
            className="inline-flex items-center justify-center"
            style={{ width: 24, height: 24, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
          >
            <Chevron dir={open ? 'up' : 'down'} />
          </button>
        </div>
      </div>
      {open ? (
        <div id={detailId} style={{ marginTop: 20 }}>
          <DeployDetail row={row} narrow={false} onOpenMilestone={onOpenMilestone} onRetryMac={onRetryMac} />
        </div>
      ) : null}
    </li>
  );
}

function NarrowRow({ row, first, onOpen, now }: { row: DeployLogRow; first: boolean; onOpen: () => void; now: number }) {
  const copy = deployLogRowCopy(row, now);
  return (
    <li data-testid="deploy-log-row" data-deploy-status={row.status} className="flex flex-col gap-1" style={{ borderTop: first ? 'none' : '1px solid var(--border)', padding: '16px 0' }}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2" style={body} data-testid="deploy-log-status">
          <Dot tone={copy.tone} />
          {copy.status}
        </span>
        <span style={mono}>{copy.started}</span>
      </div>
      <RowHeadline row={row} summary={copy.summary} release={copy.release?.narrow ?? null} />
      <span style={mono}>{startedLine(row, copy.duration, true)}</span>
      {copy.failure ? <span style={{ ...body, color: 'var(--danger-text)' }}>{copy.failure}</span> : null}
      <div className="mt-1 flex items-center justify-between gap-2">
        {row.workflowUrl ? <WorkflowLink url={row.workflowUrl}>View workflow</WorkflowLink> : <span />}
        <button
          type="button"
          data-testid="deploy-log-toggle"
          onClick={onOpen}
          className="inline-flex items-center gap-1"
          style={{ ...body, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
        >
          Details
          <Chevron dir="right" />
        </button>
      </div>
    </li>
  );
}

function DetailSheet({
  row,
  onClose,
  onOpenMilestone,
  onRetryMac,
  now,
}: {
  row: DeployLogRow;
  onClose: () => void;
  onOpenMilestone?: (id: string) => void;
  onRetryMac?: () => void;
  now: number;
}) {
  const copy = deployLogRowCopy(row, now);
  const took = row.finishedAt != null ? `took ${copy.duration}` : copy.duration;
  return (
    <PortalModal
      testId="deploy-log-sheet"
      scrimTestId="deploy-log-scrim"
      label={`Deploy ${row.sha}`}
      header="default"
      width={390}
      narrow
      sheet="bottom"
      sheetClearance="67px"
      showFooter={false}
      onClose={onClose}
    >
      <div className="flex flex-col gap-6 px-4 pb-6">
        <span className="flex items-center gap-2" style={mono}>
          <Dot tone={copy.tone} />
          {copy.status} · {copy.started} · {took}
        </span>
        <DeployDetail
          row={row}
          narrow
          onRetryMac={onRetryMac}
          onOpenMilestone={
            onOpenMilestone
              ? (id) => {
                  onClose();
                  onOpenMilestone(id);
                }
              : undefined
          }
        />
        {row.workflowUrl ? (
          <a
            href={row.workflowUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center"
            style={{ ...body, height: 42, border: '1px solid var(--border)', borderRadius: 10, textDecoration: 'none' }}
          >
            View workflow
          </a>
        ) : null}
      </div>
    </PortalModal>
  );
}

function SummaryCell({ title, value, note }: { title: string; value: string; note: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span style={label}>{title}</span>
      <span style={{ fontSize: 18, lineHeight: '26px', color: 'var(--fg)' }}>{value}</span>
      <span style={mono}>{note}</span>
    </div>
  );
}

/** Production runs, last deploy and waiting (Figma Organism/DeployLog, summary strip). */
function SummaryStrip({ summary, latestDone, now }: { summary: DeploySummary | null | undefined; latestDone: DeployLogRow | null; now: number }) {
  const lastCopy = latestDone ? deployLogRowCopy(latestDone, now) : null;
  const waiting = summary?.waiting ?? 0;
  return (
    <section data-testid="deploy-log-summary" className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-3 lg:gap-8 lg:p-6" style={panel}>
      <SummaryCell
        title="Production runs"
        value={summary?.deployed || '—'}
        note={lastCopy ? `Done ${lastCopy.started}` : 'No deploy recorded yet'}
      />
      <SummaryCell
        title="Last deploy"
        value={lastCopy?.started ?? 'None yet'}
        note={latestDone && lastCopy ? `By ${latestDone.startedBy ?? 'Unknown'} · ${lastCopy.duration}` : 'Deploy to main starts the first run'}
      />
      <SummaryCell
        title="Waiting"
        value={waiting === 1 ? '1 milestone' : `${waiting} milestones`}
        note={summary?.ahead ? 'main is ahead of production' : 'main matches production'}
      />
    </section>
  );
}

function Placeholder({ testId, children, role }: { testId: string; children: ReactNode; role?: string }) {
  return (
    <div data-testid={testId} role={role} className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center" style={panel}>
      {children}
    </div>
  );
}

function LoadingRows() {
  return (
    <Placeholder testId="deploy-log-loading" role="status">
      <span style={mono}>Loading deploys…</span>
    </Placeholder>
  );
}

function EmptyRows() {
  return (
    <Placeholder testId="deploy-log-empty">
      <span style={body}>No deploys yet</span>
      <span style={mono}>Runs show here once Peter presses Deploy to main.</span>
    </Placeholder>
  );
}

export type DeployLogListState = 'loading' | 'ready' | 'more' | 'loading-more';

/** The list, the summary strip and the 390 sheet. Pure view: fixtures and live data both land here. */
export function DeployLogView({
  rows,
  summary,
  state,
  narrow,
  now,
  onLoadMore,
  onOpenMilestone,
  onRetryMac,
}: {
  rows: DeployLogRow[];
  summary: DeploySummary | null | undefined;
  state: DeployLogListState;
  narrow: boolean;
  now: number;
  onLoadMore: () => void;
  onOpenMilestone?: (id: string) => void;
  /** Retry Mac release for a run. Shown only to Peter, on the latest run when its Mac app release failed. */
  onRetryMac?: (runId: string) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(rows[0]?.id ?? null);
  const latest = rows[0];
  const retryFor = (row: DeployLogRow) =>
    onRetryMac && summary?.isPeter && latest && row.id === latest.id && macReleaseFailed(row) && runTargets(row.targets).includes('mac')
      ? () => onRetryMac(row.id)
      : undefined;
  const [sheetId, setSheetId] = useState<string | null>(null);
  const latestDone = rows.find((row) => row.status === 'done') ?? null;
  const sheetRow = sheetId ? rows.find((row) => row.id === sheetId) ?? null : null;
  const count = state === 'more' || state === 'loading-more' ? `${rows.length}+` : String(rows.length);
  return (
    <div data-testid="deploy-log" data-deploy-log-state={state === 'loading' ? 'loading' : rows.length === 0 ? 'empty' : 'list'} className="flex flex-col gap-6">
      <SummaryStrip summary={summary} latestDone={latestDone} now={now} />
      <div className="flex flex-col gap-3">
        <span style={label}>Deploys{state === 'loading' ? '' : ` · ${count}`}</span>
        {state === 'loading' ? (
          <LoadingRows />
        ) : rows.length === 0 ? (
          <EmptyRows />
        ) : (
          <div className="px-4 lg:px-6" style={panel}>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {rows.map((row, index) =>
                narrow ? (
                  <NarrowRow key={row.id} row={row} first={index === 0} now={now} onOpen={() => setSheetId(row.id)} />
                ) : (
                  <WideRow
                    key={row.id}
                    row={row}
                    first={index === 0}
                    now={now}
                    open={openId === row.id}
                    onToggle={() => setOpenId((current) => (current === row.id ? null : row.id))}
                    onOpenMilestone={onOpenMilestone}
                    onRetryMac={retryFor(row)}
                  />
                ),
              )}
            </ul>
            {state === 'more' || state === 'loading-more' ? (
              <div className="flex items-center justify-center gap-4 py-4" style={{ borderTop: '1px solid var(--border)' }}>
                <span style={mono}>Showing {rows.length}</span>
                <OutlineButton testId="deploy-log-more" nowrap height={42} paddingInline={16} disabled={state === 'loading-more'} onClick={onLoadMore}>
                  {state === 'loading-more' ? 'Loading…' : 'Show more'}
                </OutlineButton>
              </div>
            ) : null}
          </div>
        )}
      </div>
      {narrow && sheetRow ? (
        <DetailSheet row={sheetRow} now={now} onClose={() => setSheetId(null)} onOpenMilestone={onOpenMilestone} onRetryMac={retryFor(sheetRow)} />
      ) : null}
    </div>
  );
}

// `deploys.history` returns null for a project with no deploy target. The tab
// only shows when `deploys.summary` found a target, so a page always comes back.
const historyQuery = api.deploys.history as unknown as PaginatedQueryReference;

function LiveDeployLog({ projectId, hostSlug, narrow, onOpenMilestone }: { projectId: string; hostSlug?: string; narrow: boolean; onOpenMilestone?: (id: string) => void }) {
  const summary = useSafeQuery<DeploySummary | null>(api.deploys.summary, { projectId: projectId as Id<'projects'>, hostSlug });
  const history = usePaginatedQuery(historyQuery, { projectId: projectId as Id<'projects'>, hostSlug }, { initialNumItems: DEPLOY_LOG_PAGE_SIZE });
  const retryMac = useMutation(api.deploys.retryMac);
  if (summary.error) throw new Error(summary.error);
  const state: DeployLogListState =
    history.status === 'LoadingFirstPage'
      ? 'loading'
      : history.status === 'CanLoadMore'
        ? 'more'
        : history.status === 'LoadingMore'
          ? 'loading-more'
          : 'ready';
  return (
    <DeployLogView
      rows={history.results as DeployLogRow[]}
      summary={summary.data}
      state={state}
      narrow={narrow}
      now={Date.now()}
      onLoadMore={() => history.loadMore(DEPLOY_LOG_PAGE_SIZE)}
      onOpenMilestone={onOpenMilestone}
      onRetryMac={(runId) => {
        // The run's state comes back through the summary and history queries.
        void retryMac({ runId: runId as Id<'deployRuns'>, hostSlug }).catch(() => undefined);
      }}
    />
  );
}

function FixtureDeployLog({ narrow, onOpenMilestone }: { narrow: boolean; onOpenMilestone?: (id: string) => void }) {
  const params = useSearchParams();
  const rows = deployLogFixture(deployLogFixtureState(params.get('deployLog')));
  const summary = deployFixture(deployFixtureState(params.get('deploy')));
  return (
    <DeployLogView
      rows={rows}
      summary={summary}
      state={params.get('deployLogMore') === '1' ? 'more' : 'ready'}
      narrow={narrow}
      now={Date.UTC(2026, 10, 30, 12)}
      onLoadMore={() => undefined}
      onOpenMilestone={onOpenMilestone}
      onRetryMac={() => undefined}
    />
  );
}

/**
 * Staff-only Deploys tab on the project page (Figma P10 · Project deploys):
 * every Deploy to main run, newest first, 20 a page, with the released
 * milestones, the steps and the workflow link. Clients get nothing and make no
 * query. Fixture previews read `?deployLog=list|empty|failed|running|mac-failed`.
 */
export function DeployLog({ projectId, staff, fixtures, live, hostSlug, onOpenMilestone }: DeployLogProps) {
  const narrow = useMaxWidth(767);
  if (!staff) return null;
  if (fixtures) return <FixtureDeployLog narrow={narrow} onOpenMilestone={onOpenMilestone} />;
  if (!live) return <LoadingRows />;
  return (
    <PortalPanelBoundary label="Deploys">
      <LiveDeployLog projectId={projectId} hostSlug={hostSlug} narrow={narrow} onOpenMilestone={onOpenMilestone} />
    </PortalPanelBoundary>
  );
}

