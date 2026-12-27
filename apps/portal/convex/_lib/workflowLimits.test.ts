/**
 * The Portal never gives up on a workflow run before GitHub does (ADR-0014).
 * Reads portal-merge.yml, portal-deploy.yml and portal-review-preview.yml and
 * fails when a Portal deadline is shorter than the job limits it has to
 * cover:
 *
 * - the run window (counted from the started report) must cover the longest
 *   chain of jobs from the job that sends started to the end of the run;
 * - the start window (counted from dispatch) must cover the longest chain of
 *   jobs that run before it.
 *
 * A job the Portal's dispatch runs with no `timeout-minutes` counts as
 * GitHub's default of 360 minutes, so dropping a limit fails here too.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PREVIEW_BACKEND_WAIT_MS } from './previewRun';
import { START_WITHIN_MS, WORKFLOW_POLICIES, type WorkflowKind } from './workflowRun';

const MINUTE = 60_000;
const GITHUB_DEFAULT_TIMEOUT_MINUTES = 360;

type Job = { name: string; needs: string[]; timeoutMinutes: number; dispatched: boolean; body: string };

function readWorkflow(file: string): string {
  return readFileSync(fileURLToPath(new URL(`../../../../.github/workflows/${file}`, import.meta.url)), 'utf8');
}

/** The jobs of one workflow file, by a plain read of its two-space job keys. */
export function parseJobs(text: string): Job[] {
  const jobsAt = text.search(/^jobs:\s*$/m);
  assert.ok(jobsAt >= 0, 'workflow has no jobs block');
  const lines = text.slice(jobsAt).split('\n').slice(1);
  const jobs: Job[] = [];
  let current: { name: string; lines: string[] } | null = null;
  const close = () => {
    if (!current) return;
    const body = current.lines.join('\n');
    const needsLine = body.match(/^ {4}needs: *(.+)$/m)?.[1]?.trim();
    const needs = needsLine
      ? needsLine.replace(/^\[|\]$/g, '').split(',').map((name) => name.trim()).filter(Boolean)
      : [];
    const timeout = body.match(/^ {4}timeout-minutes: *(\d+) *$/m)?.[1];
    const condition = body.match(/^ {4}if: *(.+)$/m)?.[1] ?? '';
    // A job whose condition names pull_request but not workflow_dispatch never runs on the Portal's dispatch.
    const dispatched = !(/pull_request/.test(condition) && !/workflow_dispatch/.test(condition));
    jobs.push({
      name: current.name,
      needs,
      timeoutMinutes: timeout ? Number(timeout) : GITHUB_DEFAULT_TIMEOUT_MINUTES,
      dispatched,
      body,
    });
    current = null;
  };
  for (const line of lines) {
    if (/^\S/.test(line)) break;
    const key = line.match(/^ {2}([A-Za-z0-9_-]+):\s*$/);
    if (key) {
      close();
      current = { name: key[1]!, lines: [] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  close();
  return jobs;
}

/** Longest chain of job limits, in minutes, ending with `name` (inclusive). */
function chainTo(jobs: Map<string, Job>, name: string): number {
  const job = jobs.get(name);
  assert.ok(job, `no job ${name}`);
  return job.timeoutMinutes + Math.max(0, ...job.needs.map((need) => chainTo(jobs, need)));
}

type Limits = { beforeStarted: number; fromStarted: number; startedJob: string };

/** What the Portal's deadlines have to cover in one workflow, given the line that sends started. */
export function limitsOf(text: string, startedMarker: string): Limits {
  const all = parseJobs(text).filter((job) => job.dispatched);
  const jobs = new Map(all.map((job) => [job.name, job]));
  const started = all.filter((job) => job.body.includes(startedMarker));
  assert.equal(started.length, 1, `exactly one job sends "${startedMarker}"`);
  const startedJob = started[0]!;
  const dependsOnStarted = (job: Job): boolean =>
    job.name === startedJob.name || job.needs.some((need) => dependsOnStarted(jobs.get(need)!));
  // From started: the longest chain of the started job and every job after it.
  const after = all.filter(dependsOnStarted);
  const chainFrom = (job: Job): number =>
    job.timeoutMinutes +
    Math.max(0, ...job.needs.filter((need) => dependsOnStarted(jobs.get(need)!)).map((need) => chainFrom(jobs.get(need)!)));
  const fromStarted = Math.max(...after.map(chainFrom));
  const beforeStarted = Math.max(0, ...startedJob.needs.map((need) => chainTo(jobs, need)));
  return { beforeStarted, fromStarted, startedJob: startedJob.name };
}

const WORKFLOWS: { file: string; kind: WorkflowKind; started: string; startWithinMs: number }[] = [
  { file: 'portal-merge.yml', kind: 'merge', started: 'merge-report.mjs started', startWithinMs: START_WITHIN_MS },
  { file: 'portal-deploy.yml', kind: 'deploy', started: 'deploy-report.mjs started', startWithinMs: START_WITHIN_MS },
  {
    file: 'portal-review-preview.yml',
    kind: 'preview_build',
    started: 'review-preview.ts started',
    // previewRun.ts widens the start window for the backend job and its queue.
    startWithinMs: START_WITHIN_MS + PREVIEW_BACKEND_WAIT_MS,
  },
];

describe('Portal run deadlines against the workflow job limits', () => {
  for (const workflow of WORKFLOWS) {
    it(`${workflow.file}: the ${workflow.kind} windows cover every job limit`, () => {
      const limits = limitsOf(readWorkflow(workflow.file), workflow.started);
      const runWithin = WORKFLOW_POLICIES[workflow.kind].runWithinMs;
      assert.ok(
        runWithin >= limits.fromStarted * MINUTE,
        `${workflow.kind} run window ${runWithin / MINUTE} min is shorter than the ${limits.fromStarted} min of job limits from ${limits.startedJob}`,
      );
      assert.ok(
        workflow.startWithinMs >= limits.beforeStarted * MINUTE,
        `${workflow.kind} start window ${workflow.startWithinMs / MINUTE} min is shorter than the ${limits.beforeStarted} min of job limits before ${limits.startedJob}`,
      );
    });
  }

  it('today: merge 65 min, deploy 95 min, preview 20 min after started and 15 before', () => {
    assert.deepEqual(limitsOf(readWorkflow('portal-merge.yml'), 'merge-report.mjs started'), {
      beforeStarted: 0,
      fromStarted: 65,
      startedJob: 'start',
    });
    assert.deepEqual(limitsOf(readWorkflow('portal-deploy.yml'), 'deploy-report.mjs started'), {
      beforeStarted: 0,
      fromStarted: 95,
      startedJob: 'plan',
    });
    assert.deepEqual(limitsOf(readWorkflow('portal-review-preview.yml'), 'review-preview.ts started'), {
      beforeStarted: 15,
      fromStarted: 20,
      startedJob: 'preview',
    });
  });

  it('fails when a job limit grows past the run window, or a limit is dropped', () => {
    const merge = readWorkflow('portal-merge.yml');
    const longer = merge.replace(/^( {4}timeout-minutes: )30$/m, '$140');
    assert.equal(limitsOf(longer, 'merge-report.mjs started').fromStarted, 75);
    const longest = merge.replace(/^( {4}timeout-minutes: )30$/m, '$141');
    assert.ok(limitsOf(longest, 'merge-report.mjs started').fromStarted * MINUTE > WORKFLOW_POLICIES.merge.runWithinMs);
    const dropped = merge.replace(/^ {4}timeout-minutes: 10\n/m, '');
    assert.equal(
      limitsOf(dropped, 'merge-report.mjs started').fromStarted,
      5 + 20 + 30 + GITHUB_DEFAULT_TIMEOUT_MINUTES,
    );
  });
});
