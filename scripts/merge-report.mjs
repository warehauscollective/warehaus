#!/usr/bin/env node
/**
 * Reports one step of the portal-merge workflow to the Portal (ADR-0009,
 * decisions 7 to 13 and amendment A2).
 * Usage: node scripts/merge-report.mjs <started|merged|failed>
 *
 * Reads MERGE_REPORT_URL, DEPLOY_REPORT_SECRET, MERGE_MILESTONE_ID,
 * MERGE_ATTEMPT, MERGE_PR_NUMBER, MERGE_COMMIT_SHA, MERGE_FAILURE_KIND,
 * MERGE_FAILURE_REASON and WORKFLOW_URL from the environment, and
 * GITHUB_RUN_ID, which GitHub Actions sets. Every report carries the attempt
 * and the GitHub run id (ADR-0014); `started` is refused without the run id,
 * so the Portal can always ask GitHub whether the run is over. It merges and
 * deploys nothing. It only runs in a job that never checks out branch code.
 */

const EVENTS = new Set(['started', 'merged', 'failed']);
/** What the workflow can name. The Portal sets `dispatch` and `no_report` itself. */
const KINDS = new Set(['conflict', 'checks', 'capacity', 'workflow']);
const REASON_MAX = 300;

function positiveInteger(value) {
  const text = value?.trim() ?? '';
  return /^[1-9][0-9]*$/.test(text) ? Number(text) : null;
}

export function reportBody(event, env) {
  if (!EVENTS.has(event)) throw new Error(`Unknown event: ${event}`);
  const milestoneId = env.MERGE_MILESTONE_ID?.trim();
  const attempt = positiveInteger(env.MERGE_ATTEMPT);
  if (!milestoneId || attempt == null) throw new Error('MERGE_MILESTONE_ID and a whole MERGE_ATTEMPT are required');
  const prNumber = positiveInteger(env.MERGE_PR_NUMBER);
  const githubRunId = positiveInteger(env.GITHUB_RUN_ID);
  if (event === 'started' && githubRunId == null) throw new Error('GITHUB_RUN_ID is required for the started report');
  const body = {
    milestoneId,
    attempt,
    event,
    ...(prNumber != null ? { prNumber } : {}),
    ...(githubRunId != null ? { githubRunId } : {}),
  };
  if (event === 'merged') {
    const sha = env.MERGE_COMMIT_SHA?.trim() ?? '';
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('MERGE_COMMIT_SHA must be the full merge commit sha');
    body.sha = sha;
  }
  if (event === 'failed') {
    const kind = env.MERGE_FAILURE_KIND?.trim();
    // A kind this script does not know is never blamed on the branch.
    body.kind = kind && KINDS.has(kind) ? kind : 'workflow';
    const reason = env.MERGE_FAILURE_REASON?.replace(/\s+/g, ' ').trim();
    if (reason) body.reason = reason.slice(0, REASON_MAX);
  }
  if (env.WORKFLOW_URL) body.url = env.WORKFLOW_URL;
  return body;
}

async function send(event, env) {
  const url = env.MERGE_REPORT_URL?.trim();
  const secret = env.DEPLOY_REPORT_SECRET?.trim();
  if (!url || !secret) throw new Error('MERGE_REPORT_URL and DEPLOY_REPORT_SECRET are required');
  const body = JSON.stringify(reportBody(event, env));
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
