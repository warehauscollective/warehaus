import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BLOCKED_CAUSES,
  DESIGN_CHECK_FINDING_MAX,
  DESIGN_CHECK_FRAMES,
  DESIGN_CHECK_KIND,
  DESIGN_CHECK_MAX_FINDINGS,
  DESIGN_CHECK_MAX_SCREENS,
  DESIGN_CHECK_PROTOCOL,
  DESIGN_CHECK_RESULTS,
  DESIGN_CHECK_SCREENSHOT_PATH,
  designCheckReport,
  FAILURE_OUTPUT_BYTES,
  GRILLING_KIND,
  DEPLOY_DIAGNOSIS_ACTION_MAX,
  DEPLOY_DIAGNOSIS_FILES_MAX,
  DEPLOY_DIAGNOSIS_PLAN_MAX,
  DEPLOY_DIAGNOSIS_STEPS_MAX,
  DEPLOY_DIAGNOSIS_SUMMARY_MAX,
  deployDiagnosis,
  RUN_KINDS,
  RUNNER_PATHS,
  RUNNER_PROTOCOL_HEADER,
  RUNNER_PROTOCOL_VERSION,
  RUN_CAUSES,
  RUN_USAGE_COUNTS,
  RUN_USAGE_PROTOCOL,
  LOCAL_PREVIEW_PROTOCOL,
  STOP_RUN_PROTOCOL,
  cleanupRequests,
  isMilestoneBranch,
  isRunKind,
  outputTail,
  runAgent,
  runnerClient,
  stopRequests,
  appUpdatePhase,
  APP_UPDATE_REASON_MAX,
  USAGE_LIMITS_PROTOCOL,
  RUNNER_SETUP_PROTOCOL,
  RUNNER_SETUP_KEYS_MAX,
  SETUP_RECIPE_PATH,
  runnerSetupReport,
  setupCheckFrom,
  USAGE_REASON_MAX,
  usageLimitsReport,
  ASSIST_KIND,
  assistOutcome,
  JOB_QUEUE_PROTOCOL,
  jobRef,
} from './index.mjs';

function recorder(status = 200, body = { ok: true }) {
  const seen = [];
  const fetch = async (url, init) => {
    // A screenshot travels as bytes, not JSON.
    seen.push({ url, init, body: typeof init.body === 'string' ? JSON.parse(init.body) : null });
    return new Response(JSON.stringify(body), { status });
  };
  return { seen, fetch };
}

describe('runner client', () => {
  it('posts with the runner token and id to the right path', async () => {
    const { seen, fetch } = recorder();
    const client = runnerClient({ url: 'https://portal.test///', token: 'tok', runnerId: 'mac', fetch });
    await client.failPlanning({ runId: 'r1', reason: 'No JSON' });
    assert.equal(seen[0].url, `https://portal.test${RUNNER_PATHS.complete}`);
    assert.equal(seen[0].init.headers.authorization, 'Bearer tok');
    assert.equal(seen[0].init.headers['x-runner-id'], 'mac');
    assert.deepEqual(seen[0].body, { runId: 'r1', kind: 'planning', reason: 'No JSON' });
  });

  it('leaves empty optional fields off a task completion', async () => {
    const { seen, fetch } = recorder();
    await runnerClient({ url: 'u', token: 't', runnerId: 'r', fetch }).completeTask({ runId: 'r1', status: 'failed', reason: 'x' });
    assert.deepEqual(seen[0].body, { runId: 'r1', status: 'failed', reason: 'x' });
  });

  it('releases a run with its reason and reset time', async () => {
    const { seen, fetch } = recorder();
    const api = runnerClient({ url: 'u', token: 't', runnerId: 'r', fetch });
    await api.release({ runId: 'r1', reason: 'Claude usage limit', until: 1_800_000_000_000 });
    await api.release({ runId: 'r2' });
    assert.deepEqual(seen.map((call) => [call.url, call.body]), [
      [`u${RUNNER_PATHS.release}`, { runId: 'r1', reason: 'Claude usage limit', until: 1_800_000_000_000 }],
      ['u/agent/release', { runId: 'r2' }],
    ]);
  });

  it('throws "<path>: <error>" on a refusal', async () => {
    const { fetch } = recorder(409, { error: 'Run is not yours' });
    await assert.rejects(runnerClient({ url: 'u', token: 't', runnerId: 'r', fetch }).claim({ mode: 'headless', repos: [] }), {
      message: '/agent/claim: Run is not yours',
      status: 409,
    });
  });

  it('sends a paused flag, run slots and an unpair call when asked', async () => {
    const { seen, fetch } = recorder();
    const api = runnerClient({ url: 'u', token: 't', runnerId: 'r', fetch });
    await api.claim({ mode: 'headless', repos: [], paused: true });
    await api.claim({ mode: 'headless', repos: [], slots: 3, held: ['run1'] });
    await api.ping({ paused: false });
    await api.ping({ held: ['run1', 'run2'] });
    await api.ping({ held: [] });
    await api.unpair();
    assert.deepEqual(seen.map((call) => [call.url, call.body]), [
      [`u${RUNNER_PATHS.claim}`, { mode: 'headless', repos: [], paused: true }],
      [`u${RUNNER_PATHS.claim}`, { mode: 'headless', repos: [], slots: 3, held: ['run1'] }],
      ['u/agent/ping', { paused: false }],
      // Protocol 4: the runs it holds, each getting a sign of life.
      ['u/agent/ping', { held: ['run1', 'run2'] }],
      ['u/agent/ping', {}],
      [`u${RUNNER_PATHS.unpair}`, {}],
    ]);
  });
});

// The contract for run usage (protocol 7): the model, effort and usage a run reports.
describe('run usage contract', () => {
  const usage = {
    model: 'claude-opus-5-5',
    inputTokens: 12,
    outputTokens: 340,
    cacheReadInputTokens: 5000,
    cacheCreationInputTokens: 800,
    costUsd: 0.42,
    durationMs: 61_000,
    numTurns: 9,
  };
  const agent = { model: 'claude-opus-5-5', effort: 'medium', usage };

  it('bumps the protocol for usage', () => {
    assert.ok(RUNNER_PROTOCOL_VERSION >= RUN_USAGE_PROTOCOL);
    assert.ok(RUN_USAGE_PROTOCOL > DESIGN_CHECK_PROTOCOL);
    assert.deepEqual(Object.keys(usage).filter((key) => key !== 'model'), [...RUN_USAGE_COUNTS]);
  });

  it('bumps the protocol for local previews', () => {
    assert.ok(RUNNER_PROTOCOL_VERSION >= LOCAL_PREVIEW_PROTOCOL);
    assert.ok(LOCAL_PREVIEW_PROTOCOL > RUN_USAGE_PROTOCOL);
    assert.equal(RUNNER_PATHS.localPreview, '/agent/local-preview');
  });

  it('reports a local preview state with its port or reason only', async () => {
    const { seen, fetch } = recorder();
    const api = runnerClient({ url: 'u', token: 't', runnerId: 'r', fetch });
    await api.localPreview({ milestoneId: 'm1', state: 'live', port: 3101 });
    await api.localPreview({ milestoneId: 'm1', state: 'stopped', reason: 'Stopped to make room for Two' });
    await api.localPreview({ milestoneId: 'm1', state: 'starting', port: null, reason: '' });
    assert.equal(seen[0].url, `u${RUNNER_PATHS.localPreview}`);
    assert.deepEqual(seen[0].body, { milestoneId: 'm1', state: 'live', port: 3101 });
    assert.deepEqual(seen[1].body, { milestoneId: 'm1', state: 'stopped', reason: 'Stopped to make room for Two' });
    assert.deepEqual(seen[2].body, { milestoneId: 'm1', state: 'starting' });
  });

  it('tidies the agent shape', () => {
    assert.deepEqual(runAgent(agent), agent);
    assert.deepEqual(runAgent({ model: 'opus', effort: 'high' }), { model: 'opus', effort: 'high' });
    assert.deepEqual(runAgent({ model: 'opus', usage: { inputTokens: -1, outputTokens: Number.NaN, costUsd: '1', numTurns: 2, extra: 1 } }), {
      model: 'opus',
      usage: { numTurns: 2 },
    });
    assert.deepEqual(runAgent({ model: '--flag', effort: 'low' }), { effort: 'low' });
    assert.equal(runAgent(null), null);
    assert.equal(runAgent({ usage }), null);
  });

  it('sends agent with every result, and leaves it off when there is none', async () => {
    const { seen, fetch } = recorder();
    const api = runnerClient({ url: 'u', token: 't', runnerId: 'r', fetch });
    await api.completeTask({ runId: 'r1', status: 'done', commitSha: 'abc1234', agent });
    await api.writeTasks({ runId: 'r2', tasks: [{ title: 'One' }], agent });
    await api.failPlanning({ runId: 'r3', reason: 'No JSON', agent: { model: 'opus', effort: 'low' } });
    await api.release({ runId: 'r4', agent });
    await api.failDesignCheck({ runId: 'r5', reason: 'No build', agent });
    await api.completeTask({ runId: 'r6', status: 'done' });
    assert.deepEqual(seen[0].body, { runId: 'r1', status: 'done', commitSha: 'abc1234', agent });
    assert.deepEqual(seen[1].body, { runId: 'r2', tasks: [{ title: 'One' }], agent });
    assert.deepEqual(seen[2].body, { runId: 'r3', kind: 'planning', reason: 'No JSON', agent: { model: 'opus', effort: 'low' } });
    assert.deepEqual(seen[3].body, { runId: 'r4', agent });
    assert.deepEqual(seen[4].body, { runId: 'r5', kind: DESIGN_CHECK_KIND, reason: 'No build', agent });
    assert.deepEqual(seen[5].body, { runId: 'r6', status: 'done' });
  });

  it('sends agent with a design check report, outside the report itself', async () => {
    const { seen, fetch } = recorder();
    const screens = [{ screen: 'review-card' }];
    const screenshots = DESIGN_CHECK_FRAMES.map((frame) => ({ screen: 'review-card', frame: frame.id }));
    await runnerClient({ url: 'u', token: 't', runnerId: 'r', fetch }).reportDesignCheck({
      runId: 'r1',
      result: 'pass',
      screens,
      findings: [],
      screenshots,
      agent,
    });
    assert.equal(seen[0].body.kind, DESIGN_CHECK_KIND);
    assert.equal(seen[0].body.result, 'pass');
    assert.deepEqual(seen[0].body.agent, agent);
  });
});

// The contract for run troubleshooting (protocol 5): what the runner sends
// with a result, and what the Portal's answer to a sign of life may ask.
describe('run troubleshooting contract', () => {
  const api = (fetch) => runnerClient({ url: 'u', token: 't', runnerId: 'r', fetch });

  it('speaks a version that honours stop', async () => {
    const { seen, fetch } = recorder();
    await api(fetch).ping({ held: ['run1'] });
    assert.equal(seen[0].init.headers[RUNNER_PROTOCOL_HEADER], String(RUNNER_PROTOCOL_VERSION));
    assert.ok(RUNNER_PROTOCOL_VERSION >= STOP_RUN_PROTOCOL);
  });

  it('names the causes: the runner reports two, the Portal adds stalled', () => {
    assert.deepEqual([...RUN_CAUSES], ['needs_input', 'failed']);
    assert.deepEqual([...BLOCKED_CAUSES], ['needs_input', 'failed', 'stalled']);
  });

  it('sends the cause with a blocked or failed result, and never with done', async () => {
    const { seen, fetch } = recorder();
    await api(fetch).completeTask({ runId: 'r1', status: 'blocked', reason: 'Which font?', cause: 'needs_input' });
    await api(fetch).completeTask({ runId: 'r2', status: 'failed', reason: 'No commit', cause: 'failed' });
    await api(fetch).completeTask({ runId: 'r3', status: 'done', commitSha: 'abc', cause: 'failed' });
    assert.deepEqual(seen.map((call) => call.body), [
      { runId: 'r1', status: 'blocked', reason: 'Which font?', cause: 'needs_input' },
      { runId: 'r2', status: 'failed', reason: 'No commit', cause: 'failed' },
      { runId: 'r3', status: 'done', commitSha: 'abc' },
    ]);
  });

  it('sends agent output on a failed result only, cut to the last 4 KB', async () => {
    const { seen, fetch } = recorder();
    const long = `${'a'.repeat(6000)}the end`;
    await api(fetch).completeTask({ runId: 'r1', status: 'failed', reason: 'x', cause: 'failed', output: long });
    await api(fetch).completeTask({ runId: 'r2', status: 'blocked', reason: 'x', cause: 'needs_input', output: long });
    await api(fetch).completeTask({ runId: 'r3', status: 'done', commitSha: 'abc', output: long });
    await api(fetch).completeTask({ runId: 'r4', status: 'failed', reason: 'x', cause: 'failed', output: '' });
    assert.equal(seen[0].body.output.length, FAILURE_OUTPUT_BYTES);
    assert.ok(seen[0].body.output.endsWith('the end'));
    for (const call of seen.slice(1)) assert.equal('output' in call.body, false);
  });

  it('cuts output by bytes without splitting a character', () => {
    assert.equal(outputTail('short'), 'short');
    assert.equal(outputTail(null), '');
    // Each é is two bytes: 5 bytes fit two whole ones, and the half character goes.
    assert.equal(outputTail('ééééé', 5), 'éé');
    const tail = outputTail(`${'✓'.repeat(3000)}`);
    assert.ok(new TextEncoder().encode(tail).length <= FAILURE_OUTPUT_BYTES);
    assert.equal(tail.includes('\uFFFD'), false);
  });

  it('sends the Mac app update phase with a ping, cleaned', async () => {
    const { seen, fetch } = recorder();
    await api(fetch).ping({ appVersion: '1.1', appUpdate: { phase: 'ready', version: ' 1.2 ', extra: 'x' } });
    assert.deepEqual(seen[0].body.appUpdate, { phase: 'ready', version: '1.2' });
    await api(fetch).ping({ appUpdate: { phase: 'sideways' } });
    assert.equal('appUpdate' in seen[1].body, false);
    await api(fetch).ping({});
    assert.equal('appUpdate' in seen[2].body, false);
  });

  it('reads an update phase: version only while one is on its way in, reason only on failed', () => {
    assert.deepEqual(appUpdatePhase({ phase: 'up-to-date', version: '1.2', reason: 'x' }), { phase: 'up-to-date' });
    assert.deepEqual(appUpdatePhase({ phase: 'downloading', version: '1.2.3' }), { phase: 'downloading', version: '1.2.3' });
    assert.deepEqual(appUpdatePhase({ phase: 'installing', version: '1.2' }), { phase: 'installing', version: '1.2' });
    assert.equal(appUpdatePhase({ phase: 'ready' }), null);
    assert.equal(appUpdatePhase({ phase: 'ready', version: 'dev' }), null);
    assert.deepEqual(appUpdatePhase({ phase: 'failed', reason: ' the download\ndidn\'t match ' }), { phase: 'failed', reason: "the download didn't match" });
    assert.deepEqual(appUpdatePhase({ phase: 'failed' }), { phase: 'failed' });
    assert.equal(appUpdatePhase({ phase: 'failed', reason: 'x'.repeat(500) }).reason.length, APP_UPDATE_REASON_MAX);
    assert.deepEqual(appUpdatePhase({ phase: 'not-writable' }), { phase: 'not-writable' });
    for (const bad of [null, undefined, 'ready', 7, {}, { phase: 'READY', version: '1.2' }]) assert.equal(appUpdatePhase(bad), null);
  });

  it('reads the runs to stop from the answer to a ping or a claim', async () => {
    const { fetch } = recorder(200, { ok: true, stop: ['run1', 'run1', '', 7, 'run2'] });
    assert.deepEqual(stopRequests(await api(fetch).ping({ held: ['run1', 'run2'] })), ['run1', 'run2']);
    assert.deepEqual(stopRequests(await api(fetch).claim({ mode: 'headless', repos: [], held: ['run1'] })), ['run1', 'run2']);
    // A Portal that predates stop, or has nothing to stop, asks nothing.
    for (const reply of [{ ok: true }, { stop: 'run1' }, { stop: null }, null, undefined, 'stop']) {
      assert.deepEqual(stopRequests(reply), []);
    }
  });

  it('reads the merged branches to clean up, and drops anything that is not one', async () => {
    const good = { milestoneId: 'm1', repo: 'owner/name', branch: 'milestone/shipped-status-trigger', mergedAt: 1_700_000_000_000 };
    const { fetch } = recorder(200, {
      ok: true,
      cleanup: [
        good,
        { ...good, extra: 'ignored' },
        { ...good, milestoneId: 'm2', branch: 'main' },
        { ...good, milestoneId: 'm3', mergedAt: null },
        { ...good, milestoneId: 'm4', repo: '' },
        { ...good, milestoneId: '' },
        'milestone/x',
        null,
      ],
    });
    assert.deepEqual(cleanupRequests(await api(fetch).ping()), [good]);
    for (const reply of [{ ok: true }, { cleanup: good }, { cleanup: null }, null, undefined]) assert.deepEqual(cleanupRequests(reply), []);
  });

  it('reports a branch cleaned or kept', async () => {
    const { seen, fetch } = recorder();
    await api(fetch).branchCleanup({ milestoneId: 'm1', status: 'cleaned', removed: true });
    await api(fetch).branchCleanup({ milestoneId: 'm1', status: 'cleaned', removed: false });
    await api(fetch).branchCleanup({ milestoneId: 'm1', status: 'kept', reason: 'The worktree has uncommitted changes' });
    assert.equal(RUNNER_PATHS.branchCleanup, '/agent/branch-cleanup');
    for (const call of seen) assert.ok(call.url.endsWith(RUNNER_PATHS.branchCleanup));
    assert.deepEqual(seen.map((call) => call.body), [
      { milestoneId: 'm1', status: 'cleaned', removed: true },
      { milestoneId: 'm1', status: 'cleaned' },
      { milestoneId: 'm1', status: 'kept', reason: 'The worktree has uncommitted changes' },
    ]);
  });
});

// The contract for the design check job (protocol 6): a new kind of answer to
// a claim, and how the runner ends one that could not run.
describe('design check contract', () => {
  const api = (fetch) => runnerClient({ url: 'u', token: 't', runnerId: 'r', fetch });

  it('speaks a version that takes design checks', async () => {
    const { seen, fetch } = recorder();
    await api(fetch).claim({ mode: 'headless', repos: [] });
    assert.equal(DESIGN_CHECK_PROTOCOL, 6);
    assert.ok(RUNNER_PROTOCOL_VERSION >= DESIGN_CHECK_PROTOCOL);
    assert.equal(seen[0].init.headers[RUNNER_PROTOCOL_HEADER], String(RUNNER_PROTOCOL_VERSION));
    // The claim request itself is unchanged: the version alone says the runner takes the new kind.
    assert.deepEqual(seen[0].body, { mode: 'headless', repos: [] });
  });

  it('names the job kinds, and tells a job from nothing to do', () => {
    assert.deepEqual([...RUN_KINDS], ['planning', 'task', 'build', 'design_check', 'grilling', 'deploy_resolve']);
    assert.equal(DESIGN_CHECK_KIND, 'design_check');
    for (const kind of RUN_KINDS) assert.equal(isRunKind(kind), true);
    for (const kind of ['none', 'deploy', '', null, undefined, 7]) assert.equal(isRunKind(kind), false);
  });

  it('checks Dark and Light at 1440 and 390, in the order the Portal shows them', () => {
    assert.deepEqual(
      DESIGN_CHECK_FRAMES.map((frame) => [frame.id, frame.width, frame.theme, frame.label]),
      [
        ['1440-dark', 1440, 'dark', '1440 Dark'],
        ['1440-light', 1440, 'light', '1440 Light'],
        ['390-dark', 390, 'dark', '390 Dark'],
        ['390-light', 390, 'light', '390 Light'],
      ],
    );
    assert.throws(() => DESIGN_CHECK_FRAMES.push({}));
  });

  it('ends a check that could not run through /agent/complete, like a failed plan', async () => {
    const { seen, fetch } = recorder();
    await api(fetch).failDesignCheck({ runId: 'r1', reason: 'The build did not start' });
    assert.equal(seen[0].url, `u${RUNNER_PATHS.complete}`);
    assert.deepEqual(seen[0].body, { runId: 'r1', kind: 'design_check', reason: 'The build did not start' });
  });

  const shots = (screen, ids = {}) =>
    DESIGN_CHECK_FRAMES.map((frame) => ({ screen, frame: frame.id, ...(ids[frame.id] ? { storageId: ids[frame.id] } : {}) }));

  it('accepts a pass with no findings and a fail with some', () => {
    const pass = designCheckReport({
      result: 'pass',
      commit: 'ABC1234',
      screens: [{ screen: 'milestone-overview', path: '/projects/p1/milestones/m1', figma: 'https://www.figma.com/design/k/f?node-id=1-2' }],
      findings: [],
      screenshots: shots('milestone-overview', { '1440-dark': 'st1' }),
    });
    assert.equal(pass.ok, true);
    assert.equal(pass.report.commit, 'abc1234');
    assert.deepEqual(pass.report.screenshots[0], { screen: 'milestone-overview', frame: '1440-dark', storageId: 'st1' });
    assert.deepEqual(pass.report.screenshots.map((shot) => shot.frame), ['1440-dark', '1440-light', '390-dark', '390-light']);

    const failed = designCheckReport({
      result: 'fail',
      screens: [{ screen: 'review-card' }],
      findings: [{ frame: '390-light', screen: 'review-card', text: '  Sheet corner radius is 12,\n Figma has 18 ' }],
      screenshots: shots('review-card'),
    });
    assert.equal(failed.ok, true);
    assert.deepEqual(failed.report.findings, [{ frame: '390-light', screen: 'review-card', text: 'Sheet corner radius is 12, Figma has 18' }]);
    assert.equal('commit' in failed.report, false);
  });

  it('keeps the task a finding revises, and drops anything that is not a task number', () => {
    const finding = { frame: '390-light', screen: 'a', text: 'Wrong radius' };
    const tasks = [4, 0, 1.5, '4', 1000, undefined].map((task) => {
      const checked = designCheckReport({ result: 'fail', screens: [{ screen: 'a' }], findings: [{ ...finding, task }], screenshots: shots('a') });
      assert.equal(checked.ok, true);
      return checked.report.findings[0].task;
    });
    assert.deepEqual(tasks, [4, undefined, undefined, undefined, undefined, undefined]);
  });

  it('refuses a report that does not hold together', () => {
    const base = { result: 'pass', screens: [{ screen: 'a' }], findings: [], screenshots: shots('a') };
    const finding = { frame: '1440-dark', screen: 'a', text: 'Focus ring is missing on the Approve button' };
    const bad = [
      null,
      { ...base, result: 'maybe' },
      { ...base, screens: [] },
      { ...base, screens: [{ screen: 'Not A Slug' }] },
      { ...base, screens: [{ screen: 'a' }, { screen: 'a' }] },
      { ...base, screens: Array.from({ length: DESIGN_CHECK_MAX_SCREENS + 1 }, (_, n) => ({ screen: `s${n}` })) },
      // The result and the findings disagree.
      { ...base, findings: [finding] },
      { ...base, result: 'fail' },
      { ...base, result: 'fail', findings: [{ ...finding, frame: '1024-dark' }] },
      { ...base, result: 'fail', findings: [{ ...finding, screen: 'b' }] },
      { ...base, result: 'fail', findings: [{ ...finding, text: ' ' }] },
      { ...base, result: 'fail', findings: [{ ...finding, text: 'x'.repeat(DESIGN_CHECK_FINDING_MAX + 1) }] },
      { ...base, result: 'fail', findings: Array.from({ length: DESIGN_CHECK_MAX_FINDINGS + 1 }, () => finding) },
      // One of the four frames has no screenshot.
      { ...base, screenshots: shots('a').slice(1) },
      { ...base, screenshots: 'none' },
    ];
    for (const report of bad) assert.equal(designCheckReport(report).ok, false, JSON.stringify(report)?.slice(0, 80));
    assert.deepEqual([...DESIGN_CHECK_RESULTS], ['pass', 'fail']);
  });

  it('sends each screenshot as the raw PNG, named by run, screen and frame', async () => {
    const { seen, fetch } = recorder(200, { storageId: 'st1' });
    const bytes = new Uint8Array([137, 80, 78, 71]);
    const answer = await api(fetch).uploadDesignCheckScreenshot({ runId: 'r1', screen: 'review-card', frame: '390-dark', bytes });
    assert.equal(answer.storageId, 'st1');
    assert.equal(seen[0].url, `u${DESIGN_CHECK_SCREENSHOT_PATH}?runId=r1&screen=review-card&frame=390-dark`);
    assert.equal(seen[0].init.headers['content-type'], 'image/png');
    assert.equal(seen[0].init.headers.authorization, 'Bearer t');
    assert.equal(seen[0].init.body, bytes);
  });

  it('ends a check that ran through /agent/complete, with its result', async () => {
    const { seen, fetch } = recorder();
    await api(fetch).reportDesignCheck({
      runId: 'r1',
      result: 'fail',
      commit: 'abc1234',
      screens: [{ screen: 'review-card' }],
      findings: [{ frame: '1440-dark', screen: 'review-card', text: 'Focus ring is missing on the Approve button' }],
      screenshots: shots('review-card'),
    });
    assert.equal(seen[0].url, `u${RUNNER_PATHS.complete}`);
    assert.deepEqual(seen[0].body, {
      runId: 'r1',
      kind: 'design_check',
      result: 'fail',
      commit: 'abc1234',
      screens: [{ screen: 'review-card' }],
      findings: [{ frame: '1440-dark', screen: 'review-card', text: 'Focus ring is missing on the Approve button' }],
      screenshots: shots('review-card'),
    });
    // A report that is not well formed never leaves the runner.
    assert.throws(() => api(fetch).reportDesignCheck({ runId: 'r2', result: 'pass', screens: [], findings: [], screenshots: [] }));
    assert.equal(seen.length, 1);
  });
});

describe('deploy diagnosis contract', () => {
  const diagnosis = { category: 'transient', summary: 'npm timed out.', nextAction: 'Press Retry.' };

  it('keeps the three fields on one line each, within their limits', () => {
    assert.deepEqual(deployDiagnosis({ ...diagnosis, summary: ' npm\n timed out. ', extra: 1 }), { ok: true, diagnosis });
    const long = deployDiagnosis({ ...diagnosis, summary: 'x'.repeat(5000), nextAction: 'y'.repeat(5000) });
    assert.equal(long.diagnosis.summary.length, DEPLOY_DIAGNOSIS_SUMMARY_MAX);
    assert.equal(long.diagnosis.nextAction.length, DEPLOY_DIAGNOSIS_ACTION_MAX);
  });

  it('refuses an unknown category and a missing summary or next action', () => {
    for (const bad of [null, [], 'x', {}, { ...diagnosis, category: 'deploy' }, { ...diagnosis, summary: '' }, { ...diagnosis, nextAction: 3 }]) {
      assert.equal(deployDiagnosis(bad).ok, false);
    }
  });

  it('keeps a code fix plan with its line breaks, and only repository paths, capped', () => {
    const files = ['apps/portal/convex/deploys.ts', './scripts/deploy-report.mjs', '/etc/passwd', '../x', 'https://x.y/z', 'a//b', 7, 'apps/portal/convex/deploys.ts'];
    const read = deployDiagnosis({ ...diagnosis, category: 'code_fix', plan: ' 1. Send mac_version.\r\n\n\n\n2. Add a test. ', expectedFiles: files, manualSteps: ['dropped'] });
    assert.deepEqual(read, {
      ok: true,
      diagnosis: {
        ...diagnosis,
        category: 'code_fix',
        plan: '1. Send mac_version.\n\n2. Add a test.',
        expectedFiles: ['apps/portal/convex/deploys.ts', 'scripts/deploy-report.mjs'],
      },
    });
    const many = deployDiagnosis({ ...diagnosis, category: 'code_fix', plan: 'p'.repeat(9000), expectedFiles: Array.from({ length: 50 }, (_, i) => `f${i}.ts`) });
    assert.equal(many.diagnosis.plan.length, DEPLOY_DIAGNOSIS_PLAN_MAX);
    assert.equal(many.diagnosis.expectedFiles.length, DEPLOY_DIAGNOSIS_FILES_MAX);
    assert.deepEqual(deployDiagnosis({ ...diagnosis, category: 'code_fix', plan: 'Fix it.' }).diagnosis.expectedFiles, []);
  });

  it('keeps manual steps unnumbered and capped, and drops plan fields from other categories', () => {
    const read = deployDiagnosis({ ...diagnosis, category: 'operator', manualSteps: ['1. Open GitHub settings.', ' Step 2: Add\n the secret ', '', 3], plan: 'x' });
    assert.deepEqual(read.diagnosis, { ...diagnosis, category: 'operator', manualSteps: ['Open GitHub settings.', 'Add the secret'] });
    const many = deployDiagnosis({ ...diagnosis, category: 'operator', manualSteps: Array.from({ length: 30 }, (_, i) => `Do ${i}`) });
    assert.equal(many.diagnosis.manualSteps.length, DEPLOY_DIAGNOSIS_STEPS_MAX);
    assert.deepEqual(deployDiagnosis({ ...diagnosis, plan: 'x', manualSteps: ['y'], expectedFiles: ['z'] }).diagnosis, diagnosis);
  });

  it('refuses a code fix with no plan and an operator diagnosis with no steps', () => {
    for (const bad of [{ category: 'code_fix' }, { category: 'code_fix', plan: '  ' }, { category: 'operator' }, { category: 'operator', manualSteps: [' ', null] }]) {
      assert.equal(deployDiagnosis({ ...diagnosis, ...bad }).ok, false);
    }
  });
});

describe('grilling contract', () => {
  const api = (fetch) => runnerClient({ url: 'u', token: 't', runnerId: 'r', fetch });
  const question = { id: 'q1', title: 'Audience', question: 'Who is it for?', recommended: 'Staff' };

  it('asks for grilling turns only when the runner says it takes them', async () => {
    const { seen, fetch } = recorder();
    await api(fetch).claim({ mode: 'headless', repos: [], grilling: true });
    await api(fetch).claim({ mode: 'headless', repos: [] });
    await api(fetch).claim({ mode: 'headless', repos: [], grilling: false });
    assert.deepEqual(seen[0].body, { mode: 'headless', repos: [], grilling: true });
    assert.deepEqual(seen[1].body, { mode: 'headless', repos: [] });
    assert.deepEqual(seen[2].body, { mode: 'headless', repos: [] });
    assert.equal(GRILLING_KIND, 'grilling');
    assert.equal(isRunKind(GRILLING_KIND), true);
  });

  it('reports a round of questions to the grill round path, with saves and agent', async () => {
    const { seen, fetch } = recorder();
    const agent = { model: 'claude-opus-5-5', effort: 'high' };
    await api(fetch).reportGrillRound({ runId: 'g1', questions: [question], saves: { brief: 'So far' }, agent });
    assert.equal(seen[0].url, `u${RUNNER_PATHS.grillRound}`);
    assert.equal(RUNNER_PATHS.grillRound, '/agent/grill-round');
    assert.deepEqual(seen[0].body, { runId: 'g1', questions: [question], saves: { brief: 'So far' }, agent });
  });

  it('reports done with its summary and leaves questions off', async () => {
    const { seen, fetch } = recorder();
    await api(fetch).reportGrillRound({ runId: 'g1', done: true, summary: 'Settled', questions: [question] });
    assert.deepEqual(seen[0].body, { runId: 'g1', done: true, summary: 'Settled' });
  });

  it('ends a grilling turn that could not finish through /agent/complete', async () => {
    const { seen, fetch } = recorder();
    await api(fetch).failGrilling({ runId: 'g1', reason: 'No JSON' });
    assert.equal(seen[0].url, `u${RUNNER_PATHS.complete}`);
    assert.deepEqual(seen[0].body, { runId: 'g1', kind: 'grilling', reason: 'No JSON' });
  });
});

describe('milestone branch', () => {
  it('accepts milestone/<slug> only', () => {
    assert.equal(isMilestoneBranch('milestone/launch-site'), true);
    assert.equal(isMilestoneBranch('main'), false);
    assert.equal(isMilestoneBranch('milestone/Bad'), false);
    assert.equal(isMilestoneBranch(null), false);
  });
});

describe('Cursor key block reason', () => {
  it('names the Mac, says what to do, and is recognised', async () => {
    const { cursorKeyBlockReason, isCursorKeyBlock } = await import('./index.mjs');
    const missing = cursorKeyBlockReason('missing', 'maya-mbp-prod');
    const rejected = cursorKeyBlockReason('rejected', 'maya-mbp-prod');
    assert.match(missing, /^No Cursor key on maya-mbp-prod\. Enter it in the Warehaus Runner app/);
    assert.match(rejected, /^Cursor rejected the key on maya-mbp-prod\. Replace it in the Warehaus Runner app/);
    assert.equal(isCursorKeyBlock(missing), true);
    assert.equal(isCursorKeyBlock(rejected), true);
    assert.equal(isCursorKeyBlock('The Cursor agent stopped'), false);
    assert.equal(isCursorKeyBlock(null), false);
  });
});

describe('usage limits (protocol 9)', () => {
  const resetIso = '2026-12-20T22:00:00.000Z';
  const resetMs = Date.parse(resetIso);

  it('bumps the protocol for usage limits', () => {
    assert.ok(RUNNER_PROTOCOL_VERSION >= USAGE_LIMITS_PROTOCOL);
    assert.equal(USAGE_LIMITS_PROTOCOL, 9);
    assert.ok(USAGE_LIMITS_PROTOCOL > LOCAL_PREVIEW_PROTOCOL);
  });

  it('keeps the collector report, with resetsAt as epoch ms', () => {
    const report = usageLimitsReport({
      claude: {
        limits: [
          { window: 'five_hour', usedPercent: 59, resetsAt: resetIso },
          { window: 'seven_day', usedPercent: 23, resetsAt: null },
        ],
      },
      cursor: { unavailable: true, reason: 'Cursor has no reliable usage source on the runner' },
      collectedAt: '2026-12-20T18:00:00.000Z',
    });
    assert.deepEqual(report, {
      claude: {
        limits: [
          { window: 'five_hour', usedPercent: 59, resetsAt: resetMs },
          { window: 'seven_day', usedPercent: 23, resetsAt: null },
        ],
      },
      cursor: { unavailable: true, reason: 'Cursor has no reliable usage source on the runner' },
    });
  });

  it('drops unknown tools and windows, clamps the percent and keeps only a number for resetsAt', () => {
    const report = usageLimitsReport({
      claude: {
        limits: [
          { window: 'five_hour', usedPercent: 140, resetsAt: resetMs, extra: 1 },
          { window: 'five_hour', usedPercent: 5, resetsAt: resetMs },
          { window: 'seven_day', usedPercent: -3, resetsAt: 'soon' },
          { window: 'monthly', usedPercent: 10, resetsAt: resetMs },
          { window: 'seven_day', usedPercent: 'lots' },
          null,
        ],
      },
      codex: { limits: [{ window: 'five_hour', usedPercent: 1 }] },
    });
    assert.deepEqual(report, {
      claude: {
        limits: [
          { window: 'five_hour', usedPercent: 100, resetsAt: resetMs },
          { window: 'seven_day', usedPercent: 0, resetsAt: null },
        ],
      },
      cursor: { unavailable: true },
    });
  });

  it('marks a tool with no usable limit unavailable, never guessed', () => {
    assert.deepEqual(usageLimitsReport({ claude: { limits: [{ window: 'monthly', usedPercent: 3 }] } }).claude, { unavailable: true });
    assert.deepEqual(usageLimitsReport({ claude: 'lots' }).claude, { unavailable: true });
    assert.deepEqual(usageLimitsReport({ cursor: { unavailable: true, reason: `  a\n${'x'.repeat(300)}` } }).cursor.reason.length, USAGE_REASON_MAX);
    assert.equal(usageLimitsReport({ cursor: { unavailable: true, reason: '  a\n b ' } }).cursor.reason, 'a b');
  });

  it('returns null for anything that is not a usage report', () => {
    for (const value of [null, undefined, 'usage', 42, [], {}, { codex: {} }]) assert.equal(usageLimitsReport(value), null);
  });

  it('sends usage with a ping, cleaned, and leaves it out when there is none', async () => {
    const { seen, fetch } = recorder();
    const client = runnerClient({ url: 'u', token: 't', runnerId: 'r', fetch });
    await client.ping({ usage: { claude: { limits: [{ window: 'seven_day', usedPercent: 12.5, resetsAt: resetIso }] }, other: 1 } });
    assert.deepEqual(seen[0].body.usage, {
      claude: { limits: [{ window: 'seven_day', usedPercent: 12.5, resetsAt: resetMs }] },
      cursor: { unavailable: true },
    });
    await client.ping({ usage: 'nope' });
    assert.equal('usage' in seen[1].body, false);
    await client.ping({});
    assert.equal('usage' in seen[2].body, false);
  });
});

// The contract for the setup check (protocol 10): what the runner sends after
// it claims a milestone, and what the Portal stores for the setup Ask.
describe('setup check contract (protocol 10)', () => {
  const api = (fetch) => runnerClient({ url: 'u', token: 't', runnerId: 'r', fetch });
  const secretsPath = '/Users/host/warehaus-runner/setup/thevisitapp/visit-social.env';

  it('bumps the protocol and names the route', () => {
    assert.ok(RUNNER_PROTOCOL_VERSION >= RUNNER_SETUP_PROTOCOL);
    assert.equal(RUNNER_SETUP_PROTOCOL, 10);
    assert.equal(RUNNER_PATHS.runnerSetup, '/agent/runner-setup');
    assert.equal(SETUP_RECIPE_PATH, '.warehaus/runner.json');
  });

  it('sends a ready setup with its preview and design check', async () => {
    const { seen, fetch } = recorder();
    await api(fetch).runnerSetup({ runId: 'run1', repo: 'WarehausCollective/Warehaus', status: 'ready', preview: true, designCheck: 'local', secretsPath });
    assert.equal(seen[0].url, `u${RUNNER_PATHS.runnerSetup}`);
    assert.equal(seen[0].init.headers[RUNNER_PROTOCOL_HEADER], String(RUNNER_PROTOCOL_VERSION));
    assert.deepEqual(seen[0].body, { runId: 'run1', repo: 'warehauscollective/warehaus', status: 'ready', preview: true, designCheck: 'local', secretsPath });
  });

  it('names the missing keys and the file, never a value', () => {
    const checked = runnerSetupReport({
      runId: 'run1',
      repo: 'thevisitapp/visit-social',
      status: 'missing',
      problem: 'secrets',
      error: 'The Runner secrets are missing EXPO_TOKEN, SUPABASE_KEY',
      missing: ['EXPO_TOKEN', 'SUPABASE_KEY', 'SUPABASE_KEY', 'not a key=value'],
      secretsPath,
      value: 'secret',
    });
    assert.equal(checked.ok, true);
    assert.deepEqual(checked.report, {
      runId: 'run1',
      repo: 'thevisitapp/visit-social',
      status: 'missing',
      secretsPath,
      problem: 'secrets',
      error: 'The Runner secrets are missing EXPO_TOKEN, SUPABASE_KEY',
      missing: ['EXPO_TOKEN', 'SUPABASE_KEY'],
    });
  });

  it('keeps at most the key limit', () => {
    const missing = Array.from({ length: RUNNER_SETUP_KEYS_MAX + 5 }, (_, i) => `KEY_${i}`);
    const checked = runnerSetupReport({ runId: 'r', repo: 'a/b', status: 'missing', problem: 'secrets', missing, secretsPath });
    assert.equal(checked.report.missing.length, RUNNER_SETUP_KEYS_MAX);
  });

  it('refuses reports that cannot raise a useful Ask', () => {
    const bad = [
      null,
      { repo: 'a/b', status: 'ready' },
      { runId: 'r', repo: 'not a repo', status: 'ready' },
      { runId: 'r', repo: 'a/b', status: 'broken' },
      { runId: 'r', repo: 'a/b', status: 'missing' },
      { runId: 'r', repo: 'a/b', status: 'missing', problem: 'secrets', missing: [], secretsPath },
      { runId: 'r', repo: 'a/b', status: 'missing', problem: 'secrets', missing: ['KEY'] },
      { runId: 'r', repo: 'a/b', status: 'refused' },
    ];
    for (const input of bad) assert.equal(runnerSetupReport(input).ok, false, JSON.stringify(input));
  });

  it('a refused setup carries its reason; an unknown design check reads as none', () => {
    const refused = runnerSetupReport({ runId: 'r', repo: 'a/b', status: 'refused', error: 'The Runner secrets name production unique-turtle-383 in CONVEX_URL' });
    assert.deepEqual(refused.report, { runId: 'r', repo: 'a/b', status: 'refused', problem: 'refused', error: 'The Runner secrets name production unique-turtle-383 in CONVEX_URL' });
    const ready = runnerSetupReport({ runId: 'r', repo: 'a/b', status: 'ready', designCheck: 'somewhere' });
    assert.deepEqual(ready.report, { runId: 'r', repo: 'a/b', status: 'ready', preview: false, designCheck: 'none' });
  });

  it('turns what readRunnerSetup returned into a report', () => {
    const ok = setupCheckFrom({ ok: true, source: 'recipe', setup: { preview: false, designCheck: { kind: 'branch-preview', email: 'x', password: 'y' } } }, { runId: 'r', repo: 'a/b', secretsPath });
    assert.deepEqual(runnerSetupReport(ok).report, { runId: 'r', repo: 'a/b', status: 'ready', secretsPath, preview: false, designCheck: 'branch-preview' });
    assert.ok(!JSON.stringify(runnerSetupReport(ok).report).includes('"y"'));
    const recipe = setupCheckFrom({ ok: false, problem: 'recipe', error: 'No recipe', missing: [], secretsPath }, { runId: 'r', repo: 'a/b' });
    assert.deepEqual(runnerSetupReport(recipe).report, { runId: 'r', repo: 'a/b', status: 'missing', secretsPath, problem: 'recipe', error: 'No recipe' });
    const refused = setupCheckFrom({ ok: false, problem: 'refused', error: 'Bad recipe', missing: [], secretsPath }, { runId: 'r', repo: 'a/b' });
    assert.equal(runnerSetupReport(refused).report.status, 'refused');
  });

  it('throws before sending a report that is not well formed', () => {
    const { seen, fetch } = recorder();
    assert.throws(() => api(fetch).runnerSetup({ runId: 'r', repo: 'a/b', status: 'missing' }));
    assert.equal(seen.length, 0);
  });
});

// Protocol 11 (ADR-0015): the runner claims from the job queue and sends every
// result to the one report route with the job id and attempt the claim named.
describe('runner on protocol 11', () => {
  const api = (fetch) => runnerClient({ url: 'u', token: 't', runnerId: 'r', fetch });
  const job = { runId: 'run1', jobId: 'run1', attempt: 2 };

  it('speaks protocol 11, and assist is not a run kind', () => {
    assert.equal(RUNNER_PROTOCOL_VERSION, JOB_QUEUE_PROTOCOL);
    assert.equal(JOB_QUEUE_PROTOCOL, 11);
    assert.equal(RUNNER_PATHS.report, '/agent/report');
    assert.equal(ASSIST_KIND, 'assist');
    assert.equal(isRunKind(ASSIST_KIND), false);
  });

  it('jobRef keeps the job and attempt only when the claim named both', () => {
    assert.deepEqual(jobRef({ runId: 'run1', jobId: 'run1', attempt: 2, kind: 'task' }), job);
    assert.deepEqual(jobRef({ runId: 'run1' }), { runId: 'run1' });
    assert.deepEqual(jobRef({ runId: 'run1', jobId: 'run1' }), { runId: 'run1' });
    assert.deepEqual(jobRef({ runId: 'run1', jobId: '', attempt: 1 }), { runId: 'run1' });
    assert.deepEqual(jobRef({ runId: 'run1', jobId: 'run1', attempt: 0 }), { runId: 'run1' });
    assert.deepEqual(jobRef({ runId: 'run1', jobId: 'run1', attempt: 1.5 }), { runId: 'run1' });
  });

  it('sends each kind of result to the report route as an outcome its kind knows', async () => {
    const { seen, fetch } = recorder();
    const client = api(fetch);
    const agent = { model: 'claude-opus-5-5', effort: 'high' };
    await client.completeTask({ ...job, status: 'failed', reason: 'x', cause: 'failed', output: 'tail', agent });
    await client.writeTasks({ ...job, tasks: [{ title: 'One' }] });
    await client.failPlanning({ ...job, reason: 'No JSON' });
    await client.failDesignCheck({ ...job, reason: 'No build' });
    await client.reportGrillRound({ ...job, done: true, summary: 'Settled' });
    await client.failGrilling({ ...job, reason: 'No round' });
    await client.failDeployResolve({ ...job, reason: 'No diagnosis' });
    await client.release({ ...job, reason: 'Claude usage limit', until: 1_800_000_000_000 });
    await client.reportBuild({ ...job, status: 'running', agentId: 'bc-1' });
    await client.report({ jobId: 'a1', attempt: 1, outcome: assistOutcome({ text: ' Brief ' }) });
    for (const call of seen) assert.equal(call.url, `u${RUNNER_PATHS.report}`);
    const bodies = seen.map((call) => call.body);
    assert.deepEqual(bodies[0], { jobId: 'run1', attempt: 2, outcome: { status: 'failed', reason: 'x', cause: 'failed', output: 'tail' }, agent });
    assert.deepEqual(bodies[1], { jobId: 'run1', attempt: 2, outcome: { status: 'planned', tasks: [{ title: 'One' }] } });
    assert.deepEqual(bodies[2].outcome, { status: 'failed', reason: 'No JSON' });
    assert.deepEqual(bodies[3].outcome, { status: 'failed', reason: 'No build' });
    assert.deepEqual(bodies[4].outcome, { status: 'round', done: true, summary: 'Settled' });
    assert.deepEqual(bodies[5].outcome, { status: 'failed', reason: 'No round' });
    assert.deepEqual(bodies[6].outcome, { status: 'failed', reason: 'No diagnosis' });
    // A usage release keeps the attempt; the queue holds the reset time itself.
    assert.deepEqual(bodies[7].outcome, { status: 'released', reason: 'Claude usage limit' });
    assert.deepEqual(bodies[8], { jobId: 'run1', attempt: 2, outcome: { status: 'running', agentId: 'bc-1' } });
    assert.deepEqual(bodies[9], { jobId: 'a1', attempt: 1, outcome: { status: 'answered', text: 'Brief' } });
    // No result names the run id outside the job: the report route reads the job.
    for (const body of bodies) assert.equal('runId' in body, false);
  });

  it('sends a design check and a deploy diagnosis checked, under their own status', async () => {
    const { seen, fetch } = recorder();
    await api(fetch).reportDeployDiagnosis({ ...job, category: 'transient', summary: 'Flaky network', nextAction: 'retry' });
    assert.equal(seen[0].url, `u${RUNNER_PATHS.report}`);
    assert.equal(seen[0].body.outcome.status, 'diagnosed');
    assert.equal(seen[0].body.outcome.category, 'transient');
    assert.equal('kind' in seen[0].body.outcome, false);
  });

  it('keeps the old per-kind routes when the claim named no job (a Portal before the queue)', async () => {
    const { seen, fetch } = recorder();
    const client = api(fetch);
    await client.completeTask({ runId: 'r1', status: 'done', commitSha: 'abc' });
    await client.writeTasks({ runId: 'r1', tasks: [] });
    await client.failGrilling({ runId: 'r1', reason: 'x' });
    await client.reportGrillRound({ runId: 'r1', questions: [] });
    await client.release({ runId: 'r1', reason: 'limit', until: 5 });
    await client.reportBuild({ runId: 'r1', status: 'failed', reason: 'x' });
    assert.deepEqual(
      seen.map((call) => [call.url, call.body]),
      [
        [`u${RUNNER_PATHS.complete}`, { runId: 'r1', status: 'done', commitSha: 'abc' }],
        [`u${RUNNER_PATHS.tasks}`, { runId: 'r1', tasks: [] }],
        [`u${RUNNER_PATHS.complete}`, { runId: 'r1', kind: GRILLING_KIND, reason: 'x' }],
        [`u${RUNNER_PATHS.grillRound}`, { runId: 'r1', questions: [] }],
        [`u${RUNNER_PATHS.release}`, { runId: 'r1', reason: 'limit', until: 5 }],
        [`u${RUNNER_PATHS.build}`, { runId: 'r1', status: 'failed', reason: 'x' }],
      ],
    );
  });

  it('assistOutcome is the text, or why there is none', () => {
    assert.deepEqual(assistOutcome({ text: 'Goal: ship' }), { status: 'answered', text: 'Goal: ship' });
    assert.deepEqual(assistOutcome({ text: '   ', error: 'Timed out' }), { status: 'failed', error: 'Timed out' });
    assert.deepEqual(assistOutcome({}), { status: 'failed', error: 'No answer' });
    assert.deepEqual(assistOutcome(null), { status: 'failed', error: 'No answer' });
  });
});
