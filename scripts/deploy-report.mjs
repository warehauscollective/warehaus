#!/usr/bin/env node
/**
 * Reports one step of the portal-deploy workflow to the Portal (ADR-0009).
 * Usage: node scripts/deploy-report.mjs <event>
 * Events: started, convex_ok, vercel_ok, mac_build_ok, mac_sign_ok,
 * mac_notarize_ok, mac_publish_ok, failed.
 *
 * Reads DEPLOY_REPORT_URL, DEPLOY_REPORT_SECRET, DEPLOY_RUN_ID, DEPLOY_SHA,
 * DEPLOY_ATTEMPT, DEPLOY_STEP and WORKFLOW_URL from the environment, and
 * GITHUB_RUN_ID, which GitHub Actions sets. It deploys nothing.
 * Every report carries the attempt the Portal dispatched (ADR-0014) and the
 * GitHub run id. A Portal from before the attempt input sends none, so the
 * report goes without it; an attempt that is not a whole number is refused.
 * `started` is refused without the GitHub run id.
 * Every report carries the run log link: WORKFLOW_URL, or the one GitHub
 * Actions' own GITHUB_SERVER_URL, GITHUB_REPOSITORY and GITHUB_RUN_ID make.
 * A failure also sends its reason, one line: DEPLOY_FAILURE_REASON, or the
 * first line of the file DEPLOY_FAILURE_REASON_FILE names (the Mac app
 * scripts write apps/mac/build/failure-reason.txt). The Portal shows it on a
 * failed Mac app release.
 * A failure also sends `log`, the failure record's log: the file
 * DEPLOY_FAILURE_LOG_FILE names (the web job tees the Convex and Vercel steps
 * to one), tokens masked, at most the last LOG_MAX_BYTES bytes. Staff only.
 * A report the Portal refuses fails the step, so a deploy never goes on
 * without the Portal knowing where it is.
 */

export const STEPS = new Set(['dispatch', 'convex', 'vercel', 'mac_build', 'mac_sign', 'mac_notarize', 'mac_publish']);
export const EVENTS = new Set([
  'started',
  ...[...STEPS].filter((step) => step !== 'dispatch').map((step) => `${step}_ok`),
  'failed',
]);

import { readFileSync } from 'node:fs';

/** The longest reason sent. The Portal keeps the same (DEPLOY_REASON_MAX). */
export const REASON_MAX = 500;

/** One line, at most REASON_MAX characters, or null. */
export function cleanReason(value) {
  if (typeof value !== 'string') return null;
  const line = value.replace(/\s+/g, ' ').trim().slice(0, REASON_MAX);
  return line || null;
}

/** The longest failed-step log sent, in UTF-8 bytes. The Portal keeps the same (DEPLOY_LOG_MAX_BYTES). */
export const LOG_MAX_BYTES = 4096;

/** What a masked token reads as. The Portal uses the same (DEPLOY_LOG_MASK). */
export const LOG_MASK = '[masked]';

/**
 * Anything that looks like a token, key or secret. The Portal masks with the
 * same patterns again (cleanFailureLog in apps/portal/convex/_lib/deploy.ts).
 * A commit sha (40 lower-case hex) is not masked.
 */
const TOKEN_PATTERNS = [
  /\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g,
  /\b(prod|preview|dev|project):[A-Za-z0-9_-]+\|[A-Za-z0-9+/=_-]{16,}/g,
  /\b(sk|pk|rk)_(live|test)_[A-Za-z0-9]{8,}/g,
  /\b(sk-[A-Za-z0-9_-]{16,})/g,
  /\b([A-Z0-9_]*(TOKEN|SECRET|KEY|PASSWORD|PASSWD)[A-Z0-9_]*)\s*[=:]\s*("[^"\n]*"|'[^'\n]*'|\S+)/gi,
  /\b(?=[A-Za-z0-9+/_-]*[A-Z])(?=[A-Za-z0-9+/_-]*[a-z])(?=[A-Za-z0-9+/_-]*[0-9])[A-Za-z0-9+/_-]{32,}={0,2}/g,
];

/** The text with every token-like value replaced by LOG_MASK. */
export function maskTokens(text) {
  let out = text;
  for (const pattern of TOKEN_PATTERNS) {
    out = out.replace(pattern, (match, ...groups) => {
      const name = typeof groups[0] === 'string' && /(TOKEN|SECRET|KEY|PASSWORD|PASSWD)/i.test(groups[0]) && /[=:]/.test(match) ? groups[0] : null;
      return name ? `${name}=${LOG_MASK}` : LOG_MASK;
    });
  }
  return out;
}

/** The last `max` UTF-8 bytes of `text`, never starting inside a character. */
export function tailBytes(text, max = LOG_MAX_BYTES) {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= max) return text;
  let start = bytes.length - max;
  while (start < bytes.length && (bytes[start] & 0xc0) === 0x80) start += 1;
  return bytes.subarray(start).toString('utf8');
}

/** A failed step's log: colours and control characters removed, tokens masked, the last LOG_MAX_BYTES bytes. Null when empty. */
export function cleanLog(value) {
  if (typeof value !== 'string') return null;
  const plain = value
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  const log = tailBytes(maskTokens(plain)).replace(/^\n+/, '').trimEnd();
  return log || null;
}

/** The failed step's log from the file DEPLOY_FAILURE_LOG_FILE names, or null. */
export function failureLog(env, readFile = (path) => readFileSync(path, 'utf8')) {
  const path = env.DEPLOY_FAILURE_LOG_FILE?.trim();
  if (!path) return null;
  try {
    return cleanLog(readFile(path));
  } catch {
    return null;
  }
}

/** The workflow run's log link, or null outside GitHub Actions. */
export function runUrl(env) {
  const direct = env.WORKFLOW_URL?.trim();
  if (direct) return direct;
  const server = env.GITHUB_SERVER_URL?.trim() || 'https://github.com';
  const repo = env.GITHUB_REPOSITORY?.trim();
  const run = env.GITHUB_RUN_ID?.trim();
  return repo && run ? `${server}/${repo}/actions/runs/${run}` : null;
}

/** The failure reason from the environment or the file it names, or null. */
export function failureReason(env, readFile = (path) => readFileSync(path, 'utf8')) {
  const direct = cleanReason(env.DEPLOY_FAILURE_REASON);
  if (direct) return direct;
  const path = env.DEPLOY_FAILURE_REASON_FILE?.trim();
  if (!path) return null;
  try {
    return cleanReason(readFile(path).split('\n').find((line) => line.trim()) ?? '');
  } catch {
    return null;
  }
}

function positiveInteger(value) {
  const text = value?.trim() ?? '';
  return /^[1-9][0-9]*$/.test(text) ? Number(text) : null;
}

export function reportBody(event, env, reason = null, log = null) {
  if (!EVENTS.has(event)) throw new Error(`Unknown event: ${event}`);
  const runId = env.DEPLOY_RUN_ID?.trim();
  const sha = env.DEPLOY_SHA?.trim();
  if (!runId || !sha) throw new Error('DEPLOY_RUN_ID and DEPLOY_SHA are required');
  const attempt = positiveInteger(env.DEPLOY_ATTEMPT);
  if (env.DEPLOY_ATTEMPT?.trim() && attempt == null) throw new Error('DEPLOY_ATTEMPT must be a whole number');
  const githubRunId = positiveInteger(env.GITHUB_RUN_ID);
  if (event === 'started' && githubRunId == null) throw new Error('GITHUB_RUN_ID is required for the started report');
  const step = env.DEPLOY_STEP?.trim();
  const url = runUrl(env);
  return {
    runId,
    sha,
    event,
    ...(attempt != null ? { attempt } : {}),
    ...(githubRunId != null ? { githubRunId } : {}),
    ...(event === 'failed' && step && STEPS.has(step) ? { step } : {}),
    ...(url ? { url } : {}),
    ...(event === 'failed' && cleanReason(reason) ? { reason: cleanReason(reason) } : {}),
    ...(event === 'failed' && cleanLog(log) ? { log: cleanLog(log) } : {}),
  };
}

async function send(event, env) {
  const url = env.DEPLOY_REPORT_URL?.trim();
  const secret = env.DEPLOY_REPORT_SECRET?.trim();
  if (!url || !secret) throw new Error('DEPLOY_REPORT_URL and DEPLOY_REPORT_SECRET are required');
  const failed = event === 'failed';
  const body = JSON.stringify(reportBody(event, env, failed ? failureReason(env) : null, failed ? failureLog(env) : null));
  let last = '';
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(15000),
      });
      if (response.ok) return;
      last = `HTTP ${response.status}`;
      // A refusal will not change on a retry.
      if (response.status >= 400 && response.status < 500) break;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
  }
  throw new Error(`The Portal did not accept the ${event} report: ${last}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  send(process.argv[2] ?? '', process.env).then(
    () => console.log(`Reported ${process.argv[2]}`),
    (error) => {
      console.error(error.message);
      process.exit(1);
    },
  );
}
