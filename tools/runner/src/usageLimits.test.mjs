import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { beforeEach, describe, it } from 'node:test';
import {
  CLAUDE_USAGE_ARGS,
  USAGE_CACHE_MS,
  USAGE_REASONS,
  claudeUsageOutcome,
  collectUsageLimits,
  parseClaudeUsageText,
  parseResetTime,
  resetUsageCache,
  runClaudeUsage,
} from './usageLimits.mjs';

// 2026-12-20 20:47 UTC, 3:47pm in New York.
const NOW = Date.parse('2026-12-20T20:47:00Z');

/** Recorded from `claude -p --output-format json` with `/usage` on stdin (Claude Code 2.1.353), trimmed. */
const USAGE_TEXT = [
  'You are currently using your subscription to power your Claude Code usage',
  '',
  'Current session: 59% used · 3h 47m of 5h · resets Dec 20 at 5pm (America/New_York)',
  'Current week (all models): 23% used · day 4 of 7 · resets Dec 23 at 8pm (America/New_York)',
  'Current week (Fable): 10% used · resets Dec 23 at 8pm (America/New_York)',
  '',
  "What's contributing to your usage?",
  'Last 24h · 2355 requests · 102 sessions',
  '  42%  Start fresh when you switch tasks · run /clear',
].join('\n');

const resultJson = (fields) =>
  JSON.stringify({ type: 'result', subtype: 'success', is_error: false, num_turns: 0, total_cost_usd: 0, local_command: 'usage', ...fields });

const VALID_LIMITS = [
  { window: 'five_hour', usedPercent: 59, resetsAt: '2026-12-20T22:00:00.000Z' },
  { window: 'seven_day', usedPercent: 23, resetsAt: '2026-12-24T01:00:00.000Z' },
];

describe('parseResetTime', () => {
  it('reads month, day, hour and zone', () => {
    assert.equal(new Date(parseResetTime('Dec 20 at 5pm (America/New_York)', NOW)).toISOString(), '2026-12-20T22:00:00.000Z');
  });
  it('reads minutes', () => {
    assert.equal(new Date(parseResetTime('Dec 23 at 8:30pm (America/New_York)', NOW)).toISOString(), '2026-12-24T01:30:00.000Z');
  });
  it('rolls into the next year', () => {
    assert.equal(new Date(parseResetTime('Jan 2 at 12am (UTC)', NOW)).toISOString(), '2027-01-02T00:00:00.000Z');
  });
  it('reads a time with no date as today, or tomorrow once passed', () => {
    assert.equal(new Date(parseResetTime('5pm (America/New_York)', NOW)).toISOString(), '2026-12-20T22:00:00.000Z');
    assert.equal(new Date(parseResetTime('9am (America/New_York)', NOW)).toISOString(), '2026-12-21T14:00:00.000Z');
  });
  it('gives null for anything else', () => {
    for (const text of ['soon', 'Dec 20 at 5pm', 'Dec 20 at 5pm (Not/A_Zone)', 'Foo 20 at 5pm (UTC)', 'Dec 20 at 13pm (UTC)', '', undefined]) {
      assert.equal(parseResetTime(text, NOW), null, String(text));
    }
  });
});

describe('parseClaudeUsageText', () => {
  it('reads the session and all-models weekly limits from recorded output', () => {
    assert.deepEqual(parseClaudeUsageText(USAGE_TEXT, NOW), VALID_LIMITS);
  });
  it('keeps the percent but not a guessed reset when the reset does not parse', () => {
    assert.deepEqual(parseClaudeUsageText('Current session: 12.5% used · resets whenever', NOW), [
      { window: 'five_hour', usedPercent: 12.5, resetsAt: null },
    ]);
  });
  it('drops lines with no percent or an impossible one', () => {
    const text = ['Current session: lots used · resets Dec 20 at 5pm (UTC)', 'Current week (all models): 140% used · resets Dec 23 at 8pm (UTC)'].join('\n');
    assert.deepEqual(parseClaudeUsageText(text, NOW), []);
  });
  it('ignores per-model weekly lines and the tips below', () => {
    const limits = parseClaudeUsageText(USAGE_TEXT, NOW);
    assert.deepEqual(limits.map((limit) => limit.window), ['five_hour', 'seven_day']);
  });
});

describe('claudeUsageOutcome', () => {
  it('parses a valid result', () => {
    assert.deepEqual(claudeUsageOutcome({ code: 0, out: resultJson({ result: USAGE_TEXT }) }, NOW), { limits: VALID_LIMITS });
  });
  it('is unavailable for an API-key or unsubscribed account with no limits', () => {
    const out = resultJson({ result: 'You are using an API key. Usage limits apply to subscriptions only.' });
    assert.deepEqual(claudeUsageOutcome({ code: 0, out }, NOW), { unavailable: true, reason: USAGE_REASONS.claudeNoLimits });
  });
  it('is unavailable for malformed output', () => {
    for (const out of ['', 'not json', '{"type":"result"', JSON.stringify({ hello: 1 })]) {
      assert.equal(claudeUsageOutcome({ code: 0, out }, NOW).unavailable, true, out);
    }
  });
  it('is unavailable when Claude reports an error', () => {
    const out = resultJson({ is_error: true, result: 'Not logged in · Please run /login' });
    assert.deepEqual(claudeUsageOutcome({ code: 1, out }, NOW), { unavailable: true, reason: USAGE_REASONS.claudeError });
  });
  it('is unavailable on a timeout, a failed start or a non-zero exit with no result', () => {
    assert.equal(claudeUsageOutcome({ timedOut: true }, NOW).reason, USAGE_REASONS.claudeTimeout);
    assert.equal(claudeUsageOutcome({ startError: true }, NOW).reason, USAGE_REASONS.claudeStart);
    assert.equal(claudeUsageOutcome({ code: 1, out: '' }, NOW).reason, USAGE_REASONS.claudeError);
  });
});

/** A fake `claude` process that prints `stdout` and exits with `code`. */
function fakeSpawn({ stdout = '', code = 0, fail = false, hang = false } = {}) {
  const calls = [];
  const spawn = (command, args, options) => {
    if (fail) throw new Error('ENOENT');
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.kill = () => {};
    let input = '';
    child.stdin = Object.assign(new EventEmitter(), {
      end(text) {
        input = text;
        if (hang) return;
        setImmediate(() => {
          child.stdout.emit('data', stdout);
          child.emit('close', code);
        });
      },
    });
    calls.push({ command, args, options, get input() { return input; } });
    return child;
  };
  return { spawn, calls };
}

describe('runClaudeUsage', () => {
  it('runs claude -p with /usage on stdin, no tools, settings or MCP, and an empty folder', async () => {
    const fake = fakeSpawn({ stdout: resultJson({ result: USAGE_TEXT }) });
    const run = await runClaudeUsage({ spawn: fake.spawn, env: {} });
    assert.equal(run.code, 0);
    assert.equal(fake.calls[0].command, 'claude');
    assert.deepEqual(fake.calls[0].args, [...CLAUDE_USAGE_ARGS]);
    assert.equal(fake.calls[0].input, '/usage\n');
    assert.match(fake.calls[0].options.cwd, /warehaus-usage-/);
    assert.deepEqual(fake.calls[0].options.stdio, ['pipe', 'pipe', 'ignore']);
  });
  it('reports a failed start and a timeout without throwing', async () => {
    assert.deepEqual(await runClaudeUsage({ spawn: fakeSpawn({ fail: true }).spawn, env: {} }), { startError: true });
    assert.deepEqual(await runClaudeUsage({ spawn: fakeSpawn({ hang: true }).spawn, env: {}, timeoutMs: 5 }), { timedOut: true });
  });
});

describe('collectUsageLimits', () => {
  beforeEach(() => resetUsageCache());

  it('returns Claude limits and Cursor unavailable', async () => {
    const usage = await collectUsageLimits({ now: NOW, runClaude: async () => ({ code: 0, out: resultJson({ result: USAGE_TEXT }) }) });
    assert.deepEqual(usage, {
      claude: { limits: VALID_LIMITS },
      cursor: { unavailable: true, reason: USAGE_REASONS.cursorNoSource },
      collectedAt: new Date(NOW).toISOString(),
    });
  });

  it('never rejects: a throwing source becomes unavailable', async () => {
    const usage = await collectUsageLimits({
      now: NOW,
      runClaude: async () => {
        throw new Error('boom');
      },
    });
    assert.deepEqual(usage.claude, { unavailable: true, reason: USAGE_REASONS.claudeError });
    assert.equal(usage.cursor.unavailable, true);
  });

  it('never rejects with a broken spawn', async () => {
    const usage = await collectUsageLimits({ now: NOW, spawn: fakeSpawn({ fail: true }).spawn, env: {} });
    assert.deepEqual(usage.claude, { unavailable: true, reason: USAGE_REASONS.claudeStart });
  });

  it('collects at most once every 5 minutes', async () => {
    let runs = 0;
    const runClaude = async () => {
      runs += 1;
      return { code: 0, out: resultJson({ result: USAGE_TEXT }) };
    };
    const [first, concurrent] = await Promise.all([collectUsageLimits({ now: NOW, runClaude }), collectUsageLimits({ now: NOW, runClaude })]);
    assert.equal(first, concurrent);
    await collectUsageLimits({ now: NOW + USAGE_CACHE_MS - 1, runClaude });
    assert.equal(runs, 1);
    const later = await collectUsageLimits({ now: NOW + USAGE_CACHE_MS, runClaude });
    assert.equal(runs, 2);
    assert.equal(later.collectedAt, new Date(NOW + USAGE_CACHE_MS).toISOString());
  });
});
