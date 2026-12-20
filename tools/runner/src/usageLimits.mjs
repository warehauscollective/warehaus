/**
 * Runner usage limits (ADR-0012). Reads how much of each AI tool's plan
 * limits the runner's Mac has used, for the Runner chip's usage hover.
 *
 * Claude: `claude -p` with `/usage` on stdin. Claude Code answers that local
 * command itself under its own sign-in: no model turn, no tokens, no cost. The
 * runner never reads a token, cookie or keychain item; it only parses the
 * text Claude Code prints. Cursor: no reliable source (see the ADR), so it is
 * always reported unavailable.
 *
 * A figure is reported only when the source printed it. Anything missing,
 * malformed or failing becomes `{ unavailable: true, reason }`, never a guess,
 * and collectUsageLimits never throws or rejects.
 */
import { spawn as nodeSpawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { childEnv, claudeResult } from './lib.mjs';

/** A collection runs at most once in this window; calls inside it get the cached result. */
export const USAGE_CACHE_MS = 5 * 60_000;
/** `/usage` answers in about a second. Give up well before the next ping. */
export const USAGE_TIMEOUT_MS = 30_000;
const OUTPUT_MAX = 200_000;

export const USAGE_REASONS = Object.freeze({
  cursorNoSource: 'Cursor has no reliable usage source on the runner',
  claudeNoLimits: 'Claude Code printed no plan limits',
  claudeNoResult: 'Claude Code returned no usage result',
  claudeError: 'Claude Code could not read usage',
  claudeTimeout: 'Claude Code did not report usage in time',
  claudeStart: 'Could not start claude',
});

/** `claude -p` arguments for the `/usage` local command: no tools, MCP servers, settings, hooks or saved session. `/usage` goes on stdin. */
export const CLAUDE_USAGE_ARGS = Object.freeze([
  '-p',
  '--output-format',
  'json',
  '--no-session-persistence',
  '--strict-mcp-config',
  '--setting-sources',
  '',
  '--tools',
  '',
]);

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** The `/usage` lines read, and the window each one is. Per-model weekly lines are not separate limits for the chip. */
const CLAUDE_LINES = [
  { window: 'five_hour', pattern: /^current session\s*:/i },
  { window: 'seven_day', pattern: /^current week \(all models\)\s*:/i },
];

const unavailable = (reason) => ({ unavailable: true, reason });

/** Minutes the zone is ahead of UTC at `utcMs`, or null for an unknown zone. */
function zoneOffsetMinutes(timeZone, utcMs) {
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    }).formatToParts(new Date(utcMs));
  } catch {
    return null;
  }
  const get = (type) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Number.isFinite(asUtc) ? Math.round((asUtc - utcMs) / 60_000) : null;
}

/** Epoch ms for a wall-clock time in `timeZone`, or null. */
function wallTimeToUtc({ year, month, day, hour, minute }, timeZone) {
  const guess = Date.UTC(year, month, day, hour, minute);
  const first = zoneOffsetMinutes(timeZone, guess);
  if (first === null) return null;
  const second = zoneOffsetMinutes(timeZone, guess - first * 60_000);
  if (second === null) return null;
  return guess - second * 60_000;
}

/** Year, month and day of `utcMs` in `timeZone`. */
function zoneDate(timeZone, utcMs) {
  const offset = zoneOffsetMinutes(timeZone, utcMs);
  if (offset === null) return null;
  const local = new Date(utcMs + offset * 60_000);
  return { year: local.getUTCFullYear(), month: local.getUTCMonth(), day: local.getUTCDate() };
}

/**
 * Epoch ms for a `/usage` reset phrase such as "Dec 20 at 5pm (America/New_York)",
 * "Dec 23 at 8:30pm (Europe/London)" or "5pm (America/New_York)", or null when
 * the phrase does not parse. The year is the one that puts the reset nearest
 * after `now`.
 */
export function parseResetTime(text, now) {
  const match = /^\s*(?:([A-Za-z]{3})[a-z]*\s+(\d{1,2})\s+at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*\(([^)\s]+)\)\s*$/i.exec(String(text ?? ''));
  if (!match) return null;
  const [, monthName, dayText, hourText, minuteText, meridiem, timeZone] = match;
  const hour12 = Number(hourText);
  const minute = minuteText ? Number(minuteText) : 0;
  if (hour12 < 1 || hour12 > 12 || minute > 59) return null;
  const hour = (hour12 % 12) + (meridiem.toLowerCase() === 'pm' ? 12 : 0);
  const today = zoneDate(timeZone, now);
  if (!today) return null;

  if (!monthName) {
    const at = wallTimeToUtc({ ...today, hour, minute }, timeZone);
    if (at === null) return null;
    return at < now - 60 * 60_000 ? wallTimeToUtc({ ...zoneDate(timeZone, now + 24 * 60 * 60_000), hour, minute }, timeZone) : at;
  }
  const month = MONTHS.indexOf(monthName.toLowerCase());
  const day = Number(dayText);
  if (month < 0 || day < 1 || day > 31) return null;
  let best = null;
  for (const year of [today.year - 1, today.year, today.year + 1]) {
    const at = wallTimeToUtc({ year, month, day, hour, minute }, timeZone);
    if (at === null) continue;
    // A reset just passed (the report is a little old) still counts as this one.
    if (at < now - 24 * 60 * 60_000) continue;
    if (best === null || at < best) best = at;
  }
  return best;
}

/**
 * Limits from the text of Claude Code's `/usage`. Only lines it printed with
 * a percent are kept; a reset time that does not parse is null, not guessed.
 */
export function parseClaudeUsageText(text, now) {
  const limits = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    const kind = CLAUDE_LINES.find((entry) => entry.pattern.test(line));
    if (!kind || limits.some((limit) => limit.window === kind.window)) continue;
    const percent = /:\s*(\d{1,3}(?:\.\d+)?)\s*%\s*used\b/i.exec(line);
    if (!percent) continue;
    const usedPercent = Number(percent[1]);
    if (!Number.isFinite(usedPercent) || usedPercent < 0 || usedPercent > 100) continue;
    const reset = /·\s*resets\s+(.+)$/i.exec(line);
    const at = reset ? parseResetTime(reset[1], now) : null;
    limits.push({ window: kind.window, usedPercent, resetsAt: at === null ? null : new Date(at).toISOString() });
  }
  return limits;
}

/** Claude's usage from a finished `claude -p` run: `{ limits }` or `{ unavailable, reason }`. */
export function claudeUsageOutcome({ code, out, timedOut, startError }, now) {
  if (startError) return unavailable(USAGE_REASONS.claudeStart);
  if (timedOut) return unavailable(USAGE_REASONS.claudeTimeout);
  const result = claudeResult(out);
  if (!result || typeof result.result !== 'string') return unavailable(code ? USAGE_REASONS.claudeError : USAGE_REASONS.claudeNoResult);
  if (result.is_error === true) return unavailable(USAGE_REASONS.claudeError);
  const limits = parseClaudeUsageText(result.result, now);
  return limits.length ? { limits } : unavailable(USAGE_REASONS.claudeNoLimits);
}

/**
 * Runs `claude -p` with `/usage` on stdin in a fresh empty temp folder, killed
 * after USAGE_TIMEOUT_MS. Resolves `{ code, out, timedOut, startError }`; never
 * rejects. Stderr is dropped and nothing is logged.
 */
export function runClaudeUsage(deps = {}) {
  const spawn = deps.spawn ?? nodeSpawn;
  const timeoutMs = deps.timeoutMs ?? USAGE_TIMEOUT_MS;
  const env = deps.env ?? childEnv(process.env, {});
  let cwd;
  try {
    cwd = mkdtempSync(join(tmpdir(), 'warehaus-usage-'));
  } catch {
    return Promise.resolve({ startError: true });
  }
  return new Promise((done) => {
    let settled = false;
    let out = '';
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        rmSync(cwd, { recursive: true, force: true });
      } catch {
        // A temp folder left behind is harmless; the OS clears it.
      }
      done(outcome);
    };
    let child;
    const timer = setTimeout(() => {
      try {
        child?.kill('SIGKILL');
      } catch {
        // Already gone.
      }
      finish({ timedOut: true });
    }, timeoutMs);
    try {
      child = spawn('claude', [...CLAUDE_USAGE_ARGS], { cwd, env, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch {
      finish({ startError: true });
      return;
    }
    child.stdout?.on('data', (chunk) => {
      out = (out + String(chunk)).slice(-OUTPUT_MAX);
    });
    child.on('error', () => finish({ startError: true }));
    child.on('close', (code) => finish({ code: code ?? 1, out }));
    child.stdin?.on('error', () => {});
    child.stdin?.end('/usage\n');
  });
}

async function collectClaude(now, deps) {
  try {
    const run = deps.runClaude ?? (() => runClaudeUsage(deps));
    return claudeUsageOutcome((await run()) ?? {}, now);
  } catch {
    return unavailable(USAGE_REASONS.claudeError);
  }
}

/** Cursor has no reliable source (ADR-0012): its CLI prints no usage, and its dashboard figures need the account's session cookie. */
async function collectCursor() {
  return unavailable(USAGE_REASONS.cursorNoSource);
}

let cache = null;

/** Forgets the cached collection. For tests. */
export function resetUsageCache() {
  cache = null;
}

/**
 * Usage limits for every tool signed in on this Mac:
 * `{ claude, cursor, collectedAt }`, each tool `{ limits: [{ window, usedPercent, resetsAt }] }`
 * or `{ unavailable: true, reason }`. `resetsAt` is an ISO time or null.
 * Runs at most once per USAGE_CACHE_MS; calls in between, and calls while
 * one is running, share its result. Never throws or rejects.
 */
export function collectUsageLimits({ now = Date.now(), ...deps } = {}) {
  const given = now instanceof Date ? now.getTime() : Number(now);
  const at = Number.isFinite(given) ? given : Date.now();
  if (cache && at >= cache.at && at - cache.at < USAGE_CACHE_MS) return cache.promise;
  const promise = Promise.all([collectClaude(at, deps), collectCursor()])
    .then(([claude, cursor]) => ({ claude, cursor, collectedAt: new Date(at).toISOString() }))
    .catch(() => ({
      claude: unavailable(USAGE_REASONS.claudeError),
      cursor: unavailable(USAGE_REASONS.cursorNoSource),
      collectedAt: new Date(at).toISOString(),
    }));
  cache = { at, promise };
  return promise;
}
