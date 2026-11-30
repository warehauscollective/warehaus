import type { RunUsage, UsageTotals } from '@convex/_lib/agentRun';

/** A run that sent no usage: interactive, or from an older runner. */
export const USAGE_NOT_REPORTED = 'Usage not reported';

/**
 * Tokens, short. Precise (the IN and OUT columns) keeps one decimal below
 * 100k: `12.4k`, `9.8k`. Compact (CACHE and totals) rounds to whole
 * thousands: `48k`, `688k`. Millions always keep one decimal: `1.9M`.
 */
export function formatTokens(count: number, options: { precise?: boolean } = {}): string {
  const n = Math.max(0, count);
  if (n < 1000) return String(Math.round(n));
  if (n < 999_500) {
    const k = n / 1000;
    if (options.precise && k < 99.95) return `${k.toFixed(1)}k`;
    return `${Math.round(k)}k`;
  }
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** Cost in US dollars, two decimals: `$2.61`, `$1,204.50`. */
export function formatCost(usd: number): string {
  return `$${Math.max(0, usd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Duration. Seconds under a minute (`42s`), minutes and seconds under ten
 * minutes (`9m 40s`, `4m 02s`), whole minutes under an hour (`48m`), then
 * hours and minutes (`1h 05m`).
 */
export function formatDuration(ms: number): string {
  const seconds = Math.round(Math.max(0, ms) / 1000);
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 600) return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/** `claude-opus-5-5 · medium effort`. Either part may be missing. */
export function modelLine(model: string | null | undefined, effort: string | null | undefined): string | null {
  const parts = [model, effort ? `${effort} effort` : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** All tokens a run moved: input, output, cache read and cache write. */
export function totalTokens(usage: RunUsage | UsageTotals): number {
  return (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0) + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
}

export type UsageCell = { key: 'IN' | 'OUT' | 'CACHE' | 'COST' | 'TIME' | 'TURNS'; value: string };

/** The six columns of a run row. Null when the run sent no usage. A missing count shows `—`. */
export function usageCells(usage: RunUsage | null | undefined): UsageCell[] | null {
  if (!usage) return null;
  const dash = '—';
  const cache = usage.cacheReadTokens == null && usage.cacheWriteTokens == null ? null : (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
  return [
    { key: 'IN', value: usage.inputTokens == null ? dash : formatTokens(usage.inputTokens, { precise: true }) },
    { key: 'OUT', value: usage.outputTokens == null ? dash : formatTokens(usage.outputTokens, { precise: true }) },
    { key: 'CACHE', value: cache == null ? dash : formatTokens(cache) },
    { key: 'COST', value: usage.costUsd == null ? dash : formatCost(usage.costUsd) },
    { key: 'TIME', value: usage.durationMs == null ? dash : formatDuration(usage.durationMs) },
    { key: 'TURNS', value: usage.turns == null ? dash : String(usage.turns) },
  ];
}

const ET = 'America/New_York';
const dayKey = (at: number) => new Intl.DateTimeFormat('en-CA', { timeZone: ET, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));

/**
 * When a run started, Eastern Time: the time today (`11:42 AM`), `Yesterday`
 * when asked for, else the date (`Nov 29`).
 */
export function runWhen(at: number, now: number, options: { yesterday?: boolean } = {}): string {
  if (dayKey(at) === dayKey(now)) {
    return new Intl.DateTimeFormat('en-US', { timeZone: ET, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(at));
  }
  if (options.yesterday && dayKey(at) === dayKey(now - 24 * 60 * 60_000)) return 'Yesterday';
  return new Intl.DateTimeFormat('en-US', { timeZone: ET, month: 'short', day: 'numeric' }).format(new Date(at));
}

/** A totals cell: `1 run · 61k tokens · 2m 10s`. */
export function totalsLine(total: UsageTotals): string {
  return `${total.runs} ${total.runs === 1 ? 'run' : 'runs'} · ${formatTokens(totalTokens(total))} tokens · ${formatDuration(total.durationMs)}`;
}

/** The runner modal's LAST RUNS line: `Last 5 runs · 2.0M tokens · $11.40 · average 6m 12s`. */
export function lastRunsLine(total: UsageTotals, averageMs: number | null): string {
  const parts = [`Last ${total.runs} ${total.runs === 1 ? 'run' : 'runs'}`];
  if (total.measured > 0) parts.push(`${formatTokens(totalTokens(total))} tokens`, formatCost(total.costUsd));
  if (averageMs != null) parts.push(`average ${formatDuration(averageMs)}`);
  return parts.join(' · ');
}
