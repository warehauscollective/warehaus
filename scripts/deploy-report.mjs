#!/usr/bin/env node
/**
 * Reports one step of the portal-deploy workflow to the Portal (ADR-0009).
 * Usage: node scripts/deploy-report.mjs <event>
 * Events: started, convex_ok, vercel_ok, mac_build_ok, mac_sign_ok,
 * mac_notarize_ok, mac_publish_ok, failed.
 *
 * Reads DEPLOY_REPORT_URL, DEPLOY_REPORT_SECRET, DEPLOY_RUN_ID, DEPLOY_SHA,
 * DEPLOY_STEP and WORKFLOW_URL from the environment. It deploys nothing.
 * Every report carries the run log link: WORKFLOW_URL, or the one GitHub
 * Actions' own GITHUB_SERVER_URL, GITHUB_REPOSITORY and GITHUB_RUN_ID make.
 * A failure also sends its reason, one line: DEPLOY_FAILURE_REASON, or the
 * first line of the file DEPLOY_FAILURE_REASON_FILE names (the Mac app
 * scripts write apps/mac/build/failure-reason.txt). The Portal shows it on a
 * failed Mac app release.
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

export function reportBody(event, env, reason = null) {
  if (!EVENTS.has(event)) throw new Error(`Unknown event: ${event}`);
  const runId = env.DEPLOY_RUN_ID?.trim();
  const sha = env.DEPLOY_SHA?.trim();
  if (!runId || !sha) throw new Error('DEPLOY_RUN_ID and DEPLOY_SHA are required');
  const step = env.DEPLOY_STEP?.trim();
  const url = runUrl(env);
  return {
    runId,
    sha,
    event,
    ...(event === 'failed' && step && STEPS.has(step) ? { step } : {}),
    ...(url ? { url } : {}),
    ...(event === 'failed' && cleanReason(reason) ? { reason: cleanReason(reason) } : {}),
  };
}

async function send(event, env) {
  const url = env.DEPLOY_REPORT_URL?.trim();
  const secret = env.DEPLOY_REPORT_SECRET?.trim();
  if (!url || !secret) throw new Error('DEPLOY_REPORT_URL and DEPLOY_REPORT_SECRET are required');
  const body = JSON.stringify(reportBody(event, env, event === 'failed' ? failureReason(env) : null));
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
