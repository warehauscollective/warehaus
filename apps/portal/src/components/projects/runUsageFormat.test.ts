import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  USAGE_NOT_REPORTED,
  formatCost,
  formatDuration,
  formatTokens,
  lastRunsLine,
  modelLine,
  runWhen,
  totalsLine,
  usageCells,
} from './runUsageFormat';

const totals = (fields: Partial<Record<string, number>>) => ({
  runs: 0, measured: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0, durationMs: 0, turns: 0, ...fields,
});

describe('formatTokens', () => {
  it('keeps one decimal below 100k when precise, whole thousands otherwise, and one decimal for millions', () => {
    assert.equal(formatTokens(0), '0');
    assert.equal(formatTokens(999), '999');
    assert.equal(formatTokens(12_400, { precise: true }), '12.4k');
    assert.equal(formatTokens(31_000, { precise: true }), '31.0k');
    assert.equal(formatTokens(9_800, { precise: true }), '9.8k');
    assert.equal(formatTokens(99_960, { precise: true }), '100k');
    assert.equal(formatTokens(48_000), '48k');
    assert.equal(formatTokens(688_000), '688k');
    assert.equal(formatTokens(61_000), '61k');
    assert.equal(formatTokens(999_600), '1.0M');
    assert.equal(formatTokens(1_900_000), '1.9M');
    assert.equal(formatTokens(2_101_000), '2.1M');
    assert.equal(formatTokens(-5), '0');
  });
});

describe('formatCost', () => {
  it('shows US dollars with two decimals', () => {
    assert.equal(formatCost(2.61), '$2.61');
    assert.equal(formatCost(0.4), '$0.40');
    assert.equal(formatCost(0), '$0.00');
    assert.equal(formatCost(10.994), '$10.99');
    assert.equal(formatCost(1204.5), '$1,204.50');
  });
});

describe('formatDuration', () => {
  it('shows seconds, then minutes and seconds under ten minutes, then minutes, then hours', () => {
    assert.equal(formatDuration(42_000), '42s');
    assert.equal(formatDuration(130_000), '2m 10s');
    assert.equal(formatDuration(242_000), '4m 02s');
    assert.equal(formatDuration(580_000), '9m 40s');
    assert.equal(formatDuration(2_880_000), '48m');
    assert.equal(formatDuration(3_252_000), '54m');
    assert.equal(formatDuration(3_900_000), '1h 05m');
  });
});

describe('run row parts', () => {
  it('joins the model and effort', () => {
    assert.equal(modelLine('claude-opus-5-5', 'medium'), 'claude-opus-5-5 · medium effort');
    assert.equal(modelLine('claude-opus-5-5', null), 'claude-opus-5-5');
    assert.equal(modelLine(null, null), null);
  });

  it('gives the six usage columns, or null when no usage was reported', () => {
    const cells = usageCells({ inputTokens: 31_000, outputTokens: 9_800, cacheReadTokens: 640_000, cacheWriteTokens: 48_000, costUsd: 2.61, durationMs: 580_000, turns: 52 });
    assert.deepEqual(cells?.map((cell) => `${cell.key} ${cell.value}`), ['IN 31.0k', 'OUT 9.8k', 'CACHE 688k', 'COST $2.61', 'TIME 9m 40s', 'TURNS 52']);
    assert.deepEqual(usageCells({ costUsd: 1 })?.map((cell) => cell.value), ['—', '—', '—', '$1.00', '—', '—']);
    assert.equal(usageCells(null), null);
    assert.equal(USAGE_NOT_REPORTED, 'Usage not reported');
  });

  it('dates a run in Eastern Time: the time today, Yesterday when asked, else the date', () => {
    const now = Date.UTC(2026, 10, 30, 16, 42); // 11:42 AM ET
    assert.equal(runWhen(now - 44 * 60_000, now), '10:58 AM');
    assert.equal(runWhen(now - 26 * 60 * 60_000, now), 'Nov 29');
    assert.equal(runWhen(now - 26 * 60 * 60_000, now, { yesterday: true }), 'Yesterday');
    assert.equal(runWhen(now - 3 * 24 * 60 * 60_000, now, { yesterday: true }), 'Nov 27');
  });
});

describe('usage lines', () => {
  it('writes a totals cell', () => {
    assert.equal(totalsLine(totals({ runs: 1, inputTokens: 61_000, durationMs: 130_000 })), '1 run · 61k tokens · 2m 10s');
    assert.equal(totalsLine(totals({ runs: 6, inputTokens: 1_900_000, durationMs: 2_880_000 })), '6 runs · 1.9M tokens · 48m');
  });

  it('writes the LAST RUNS line, leaving out what no run reported', () => {
    assert.equal(
      lastRunsLine(totals({ runs: 5, measured: 4, inputTokens: 1_999_600, costUsd: 11.4 }), 372_000),
      'Last 5 runs · 2.0M tokens · $11.40 · average 6m 12s',
    );
    assert.equal(lastRunsLine(totals({ runs: 1 }), null), 'Last 1 run');
  });
});
