#!/usr/bin/env node
/**
 * Sends a test failure record to shared dev (Troubleshoot & fix proof). It
 * plays one recorded failed Deploy to main run against the run that
 * `deploys:seedTestFailureRun` seeded: started, Convex deployed, then Vercel
 * failed with the fixture log, so the run reads Partly deployed. It deploys
 * nothing, and never reaches production: any host but graceful-mastiff-960 is
 * refused before a request is made.
 *
 * Usage:
 *   npx convex run deploys:seedTestFailureRun '{"projectId":"<id>"}'   (shared dev)
 *   DEPLOY_TEST_SITE_URL=https://graceful-mastiff-960.convex.site \
 *   DEPLOY_REPORT_SECRET=<shared dev report secret> \
 *   DEPLOY_RUN_ID=<runId> DEPLOY_SHA=<sha> \
 *   node scripts/deploy-test-failure.mjs
 *
 * DEPLOY_TEST_LOG names another fixture log (default
 * scripts/fixtures/deploy-failed-vercel.log). The secret is read from the
 * environment and never printed.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanLog } from './deploy-report.mjs';

/** The only Convex deployment a test failure record may go to. */
export const SHARED_DEV = 'graceful-mastiff-960';
export const DEPLOY_RUN_PATH = '/deploy-run';
export const DEFAULT_LOG = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'deploy-failed-vercel.log');
export const TEST_REASON = 'Test failure record: Vercel build failed (Module not found)';
export const TEST_WORKFLOW_URL = 'https://github.com/warehauscollective/warehaus/actions/runs/0';

/** The report endpoint on shared dev, or an error. Only https on graceful-mastiff-960's own host. */
export function sharedDevEndpoint(siteUrl) {
  let url;
  try {
    url = new URL(String(siteUrl ?? '').trim());
  } catch {
    return { ok: false, error: 'DEPLOY_TEST_SITE_URL is not a URL' };
  }
  const allowed = new Set([`${SHARED_DEV}.convex.site`, `${SHARED_DEV}.convex.cloud`]);
  if (url.protocol !== 'https:' || !allowed.has(url.hostname)) {
    return { ok: false, error: `Refused: test failure records go to ${SHARED_DEV} only` };
  }
  return { ok: true, url: `https://${SHARED_DEV}.convex.site${DEPLOY_RUN_PATH}` };
}

/** The three reports, in order: started, Convex deployed, Vercel failed with the log. */
export function testReports(runId, sha, log) {
  const base = { runId, sha, url: TEST_WORKFLOW_URL };
  return [
    { ...base, event: 'started' },
    { ...base, event: 'convex_ok' },
    { ...base, event: 'failed', step: 'vercel', reason: TEST_REASON, ...(cleanLog(log) ? { log: cleanLog(log) } : {}) },
  ];
}

async function main(env) {
  const endpoint = sharedDevEndpoint(env.DEPLOY_TEST_SITE_URL);
  if (!endpoint.ok) throw new Error(endpoint.error);
  const secret = env.DEPLOY_REPORT_SECRET?.trim();
  const runId = env.DEPLOY_RUN_ID?.trim();
  const sha = env.DEPLOY_SHA?.trim();
  if (!secret) throw new Error('DEPLOY_REPORT_SECRET is required');
  if (!runId || !sha) throw new Error('DEPLOY_RUN_ID and DEPLOY_SHA are required (from deploys:seedTestFailureRun)');
  const log = readFileSync(env.DEPLOY_TEST_LOG?.trim() || DEFAULT_LOG, 'utf8');
  for (const body of testReports(runId, sha, log)) {
    const response = await fetch(endpoint.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`Shared dev refused the ${body.event} report: HTTP ${response.status}`);
    console.log(`Reported ${body.event}`);
  }
  console.log('Test failure record sent. Open the project page in the local preview.');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.env).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
