'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useMutation } from 'convex/react';
import { useSearchParams } from 'next/navigation';
import { api } from '@convex/_generated/api';
import type { Id } from '@convex/_generated/dataModel';
import {
  RUNNER_ADD_REPO,
  RUNNER_APP_FIELD,
  RUNNER_APP_REQUIREMENTS,
  RUNNER_CONFIRM_HELPER,
  RUNNER_DOWNLOAD,
  RUNNER_DOWNLOAD_MAC_APP,
  RUNNER_HEALTH_STATES,
  RUNNER_KEEP_RUNNING,
  RUNNER_LIST_HELPER,
  RUNNER_MODAL_TITLE,
  RUNNER_PAIRED_HELPER,
  RUNNER_NO_RELEASE,
  RUNNER_SERVES,
  RUNNER_SETUP_HELPER,
  RUNNER_SETUP_TITLE,
  RUNNER_USAGE_DETAILS,
  RUNNER_USAGE_HEADING,
  RUNNER_USAGE_NONE,
  RUNNER_USAGE_UPDATE,
  agoLabel,
  agoLabelLong,
  latestRunner,
  runnerHealthCopy,
  runnerOutOfDateCopy,
  runnerRevokeHelper,
  runnerUsageBars,
  runnerVersionCopy,
  runnerVersionRowLine,
  type RunnerHealthRunner,
  type RunnerDot,
  type RunnerHealthCopy,
  type RunnerHealthState,
  type RunnerHealthView,
  type RunnerUsageBar,
  type RunnerUsageLimits,
  usageNotAvailableLine,
  usagePercentLabel,
  usageResetLabel,
} from '@convex/_lib/runnerHealth';
import { addUsage, emptyUsageTotals, usageAverages, type RunRow } from '@convex/_lib/agentRun';
import { DotMatrix } from '@/components/ui/DotMatrix';
import { Icon } from '@/components/ui/Icon';
import { PortalModal } from '@/components/ui/PortalModal';
import { OutlineButton, PrimaryButton } from '@/components/ui/primitives';
import { useSafeQuery } from '@/hooks/useSafeQuery';
import { MAC_APP_DOWNLOAD_PATH } from '@/lib/data/appDownloads';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import { useShell } from '@/lib/shell';
import {
  RUNNER_OPEN_APP,
  runnerControlButtons,
  runnerControlProgress,
  runnerControlReach,
  type RunnerControlButton,
  type RunnerControlMode,
  type RunnerControlReach,
  type RunnerProgress,
} from '@/lib/shell/runnerControl';
import { useRunnerControl } from '@/lib/shell/useRunnerControl';
import { RunUsageRow } from './RunUsageRow';
import { lastRunsLine, modelLine } from './runUsageFormat';

/** How often the relative times are recomputed. No Convex read: only the clock moves. */
export const RUNNER_CLOCK_MS = 20_000;

const FIXTURE_MILESTONE = { milestoneId: 'm-launch', milestoneName: 'Client experience launch' };
const FIXTURE_REPO = 'warehauscollective/warehaus';

/** `?runner=` on a fixture preview. Anything else reads as Ready, the state on the project frames. */
export function runnerFixtureState(value: string | null | undefined): RunnerHealthState {
  return RUNNER_HEALTH_STATES.find((state) => state === value) ?? 'ready';
}

/** Fixture data for one state. Times are offsets from `now`, so the copy matches the frames. */
export function runnerHealthFixture(state: RunnerHealthState, now: number): RunnerHealthView {
  const base = { production: true, protocolMin: 2 };
  if (state === 'no-repo') return { ...base, registeredCount: 0, repoSet: false, repo: null, runnerAllowed: false, runners: [], working: null, building: null };
  if (state === 'no-runner') return { ...base, registeredCount: 0, repoSet: true, repo: FIXTURE_REPO, runnerAllowed: false, runners: [], working: null, building: null };
  const fresh = state === 'ready' || state === 'working' || state === 'paused';
  return {
    ...base,
    registeredCount: 2,
    repoSet: true,
    repo: FIXTURE_REPO,
    runnerAllowed: true,
    runners: [
      { id: 'peter-mbp-prod', lastSeenAt: now - (fresh ? 4 * 60_000 : 2 * 60 * 60_000), registered: true, protocolVersion: 2, ...(state === 'paused' ? { paused: true } : {}) },
      { id: 'studio-mini-prod', lastSeenAt: now - 3 * 24 * 60 * 60_000, registered: true, protocolVersion: 2 },
    ],
    working: state === 'working' ? FIXTURE_MILESTONE : null,
    building: state === 'offline-building' ? FIXTURE_MILESTONE : null,
  };
}

/** `?runner=` version fixtures: Ready with the Mac app version states on the chip. */
export const RUNNER_VERSION_FIXTURES = ['version-current', 'version-updating', 'version-behind'] as const;
export type RunnerVersionFixture = (typeof RUNNER_VERSION_FIXTURES)[number];

export function runnerVersionFixtureState(value: string | null | undefined): RunnerVersionFixture | null {
  return RUNNER_VERSION_FIXTURES.find((state) => state === value) ?? null;
}

/**
 * Ready, with versions as on the frames: 1.4 up to date; 1.4 → 1.5 updating
 * (released 20 minutes ago); 1.3 on studio-mini-prod, latest 1.5 (released
 * two days ago).
 */
export function runnerVersionFixture(state: RunnerVersionFixture, now: number): RunnerHealthView {
  const view = runnerHealthFixture('ready', now);
  const [mbp, mini] = view.runners as [RunnerHealthRunner, RunnerHealthRunner];
  if (state === 'version-current') {
    return {
      ...view,
      runners: [{ ...mbp, appVersion: '1.4' }, { ...mini, appVersion: '1.4' }],
      latestRelease: { version: '1.4', publishedAt: now - 3 * 24 * 60 * 60_000 },
    };
  }
  if (state === 'version-updating') {
    return {
      ...view,
      runners: [{ ...mbp, appVersion: '1.4' }, { ...mini, appVersion: '1.5' }],
      latestRelease: { version: '1.5', publishedAt: now - 20 * 60_000 },
    };
  }
  return {
    ...view,
    runners: [{ ...mbp, appVersion: '1.5' }, { ...mini, appVersion: '1.3' }],
    latestRelease: { version: '1.5', publishedAt: now - 2 * 24 * 60 * 60_000 },
  };
}

/**
 * `?runner=` usage fixtures: the Runner chip's usage popover states on the
 * Portal - Projects frames. Ready, Mac app 1.4 up to date, protocol 9.
 */
export const RUNNER_USAGE_FIXTURES = ['usage-one', 'usage-several', 'usage-tool-missing', 'usage-none', 'usage-update', 'usage-muted'] as const;
export type RunnerUsageFixture = (typeof RUNNER_USAGE_FIXTURES)[number];

export function runnerUsageFixtureState(value: string | null | undefined): RunnerUsageFixture | null {
  return RUNNER_USAGE_FIXTURES.find((state) => state === value) ?? null;
}

const DAY_MS = 24 * 60 * 60_000;
const CURSOR_NONE = { unavailable: true as const, reason: 'no usage source' };

/** Claude weekly at `usedPercent`, resetting in `days`, with the 5-hour session the bar leaves out. */
function fixtureClaude(usedPercent: number, now: number, days: number): RunnerUsageLimits['claude'] {
  return {
    limits: [
      { window: 'five_hour', usedPercent: 41, resetsAt: now + 3 * 60 * 60_000 },
      { window: 'seven_day', usedPercent, resetsAt: now + days * DAY_MS },
    ],
  };
}

export function runnerUsageViewFixture(state: RunnerUsageFixture, now: number): RunnerHealthView {
  const view = runnerVersionFixture('version-current', now);
  const [mbp, mini] = view.runners as [RunnerHealthRunner, RunnerHealthRunner];
  const seen = (ago: number, usageLimits: RunnerUsageLimits | null, reportedAgo = ago): RunnerHealthRunner => ({
    ...mbp,
    protocolVersion: 9,
    lastSeenAt: now - ago,
    usageLimits,
    usageReportedAt: usageLimits ? now - reportedAgo : null,
  });
  const claudeOnly = { claude: fixtureClaude(62, now, 3), cursor: CURSOR_NONE };
  // Both tools on the weekly window: the higher percent shows, so no line for the other.
  const both = (claude: number, cursor: number): RunnerUsageLimits => ({
    claude: fixtureClaude(claude, now, 3),
    cursor: { limits: [{ window: 'seven_day', usedPercent: cursor, resetsAt: now + 12 * DAY_MS }] },
  });
  if (state === 'usage-one') return { ...view, runners: [seen(2 * 60_000, both(62, 18))] };
  if (state === 'usage-several') {
    return {
      ...view,
      runners: [
        seen(2 * 60_000, both(62, 18)),
        { ...mini, protocolVersion: 9, lastSeenAt: now - 6 * 60_000, usageLimits: both(12, 18), usageReportedAt: now - 6 * 60_000 },
      ],
    };
  }
  if (state === 'usage-none') {
    return { ...view, runners: [seen(2 * 60_000, { claude: { unavailable: true, reason: 'not signed in' }, cursor: CURSOR_NONE })] };
  }
  if (state === 'usage-update') return { ...view, runners: [{ ...mbp, protocolVersion: 8, lastSeenAt: now - 2 * 60_000 }] };
  if (state === 'usage-muted') return { ...view, runners: [seen(2 * 60 * 60_000, claudeOnly)] };
  // One runner, Claude only: Cursor: not available.
  return { ...view, runners: [seen(2 * 60_000, claudeOnly)] };
}

/** Runs the LAST RUNS line adds up, and the rows the modal lists under it (Runner status frames). */
export const RUNNER_SUMMARY_RUNS = 5;
export const RUNNER_USAGE_ROWS = 2;

/** What `runners.runnerUsage` returns. Staff only. */
export type RunnerUsageView = { runnerId: string; runs: RunRow[] };

/** The modal's MODEL field, LAST RUNS line and rows for one runner. */
export type RunnerUsageCopy = { model: string; summary: string; runs: RunRow[]; now: number };

/**
 * The runner's model and effort (from its newest run that named one), the
 * LAST RUNS line over its last five runs and the newest rows. Null when the
 * runner has no runs yet.
 */
export function runnerUsageCopy(view: RunnerUsageView | null | undefined, now: number): RunnerUsageCopy | null {
  if (!view || view.runs.length === 0) return null;
  const named = view.runs.find((run) => run.model || run.effort);
  const recent = view.runs.slice(0, RUNNER_SUMMARY_RUNS);
  const total = emptyUsageTotals();
  for (const run of recent) addUsage(total, run.usage ?? undefined);
  const averages = usageAverages(total);
  return {
    model: modelLine(named?.model, named?.effort) ?? '—',
    summary: lastRunsLine(total, averages ? averages.durationMs : null),
    runs: view.runs.slice(0, RUNNER_USAGE_ROWS),
    now,
  };
}

/** 10:58 AM Eastern on the day of `now`, so the fixture row reads as on the frames. */
function fixtureTodayAt(now: number, hour: number, minute: number): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' })
      .formatToParts(new Date(now))
      .map((part) => [part.type, part.value]),
  );
  const sinceMidnight = (Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second)) * 1000 + (now % 1000);
  return now - sinceMidnight + (hour * 60 + minute) * 60_000;
}

/** Fixture runs for the Ready and Working frames: Task 03 today, Task 02 yesterday, three older runs. */
export function runnerUsageFixture(now: number): RunnerUsageView {
  const at = fixtureTodayAt(now, 10, 58);
  const day = 24 * 60 * 60_000;
  const base = { milestoneId: 'm-launch', status: 'succeeded', endedAt: null, model: 'claude-opus-5-5', effort: 'medium' };
  const older = (index: number, costUsd: number): RunRow => ({
    ...base,
    runId: `fixture-run-${index}`,
    kind: 'task',
    title: `Task 0${index} · Earlier work`,
    startedAt: at - (index + 1) * day,
    usage: { inputTokens: 21_000, outputTokens: 8_000, cacheReadTokens: 460_000, cacheWriteTokens: 32_000, costUsd, durationMs: 355_000, turns: 30 },
  });
  return {
    runnerId: 'peter-mbp-prod',
    runs: [
      {
        ...base,
        runId: 'fixture-run-3',
        kind: 'task',
        title: 'Task 03 · Approve responsive layout',
        startedAt: at,
        usage: { inputTokens: 18_200, outputTokens: 6_400, cacheReadTokens: 380_000, cacheWriteTokens: 32_000, costUsd: 1.84, durationMs: 423_000, turns: 38 },
      },
      { ...base, runId: 'fixture-run-2', kind: 'task', title: 'Task 02 · Interactive session', startedAt: at - day, usage: null },
      older(1, 3.19),
      older(0, 3.19),
      { ...older(9, 3.18), runId: 'fixture-run-9' },
    ],
  };
}

const DOT_COLOR: Record<RunnerDot, string> = {
  ready: 'var(--success)',
  warning: 'var(--warning)',
  offline: 'var(--muted)',
  unset: 'var(--muted)',
};

const DANGER = 'var(--danger, #e5484d)';

/** 12px ring with an 8px core. Not set up is the ring alone. `core` recolors the core only. */
function RunnerDotGlyph({ dot, core }: { dot: RunnerDot; core?: string }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
      data-runner-dot={dot}
      style={{ display: 'block', flex: '0 0 auto', color: DOT_COLOR[dot] }}
    >
      <circle cx="6" cy="6" r="5.25" strokeWidth="1.5" stroke="currentColor" />
      {dot === 'unset' ? null : <circle cx="6" cy="6" r="4" fill={core ?? 'currentColor'} />}
    </svg>
  );
}

const plainButton: CSSProperties = {
  background: 'none',
  border: 0,
  padding: 0,
  margin: 0,
  font: 'inherit',
  color: 'inherit',
  cursor: 'pointer',
  borderRadius: 999,
  display: 'inline-flex',
  alignItems: 'center',
  lineHeight: 'normal',
};

const FOCUS =
  'focus-visible:[--tw-outline-style:solid] focus-visible:outline-2 focus-visible:outline-[var(--fg)] focus-visible:outline-offset-4';

/**
 * The chip. Compact (dot and a short label) is what the header shows at every
 * width. Expanded is the full line: dot, label and meta. At 1440 it shows on
 * hover or focus, floating over the compact chip so nothing reflows. A phone
 * has no hover: tapping opens the modal. Pressing either opens the modal. On
 * Not set up the Add repo link is its own control on the expanded line.
 */
export function RunnerStatusChip({
  copy,
  compact = false,
  onOpen,
  onAddRepo,
  floating = false,
  describedBy,
  expanded,
}: {
  copy: RunnerHealthCopy;
  compact?: boolean;
  onOpen?: () => void;
  onAddRepo?: () => void;
  /** The floating hover line: surface fill and the elevated shadow. */
  floating?: boolean;
  /** The usage popover's id while it shows. Absent at rest, so the chip is unchanged. */
  describedBy?: string;
  /** On touch, whether the tap-opened usage popover shows. Absent unless the chip opens one. */
  expanded?: boolean;
}) {
  const link = !compact && copy.state === 'no-repo' && onAddRepo != null;
  const label = compact ? copy.compactLabel : copy.label;
  const labelColor = copy.warning ? 'var(--warning)' : 'var(--fg)';
  const meta = (
    <span
      className={copy.state === 'no-repo' ? undefined : 'ds-mono'}
      style={
        copy.state === 'no-repo'
          ? { fontSize: 12, fontWeight: 500, lineHeight: 'normal', color: 'var(--accent)', whiteSpace: 'nowrap' }
          : { fontSize: 11, fontWeight: 400, lineHeight: 'normal', color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }
      }
    >
      {copy.meta}
    </span>
  );
  const separator = (
    <span aria-hidden="true" style={{ fontSize: 12, lineHeight: 'normal', color: 'var(--muted)' }}>
      ·
    </span>
  );
  return (
    <span
      data-testid="runner-status-chip"
      data-runner-state={copy.state}
      data-runner-version={copy.version?.state}
      data-size={compact ? 'compact' : 'default'}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        boxSizing: 'border-box',
        maxWidth: '100%',
        minWidth: 0,
        padding: '4px 8px',
        borderRadius: 999,
        border: `1px solid ${copy.warning ? 'var(--warning)' : 'var(--border)'}`,
        fontFamily: 'var(--font-geist), var(--font-body)',
        ...(floating ? { background: 'var(--surface-elevated)', boxShadow: '0 8px 24px rgba(0, 0, 0, 0.24)' } : {}),
      }}
    >
      <button
        type="button"
        data-testid="runner-status-open"
        aria-haspopup="dialog"
        aria-label={`${copy.label}. ${link ? '' : `${copy.meta}. `}Open runner status`}
        aria-describedby={describedBy}
        aria-expanded={expanded}
        onClick={onOpen}
        className={FOCUS}
        style={{ ...plainButton, gap: 4, minWidth: 0 }}
      >
        {copy.state === 'working' ? (
          <span data-runner-dot={copy.dot} style={{ display: 'inline-flex', flex: '0 0 auto' }}>
            <DotMatrix size={12} />
          </span>
        ) : (
          <RunnerDotGlyph dot={copy.dot} />
        )}
        <span style={{ fontSize: 12, fontWeight: 500, lineHeight: 'normal', color: labelColor, whiteSpace: 'nowrap' }}>{label}</span>
        {compact || link ? null : (
          <>
            {separator}
            {meta}
          </>
        )}
      </button>
      {link ? (
        <>
          {separator}
          <button type="button" data-testid="runner-status-add-repo" onClick={onAddRepo} className={FOCUS} style={plainButton}>
            {meta}
          </button>
        </>
      ) : null}
    </span>
  );
}

function Field({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="flex flex-col" style={{ gap: 4 }}>
      <span className="ds-mono" style={{ fontSize: 10, lineHeight: 'normal', color: 'var(--muted)' }}>
        {label}
      </span>
      <span
        className={mono ? 'ds-mono' : undefined}
        style={{ fontSize: mono ? 12 : 14, lineHeight: mono ? '18px' : 'normal', color: 'var(--fg)', overflowWrap: 'anywhere', userSelect: mono ? 'all' : undefined }}
      >
        {value}
      </span>
    </div>
  );
}

function Heading({ dot, label, tone, core }: { dot: RunnerDot; label: string; tone?: string; core?: string }) {
  return (
    <div className="flex items-center" style={{ gap: 8 }}>
      <RunnerDotGlyph dot={dot} core={core} />
      <span style={{ fontSize: 16, fontWeight: 600, lineHeight: 'normal', color: tone ?? 'var(--fg)' }}>{label}</span>
    </div>
  );
}

function Helper({ children, tone }: { children: ReactNode; tone?: string }) {
  return (
    <p data-testid="runner-status-helper" style={{ margin: 0, fontSize: 14, lineHeight: 'normal', color: tone ?? 'var(--muted)' }}>
      {children}
    </p>
  );
}

function Stack({ step, children }: { step: RunnerModalStep; children: ReactNode }) {
  return (
    <div data-testid="runner-status-body" data-runner-step={step} className="flex flex-col" style={{ gap: 16, fontFamily: 'var(--font-geist), var(--font-body)' }}>
      {children}
    </div>
  );
}

/** The Input in RunnerStatus / Body: surface-2 fill, a 2px ring border, 16 radius, 14/21 mono. */
const inputStyle: CSSProperties = {
  boxSizing: 'border-box',
  width: '100%',
  padding: '10px 12px',
  borderRadius: 16,
  border: '2px solid var(--ring)',
  background: 'var(--surface-2)',
  color: 'var(--fg)',
  fontSize: 14,
  lineHeight: '21px',
};

function TextField({
  label,
  value,
  onChange,
  placeholder,
  testId,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  testId: string;
  autoFocus?: boolean;
}) {
  return (
    <label className="flex flex-col" style={{ gap: 8 }}>
      <span style={{ fontSize: 14, lineHeight: '21px', color: 'var(--fg)' }}>{label}</span>
      <input
        className="ds-mono"
        data-testid={testId}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        style={inputStyle}
      />
    </label>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center" style={{ gap: 8 }}>
      {children}
    </div>
  );
}

/** Why the button beside it is disabled. Read out with the button, and gone once it is enabled. */
function DisabledHint({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span id={id} data-testid="runner-disabled-hint" style={{ fontSize: 12, lineHeight: 'normal', color: 'var(--muted)' }}>
      {children}
    </span>
  );
}

export const RUNNER_CONFIRM_HINT = 'Enter a runner id to pair.';

function DangerButton({ children, onClick, disabled, testId }: { children: ReactNode; onClick: () => void; disabled?: boolean; testId: string }) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      disabled={disabled}
      className={FOCUS}
      style={{
        height: 32,
        padding: '0 12px',
        borderRadius: 8,
        border: `1px solid ${DANGER}`,
        background: 'none',
        color: DANGER,
        fontSize: 12,
        fontWeight: 500,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.55 : 1,
      }}
    >
      {children}
    </button>
  );
}

/** Steps of the set-up and runner list flow inside the one Runner status modal. */
export const RUNNER_MODAL_STEPS = ['status', 'setup', 'confirm', 'paired', 'runners', 'revoke'] as const;
export type RunnerModalStep = (typeof RUNNER_MODAL_STEPS)[number];

export function runnerModalStep(value: string | null | undefined): RunnerModalStep | null {
  return RUNNER_MODAL_STEPS.find((step) => step === value) ?? null;
}

/**
 * The latest runner app build staff can download. Undefined while loading, null when none is published.
 * The file itself always comes from MAC_APP_DOWNLOAD_PATH, never from a URL held here.
 */
export type RunnerDownload = { version: string } | null | undefined;

/**
 * Not set up with a repository: download the runner app, then the code it
 * shows. No terminal. The primary button is Download until a full code is
 * typed, then Pair runner. The app normally opens Confirm itself with the
 * code filled in, so typing is the fallback.
 */
export function RunnerSetupBody({
  download,
  code,
  onCode,
  onPair,
  error,
}: {
  download: RunnerDownload;
  code: string;
  onCode: (value: string) => void;
  onPair: () => void;
  error?: string | null;
}) {
  const complete = code.replace(/[\s-]/g, '').length === 8;
  const noRelease = download === null;
  return (
    <Stack step="setup">
      <Heading dot="unset" label={RUNNER_SETUP_TITLE} />
      <Field label={RUNNER_APP_FIELD} value={download ? `${RUNNER_APP_REQUIREMENTS} · ${download.version}` : RUNNER_APP_REQUIREMENTS} />
      <TextField label="Pairing code" value={code} onChange={onCode} placeholder="K7QM-4XPA" testId="runner-pairing-code" />
      <Helper tone={error ? 'var(--warning)' : undefined}>{error ?? (noRelease && !complete ? RUNNER_NO_RELEASE : RUNNER_SETUP_HELPER)}</Helper>
      <Actions>
        {complete ? (
          <PrimaryButton testId="runner-pair" onClick={onPair}>
            Pair runner
          </PrimaryButton>
        ) : (
          <PrimaryButton
            testId="runner-download"
            disabled={!download}
            onClick={() => window.location.assign(MAC_APP_DOWNLOAD_PATH)}
          >
            {RUNNER_DOWNLOAD}
          </PrimaryButton>
        )}
      </Actions>
    </Stack>
  );
}

export function RunnerConfirmBody({
  code,
  production,
  runnerId,
  onRunnerId,
  onCancel,
  onConfirm,
  busy,
  error,
}: {
  code: string;
  production: boolean;
  runnerId: string;
  onRunnerId: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
  busy?: boolean;
  error?: string | null;
}) {
  const empty = !runnerId.trim();
  return (
    <Stack step="confirm">
      {/* Not paired yet: the muted dot, as in Figma. Green waits for Runner paired. */}
      <Heading dot="offline" label="Confirm this runner" />
      <div className="flex flex-col" style={{ gap: 12 }}>
        <Field label="CODE" value={code} mono />
        <Field label="DEPLOYMENT" value={production ? 'Production' : 'Shared dev'} />
      </div>
      <TextField label="Runner id" value={runnerId} onChange={onRunnerId} testId="runner-confirm-id" />
      <Helper tone={error ? 'var(--warning)' : undefined}>{error ?? RUNNER_CONFIRM_HELPER}</Helper>
      <Actions>
        <OutlineButton testId="runner-confirm-cancel" onClick={onCancel}>
          Cancel
        </OutlineButton>
        <span className="inline-flex" aria-describedby={empty ? 'runner-confirm-hint' : undefined}>
          <PrimaryButton testId="runner-confirm" onClick={onConfirm} disabled={busy || empty}>
            Confirm and pair
          </PrimaryButton>
        </span>
        {empty ? <DisabledHint id="runner-confirm-hint">{RUNNER_CONFIRM_HINT}</DisabledHint> : null}
      </Actions>
    </Stack>
  );
}

export function RunnerPairedBody({ runnerId, lastSeen, onDone }: { runnerId: string; lastSeen: string; onDone: () => void }) {
  return (
    <Stack step="paired">
      <Heading dot="ready" label="Runner paired" />
      <div className="flex flex-col" style={{ gap: 12 }}>
        <Field label="RUNNER" value={runnerId} />
        <Field label="LAST SEEN" value={lastSeen} />
        <Field label="SERVES" value={RUNNER_SERVES} />
        <Field label="KEEP IT RUNNING" value={RUNNER_KEEP_RUNNING} />
      </div>
      <Helper>{RUNNER_PAIRED_HELPER}</Helper>
      <Actions>
        <PrimaryButton testId="runner-paired-done" onClick={onDone}>
          Done
        </PrimaryButton>
      </Actions>
    </Stack>
  );
}

export function RunnerListBody({
  copy,
  runners,
  production,
  now,
  latestRelease,
  onRevoke,
  onPairAnother,
}: {
  copy: RunnerHealthCopy;
  runners: RunnerHealthRunner[];
  production: boolean;
  now: number;
  /** With a release, each row shows its version before when it was seen. */
  latestRelease?: RunnerHealthView['latestRelease'];
  onRevoke: (runnerId: string) => void;
  onPairAnother: () => void;
}) {
  const registered = runners.filter((runner) => runner.registered);
  return (
    <Stack step="runners">
      <Heading dot={copy.dot} label={copy.label} tone={copy.warning ? 'var(--warning)' : undefined} />
      <Field label={`RUNNERS ON ${production ? 'PRODUCTION' : 'SHARED DEV'}`} value={`${registered.length} registered`} />
      <ul className="flex flex-col" style={{ gap: 12, margin: 0, padding: 0, listStyle: 'none' }}>
        {registered.map((runner) => {
          const versionLine = runnerVersionRowLine(runner, latestRelease, now);
          return (
          <li key={runner.id} data-testid="runner-list-row" className="flex items-center justify-between" style={{ gap: 12 }}>
            <span className="flex flex-col" style={{ gap: 2, minWidth: 0 }}>
              <span style={{ fontSize: 14, color: 'var(--fg)', overflowWrap: 'anywhere' }}>{runner.id}</span>
              {versionLine ? (
                <span data-testid="runner-list-version" className="ds-mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                  {versionLine}
                </span>
              ) : (
                <span className="ds-mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                  SEEN {runner.lastSeenAt != null ? agoLabelLong(runner.lastSeenAt, now).toUpperCase() : 'NEVER'}
                </span>
              )}
            </span>
            <button type="button" data-testid="runner-list-revoke" onClick={() => onRevoke(runner.id)} className={FOCUS} style={{ ...plainButton, fontSize: 12, color: 'var(--muted)' }}>
              Revoke
            </button>
          </li>
          );
        })}
      </ul>
      <Helper>{RUNNER_LIST_HELPER}</Helper>
      <Actions>
        <OutlineButton testId="runner-pair-another" onClick={onPairAnother}>
          Pair another runner
        </OutlineButton>
      </Actions>
    </Stack>
  );
}

export function RunnerRevokeBody({
  runner,
  now,
  lastRunner,
  production,
  onCancel,
  onRevoke,
  busy,
}: {
  runner: RunnerHealthRunner;
  now: number;
  lastRunner: boolean;
  production: boolean;
  onCancel: () => void;
  onRevoke: () => void;
  busy?: boolean;
}) {
  return (
    <Stack step="revoke">
      {/* Figma: amber ring, danger core. */}
      <Heading dot="warning" core={DANGER} label={`Revoke ${runner.id}?`} />
      <div className="flex flex-col" style={{ gap: 12 }}>
        <Field label="RUNNER" value={runner.id} />
        <Field label="LAST SEEN" value={runner.lastSeenAt != null ? agoLabelLong(runner.lastSeenAt, now) : '—'} />
      </div>
      <Helper>{runnerRevokeHelper(lastRunner, production)}</Helper>
      <Actions>
        <OutlineButton testId="runner-revoke-cancel" onClick={onCancel}>
          Cancel
        </OutlineButton>
        <DangerButton testId="runner-revoke" onClick={onRevoke} disabled={busy}>
          Revoke runner
        </DangerButton>
      </Actions>
    </Stack>
  );
}

export function RunnerOutOfDateBody({ view, now }: { view: RunnerHealthView; now: number }) {
  const copy = runnerOutOfDateCopy(view, now);
  if (!copy) return null;
  return (
    <Stack step="status">
      <Heading dot="warning" label="Runner out of date" tone="var(--warning)" />
      <div className="flex flex-col" style={{ gap: 12 }}>
        <Field label="RUNNER" value={copy.runner} />
        <Field label="LAST SEEN" value={copy.lastSeen} />
        <Field label="VERSION" value={copy.version} />
        <Field label="UPDATE" value={copy.update} />
      </div>
      <Helper tone="var(--warning)">{copy.helper}</Helper>
    </Stack>
  );
}

/**
 * Behind (runner-version-chip.md): the runner furthest behind, its version
 * against the latest, and the one manual download. No last runs and no
 * Manage runners.
 */
export function RunnerBehindBody({
  copy,
  now,
  download,
  controls,
}: {
  copy: RunnerHealthCopy;
  now: number;
  download: RunnerDownload;
  /** Update now and Restart runner, or which Mac to open (RunnerControls). */
  controls?: ReactNode;
}) {
  const version = copy.version;
  if (!version) return null;
  return (
    <Stack step="status">
      <Heading dot="warning" label="Behind" tone="var(--warning)" />
      <div className="flex flex-col" style={{ gap: 12 }}>
        <Field label="RUNNER" value={version.runner} />
        <Field label="VERSION" value={version.field} />
        <Field label="LAST SEEN" value={version.lastSeenAt != null ? agoLabel(version.lastSeenAt, now) : '—'} />
        <Field label="MILESTONE" value={copy.milestone} />
      </div>
      <Helper tone="var(--warning)">{version.helper}</Helper>
      {controls}
      {download ? (
        <a
          data-testid="runner-download-mac-app"
          href={MAC_APP_DOWNLOAD_PATH}
          className={FOCUS}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, alignSelf: 'flex-start', fontSize: 14, color: 'var(--fg)', textDecoration: 'underline', textUnderlineOffset: 3 }}
        >
          <Icon name="ExportSquare" />
          {RUNNER_DOWNLOAD_MAC_APP}
        </a>
      ) : null}
    </Stack>
  );
}

/** Modal content: status, the fields, what to do on the Mac while offline, and the helper line. */
export function RunnerStatusBody({
  copy,
  usage,
  onManage,
  controls,
}: {
  copy: RunnerHealthCopy;
  usage?: RunnerUsageCopy | null;
  onManage?: () => void;
  /** Offline only: Restart runner, or which Mac to open (RunnerControls). */
  controls?: ReactNode;
}) {
  const tone = copy.warning ? 'var(--warning)' : undefined;
  return (
    <div data-testid="runner-status-body" data-runner-state={copy.state} className="flex flex-col" style={{ gap: 16, fontFamily: 'var(--font-geist), var(--font-body)' }}>
      <div className="flex items-center" style={{ gap: 8 }}>
        <RunnerDotGlyph dot={copy.dot} />
        <span style={{ fontSize: 16, fontWeight: 600, lineHeight: 'normal', color: tone ?? 'var(--fg)' }}>{copy.label}</span>
      </div>
      <div className="flex flex-col" style={{ gap: 12 }}>
        <Field label="RUNNER" value={copy.runner} />
        {copy.version ? <Field label="VERSION" value={copy.version.field} /> : null}
        {usage ? <Field label="MODEL" value={usage.model} /> : null}
        <Field label="LAST SEEN" value={copy.lastSeen} />
        <Field label="MILESTONE" value={copy.milestone} />
        {copy.onTheMac ? <Field label="ON THE MAC" value={copy.onTheMac} /> : null}
      </div>
      {usage ? (
        <div data-testid="runner-last-runs" className="flex flex-col" style={{ gap: 8 }}>
          <Field label="LAST RUNS" value={usage.summary} />
          <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {usage.runs.map((run) => (
              <RunUsageRow key={run.runId} run={run} now={usage.now} layout="stacked" yesterday />
            ))}
          </ol>
        </div>
      ) : null}
      <p data-testid="runner-status-helper" style={{ margin: 0, fontSize: 14, lineHeight: 'normal', color: tone ?? 'var(--muted)' }}>
        {copy.helper}
      </p>
      {controls}
      {onManage ? (
        <Actions>
          <OutlineButton testId="runner-manage" onClick={onManage}>
            Manage runners
          </OutlineButton>
        </Actions>
      ) : null}
    </div>
  );
}

const PROGRESS_TONE: Record<RunnerProgress['tone'], string> = { muted: 'var(--muted)', warning: 'var(--warning)', danger: DANGER };

/**
 * Update now, Try again and Restart runner (`here`), or the Mac to open and a
 * warehaus:// link (`elsewhere`), with the progress line from the reported
 * update phase and the app's answers. Presentational: RunnerControls wires it.
 */
export function RunnerControlsView({
  reach,
  buttons,
  progress,
  onRun,
}: {
  reach: RunnerControlReach;
  buttons: RunnerControlButton[];
  progress: RunnerProgress | null;
  onRun: (button: RunnerControlButton) => void;
}) {
  const line = progress ? (
    <p
      data-testid="runner-control-progress"
      data-tone={progress.tone}
      role="status"
      aria-live="polite"
      aria-busy={progress.busy || undefined}
      style={{ margin: 0, fontSize: 14, lineHeight: 'normal', color: PROGRESS_TONE[progress.tone] }}
    >
      {progress.text}
    </p>
  ) : null;
  if (reach.kind === 'elsewhere') {
    return (
      <div data-testid="runner-controls" data-runner-reach="elsewhere" className="flex flex-col" style={{ gap: 8 }}>
        {line}
        <p data-testid="runner-control-elsewhere" style={{ margin: 0, fontSize: 14, lineHeight: 'normal', color: 'var(--muted)' }}>
          {reach.line}
        </p>
        <a
          data-testid="runner-open-app"
          href={reach.link}
          className={FOCUS}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, alignSelf: 'flex-start', fontSize: 14, color: 'var(--fg)', textDecoration: 'underline', textUnderlineOffset: 3 }}
        >
          <Icon name="ExportSquare" />
          {RUNNER_OPEN_APP}
        </a>
      </div>
    );
  }
  return (
    <div data-testid="runner-controls" data-runner-reach="here" className="flex flex-col" style={{ gap: 12 }}>
      <Actions>
        {buttons.map((button) =>
          button.primary ? (
            <PrimaryButton key={button.action} testId={`runner-${button.action}`} disabled={button.disabled} onClick={() => onRun(button)}>
              {button.label}
            </PrimaryButton>
          ) : (
            <OutlineButton key={button.action} testId={`runner-${button.action}`} disabled={button.disabled} onClick={() => onRun(button)}>
              {button.label}
            </OutlineButton>
          ),
        )}
      </Actions>
      {line}
    </div>
  );
}

/** The controls for the runner the modal shows. Nothing when it names no runner. */
export function RunnerControls({ mode, runner, projectId }: { mode: RunnerControlMode; runner: RunnerHealthRunner | null | undefined; projectId: string }) {
  const shell = useShell();
  const { state, run } = useRunnerControl();
  const reach = runnerControlReach(shell, runner?.id, projectId);
  if (!reach) return null;
  const update = runner?.appUpdate ?? null;
  return (
    <RunnerControlsView
      reach={reach}
      buttons={runnerControlButtons({ mode, update, state })}
      progress={runnerControlProgress(update, state)}
      onRun={(button) => run(button.action)}
    />
  );
}

/** The Runner status A1 modal: centered 520 at desktop, a bottom sheet on a phone. */
export function RunnerStatusModal({
  copy,
  narrow,
  onClose,
  onAddRepo,
  children,
}: {
  copy: RunnerHealthCopy;
  narrow: boolean;
  onClose: () => void;
  onAddRepo?: () => void;
  /** A set-up or runner list step. Without it the modal shows the status body. */
  children?: ReactNode;
}) {
  const addRepo = !children && copy.state === 'no-repo' && onAddRepo != null;
  return (
    <PortalModal
      testId="runner-status-dialog"
      scrimTestId="runner-status-scrim"
      label={RUNNER_MODAL_TITLE}
      header="default"
      width={520}
      narrow={narrow}
      sheet={narrow ? 'bottom' : 'center'}
      onClose={onClose}
      focusPanel
      panelStyle={{ padding: addRepo ? '8px 24px' : '8px 24px 24px' }}
      footer={
        addRepo ? (
          <div className="flex justify-end">
            <PrimaryButton testId="runner-status-modal-add-repo" onClick={onAddRepo}>
              {RUNNER_ADD_REPO}
            </PrimaryButton>
          </div>
        ) : undefined
      }
    >
      {children ?? <RunnerStatusBody copy={copy} />}
    </PortalModal>
  );
}

/** The runner whose usage the modal shows: the one its RUNNER field names. */
function usageRunnerId(view: RunnerHealthView | null | undefined): string | null {
  return view ? latestRunner(view.runners)?.id ?? null : null;
}

/** The clock, read after mount so the server and first client render match. */
function useClock(intervalMs: number): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

type PairingFound = { code: string; proposedRunnerId: string; expiresAt: number; production: boolean };
type Outcome = { ok: true; runnerId?: string } | { ok: false; error: string };

const FIXTURE_DOWNLOAD: RunnerDownload = { version: '1.0.0' };
const FIXTURE_PAIRING: PairingFound = { code: 'K7QM-4XPA', proposedRunnerId: 'peter-mbp-prod', expiresAt: 0, production: true };

/**
 * The runner id to put in the confirm field, or null to leave it alone. The
 * proposed id fills the field once for each pairing code, so an id the staff
 * member clears or retypes stays as they left it.
 */
export function runnerIdPrefill({
  step,
  found,
  filledFor,
}: {
  step: RunnerModalStep;
  found: { code: string; proposedRunnerId: string } | null | undefined;
  /** The code the field was last filled for. */
  filledFor: string | null;
}): string | null {
  if (step !== 'confirm' || !found || filledFor === found.code) return null;
  return found.proposedRunnerId;
}

const USAGE_MONO: CSSProperties = { fontSize: 11, fontWeight: 400, lineHeight: 'normal', whiteSpace: 'nowrap' };
const USAGE_TEXT: CSSProperties = { fontSize: 12, fontWeight: 400, lineHeight: 'normal', margin: 0 };

/** The bar: one colour at every level, muted when the runner is offline or the report is stale. */
function UsageLimit({ bar, footer }: { bar: RunnerUsageBar; footer: string | null }) {
  const fg = bar.muted ? 'var(--muted)' : 'var(--fg)';
  const percent = bar.usedPercent ?? 0;
  return (
    <div data-testid="runner-usage-bar" style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, color: fg, whiteSpace: 'nowrap' }}>
        <span style={{ fontSize: 12, fontWeight: 500, lineHeight: 'normal' }}>{bar.label}</span>
        <span className="ds-mono" style={USAGE_MONO}>
          {usagePercentLabel(percent)}
        </span>
      </div>
      <div
        role="meter"
        aria-label={bar.label ?? undefined}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
        style={{ height: 4, width: '100%', borderRadius: 2, background: 'var(--border)', overflow: 'hidden' }}
      >
        <div data-usage-fill style={{ height: 4, width: `${percent}%`, borderRadius: 2, background: fg }} />
      </div>
      {footer ? (
        <span className="ds-mono" style={{ ...USAGE_MONO, color: 'var(--muted)' }}>
          {footer}
        </span>
      ) : null}
    </div>
  );
}

/** One runner's lines. With several runners its name heads them and `as of` joins the reset line. */
function UsageRunner({ bar, now, several, timeZone }: { bar: RunnerUsageBar; now: number; several: boolean; timeZone?: string }) {
  const fg = bar.muted ? 'var(--muted)' : 'var(--fg)';
  const asOf = bar.asOf != null ? `as of ${agoLabel(bar.asOf, now)}` : null;
  const reset = usageResetLabel(bar.resetsAt, now, timeZone);
  const mono = (line: string) => (
    <span key={line} className="ds-mono" style={{ ...USAGE_MONO, color: 'var(--muted)' }}>
      {line}
    </span>
  );
  const missing = bar.state === 'ok' ? bar.notAvailable.map((tool) => mono(usageNotAvailableLine(tool))) : [];
  let main: ReactNode;
  if (bar.state === 'update') main = <p style={{ ...USAGE_TEXT, color: fg }}>{RUNNER_USAGE_UPDATE}</p>;
  else if (bar.state === 'none') main = <p style={{ ...USAGE_TEXT, color: fg }}>{RUNNER_USAGE_NONE}</p>;
  else main = <UsageLimit bar={bar} footer={several ? [reset, asOf].filter(Boolean).join(' · ') || null : reset} />;
  if (several) {
    return (
      <div data-testid="runner-usage-runner" style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
        <span className="ds-mono" style={{ ...USAGE_MONO, color: fg }}>
          {bar.name}
        </span>
        {main}
        {missing}
        {bar.state === 'none' && asOf ? mono(asOf) : null}
      </div>
    );
  }
  return (
    <>
      {main}
      {missing}
      {asOf ? mono(asOf) : null}
    </>
  );
}

/**
 * The usage popover under the Runner chip (staff only, ADR-0012). One bar
 * per runner; a single runner has no name. On touch it ends with Runner
 * details, which opens the runner modal.
 */
export function RunnerUsagePopover({
  id,
  bars,
  now,
  width = 288,
  onDetails,
  timeZone,
}: {
  id?: string;
  bars: RunnerUsageBar[];
  now: number;
  width?: number;
  /** Touch only: the Runner details button. */
  onDetails?: () => void;
  timeZone?: string;
}) {
  const several = bars.length > 1;
  return (
    <div
      id={id}
      role={onDetails ? 'dialog' : 'tooltip'}
      aria-label={onDetails ? 'Runner usage' : undefined}
      data-testid="runner-usage-popover"
      style={{
        boxSizing: 'border-box',
        width,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 12,
        padding: 12,
        borderRadius: 12,
        border: '1px solid var(--border)',
        background: 'var(--surface-elevated)',
        boxShadow: '0 24px 48px rgba(0, 0, 0, 0.45)',
        fontFamily: 'var(--font-geist), var(--font-body)',
        textAlign: 'left',
      }}
    >
      <span className="ds-mono" style={{ fontSize: 10, fontWeight: 400, lineHeight: 'normal', color: 'var(--muted)' }}>
        {RUNNER_USAGE_HEADING}
      </span>
      {bars.map((bar, index) => (
        <UsageGroup key={bar.name} divider={several && index > 0}>
          <UsageRunner bar={bar} now={now} several={several} timeZone={timeZone} />
        </UsageGroup>
      ))}
      {onDetails ? (
        <OutlineButton onClick={onDetails} width={width - 26} testId="runner-usage-details">
          {RUNNER_USAGE_DETAILS}
        </OutlineButton>
      ) : null}
    </div>
  );
}

function UsageGroup({ divider, children }: { divider: boolean; children: ReactNode }) {
  return (
    <>
      {divider ? <div aria-hidden="true" style={{ height: 1, width: '100%', background: 'var(--border)' }} /> : null}
      {children}
    </>
  );
}

/** Whether the expanded line shows. Only at 1440, on hover or while focus is inside the chip. */
export function runnerChipExpanded({ hover, hovered, focused }: { hover: boolean; hovered: boolean; focused: boolean }): boolean {
  return hover && (hovered || focused);
}

/**
 * The compact chip, and at 1440 the expanded line floating over it on hover
 * or keyboard focus. The wrapper keeps the compact chip's size, so the
 * heading never reflows.
 *
 * The compact chip hides while the line is expanded, and a hidden button
 * cannot hold focus. So when Tab lands on the compact chip, focus moves to
 * the expanded line's button, where Enter opens the modal. When a modal
 * opened by keyboard closes, focus comes back to the chip.
 *
 * Usage (staff only, ADR-0012): with `usage`, the usage popover shows under
 * the expanded line on hover and focus, described by the chip's button, and
 * Escape hides it until the pointer or focus leaves. A click still opens the
 * modal. On touch a tap opens the popover instead, and its Runner details
 * button opens the modal. At rest nothing about usage shows.
 */
export function HoverChip({
  copy,
  hover,
  modalOpen = false,
  onOpen,
  onAddRepo,
  usage = null,
  now = 0,
}: {
  copy: RunnerHealthCopy;
  hover: boolean;
  modalOpen?: boolean;
  onOpen: () => void;
  onAddRepo?: () => void;
  /** One bar per runner, or null for no usage popover (no runner, or not staff). */
  usage?: RunnerUsageBar[] | null;
  now?: number;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [tapped, setTapped] = useState(false);
  const popoverId = useId();
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const compactRef = useRef<HTMLSpanElement>(null);
  const expandedRef = useRef<HTMLSpanElement>(null);
  const openedByKeyboard = useRef(false);
  const wasModalOpen = useRef(modalOpen);
  const shown = runnerChipExpanded({ hover, hovered, focused });
  const hasUsage = usage != null && usage.length > 0;
  const popover = shown && hasUsage && !dismissed && !modalOpen;
  const touchPopover = !hover && hasUsage && tapped && !modalOpen;

  // Before paint, so the browser never drops focus from the hidden compact chip.
  useLayoutEffect(() => {
    if (shown && compactRef.current?.contains(document.activeElement)) {
      expandedRef.current?.querySelector<HTMLElement>('button')?.focus();
    }
  }, [shown]);

  // The expanded line unmounts as focus enters the modal, so the modal has
  // nothing to hand focus back to. Focus the compact chip; it expands again.
  useEffect(() => {
    if (wasModalOpen.current && !modalOpen && openedByKeyboard.current) {
      openedByKeyboard.current = false;
      compactRef.current?.querySelector<HTMLElement>('button')?.focus();
    }
    wasModalOpen.current = modalOpen;
  }, [modalOpen]);

  // A tap outside the touch popover closes it.
  useEffect(() => {
    if (!touchPopover) return;
    const close = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node | null)) setTapped(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [touchPopover]);

  const leave = () => {
    setHovered(false);
    setDismissed(false);
  };

  return (
    <span
      ref={wrapperRef}
      data-testid="runner-status-hover"
      style={{ position: 'relative', display: 'inline-flex', minWidth: 0 }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={leave}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setFocused(false);
        setDismissed(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        if (popover) setDismissed(true);
        if (touchPopover) {
          setTapped(false);
          compactRef.current?.querySelector<HTMLElement>('button')?.focus();
        }
      }}
      // A click with no pointer behind it (detail 0) is Enter or Space.
      onClickCapture={(event) => {
        openedByKeyboard.current = event.detail === 0;
      }}
    >
      <span ref={compactRef} style={{ visibility: shown ? 'hidden' : 'visible', display: 'inline-flex', minWidth: 0 }}>
        <RunnerStatusChip
          copy={copy}
          compact
          onOpen={!hover && hasUsage ? () => setTapped((open) => !open) : onOpen}
          describedBy={touchPopover ? popoverId : undefined}
          expanded={touchPopover ? true : undefined}
        />
      </span>
      {shown ? (
        <span
          ref={expandedRef}
          style={{ position: 'absolute', top: 0, right: 0, zIndex: 20, display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8 }}
        >
          <RunnerStatusChip copy={copy} floating onOpen={onOpen} onAddRepo={onAddRepo} describedBy={popover ? popoverId : undefined} />
          {popover && usage ? <RunnerUsagePopover id={popoverId} bars={usage} now={now} /> : null}
        </span>
      ) : null}
      {touchPopover && usage ? (
        <span style={{ position: 'absolute', top: 'calc(100% + 8px)', right: 0, zIndex: 20, display: 'inline-flex' }}>
          <RunnerUsagePopover
            id={popoverId}
            bars={usage}
            now={now}
            width={280}
            onDetails={() => {
              setTapped(false);
              onOpen();
            }}
          />
        </span>
      ) : null}
    </span>
  );
}

/**
 * Staff-only runner health on the project header. One reactive query for the
 * chip; the pairing lookup runs only while staff confirm a code. The relative
 * times move on a local clock. Fixture previews read `?runner=` and
 * `?runnerModal=` (a step name or `open`) and make no query. Renders nothing
 * for a client, while loading, or when the deployment has no such query yet.
 */
export function RunnerHealth({
  projectId,
  staff,
  fixtures,
  live,
  hostSlug,
  onAddRepo,
}: {
  projectId: string;
  staff: boolean;
  fixtures: boolean;
  live: boolean;
  hostSlug?: string;
  onAddRepo?: () => void;
}) {
  const params = useSearchParams();
  const phone = useMaxWidth(1023);
  const narrow = useMaxWidth(767);
  const now = useClock(RUNNER_CLOCK_MS);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<RunnerModalStep>('status');
  const [code, setCode] = useState('');
  const [runnerId, setRunnerId] = useState('');
  const [pairedId, setPairedId] = useState('');
  const [revoking, setRevoking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fixtureOpened, setFixtureOpened] = useState(false);
  const querying = staff && live && !fixtures;
  const query = useSafeQuery<RunnerHealthView | null>(api.agent.runnerHealth, querying ? { projectId: projectId as Id<'projects'>, hostSlug } : 'skip');
  const pairing = useSafeQuery<PairingFound | null>(api.runners.findPairing, querying && open && step === 'confirm' ? { code, hostSlug } : 'skip');
  const confirm = useMutation(api.runners.confirmPairing);
  const revoke = useMutation(api.runners.revokeRunner);
  const settingUp = open && (step === 'setup' || step === 'confirm');
  // The usage read runs only while the modal shows a runner's status.
  const usageFor = querying && open && step === 'status' ? usageRunnerId(query.data) : null;
  const runnerUsage = useSafeQuery<RunnerUsageView | null>(api.runners.runnerUsage, usageFor ? { runnerId: usageFor, hostSlug } : 'skip');
  // Behind shows Download the Mac app on the status step, so the latest build is read then too.
  const behind = now != null && query.data ? runnerVersionCopy(query.data, now)?.state === 'behind' : false;
  const release = useSafeQuery<RunnerDownload>(
    api.runnerApp.latestDownload,
    querying && (settingUp || (open && step === 'status' && behind)) ? { hostSlug } : 'skip',
  );
  const fixtureStep = fixtures ? params.get('runnerModal') : null;
  useEffect(() => {
    if (!fixtureStep || fixtureOpened) return;
    setOpen(true);
    setStep(runnerModalStep(fixtureStep) ?? 'status');
    if (fixtureStep === 'confirm') {
      setCode(FIXTURE_PAIRING.code);
      setRunnerId(FIXTURE_PAIRING.proposedRunnerId);
    }
    if (fixtureStep === 'paired') setPairedId('peter-mbp-prod');
    if (fixtureStep === 'revoke') setRevoking('peter-mbp-prod');
    setFixtureOpened(true);
  }, [fixtureStep, fixtureOpened]);
  const found = fixtures ? FIXTURE_PAIRING : pairing.data;
  const filledFor = useRef<string | null>(null);
  useEffect(() => {
    // Leaving the confirm step forgets the fill, so the next pairing starts from its own proposed id.
    if (step !== 'confirm') {
      filledFor.current = null;
      return;
    }
    const proposed = runnerIdPrefill({ step, found, filledFor: filledFor.current });
    if (proposed == null || !found) return;
    filledFor.current = found.code;
    setRunnerId(proposed);
  }, [step, found]);

  if (!staff || now == null) return null;
  const versionFixture = fixtures ? runnerVersionFixtureState(params.get('runner')) : null;
  const usageFixture = fixtures ? runnerUsageFixtureState(params.get('runner')) : null;
  const view = fixtures
    ? usageFixture
      ? runnerUsageViewFixture(usageFixture, now)
      : versionFixture
        ? runnerVersionFixture(versionFixture, now)
        : runnerHealthFixture(runnerFixtureState(params.get('runner')), now)
    : query.data;
  if (!view) return null;
  const copy = runnerHealthCopy(view, now);
  const usageBars = view.runners.length > 0 ? runnerUsageBars(view, now) : null;
  const download: RunnerDownload = fixtures ? FIXTURE_DOWNLOAD : release.data;
  const usage =
    copy.state === 'ready' || copy.state === 'working'
      ? runnerUsageCopy(fixtures ? runnerUsageFixture(now) : runnerUsage.data, now)
      : null;
  const close = () => {
    setOpen(false);
    setStep('status');
    setCode('');
    setRunnerId('');
    setError(null);
  };
  const addRepo = onAddRepo
    ? () => {
        close();
        onAddRepo();
      }
    : undefined;
  const go = (next: RunnerModalStep) => {
    setError(null);
    setStep(next);
  };
  const run = async (action: () => Promise<Outcome>, onOk: (result: Outcome & { ok: true }) => void) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = fixtures ? ({ ok: true } as Outcome) : await action();
      if (result.ok) onOk(result);
      else setError(result.error);
    } catch (failed) {
      setError(failed instanceof Error ? failed.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const registered = view.runners.filter((runner) => runner.registered);
  const pairedRunner = view.runners.find((runner) => runner.id === pairedId);
  const revokeTarget = view.runners.find((runner) => runner.id === revoking);
  let body: ReactNode = null;
  if (step === 'setup' || (step === 'status' && copy.state === 'no-runner')) {
    body = <RunnerSetupBody download={download} code={code} onCode={setCode} onPair={() => go('confirm')} error={error} />;
  } else if (step === 'confirm') {
    body =
      found === null && !fixtures ? (
        <RunnerSetupBody download={download} code={code} onCode={setCode} onPair={() => go('confirm')} error="No open pairing has that code. Codes expire after 10 minutes." />
      ) : (
        <RunnerConfirmBody
          code={found?.code ?? code}
          production={found?.production ?? view.production}
          runnerId={runnerId}
          onRunnerId={setRunnerId}
          onCancel={() => go('setup')}
          busy={busy || !found}
          error={error}
          onConfirm={() =>
            run(
              () => confirm({ code, runnerId: runnerId.trim().toLowerCase(), hostSlug }) as Promise<Outcome>,
              (result) => {
                setPairedId(result.runnerId ?? runnerId.trim().toLowerCase());
                go('paired');
              },
            )
          }
        />
      );
  } else if (step === 'paired') {
    const seen = pairedRunner?.lastSeenAt != null ? agoLabel(pairedRunner.lastSeenAt, now) : 'Not seen yet';
    body = <RunnerPairedBody runnerId={pairedId} lastSeen={seen} onDone={close} />;
  } else if (step === 'runners') {
    body = (
      <RunnerListBody
        copy={copy}
        runners={view.runners}
        production={view.production}
        now={now}
        latestRelease={view.latestRelease}
        onRevoke={(id) => {
          setRevoking(id);
          go('revoke');
        }}
        onPairAnother={() => go('setup')}
      />
    );
  } else if (step === 'revoke' && revokeTarget) {
    body = (
      <RunnerRevokeBody
        runner={revokeTarget}
        now={now}
        lastRunner={registered.length <= 1}
        production={view.production}
        busy={busy}
        onCancel={() => go('runners')}
        onRevoke={() => run(() => revoke({ runnerId: revokeTarget.id, hostSlug }) as Promise<Outcome>, () => go('runners'))}
      />
    );
  } else if (runnerOutOfDateCopy(view, now)) {
    body = <RunnerOutOfDateBody view={view} now={now} />;
  } else if (copy.version?.state === 'behind') {
    const behindRunner = view.runners.find((one) => one.id === copy.version?.runner);
    body = (
      <RunnerBehindBody
        copy={copy}
        now={now}
        download={download}
        controls={<RunnerControls mode="behind" runner={behindRunner} projectId={projectId} />}
      />
    );
  } else if (registered.length > 0) {
    const offline = copy.state === 'offline' || copy.state === 'offline-building';
    const controls = offline ? <RunnerControls mode="offline" runner={latestRunner(view.runners)} projectId={projectId} /> : undefined;
    body = <RunnerStatusBody copy={copy} usage={usage} onManage={() => go('runners')} controls={controls} />;
  }
  return (
    <>
      <HoverChip copy={copy} hover={!phone} modalOpen={open} onOpen={() => setOpen(true)} onAddRepo={addRepo} usage={usageBars} now={now} />
      {open ? (
        <RunnerStatusModal copy={copy} narrow={narrow} onClose={close} onAddRepo={addRepo}>
          {body}
        </RunnerStatusModal>
      ) : null}
    </>
  );
}
