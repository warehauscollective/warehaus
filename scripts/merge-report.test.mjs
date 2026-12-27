import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { reportBody } from './merge-report.mjs';

const env = {
  MERGE_MILESTONE_ID: 'k17abc',
  MERGE_ATTEMPT: '2',
  MERGE_PR_NUMBER: '241',
  GITHUB_RUN_ID: '9',
  WORKFLOW_URL: 'https://github.com/o/r/actions/runs/9',
};
const sha = 'a'.repeat(40);

test('started carries the milestone, the attempt, the pull request, the GitHub run id and the log link', () => {
  assert.deepEqual(reportBody('started', env), {
    milestoneId: 'k17abc',
    attempt: 2,
    event: 'started',
    prNumber: 241,
    githubRunId: 9,
    url: 'https://github.com/o/r/actions/runs/9',
  });
});

test('started never carries a sha, a kind or a reason', () => {
  const body = reportBody('started', {
    ...env,
    MERGE_COMMIT_SHA: sha,
    MERGE_FAILURE_KIND: 'conflict',
    MERGE_FAILURE_REASON: 'x',
  });
  assert.equal('sha' in body, false);
  assert.equal('kind' in body, false);
  assert.equal('reason' in body, false);
});

test('merged carries the merge commit sha', () => {
  assert.deepEqual(reportBody('merged', { ...env, MERGE_COMMIT_SHA: sha }), {
    milestoneId: 'k17abc',
    attempt: 2,
    event: 'merged',
    prNumber: 241,
    githubRunId: 9,
    sha,
    url: 'https://github.com/o/r/actions/runs/9',
  });
});

test('merged is refused without a full merge commit sha', () => {
  assert.throws(() => reportBody('merged', env), /MERGE_COMMIT_SHA/);
  assert.throws(() => reportBody('merged', { ...env, MERGE_COMMIT_SHA: 'abc123' }), /MERGE_COMMIT_SHA/);
});

test('failed carries the kind, the reason and the log link', () => {
  assert.deepEqual(
    reportBody('failed', {
      ...env,
      MERGE_FAILURE_KIND: 'conflict',
      MERGE_FAILURE_REASON: 'The branch conflicts with main.',
    }),
    {
      milestoneId: 'k17abc',
      attempt: 2,
      event: 'failed',
      prNumber: 241,
      githubRunId: 9,
      kind: 'conflict',
      reason: 'The branch conflicts with main.',
      url: 'https://github.com/o/r/actions/runs/9',
    },
  );
  assert.equal(reportBody('failed', { ...env, MERGE_FAILURE_KIND: 'checks' }).kind, 'checks');
  assert.equal(reportBody('failed', { ...env, MERGE_FAILURE_KIND: 'capacity' }).kind, 'capacity');
});

test('a failure with no kind, or one the workflow cannot name, is not blamed on the branch', () => {
  assert.equal(reportBody('failed', env).kind, 'workflow');
  assert.equal(reportBody('failed', { ...env, MERGE_FAILURE_KIND: 'dispatch' }).kind, 'workflow');
  assert.equal(reportBody('failed', { ...env, MERGE_FAILURE_KIND: 'anything' }).kind, 'workflow');
});

test('the reason is one line and bounded', () => {
  const body = reportBody('failed', { ...env, MERGE_FAILURE_REASON: `  two\nlines ${'x'.repeat(400)}` });
  assert.equal(body.reason.startsWith('two lines x'), true);
  assert.equal(body.reason.length, 300);
});

test('the milestone and a whole attempt are required, and the event is known', () => {
  assert.throws(() => reportBody('started', { ...env, MERGE_MILESTONE_ID: ' ' }), /MERGE_MILESTONE_ID/);
  assert.throws(() => reportBody('started', { ...env, MERGE_ATTEMPT: '1.5' }), /MERGE_ATTEMPT/);
  assert.throws(() => reportBody('started', { ...env, MERGE_ATTEMPT: '0' }), /MERGE_ATTEMPT/);
  assert.throws(() => reportBody('deployed', env), /Unknown event/);
});

test('started is refused without the GitHub run id; later reports send it when they have it', () => {
  const { GITHUB_RUN_ID: _, ...bare } = env;
  assert.throws(() => reportBody('started', bare), /GITHUB_RUN_ID/);
  assert.throws(() => reportBody('started', { ...env, GITHUB_RUN_ID: 'abc' }), /GITHUB_RUN_ID/);
  assert.equal('githubRunId' in reportBody('failed', bare), false);
  assert.equal(reportBody('failed', bare).attempt, 2);
});

// The secrets split of ADR-0009 amendment A2, held as absences in the workflow file.
const workflow = readFileSync(new URL('../.github/workflows/portal-merge.yml', import.meta.url), 'utf8');

function job(name) {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  assert.notEqual(start, -1, `job ${name}`);
  const rest = workflow.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z_-]+:\n/);
  const text = next === -1 ? rest : rest.slice(0, next + 1);
  // Comments say what a job must not do; only the job itself is checked.
  return text
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');
}

test('the jobs that run branch code hold no secret, no token, no environment and no cache', () => {
  for (const name of ['check', 'mac-check']) {
    const text = job(name);
    assert.doesNotMatch(text, /secrets\./);
    assert.doesNotMatch(text, /github\.token|GH_TOKEN|GITHUB_TOKEN/);
    assert.doesNotMatch(text, /^\s*environment:/m);
    assert.doesNotMatch(text, /^\s*cache:|actions\/cache/m);
    assert.doesNotMatch(text, /contents: write|pull-requests:/);
    assert.match(text, /persist-credentials: false/);
  }
  assert.match(job('check'), /npm ci/);
});

test('the Mac supervisor tests run on the merged code when the Mac app or the runner changes', () => {
  const mac = job('mac-check');
  const check = job('check');
  // Intel, where GitHub has macOS capacity; the jobs that build the shipped app stay on arm64.
  assert.match(mac, /runs-on: macos-15-intel$/m);
  // Linux decides whether the Mac tests are needed, so other merges never wait for a macOS machine.
  assert.match(check, /git diff --name-only "\$CHECK_MAIN"\.\.\.HEAD/);
  assert.match(check, /apps\/mac\/\|tools\/runner\/\|packages\/native-bridge\/swift\//);
  assert.match(check, /mac_needed: \$\{\{ steps\.paths\.outputs\.mac_needed \}\}/);
  assert.match(check, /CHECK_MAIN: \$\{\{ steps\.merge\.outputs\.main \}\}/);
  assert.match(mac, /if: needs\.start\.outputs\.merged_sha == '' && needs\.check\.outputs\.mac_needed == 'true'/);
  assert.doesNotMatch(mac, /git diff --name-only|steps\.paths/);
  assert.match(mac, /cd apps\/mac && swift test/);
  assert.match(mac, /Mac supervisor tests failed on the branch merged with main\./);
  assert.match(mac, /kind: \$\{\{ steps\.test\.outcome == 'failure' && 'checks'/);
  const merge = job('merge');
  assert.match(merge, /needs: \[start, check, mac-check\]/);
  // The Mac job tests the commits the check job picked, never its own read of main.
  assert.match(mac, /needs: \[start, check\]/);
  assert.match(mac, /ref: \$\{\{ needs\.check\.outputs\.head \}\}/);
  assert.doesNotMatch(mac, /rev-parse origin\/main|origin\/main\.\.\./);
  assert.match(mac, /merge --no-ff --no-edit "\$main"/);
  assert.match(mac, /main="\$CHECK_MAIN"/);
  assert.match(mac, /\[ "\$tree" = "\$CHECK_TREE" \] \|\| fail/);
  // A Mac test failure is a failed check: the Portal sends the milestone back to Building.
  assert.match(merge, /checks\) fail checks "\$\(printf '%s' "\$\{MAC_REASON/);
  // The merge pushes only the tree both check jobs tested.
  assert.match(merge, /"\$MAC_TREE" = "\$CHECK_TREE"/);
  // A skipped Mac job passes only when check said it was not needed for these commits.
  assert.match(merge, /MAC_NEEDED: \$\{\{ needs\.check\.outputs\.mac_needed \}\}/);
  assert.match(merge, /false\)\n[\s\S]*?\[ "\$MAC_RESULT" = "skipped" \] \|\| fail workflow/);
  assert.match(merge, /\*\) fail workflow "The check job did not say whether the Mac supervisor tests were needed/);
});

test('a Mac job that never got a machine is named, not blamed on the branch', () => {
  const mac = job('mac-check');
  const merge = job('merge');
  // The first step says the job started, so a job with no step run is told apart.
  const firstStep = mac.slice(mac.indexOf('    steps:\n'));
  assert.match(firstStep, /^ {4}steps:\n(?: {6}#.*\n)* {6}- name: Say the Mac job got a machine\n {8}id: started\n/);
  assert.match(mac, /started: \$\{\{ steps\.started\.outputs\.started \}\}/);
  assert.match(merge, /MAC_STARTED: \$\{\{ needs\.mac-check\.outputs\.started \}\}/);
  assert.match(
    merge,
    /\[ "\$MAC_STARTED" != "true" \] && \{ \[ "\$MAC_RESULT" = "cancelled" \] \|\| \[ "\$MAC_RESULT" = "failure" \]; \}/,
  );
  assert.match(merge, /fail capacity "GitHub did not give the Mac tests a machine\. Nothing merged\. Press Retry later\."/);
  // Named before the Mac kind is read, so a job with no steps is never reported as broken.
  assert.ok(merge.indexOf('fail capacity') < merge.indexOf('case "$MAC_KIND" in'));
});

test('the jobs that hold the secret never check out or install branch code', () => {
  for (const name of ['start', 'merge']) {
    const text = job(name);
    assert.match(text, /secrets\.DEPLOY_REPORT_SECRET/);
    assert.doesNotMatch(text, /^\s*ref:/m);
    assert.doesNotMatch(text, /npm |npx |git (checkout|fetch|merge|pull)/);
  }
});

test('the workflow starts only by dispatch and never deploys', () => {
  const triggers = workflow.slice(workflow.indexOf('\non:\n'), workflow.indexOf('\npermissions:'));
  assert.match(triggers, /^ {2}workflow_dispatch:/m);
  assert.doesNotMatch(triggers, /^ {2}(push|pull_request|pull_request_target|schedule|workflow_run|workflow_call):/m);
  assert.doesNotMatch(workflow, /convex deploy|vercel|CONVEX_DEPLOY_KEY|VERCEL_TOKEN/);
});
