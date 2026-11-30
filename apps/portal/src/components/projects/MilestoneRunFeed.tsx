'use client';

import { useState } from 'react';
import { api } from '@convex/_generated/api';
import type { Id } from '@convex/_generated/dataModel';
import {
  FEED_LABEL,
  FEED_PAGE,
  feedLimit,
  runToolLabel,
  type AgentEventType,
  type RunKind,
  type RunRow,
  type RunUsage,
  type UsageTotals,
} from '@convex/_lib/agentRun';
import { useSafeQuery } from '@/hooks/useSafeQuery';
import { Panel } from './milestoneChrome';
import { RunUsageRow } from './RunUsageRow';
import { formatCost, modelLine, totalsLine } from './runUsageFormat';

export const FEED_INTRO = 'Runs, commits and notes for this milestone. Staff only.';
export const FEED_FOOTER = 'Events are short summaries. No secrets, no full logs.';
export const FEED_EMPTY = 'No runs yet';
export const FEED_EMPTY_BODY = 'Events show here once a runner starts work on this milestone. Usage totals start with the first planning run.';
export const FEED_USAGE = 'MILESTONE USAGE';
export const FEED_RUNS_LABEL = 'RUNS';
export const FEED_EVENTS_LABEL = 'LATEST EVENTS';
export const FEED_PLANNING_QUEUED = 'Waiting for a runner to plan this milestone';
export const FEED_PLANNING_QUEUED_BODY = 'Start the runner on your Mac. It writes the task list from the brief.';
export const FEED_OFFLINE = 'Runner offline';
export const FEED_ERROR = 'The run feed could not load.';
export const FEED_ERROR_BODY = 'Nothing changed. The feed reloads on its own when the connection is back.';

export type RunFeedEvent = { id: string; type: AgentEventType; summary: string; at: number };

export type RunFeedModel = {
  events: RunFeedEvent[];
  hasMore: boolean;
  run: {
    runnerId: string;
    mode: string;
    tool: string;
    status: string;
    kind: string;
    online: boolean;
    lastSeenAt: number | null;
    /** Protocol 7: the model, effort and usage of the latest run. Null from an older runner. */
    model?: string | null;
    effort?: string | null;
    usage?: RunUsage | null;
  } | null;
  /** Protocol 7: the newest runs with model and usage, newest first. Absent from an older deployment. */
  runs?: RunRow[];
  planning: FeedPlanning;
  branch?: string | null;
  prUrl?: string | null;
  /** Open tasks the runner will not take. A person has to close them. */
  waitingOnPerson?: string[];
};

type FeedPlanning = 'queued' | 'running' | 'blocked' | null;

export type RunFeedState = 'loading' | 'error' | 'empty' | 'live' | 'offline' | 'idle';

/** Live means a run is open and its runner called recently. Offline means the run is open and the runner went quiet. */
export function runFeedState(input: { loading: boolean; error: string | null; model: RunFeedModel | null }): RunFeedState {
  if (input.error) return 'error';
  if (input.loading || !input.model) return 'loading';
  if (input.model.events.length === 0) return 'empty';
  const run = input.model.run;
  if (run?.status === 'running') return run.online ? 'live' : 'offline';
  return 'idle';
}

/** Eastern Time, to match the review stamps. */
export function feedTime(at: number): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(at));
}

const mono = { fontSize: 11, lineHeight: '17px', color: 'var(--muted)' } as const;
const rule = { borderTop: '1px solid var(--border)' } as const;

/** What `agent.milestoneUsage` returns. Staff only. */
export type MilestoneUsageView = {
  total: UsageTotals;
  byKind: Partial<Record<RunKind, UsageTotals>>;
  models?: string[];
  truncated?: boolean;
};

const zeroTotals = (): UsageTotals => ({ runs: 0, measured: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0, durationMs: 0, turns: 0 });

function mergeTotals(...parts: Array<UsageTotals | undefined>): UsageTotals {
  const total = zeroTotals();
  for (const part of parts) {
    if (!part) continue;
    for (const key of Object.keys(total) as Array<keyof UsageTotals>) total[key] += part[key];
  }
  return total;
}

/** The four cells of the milestone totals strip. A task run and a Cursor build both count as Build. */
export function usageStripCells(usage: MilestoneUsageView): Array<{ key: string; cost: string; line: string }> {
  const cells: Array<[string, UsageTotals]> = [
    ['PLANNING', mergeTotals(usage.byKind.planning)],
    ['BUILD', mergeTotals(usage.byKind.task, usage.byKind.build)],
    ['DESIGN CHECK', mergeTotals(usage.byKind.design_check)],
    ['MILESTONE TOTAL', mergeTotals(usage.total)],
  ];
  return cells.map(([key, total]) => ({ key, cost: formatCost(total.costUsd), line: totalsLine(total) }));
}

/** `Runner peter-mbp · claude-opus-5-5 · medium effort · Claude Code`. Without a model it names the mode. */
export function feedRunnerLine(run: NonNullable<RunFeedModel['run']>): string {
  const model = modelLine(run.model, run.effort);
  return `Runner ${run.runnerId} · ${model ?? run.mode} · ${runToolLabel(run.tool)}`;
}

function UsageStrip({ usage }: { usage: MilestoneUsageView }) {
  return (
    <div data-testid="run-feed-usage" style={{ ...rule, padding: '14px 0' }}>
      <p className="ds-mono" style={{ ...mono, margin: '0 0 12px' }}>
        {FEED_USAGE}
      </p>
      <div
        className="grid grid-cols-2 gap-x-4 gap-y-5 md:grid-cols-4"
        style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 16 }}
      >
        {usageStripCells(usage).map((cell) => (
          <div key={cell.key} className="flex min-w-0 flex-col" style={{ gap: 4 }}>
            <span className="ds-mono" style={{ fontSize: 10, lineHeight: '14px', color: 'var(--muted)' }}>
              {cell.key}
            </span>
            <span style={{ fontSize: 16, lineHeight: '22px', fontWeight: 500, color: 'var(--fg)' }}>{cell.cost}</span>
            <span className="ds-mono" style={mono}>
              {cell.line}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function MilestoneRunFeed({
  state,
  model,
  usage = null,
  now,
  onLoadEarlier,
}: {
  state: RunFeedState;
  model: RunFeedModel | null;
  /** Milestone totals from `agent.milestoneUsage`. Staff only, like the whole feed. */
  usage?: MilestoneUsageView | null;
  /** The clock the run rows are dated against. Defaults to the newest event. */
  now?: number;
  onLoadEarlier?: () => void;
}) {
  const run = model?.run ?? null;
  const events = model?.events ?? [];
  const runs = state === 'error' || state === 'loading' ? [] : model?.runs ?? [];
  const clock = now ?? events[0]?.at ?? runs[0]?.startedAt ?? 0;
  const showUsage = usage != null && usage.total.runs > 0 && (state === 'live' || state === 'offline' || state === 'idle');
  const head =
    state === 'live' ? 'RUN FEED · LIVE' : state === 'offline' ? `RUN FEED · ${FEED_OFFLINE.toUpperCase()}` : 'RUN FEED';
  return (
    <div className="flex flex-col gap-4" data-testid="milestone-run-feed" data-feed-state={state}>
      <Panel>
        <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', color: 'var(--muted)' }}>{FEED_INTRO}</p>
      </Panel>
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-2" style={{ paddingBottom: 12 }}>
          <p className="ds-mono flex items-center gap-2" style={{ ...mono, margin: 0 }}>
            <span
              aria-hidden
              style={{
                width: 6,
                height: 6,
                borderRadius: 999,
                background: state === 'live' ? '#f59e0b' : state === 'offline' || state === 'error' ? 'var(--danger)' : 'var(--border-2)',
              }}
            />
            {head}
          </p>
          {run ? (
            <p className="ds-mono" data-testid="run-feed-runner" style={{ ...mono, margin: 0 }}>
              {feedRunnerLine(run)}
            </p>
          ) : null}
        </div>
        {state === 'offline' && run ? (
          <p
            data-testid="run-feed-offline"
            style={{ margin: 0, borderTop: '1px solid var(--border)', padding: '14px 0', fontSize: 13, lineHeight: '20px', color: 'var(--muted)' }}
          >
            {`${run.runnerId} has not reported for a while. Its open run stays claimed until the runner comes back or ends it.`}
          </p>
        ) : null}
        {showUsage && usage ? <UsageStrip usage={usage} /> : null}
        {model?.branch || model?.prUrl ? (
          <p
            className="ds-mono flex flex-wrap items-center gap-x-3 gap-y-1"
            data-testid="run-feed-branch"
            style={{ ...mono, margin: 0, borderTop: '1px solid var(--border)', padding: '10px 0' }}
          >
            {model.branch ? <span style={{ overflowWrap: 'anywhere' }}>{model.branch}</span> : null}
            {model.prUrl ? (
              <a
                href={model.prUrl}
                target="_blank"
                rel="noreferrer"
                className="rounded-sm focus-visible:[--tw-outline-style:solid] focus-visible:outline-2 focus-visible:outline-[var(--info)] focus-visible:outline-offset-2"
                style={{ color: 'var(--fg)', textDecoration: 'underline' }}
              >
                {`Pull request #${model.prUrl.split('/').pop() ?? ''}`}
              </a>
            ) : null}
          </p>
        ) : null}
        {model?.waitingOnPerson && model.waitingOnPerson.length > 0 ? (
          <p
            data-testid="run-feed-waiting"
            style={{ margin: 0, borderTop: '1px solid var(--border)', padding: '10px 0', fontSize: 13, lineHeight: '20px', color: 'var(--muted)' }}
          >
            {`Waiting on a person: ${model.waitingOnPerson.join(', ')}. The runner does not take a task that syncs from Notion, so this milestone stays in Building until it is closed.`}
          </p>
        ) : null}
        {state === 'loading' ? (
          <p style={{ margin: 0, borderTop: '1px solid var(--border)', padding: '14px 0', fontSize: 14, color: 'var(--muted)' }}>
            Loading the run feed
          </p>
        ) : null}
        {state === 'error' ? (
          <div role="alert" data-testid="run-feed-error" style={{ borderTop: '1px solid var(--border)', padding: '14px 0' }}>
            <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', color: 'var(--danger-text)' }}>{FEED_ERROR}</p>
            <p style={{ margin: '4px 0 0', fontSize: 13, lineHeight: '20px', color: 'var(--muted)' }}>{FEED_ERROR_BODY}</p>
          </div>
        ) : null}
        {state === 'empty' ? (
          <div data-testid="run-feed-empty" style={{ borderTop: '1px solid var(--border)', padding: '14px 0' }}>
            <p style={{ margin: 0, fontSize: 14, lineHeight: '21px' }}>
              {model?.planning === 'queued' ? FEED_PLANNING_QUEUED : FEED_EMPTY}
            </p>
            <p style={{ margin: '4px 0 0', fontSize: 13, lineHeight: '20px', color: 'var(--muted)' }}>
              {model?.planning === 'queued' ? FEED_PLANNING_QUEUED_BODY : FEED_EMPTY_BODY}
            </p>
          </div>
        ) : null}
        {runs.length > 0 ? (
          <div data-testid="run-feed-runs">
            <p className="ds-mono" style={{ ...mono, ...rule, margin: 0, padding: '14px 0' }}>
              {`${FEED_RUNS_LABEL} · ${runs.length}`}
            </p>
            <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {runs.map((row) => (
                <RunUsageRow key={row.runId} run={row} now={clock} layout="responsive" />
              ))}
            </ol>
          </div>
        ) : null}
        {events.length > 0 && runs.length > 0 ? (
          <p className="ds-mono" style={{ ...mono, ...rule, margin: 0, padding: '14px 0' }}>
            {FEED_EVENTS_LABEL}
          </p>
        ) : null}
        {events.length > 0 ? (
          <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {events.map((event) => (
              <li
                key={event.id}
                data-testid="run-feed-event"
                data-type={event.type}
                className="flex flex-col gap-1 md:flex-row md:items-baseline md:gap-6"
                style={{ borderTop: '1px solid var(--border)', padding: '14px 0' }}
              >
                <span className="flex items-baseline gap-4 md:w-[142px] md:shrink-0">
                  <time className="ds-mono" dateTime={new Date(event.at).toISOString()} style={{ ...mono, whiteSpace: 'nowrap', width: 60 }}>
                    {feedTime(event.at)}
                  </time>
                  <span
                    className="ds-mono"
                    style={{
                      ...mono,
                      whiteSpace: 'nowrap',
                      ...(event.type === 'blocked' || event.type === 'failed' ? { color: 'var(--danger-text)' } : {}),
                    }}
                  >
                    {FEED_LABEL[event.type]}
                  </span>
                </span>
                <span className="min-w-0" style={{ fontSize: 14, lineHeight: '21px', overflowWrap: 'anywhere' }}>
                  {event.summary}
                </span>
              </li>
            ))}
          </ol>
        ) : null}
        {events.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3" style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
            {model?.hasMore && onLoadEarlier ? (
              <button
                type="button"
                data-testid="run-feed-load-earlier"
                onClick={onLoadEarlier}
                className="rounded-sm focus-visible:[--tw-outline-style:solid] focus-visible:outline-2 focus-visible:outline-[var(--info)] focus-visible:outline-offset-2"
                style={{ background: 'none', border: 0, padding: '6px 0', color: 'var(--fg)', font: 'inherit', fontSize: 14, cursor: 'pointer' }}
              >
                Load earlier
              </button>
            ) : (
              <span />
            )}
            <span className="ds-mono" data-testid="run-feed-footer" style={mono}>
              {FEED_FOOTER}
            </span>
          </div>
        ) : null}
      </Panel>
    </div>
  );
}

/** 11:42 AM ET on Nov 30, 2026, the time on the run feed frames. */
const FIXTURE_NOW = Date.UTC(2026, 10, 30, 16, 42);
const FIXTURE_MILESTONE = 'fixture-milestone';

function fixtureRun(
  runId: string,
  kind: RunKind,
  title: string,
  minutesAgo: number,
  model: string,
  effort: string,
  usage: RunUsage | null,
): RunRow {
  const startedAt = FIXTURE_NOW - minutesAgo * 60_000;
  return { runId, milestoneId: FIXTURE_MILESTONE, kind, status: 'succeeded', title, startedAt, endedAt: null, model, effort, usage };
}

/** The five run rows on the run feed frames, newest first. Task 02 ran interactively, so it sent no usage. */
export const FIXTURE_FEED_RUNS: RunRow[] = [
  fixtureRun('r5', 'task', 'Task 04 · Build milestone overview', 0, 'claude-opus-5-5', 'medium', {
    inputTokens: 31_000, outputTokens: 9_800, cacheReadTokens: 640_000, cacheWriteTokens: 48_000, costUsd: 2.61, durationMs: 580_000, turns: 52,
  }),
  fixtureRun('r4', 'design_check', 'Design check · Ready to Ship screens', 22, 'claude-sonnet-5-5', 'low', {
    inputTokens: 12_400, outputTokens: 2_100, cacheReadTokens: 120_000, cacheWriteTokens: 8_000, costUsd: 0.71, durationMs: 242_000, turns: 17,
  }),
  fixtureRun('r3', 'task', 'Task 03 · Approve responsive layout', 44, 'claude-opus-5-5', 'medium', {
    inputTokens: 18_200, outputTokens: 6_400, cacheReadTokens: 380_000, cacheWriteTokens: 32_000, costUsd: 1.84, durationMs: 423_000, turns: 38,
  }),
  fixtureRun('r2', 'planning', 'Plan · Optimize Runner Performance and Visibility', 81, 'claude-opus-5-5', 'high', {
    inputTokens: 9_100, outputTokens: 3_300, cacheReadTokens: 40_000, cacheWriteTokens: 8_000, costUsd: 0.42, durationMs: 130_000, turns: 11,
  }),
  fixtureRun('r1', 'task', 'Task 02 · Interactive session', 26 * 60, 'claude-opus-5-5', 'medium', null),
];

const fixtureTotals = (runs: number, measured: number, tokens: number, costUsd: number, durationMs: number): UsageTotals => ({
  runs,
  measured,
  inputTokens: tokens,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd,
  durationMs,
  turns: 0,
});

/** Milestone totals on the frames: 8 runs, 2.1M tokens, $10.99, 54m. */
export const FIXTURE_FEED_USAGE: MilestoneUsageView = {
  total: fixtureTotals(8, 7, 2_101_000, 10.99, 3_252_000),
  byKind: {
    planning: fixtureTotals(1, 1, 61_000, 0.42, 130_000),
    task: fixtureTotals(6, 5, 1_900_000, 9.86, 2_880_000),
    design_check: fixtureTotals(1, 1, 140_000, 0.71, 242_000),
  },
  models: ['claude-opus-5-5', 'claude-sonnet-5-5'],
  truncated: false,
};

/** Fixture feed for design QA. `?feed=empty|planning|offline|error` shows the other states. */
export function fixtureRunFeed(view: string | null): { state: RunFeedState; model: RunFeedModel | null; usage: MilestoneUsageView | null; now: number } {
  const minute = 60_000;
  const branch = 'milestone/optimize-runner-performance-and-visibility';
  const events: RunFeedEvent[] = [
    { id: 'e3', type: 'run', summary: 'Run started · task 04 Build milestone overview · peter-mbp · Claude Code', at: FIXTURE_NOW },
    { id: 'e2', type: 'commit', summary: `Commit 91ae3c0 · Approve responsive layout · pushed to ${branch}`, at: FIXTURE_NOW - 11 * minute },
    { id: 'e1', type: 'tool', summary: 'Edited MilestoneReview.tsx · ran 14 tests · all passed', at: FIXTURE_NOW - 24 * minute },
  ];
  const run = {
    runnerId: 'peter-mbp',
    mode: 'interactive',
    tool: 'claude_code',
    status: 'running',
    kind: 'task',
    online: true,
    lastSeenAt: FIXTURE_NOW,
    model: 'claude-opus-5-5',
    effort: 'medium',
    usage: null,
  };
  const now = FIXTURE_NOW;
  if (view === 'error') return { state: 'error', model: null, usage: null, now };
  if (view === 'empty') return { state: 'empty', model: { events: [], hasMore: false, run: null, runs: [], planning: null }, usage: null, now };
  if (view === 'planning') return { state: 'empty', model: { events: [], hasMore: false, run: null, runs: [], planning: 'queued' }, usage: null, now };
  const model: RunFeedModel = {
    events,
    hasMore: true,
    run,
    runs: FIXTURE_FEED_RUNS,
    planning: null,
    branch,
    prUrl: 'https://github.com/warehauscollective/warehaus/pull/242',
  };
  if (view === 'offline') return { state: 'offline', model: { ...model, run: { ...run, online: false } }, usage: FIXTURE_FEED_USAGE, now };
  return { state: 'live', model, usage: FIXTURE_FEED_USAGE, now };
}

export function MilestoneRunFeedLive({
  milestoneId,
  planning,
  fixtures,
  hostSlug,
}: {
  milestoneId: string;
  planning: FeedPlanning;
  fixtures: boolean;
  hostSlug?: string;
}) {
  const [limit, setLimit] = useState(FEED_PAGE);
  const query = useSafeQuery<RunFeedModel | null>(
    api.agent.feedForMilestone,
    fixtures ? 'skip' : { milestoneId: milestoneId as Id<'milestones'>, limit, hostSlug },
  );
  const usage = useSafeQuery<MilestoneUsageView | null>(
    api.agent.milestoneUsage,
    fixtures ? 'skip' : { milestoneId: milestoneId as Id<'milestones'>, hostSlug },
  );
  if (fixtures) {
    const view = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('feed');
    const fixture = fixtureRunFeed(view);
    return <MilestoneRunFeed state={fixture.state} model={fixture.model} usage={fixture.usage} now={fixture.now} onLoadEarlier={() => undefined} />;
  }
  const model = query.data ? { ...query.data, planning: query.data.planning ?? planning } : null;
  return (
    <MilestoneRunFeed
      state={runFeedState({ loading: query.loading, error: query.error, model })}
      model={model}
      // A failed totals read leaves the strip out; the feed itself still shows.
      usage={usage.data ?? null}
      now={Date.now()}
      onLoadEarlier={() => setLimit((current) => feedLimit(current + FEED_PAGE))}
    />
  );
}
