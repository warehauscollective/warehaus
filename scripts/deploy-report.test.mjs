import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { EVENTS, LOG_MAX_BYTES, REASON_MAX, STEPS, cleanLog, failureLog, failureReason, reportBody, runUrl } from './deploy-report.mjs';

const sha = 'a'.repeat(40);
const env = {
  DEPLOY_RUN_ID: 'k17run',
  DEPLOY_SHA: sha,
  DEPLOY_ATTEMPT: '2',
  GITHUB_RUN_ID: '9',
  WORKFLOW_URL: 'https://github.com/o/r/actions/runs/9',
};

test('every step the workflow reports is an event', () => {
  for (const event of ['started', 'convex_ok', 'vercel_ok', 'mac_build_ok', 'mac_sign_ok', 'mac_notarize_ok', 'mac_publish_ok', 'failed']) {
    assert.ok(EVENTS.has(event), event);
  }
  assert.ok(!EVENTS.has('dispatch_ok'));
});

test('the Mac app events carry the run, the commit, the attempt, the GitHub run id and the log link, and no step', () => {
  for (const event of ['mac_build_ok', 'mac_sign_ok', 'mac_notarize_ok', 'mac_publish_ok']) {
    assert.deepEqual(reportBody(event, { ...env, DEPLOY_STEP: 'mac_build' }), {
      runId: 'k17run',
      sha,
      event,
      attempt: 2,
      githubRunId: 9,
      url: env.WORKFLOW_URL,
    });
  }
});

test('a failure names the Mac app step that failed', () => {
  for (const step of ['mac_build', 'mac_sign', 'mac_notarize', 'mac_publish', 'dispatch', 'convex', 'vercel']) {
    assert.equal(reportBody('failed', { ...env, DEPLOY_STEP: step }).step, step);
  }
});

test('a failure with an unknown step leaves the step out', () => {
  assert.equal('step' in reportBody('failed', { ...env, DEPLOY_STEP: 'mac_staple' }), false);
});

test('a failure carries the Mac app failure reason, one line, and other events never do', () => {
  const body = reportBody('failed', { ...env, DEPLOY_STEP: 'mac_notarize' }, '  Apple notarization rejected\nthe build ');
  assert.equal(body.reason, 'Apple notarization rejected the build');
  assert.equal('reason' in reportBody('failed', { ...env, DEPLOY_STEP: 'mac_build' }, '   '), false);
  assert.equal('reason' in reportBody('mac_build_ok', env, 'x'), false);
  assert.equal(reportBody('failed', env, 'y'.repeat(400)).reason.length, 400);
  assert.equal(reportBody('failed', env, 'y'.repeat(900)).reason.length, REASON_MAX);
  assert.equal(REASON_MAX, 500);
});

test('the reason comes from the environment, or from the first line of the file it names', () => {
  assert.equal(failureReason({ DEPLOY_FAILURE_REASON: 'Signing failed.' }), 'Signing failed.');
  const files = { '/tmp/reason.txt': '\nThe Release build failed (xcodebuild).\nmore\n' };
  const read = (path) => {
    if (!(path in files)) throw new Error('missing');
    return files[path];
  };
  assert.equal(failureReason({ DEPLOY_FAILURE_REASON_FILE: '/tmp/reason.txt' }, read), 'The Release build failed (xcodebuild).');
  assert.equal(failureReason({ DEPLOY_FAILURE_REASON_FILE: '/tmp/none.txt' }, read), null);
  assert.equal(failureReason({}, read), null);
});

test('an unknown event or a missing run is refused', () => {
  assert.throws(() => reportBody('mac_staple_ok', env), /Unknown event/);
  assert.throws(() => reportBody('mac_build_ok', { DEPLOY_SHA: sha }), /required/);
});

test('every report carries the attempt and the GitHub run id; started needs the run id', () => {
  for (const event of EVENTS) {
    const body = reportBody(event, env);
    assert.equal(body.attempt, 2, event);
    assert.equal(body.githubRunId, 9, event);
  }
  const { GITHUB_RUN_ID: _, ...noRun } = env;
  assert.throws(() => reportBody('started', noRun), /GITHUB_RUN_ID/);
  assert.equal('githubRunId' in reportBody('failed', noRun), false);
  // A Portal from before the attempt input sends none: the report goes without it.
  assert.equal('attempt' in reportBody('started', { ...env, DEPLOY_ATTEMPT: '' }), false);
  assert.throws(() => reportBody('started', { ...env, DEPLOY_ATTEMPT: '1.5' }), /DEPLOY_ATTEMPT/);
  assert.throws(() => reportBody('started', { ...env, DEPLOY_ATTEMPT: '0' }), /DEPLOY_ATTEMPT/);
});

test('the workflow reports every Mac app stage and allows only known targets and steps', () => {
  const workflow = readFileSync(new URL('../.github/workflows/portal-deploy.yml', import.meta.url), 'utf8');
  for (const event of ['mac_build_ok', 'mac_sign_ok', 'mac_notarize_ok', 'mac_publish_ok', 'convex_ok', 'vercel_ok']) {
    assert.match(workflow, new RegExp(`deploy-report\\.mjs ${event}\\b`), event);
  }
  for (const step of ['mac_sign', 'mac_notarize', 'mac_publish', 'vercel']) {
    assert.match(workflow, new RegExp(`DEPLOY_STEP=${step}\\b`), step);
  }
  assert.match(workflow, /web\|mac\) ;;/);
  const skipList = [...STEPS].filter((step) => step !== 'dispatch').join('|');
  assert.ok(workflow.includes(`case "$step" in ${skipList}) ;;`), 'skip allow-list matches the report steps');
  assert.match(workflow, /group: portal-deploy\n/);
});

test('a Mac tests reason keeps the first failing test and error line whole', () => {
  const reason =
    'Mac tests: SupervisorTests.testRestartsAfterCrash: Tests/SupervisorTests/SupervisorTests.swift:42: error: -[SupervisorTests testRestartsAfterCrash] : XCTAssertEqual failed: ("stopped") is not equal to ("running")';
  assert.equal(reportBody('failed', { ...env, DEPLOY_STEP: 'mac_build' }, reason).reason, reason);
});

test('every report sends the run log link, from WORKFLOW_URL or from GitHub Actions', () => {
  const actions = { GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '42' };
  assert.equal(runUrl(actions), 'https://github.com/o/r/actions/runs/42');
  assert.equal(runUrl({ ...actions, WORKFLOW_URL: env.WORKFLOW_URL }), env.WORKFLOW_URL);
  assert.equal(runUrl({}), null);
  const bare = { DEPLOY_RUN_ID: 'k17run', DEPLOY_SHA: sha, ...actions };
  for (const event of EVENTS) {
    assert.equal(reportBody(event, bare).url, 'https://github.com/o/r/actions/runs/42', event);
    assert.equal(reportBody(event, env).url, env.WORKFLOW_URL, event);
  }
  for (const step of STEPS) {
    assert.equal(reportBody('failed', { ...bare, DEPLOY_STEP: step }, 'boom').url, 'https://github.com/o/r/actions/runs/42', step);
  }
});

test('the workflow sends the reason file and the run link to every report', () => {
  const workflow = readFileSync(new URL('../.github/workflows/portal-deploy.yml', import.meta.url), 'utf8');
  assert.match(workflow, /DEPLOY_FAILURE_REASON_FILE: apps\/mac\/build\/failure-reason\.txt/);
  assert.match(workflow, /WORKFLOW_URL: /);
});

test('a failure sends the failed step log: the last 4096 bytes, tokens masked', () => {
  const raw = `${'z'.repeat(6000)}\nAuthorization: Bearer abcdefghijklmnop1234\nVERCEL_TOKEN=Abc123def456ghi789jkl\n\u001b[31mError: build failed\u001b[0m\n`;
  const read = (path) => {
    if (path === '/tmp/deploy-vercel.log') return raw;
    throw new Error('ENOENT');
  };
  const log = failureLog({ DEPLOY_FAILURE_LOG_FILE: '/tmp/deploy-vercel.log' }, read);
  assert.ok(Buffer.byteLength(log, 'utf8') <= LOG_MAX_BYTES);
  assert.match(log, /Error: build failed$/);
  assert.ok(!log.includes('abcdefghijklmnop1234'));
  assert.ok(!log.includes('Abc123def456'));
  assert.match(log, /VERCEL_TOKEN=\[masked\]/);
  assert.equal(failureLog({ DEPLOY_FAILURE_LOG_FILE: '/tmp/none.log' }, read), null);
  assert.equal(failureLog({}, read), null);
  assert.ok(cleanLog('a'.repeat(40)).includes('a'.repeat(40)), 'a commit sha is kept');

  const body = reportBody('failed', { ...env, DEPLOY_STEP: 'vercel' }, 'Vercel build failed', log);
  assert.equal(body.log, log);
  assert.equal(reportBody('vercel_ok', env, null, log).log, undefined);
});

test('the web job tees Convex and Vercel to the log the failure report sends', () => {
  const workflow = readFileSync(new URL('../.github/workflows/portal-deploy.yml', import.meta.url), 'utf8');
  assert.match(workflow, /npx convex deploy --yes 2>&1 \| tee "\$RUNNER_TEMP\/deploy-convex\.log"/);
  assert.match(workflow, /\| tee "\$RUNNER_TEMP\/deploy-vercel\.log"/);
  assert.match(workflow, /log="\$RUNNER_TEMP\/deploy-\$DEPLOY_STEP\.log"/);
  assert.match(workflow, /export DEPLOY_FAILURE_LOG_FILE="\$log"/);
});
