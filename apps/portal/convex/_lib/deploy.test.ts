import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  DEPLOY_COMMIT_LIMIT,
  DEPLOY_COMPARE_FILE_LIMIT,
  DEPLOY_FIXTURE_STATES,
  DEPLOY_NO_TARGETS,
  DEPLOY_NOTHING,
  DEPLOY_ONLY_PETER,
  DEPLOY_WEB_FIRST,
  cleanFailureReason,
  deployFailedStepName,
  FIXTURE_MAC_TESTS_FAILURE,
  compareMacVersions,
  nextMacVersion,
  MAC_VERSION_SOURCE_PATH,
  NO_DEPLOY_PARTS,
  defaultDeployTargets,
  deployParts,
  cleanFailureLog,
  deployPartlyDeployed,
  deploySkipSteps,
  DEPLOY_LOG_MAX_BYTES,
  deployStepPlan,
  deployStepStates,
  deployTargetsAllowed,
  DEPLOY_MAC_ALREADY_RELEASED,
  macAlreadyReleased,
  sameCommit,
  isDeployReportEvent,
  isDeployStep,
  macDisabledReason,
  readMacVersion,
  type DeployRunState,
  DEPLOY_LOG_FIXTURE_STATES,
  DEPLOY_RUN_PATH,
  DEPLOY_TARGETS,
  applyDeployReport,
  cleanCommitSha,
  deployChipCopy,
  deployDialogCopy,
  deployStepStatus,
  deployTargetsLabel,
  deployFailureLine,
  deployFixture,
  deployFixtureState,
  deployLogFixture,
  deployLogFixtureState,
  deployLogRowCopy,
  deployMark,
  deployPanelCopy,
  deployReportUrl,
  deployRunActive,
  deployTargetFor,
  mainIsAhead,
  mergedDayLabel,
  pullNumberFromTitle,
  readCompare,
  shortSha,
  type DeployLogRow,
} from './deploy';
import { resolutionFixture } from './deployClaude';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('deploy target', () => {
  it('only the Warehaus Portal repository has a deploy set up', () => {
    assert.equal(deployTargetFor('warehauscollective/warehaus')?.workflow, 'portal-deploy.yml');
    assert.equal(deployTargetFor(' WarehausCollective/Warehaus ')?.repo, 'warehauscollective/warehaus');
    assert.equal(deployTargetFor('warehauscollective/other'), null);
    assert.equal(deployTargetFor(undefined), null);
    assert.equal(deployTargetFor(''), null);
  });

  it('every baseline is a full commit sha', () => {
    for (const target of DEPLOY_TARGETS) assert.equal(cleanCommitSha(target.baselineCommit), target.baselineCommit);
  });

  it('the workflow file the target names exists and reports to the deploy route', () => {
    for (const target of DEPLOY_TARGETS) {
      const workflow = read(`../../../../.github/workflows/${target.workflow}`);
      assert.match(workflow, /workflow_dispatch/);
      assert.ok(workflow.includes(DEPLOY_RUN_PATH));
    }
  });
});

describe('commit reading', () => {
  it('reads the pull request from a squash title or a merge commit', () => {
    assert.equal(pullNumberFromTitle('Add filters in the project list (Portal milestone: Add filters) (#212)'), 212);
    assert.equal(pullNumberFromTitle('Merge pull request #220 from warehauscollective/milestone/building-indicator'), 220);
    assert.equal(pullNumberFromTitle('Docs: fix a typo'), null);
    assert.equal(pullNumberFromTitle('Mentions (#12) in the middle'), null);
  });

  it('accepts only a full lower-case sha', () => {
    assert.equal(cleanCommitSha(A.toUpperCase()), A);
    assert.equal(cleanCommitSha('abc123'), null);
    assert.equal(cleanCommitSha(null), null);
    assert.equal(shortSha(A), 'aaaaaaa');
  });

  it('reads a compare into commits with their pull requests', () => {
    const compare = readCompare({
      total_commits: 2,
      commits: [
        { sha: A, commit: { message: 'Milestone tasks as a board (#181)\n\nbody' } },
        { sha: B, commit: { message: 'Docs: a loose commit' } },
        { sha: 'nope', commit: { message: 'ignored' } },
      ],
      files: [
        { filename: 'apps/portal/convex/deploys.ts' },
        { filename: 'apps/mac/App/Info.plist', previous_filename: 'apps/mac/Info.plist' },
        { nope: true },
      ],
    });
    assert.deepEqual(compare, {
      total: 2,
      commits: [
        { sha: A, title: 'Milestone tasks as a board (#181)', pr: 181 },
        { sha: B, title: 'Docs: a loose commit' },
      ],
      files: ['apps/portal/convex/deploys.ts', 'apps/mac/App/Info.plist', 'apps/mac/Info.plist'],
      filesComplete: true,
    });
  });

  it('marks a file list GitHub may have cut short as incomplete', () => {
    const files = Array.from({ length: DEPLOY_COMPARE_FILE_LIMIT }, (_, index) => ({ filename: `docs/${index}.md` }));
    assert.equal(readCompare({ total_commits: 1, commits: [], files })?.filesComplete, false);
    assert.equal(readCompare({ total_commits: 0, commits: [] })?.filesComplete, true);
  });

  it('keeps the newest commits and the real total when the list is long', () => {
    const commits = Array.from({ length: DEPLOY_COMMIT_LIMIT + 5 }, (_, index) => ({
      sha: index.toString(16).padStart(40, '0'),
      commit: { message: `Commit ${index}` },
    }));
    const compare = readCompare({ total_commits: 300, commits });
    assert.equal(compare?.total, 300);
    assert.equal(compare?.commits.length, DEPLOY_COMMIT_LIMIT);
    assert.equal(compare?.commits[compare.commits.length - 1]?.title, `Commit ${DEPLOY_COMMIT_LIMIT + 4}`);
  });

  it('refuses a body that is not a compare', () => {
    assert.equal(readCompare(null), null);
    assert.equal(readCompare({ message: 'Not Found' }), null);
  });

  it('main is ahead only when it holds commits past the deployed one', () => {
    assert.equal(mainIsAhead(null, A), false);
    assert.equal(mainIsAhead({ sha: A, total: 0, commits: [], checkedAt: 1 }, A), false);
    assert.equal(mainIsAhead({ sha: B, total: 1, commits: [{ sha: B, title: 't' }], checkedAt: 1 }, A), true);
  });
});

describe('deploy parts and targets', () => {
  it('sorts changed paths into parts and ignores apps/web', () => {
    assert.deepEqual(deployParts(['apps/portal/convex/deploys.ts']), { ...NO_DEPLOY_PARTS, convexFunctions: true });
    assert.deepEqual(deployParts(['apps/portal/convex/schema.ts']), { ...NO_DEPLOY_PARTS, convexSchema: true });
    assert.deepEqual(deployParts(['apps/portal/src/app/page.tsx', 'apps/portal/package.json']), { ...NO_DEPLOY_PARTS, portalWeb: true });
    assert.deepEqual(deployParts(['apps/mac/App/Info.plist']), { ...NO_DEPLOY_PARTS, macApp: true });
    assert.deepEqual(deployParts(['tools/runner/src/repo.mjs']), { ...NO_DEPLOY_PARTS, macApp: true });
    assert.deepEqual(deployParts(['packages/native-bridge/swift/Sources/Bridge.swift']), { ...NO_DEPLOY_PARTS, macApp: true });
    assert.deepEqual(deployParts(['packages/native-bridge/src/index.ts', 'docs/deploy-to-main-setup.md']), NO_DEPLOY_PARTS);
    assert.deepEqual(deployParts(['apps/web/src/page.tsx', 'docs/adr/0009.md', 'apps/portal-other/x.ts']), NO_DEPLOY_PARTS);
    assert.deepEqual(
      deployParts(['apps/portal/convex/schema.ts', 'apps/portal/convex/_lib/deploy.ts', 'apps/portal/src/x.tsx', 'tools/runner/a.mjs']),
      { convexFunctions: true, convexSchema: true, portalWeb: true, macApp: true },
    );
  });

  it('reads the Mac app version from the Xcode project', () => {
    assert.equal(readMacVersion('\t\t\t\tMARKETING_VERSION = 0.1.0;\n\t\t\t\tMARKETING_VERSION = 0.1.0;'), '0.1.0');
    assert.equal(readMacVersion('MARKETING_VERSION = "1.2";'), '1.2');
    assert.equal(readMacVersion('MARKETING_VERSION = $(OTHER);'), null);
    assert.equal(readMacVersion(''), null);
    const pbxproj = read(`../../../../${MAC_VERSION_SOURCE_PATH}`);
    assert.match(readMacVersion(pbxproj) ?? '', /^\d+(\.\d+)*$/);
  });

  it('ticks the Mac app by default when it changed since the last release, and alone with nothing new on main', () => {
    const mac = { ...NO_DEPLOY_PARTS, macApp: true };
    assert.deepEqual(defaultDeployTargets(mac), ['web', 'mac']);
    assert.deepEqual(defaultDeployTargets({ ...NO_DEPLOY_PARTS, portalWeb: true }), ['web']);
    assert.deepEqual(defaultDeployTargets(null), ['web']);
    assert.deepEqual(defaultDeployTargets(NO_DEPLOY_PARTS, false), ['mac']);
    assert.deepEqual(defaultDeployTargets(mac, false), ['mac']);
  });

  it('never greys the Mac app out for Peter: a tick forces a release', () => {
    assert.equal(macDisabledReason(true), null);
    assert.equal(macDisabledReason(false), DEPLOY_ONLY_PETER);
  });

  it('allows the Mac app whether or not it changed, the web only with main ahead, and the Mac app alone only from the deployed commit', () => {
    const ahead = { ahead: true };
    const idle = { ahead: false };
    assert.deepEqual(deployTargetsAllowed(['mac', 'web', 'web'], ahead), { ok: true, targets: ['web', 'mac'] });
    assert.deepEqual(deployTargetsAllowed(['web'], ahead), { ok: true, targets: ['web'] });
    assert.deepEqual(deployTargetsAllowed(['mac'], idle), { ok: true, targets: ['mac'] });
    assert.deepEqual(deployTargetsAllowed(['mac'], ahead), { ok: false, error: DEPLOY_WEB_FIRST });
    assert.deepEqual(deployTargetsAllowed(['web'], idle), { ok: false, error: DEPLOY_NOTHING });
    assert.deepEqual(deployTargetsAllowed(['web', 'mac'], idle), { ok: false, error: DEPLOY_NOTHING });
    assert.deepEqual(deployTargetsAllowed([], ahead), { ok: false, error: DEPLOY_NO_TARGETS });
    assert.equal(deployTargetsAllowed(['ios'], ahead).ok, false);
  });

  it('refuses the Mac app from the commit the newest Mac app release was built from', () => {
    const released = '429d44ce34f91c0356b55793caaeca4d7ab989cd';
    const fixed = 'e0327d4bb859311ee9e5d0070956234fd1834cd6';
    assert.deepEqual(deployTargetsAllowed(['mac'], { ahead: false, sha: released, macReleaseSha: released }), {
      ok: false,
      error: DEPLOY_MAC_ALREADY_RELEASED,
    });
    assert.deepEqual(deployTargetsAllowed(['web', 'mac'], { ahead: true, sha: released, macReleaseSha: '429d44c' }), {
      ok: false,
      error: DEPLOY_MAC_ALREADY_RELEASED,
    });
    assert.deepEqual(deployTargetsAllowed(['web', 'mac'], { ahead: true, sha: fixed, macReleaseSha: released }), {
      ok: true,
      targets: ['web', 'mac'],
    });
    assert.deepEqual(deployTargetsAllowed(['web'], { ahead: true, sha: released, macReleaseSha: released }), { ok: true, targets: ['web'] });
    assert.deepEqual(deployTargetsAllowed(['mac'], { ahead: false, sha: released, macReleaseSha: null }), { ok: true, targets: ['mac'] });
    assert.equal(macAlreadyReleased(fixed, released), false);
  });

  it('matches commit ids full or short, any case, from 7 characters', () => {
    const full = '429d44ce34f91c0356b55793caaeca4d7ab989cd';
    assert.equal(sameCommit(full, full), true);
    assert.equal(sameCommit('429D44C', full), true);
    assert.equal(sameCommit(full, '429d44c'), true);
    assert.equal(sameCommit('429d44', full), false);
    assert.equal(sameCommit(full, 'e0327d4'), false);
    assert.equal(sameCommit(null, full), false);
    assert.equal(sameCommit(full, undefined), false);
  });

  it('numbers the next Mac app release by bumping the minor version, from 1.0 at the lowest', () => {
    assert.equal(nextMacVersion('1.4'), '1.5');
    assert.equal(nextMacVersion('1.9'), '1.10');
    assert.equal(nextMacVersion('1.10'), '1.11');
    assert.equal(nextMacVersion('1.4.0'), '1.5');
    assert.equal(nextMacVersion('2.0.3'), '2.1');
    // The app on Peter's Mac today is 0.1.0: the next number is below 1.0, so the first release is 1.0.
    assert.equal(nextMacVersion('0.1.0'), '1.0');
    assert.equal(nextMacVersion('0.9'), '1.0');
    assert.equal(nextMacVersion(null), '1.0');
    assert.equal(nextMacVersion('not a version'), '1.0');
    // Never backwards.
    for (const version of ['0.1.0', '1.0', '1.4', '1.9', '3.99.2']) {
      assert.ok(compareMacVersions(nextMacVersion(version), version) > 0, version);
    }
  });

  it('keeps a failure reason to one short line', () => {
    assert.equal(cleanFailureReason('  Apple notarization\nrejected the build  '), 'Apple notarization rejected the build');
    assert.equal(cleanFailureReason('x'.repeat(400))?.length, 400);
    assert.equal(cleanFailureReason('x'.repeat(900))?.length, 500);
    assert.equal(cleanFailureReason('   '), null);
    assert.equal(cleanFailureReason(7), null);
  });

  it('names the failed step from the reason: Mac tests for a supervisor test failure', () => {
    assert.equal(deployFailedStepName('mac_build', 'Mac tests: SupervisorTests.testRestart: error: boom'), 'Mac tests');
    assert.equal(deployFailedStepName('mac_build', 'Mac build: error: no such module'), 'Mac app build');
    assert.equal(deployFailedStepName('mac_build', null), 'Mac app build');
    // Only the build step runs the tests.
    assert.equal(deployFailedStepName('mac_sign', 'Mac tests: x'), 'Sign');
    for (const [step, name] of [['convex', 'Convex'], ['vercel', 'Vercel'], ['mac_notarize', 'Notarize'], ['mac_publish', 'Publish']] as const) {
      assert.equal(deployFailedStepName(step, 'some error'), name);
    }
  });

  it('gives every failed step its reason and the run log link in the modal', () => {
    const base = deployFixture('failed-mac-web-done')!;
    for (const step of ['convex', 'vercel', 'mac_build', 'mac_sign', 'mac_notarize', 'mac_publish'] as const) {
      const web = step === 'convex' || step === 'vercel';
      const run = {
        ...base.run!,
        step,
        convexDone: step !== 'convex',
        steps: base.run!.steps.map((row) => ({ ...row, state: row.step === step ? ('failed' as const) : row.state })),
      };
      const copy = deployDialogCopy({ ...base, failureReason: `${step}: error: first line`, run }, false);
      assert.equal(copy.state, web ? 'failed' : 'failed-mac', step);
      assert.equal(copy.run!.reason, `Reason: ${step}: error: first line`, step);
      assert.deepEqual(copy.run!.link, { label: 'View GitHub run', href: 'https://github.com/warehauscollective/warehaus/actions/runs/1' }, step);
    }
    const tests = deployDialogCopy({
      ...base,
      failureReason: FIXTURE_MAC_TESTS_FAILURE,
      run: { ...base.run!, step: 'mac_build', steps: base.run!.steps.map((row) => ({ ...row, state: row.step === 'mac_build' ? ('failed' as const) : row.step.startsWith('mac_') ? ('not-started' as const) : row.state })) },
    }, false);
    assert.equal(tests.run!.steps.find((row) => row.step === 'mac_build')?.label, 'MAC TESTS');
    assert.equal(tests.run!.reason, `Reason: ${FIXTURE_MAC_TESTS_FAILURE}`);
  });

  it('plans the steps for each set of targets', () => {
    assert.deepEqual(deployStepPlan(['web']), ['convex', 'vercel']);
    assert.deepEqual(deployStepPlan(['mac']), ['mac_build', 'mac_sign', 'mac_notarize', 'mac_publish']);
    assert.deepEqual(deployStepPlan(['mac', 'web']), ['convex', 'vercel', 'mac_build', 'mac_sign', 'mac_notarize', 'mac_publish']);
    assert.deepEqual(deployStepPlan(undefined), ['convex', 'vercel']);
  });
});

describe('deploy mark', () => {
  it('marks only a Shipped milestone with a recorded merge', () => {
    assert.equal(deployMark({ status: 'Shipped', mergedAt: 1 }), 'not-deployed');
    assert.equal(deployMark({ status: 'Shipped', mergedAt: 1, deployFinishedAt: 2 }), 'deployed');
    assert.equal(deployMark({ status: 'Shipped' }), 'none');
    assert.equal(deployMark({ status: 'Ready to Ship', mergedAt: 1 }), 'none');
  });
});

describe('deploy reports', () => {
  it('moves a run forward one step at a time', () => {
    const started = applyDeployReport({ status: 'starting', step: 'dispatch' }, { event: 'started' });
    assert.deepEqual(started, { changed: true, next: { status: 'running', step: 'convex' } });
    const convex = applyDeployReport({ status: 'running', step: 'convex' }, { event: 'convex_ok' });
    assert.deepEqual(convex, { changed: true, next: { status: 'running', step: 'vercel', convexDone: true, stepsDone: ['convex'] } });
    const done = applyDeployReport({ status: 'running', step: 'vercel', convexDone: true }, { event: 'vercel_ok' });
    assert.deepEqual(done, { changed: true, next: { status: 'done', convexDone: true, stepsDone: ['convex', 'vercel'] } });
  });

  it('runs the Mac app steps after the web, and on their own', () => {
    const both = { status: 'running' as const, step: 'vercel' as const, stepsDone: ['convex' as const], targets: ['web' as const, 'mac' as const] };
    const vercel = applyDeployReport(both, { event: 'vercel_ok' });
    assert.deepEqual(vercel, {
      changed: true,
      next: { status: 'running', step: 'mac_build', convexDone: true, stepsDone: ['convex', 'vercel'] },
    });
    const macOnly = applyDeployReport({ status: 'starting', step: 'dispatch', targets: ['mac'] }, { event: 'started' });
    assert.deepEqual(macOnly, { changed: true, next: { status: 'running', step: 'mac_build' } });
    let run: DeployRunState = { status: 'running', step: 'mac_build', targets: ['mac'] };
    for (const event of ['mac_build_ok', 'mac_sign_ok', 'mac_notarize_ok'] as const) {
      const result = applyDeployReport(run, { event });
      assert.equal(result.changed, true);
      run = { ...run, ...(result as { next: DeployRunState }).next };
    }
    assert.equal(run.step, 'mac_publish');
    assert.deepEqual(applyDeployReport(run, { event: 'mac_sign_ok' }), { changed: false });
    assert.deepEqual(applyDeployReport(run, { event: 'mac_publish_ok' }), {
      changed: true,
      next: { status: 'done', stepsDone: ['mac_build', 'mac_sign', 'mac_notarize', 'mac_publish'] },
    });
  });

  it('a retry picks up after the steps that already succeeded', () => {
    const retried = { status: 'starting' as const, step: 'dispatch' as const, convexDone: true, stepsDone: ['convex' as const] };
    assert.deepEqual(applyDeployReport(retried, { event: 'started' }), {
      changed: true,
      next: { status: 'running', step: 'vercel', convexDone: true, stepsDone: ['convex'] },
    });
    // Convex and Vercel redeploy from one commit: a web retry never skips Convex.
    assert.deepEqual(deploySkipSteps(retried), []);
    assert.deepEqual(deploySkipSteps({ convexDone: true }), []);
    // With the web deployed (a Mac app retry), both web steps and the done Mac steps are skipped.
    assert.deepEqual(deploySkipSteps({ stepsDone: ['convex', 'vercel', 'mac_build'], targets: ['web', 'mac'] }), ['convex', 'vercel', 'mac_build']);
    assert.deepEqual(deploySkipSteps({ stepsDone: ['convex', 'mac_build'], targets: ['web', 'mac'] }), ['mac_build']);
  });

  it('a run is Partly deployed only when Convex deployed and Vercel failed', () => {
    assert.equal(deployPartlyDeployed({ status: 'failed', step: 'vercel', stepsDone: ['convex'], targets: ['web'] }), true);
    assert.equal(deployPartlyDeployed({ status: 'failed', step: 'vercel', convexDone: true }), true);
    assert.equal(deployPartlyDeployed({ status: 'failed', step: 'convex', stepsDone: [] }), false);
    assert.equal(deployPartlyDeployed({ status: 'failed', step: 'vercel', stepsDone: [] }), false);
    assert.equal(deployPartlyDeployed({ status: 'running', step: 'vercel', stepsDone: ['convex'] }), false);
    assert.equal(deployPartlyDeployed({ status: 'failed', step: 'mac_build', stepsDone: ['convex', 'vercel'], targets: ['web', 'mac'] }), false);
  });

  it('cleans a failed step log: tail of 4096 bytes, tokens masked, colours gone', () => {
    const long = `${'x'.repeat(5000)}\nError: build failed`;
    const kept = cleanFailureLog(long)!;
    assert.ok(Buffer.byteLength(kept, 'utf8') <= DEPLOY_LOG_MAX_BYTES);
    assert.match(kept, /Error: build failed$/);
    // A cut never leaves half a character behind.
    const wide = cleanFailureLog('é'.repeat(3000))!;
    assert.ok(Buffer.byteLength(wide, 'utf8') <= DEPLOY_LOG_MAX_BYTES);
    assert.ok(!wide.includes('\ufffd'));
    const masked = cleanFailureLog(
      [
        '\u001b[31mError\u001b[0m: request failed',
        'Authorization: Bearer abcdefghijklmnop1234',
        'CONVEX_DEPLOY_KEY=prod:unique-turtle-383|eyJ2MiI6ImFiY2RlZmdoaWprbG1ub3AifQ==',
        'token ghp_abcdefghijklmnopqrstuvwxyz0123456789',
        'commit ' + 'a'.repeat(40),
      ].join('\r\n'),
    )!;
    assert.ok(!masked.includes('abcdefghijklmnop1234'));
    assert.ok(!masked.includes('eyJ2MiI6'));
    assert.ok(!masked.includes('ghp_'));
    assert.ok(!masked.includes('\u001b'));
    assert.ok(!masked.includes('\r'));
    assert.match(masked, /^Error: request failed/);
    assert.match(masked, /CONVEX_DEPLOY_KEY=\[masked\]/);
    assert.ok(masked.includes('a'.repeat(40)), 'a commit sha is kept');
    assert.equal(cleanFailureLog('  \n '), null);
    assert.equal(cleanFailureLog(42), null);
  });

  it('gives every step its state', () => {
    const states = (run: DeployRunState) => deployStepStates(run).map((row) => `${row.step}:${row.state}`);
    assert.deepEqual(states({ status: 'running', step: 'vercel', stepsDone: ['convex'], targets: ['web'] }), [
      'convex:done',
      'vercel:running',
      'mac_build:skipped',
      'mac_sign:skipped',
      'mac_notarize:skipped',
      'mac_publish:skipped',
    ]);
    assert.deepEqual(
      states({ status: 'failed', step: 'mac_notarize', stepsDone: ['convex', 'vercel', 'mac_build', 'mac_sign'], targets: ['web', 'mac'] }),
      ['convex:done', 'vercel:done', 'mac_build:done', 'mac_sign:done', 'mac_notarize:failed', 'mac_publish:not-started'],
    );
    assert.deepEqual(states({ status: 'starting', step: 'dispatch', targets: ['mac'] }), [
      'convex:skipped',
      'vercel:skipped',
      'mac_build:waiting',
      'mac_sign:waiting',
      'mac_notarize:waiting',
      'mac_publish:waiting',
    ]);
    assert.deepEqual(states({ status: 'failed', step: 'dispatch' }).slice(0, 2), ['convex:not-started', 'vercel:not-started']);
  });

  it('a repeated or late report changes nothing', () => {
    assert.deepEqual(applyDeployReport({ status: 'running', step: 'vercel', convexDone: true }, { event: 'started' }), { changed: false });
    assert.deepEqual(applyDeployReport({ status: 'running', step: 'vercel', convexDone: true }, { event: 'convex_ok' }), { changed: false });
    assert.deepEqual(applyDeployReport({ status: 'done' }, { event: 'failed', step: 'vercel' }), { changed: false });
    assert.deepEqual(applyDeployReport({ status: 'failed', step: 'convex' }, { event: 'vercel_ok' }), { changed: false });
  });

  it('a failure keeps the step it named and whether Convex already deployed', () => {
    assert.deepEqual(applyDeployReport({ status: 'running', step: 'vercel', convexDone: true }, { event: 'failed', step: 'vercel' }), {
      changed: true,
      next: { status: 'failed', step: 'vercel', convexDone: true, stepsDone: ['convex'] },
    });
    assert.deepEqual(applyDeployReport({ status: 'running', step: 'convex' }, { event: 'failed' }), {
      changed: true,
      next: { status: 'failed', step: 'convex' },
    });
  });

  it('says what each failure left in production', () => {
    assert.match(deployFailureLine('vercel', true), /Convex deployed, then Vercel failed/);
    assert.match(deployFailureLine('convex', false), /Nothing changed in production/);
    assert.match(deployFailureLine('dispatch', false), /did not start/);
    assert.match(deployFailureLine(undefined, false), /did not start/);
    assert.equal(
      deployFailureLine('mac_notarize', true, ['web', 'mac']),
      'Notarize failed. Convex and Vercel deployed, so the site is live. The Mac app was not published.',
    );
    assert.equal(deployFailureLine('mac_build', false, ['mac']), 'Mac app build failed. The Mac app was not published.');
    assert.equal(deployFailureLine('mac_sign', false, ['mac']), 'Sign failed. The Mac app was not published.');
    assert.equal(deployFailureLine('mac_publish', true, ['web', 'mac']).startsWith('Publish failed.'), true);
  });

  it('knows every Mac app step and event', () => {
    for (const step of ['mac_build', 'mac_sign', 'mac_notarize', 'mac_publish']) {
      assert.equal(isDeployStep(step), true);
      assert.equal(isDeployReportEvent(`${step}_ok`), true);
    }
    assert.equal(isDeployStep('ios'), false);
    assert.equal(isDeployReportEvent('dispatch_ok'), false);
  });

  it('only starting and running runs block another deploy', () => {
    assert.equal(deployRunActive('starting'), true);
    assert.equal(deployRunActive('running'), true);
    assert.equal(deployRunActive('failed'), false);
    assert.equal(deployRunActive('done'), false);
  });

  it('builds the report address from the Convex site url', () => {
    assert.equal(deployReportUrl('https://unique-turtle-383.convex.site/'), `https://unique-turtle-383.convex.site${DEPLOY_RUN_PATH}`);
  });
});

describe('deploys module', () => {
  const source = read('../deploys.ts');

  it('only Peter starts a deploy, and Retry goes through the one Retry rule first', () => {
    const start = source.slice(source.indexOf('export const start = adminMutation'));
    assert.match(start.slice(0, 400), /if \(!isPeter\(ctx\.identity\)\) return \{ ok: false, error: DEPLOY_ONLY_PETER \}/);
    const retry = source.slice(source.indexOf('export const retry = adminMutation'));
    const refused = retry.indexOf('if (refused) return { ok: false, error: refused }');
    assert.ok(retry.includes('deployRetryRefusal({ isPeter: peter'));
    assert.ok(refused > 0 && refused < retry.indexOf('ctx.db.patch'));
  });

  it('never runs a deploy command itself', () => {
    assert.doesNotMatch(source, /convex deploy|vercel deploy|--prod/);
  });

});


describe('counter and button', () => {
  it('shows the count and the button to Peter', () => {
    assert.deepEqual(deployChipCopy(deployFixture('ready')), {
      state: 'ready',
      label: '2 to deploy',
      button: { label: 'Deploy to main', disabled: false },
    });
  });

  it('shows other staff the counter only', () => {
    assert.deepEqual(deployChipCopy(deployFixture('ready-staff')), { state: 'ready', label: '2 to deploy', button: null });
  });

  it('reads 0 to deploy and keeps the button when only loose commits wait', () => {
    assert.deepEqual(deployChipCopy(deployFixture('loose')), {
      state: 'ready',
      label: '0 to deploy',
      button: { label: 'Deploy to main', disabled: false },
    });
  });

  it('reads 0 to deploy with a disabled button for Peter when nothing waits and main is not compared', () => {
    assert.deepEqual(deployChipCopy(deployFixture('idle')), {
      state: 'idle',
      label: '0 to deploy',
      button: { label: 'Deploy to main', disabled: true },
    });
  });

  it('at 0 to deploy lets Peter press Deploy to main for a Mac app only release once main is compared', () => {
    assert.deepEqual(deployChipCopy(deployFixture('mac-only-zero')), {
      state: 'idle',
      label: '0 to deploy',
      button: { label: 'Deploy to main', disabled: false },
    });
  });

  it('shows other staff the idle counter only', () => {
    assert.deepEqual(deployChipCopy({ ...deployFixture('idle')!, isPeter: false }), { state: 'idle', label: '0 to deploy', button: null });
  });

  it('hides only on a project with no deploy set up', () => {
    assert.equal(deployChipCopy(null), null);
    assert.equal(deployChipCopy(undefined), null);
    assert.equal(deployChipCopy(deployFixture('none')), null);
  });

  it('hides the button until the secrets are set', () => {
    assert.equal(deployChipCopy({ ...deployFixture('ready')!, setUp: false })?.button, null);
    assert.equal(deployChipCopy({ ...deployFixture('idle')!, setUp: false })?.button, null);
  });

  it('keeps the button, disabled, until main has been compared', () => {
    assert.deepEqual(deployChipCopy({ ...deployFixture('ready')!, sha: null }), {
      state: 'ready',
      label: '2 to deploy',
      button: { label: 'Deploy to main', disabled: true },
    });
  });

  it('shows a run in hand, then a failure with Retry', () => {
    assert.deepEqual(deployChipCopy(deployFixture('deploying')), {
      state: 'deploying',
      label: 'Deploying…',
      button: { label: 'Deploying…', disabled: true },
    });
    // The partly fixture is Convex deployed, then Vercel failed: Partly deployed.
    assert.deepEqual(deployChipCopy(deployFixture('partly')), {
      state: 'partly',
      label: 'Partly deployed',
      tone: 'danger',
      button: { label: 'Retry', disabled: false },
    });
    assert.deepEqual(deployChipCopy(deployFixture('failed')), {
      state: 'failed',
      label: 'Deploy failed',
      tone: 'danger',
      button: { label: 'Retry', disabled: false },
    });
  });

  it('has the Mac app fixtures', () => {
    for (const state of ['mac-only', 'mac-only-zero', 'mac-forced', 'running-mac', 'failed-mac', 'failed-mac-web-done'] as const) {
      assert.ok(DEPLOY_FIXTURE_STATES.includes(state));
    }
    const macOnly = deployFixture('mac-only')!;
    assert.deepEqual(macOnly.defaultTargets, ['mac']);
    assert.equal(macOnly.ahead, false);
    assert.equal(macOnly.parts?.portalWeb, false);
    assert.equal(deployFixture('loose')?.macDisabledReason, null);
    assert.equal(deployFixture('read-only')?.macDisabledReason, 'Only Peter can deploy to main');
    assert.equal(deployFixture('running-mac')?.run?.steps.find((row) => row.state === 'running')?.step, 'mac_notarize');
    const failed = deployFixture('failed-mac')!.run!;
    assert.equal(failed.failure, 'Notarize failed. Convex and Vercel deployed, so the site is live. The Mac app was not published.');
    assert.deepEqual(failed.steps.map((row) => row.state), ['done', 'done', 'done', 'done', 'failed', 'not-started']);
  });

  it('on a failed Mac app release, the counter and the row follow the Troubleshoot & fix state', () => {
    const mac = (state: Parameters<typeof resolutionFixture>[0] | null, isPeter = true) => ({
      ...deployFixture('failed-mac-web-done')!,
      isPeter,
      resolution: state ? resolutionFixture(state) : null,
    });
    const plan = deployChipCopy(mac('plan-ready'))!;
    assert.deepEqual([plan.state, plan.label, plan.button], ['plan-ready', 'Plan ready', null]);
    const open = deployChipCopy(mac('fix-pr'))!;
    assert.deepEqual([open.state, open.label, open.button], ['fix-open', 'Deploy fix open', null]);
    const offer = deployChipCopy(mac(null))!;
    assert.deepEqual([offer.state, offer.label, offer.button], ['failed', 'Deploy failed', { label: 'Retry', disabled: false }]);
    assert.equal(deployChipCopy(mac(null, false))!.button, null);
    // The panel: Approve fix on a plan for any staff, the open Deploy fix while it is open, and Troubleshoot & fix without a plan.
    for (const isPeter of [true, false]) {
      assert.equal(deployPanelCopy(mac('plan-ready', isPeter), false)?.card.action?.label, 'Approve fix');
      assert.equal(deployPanelCopy(mac('fix-pr', isPeter), true)?.card.fix?.name, 'Deploy fix: 37c0fcf');
      assert.equal(deployPanelCopy(mac('fix-pr', isPeter), true)?.card.action, null);
      assert.equal(deployPanelCopy(mac(null, isPeter), false)?.card.action?.label, 'Troubleshoot & fix');
    }
  });

  it('falls back to the ready fixture for an unknown state', () => {
    assert.equal(deployFixtureState('nope'), 'ready');
    assert.equal(deployFixtureState('failed'), 'failed');
  });
});

describe('dialog copy', () => {
  it('shows the Mac app checkbox, milestones with pull requests, commits, parts and the version before a deploy', () => {
    const copy = deployDialogCopy(deployFixture('ready')!, false);
    assert.equal(copy.state, 'confirm');
    assert.equal(copy.readOnly, false);
    assert.equal(copy.title, 'Deploy to main?');
    assert.equal(copy.lead, '2 Shipped milestones and 4 commits go to production from one main commit.');
    assert.equal(copy.notice, null);
    assert.equal(copy.run, null);
    const confirm = copy.confirm!;
    assert.deepEqual(confirm.mac, { label: 'Also release the Mac app', caption: 'Runner or Mac app code changed since 1.4', ticked: true, disabled: false });
    assert.deepEqual(confirm.targets, ['web', 'mac']);
    assert.deepEqual(confirm.milestones, [
      { name: 'Add filters in the project list', pr: 212, href: 'https://github.com/warehauscollective/warehaus/pull/212' },
      { name: 'Iconsax icons across the Portal', pr: 214, href: 'https://github.com/warehauscollective/warehaus/pull/214' },
    ]);
    assert.equal(confirm.range, '37c0fcf → fffffff');
    assert.equal(confirm.count, '4 commits');
    assert.deepEqual(confirm.parts!.map((part) => [part.label, part.status]), [
      ['Convex functions', 'Changes'],
      ['Convex schema', 'No change'],
      ['Portal web', 'Changes'],
      ['Runner / Mac app', 'Changes'],
    ]);
    assert.equal(confirm.version, 'Mac app 1.4 → 1.5');
    assert.deepEqual(copy.note, { icon: 'InfoCircle', text: 'Deploys main as it is now. Anything merged during the run waits for the next deploy.' });
    assert.deepEqual([copy.cancel, copy.primary], ['Cancel', { label: 'Deploy to main', disabled: false, loading: false }]);
  });

  it('uses the shorter lines on the 390 sheet', () => {
    const copy = deployDialogCopy(deployFixture('ready')!, true);
    assert.equal(copy.lead, '2 milestones and 4 commits go to production.');
    assert.equal(copy.note?.text, 'Deploys main as it is now. Later merges wait for the next deploy.');
  });

  it('leaves the Mac app unticked but tickable when it did not change since the last release', () => {
    const copy = deployDialogCopy(deployFixture('mac-off')!, false);
    assert.equal(copy.state, 'confirm-no-mac');
    assert.deepEqual(copy.confirm!.mac, {
      label: 'Also release the Mac app',
      caption: 'No Mac app changes since 1.4. Tick to release it anyway.',
      ticked: false,
      disabled: false,
    });
    assert.deepEqual(copy.confirm!.targets, ['web']);
    assert.equal(copy.confirm!.parts![3]?.status, 'No change');
    assert.equal(copy.confirm!.version, 'Mac app 1.4 · stays as it is');
    // Peter ticks it to force a release.
    const forced = deployDialogCopy(deployFixture('mac-off')!, false, true);
    assert.equal(forced.primary?.disabled, false);
    assert.deepEqual(forced.confirm!.targets, ['web', 'mac']);
    assert.equal(forced.confirm!.version, 'Mac app 1.4 → 1.5');
  });

  it('mac-forced opens with the Mac app ticked by hand and no Mac app changes', () => {
    const copy = deployDialogCopy(deployFixture('mac-forced')!, false);
    assert.equal(copy.state, 'confirm-no-mac');
    assert.equal(copy.confirm!.mac.ticked, true);
    assert.equal(copy.confirm!.mac.caption, 'No Mac app changes since 1.4. Tick to release it anyway.');
    assert.equal(copy.confirm!.version, 'Mac app 1.4 → 1.5');
  });

  it('at 0 to deploy releases only the Mac app from the deployed commit, enabled only while ticked', () => {
    const view = deployFixture('mac-only-zero')!;
    const copy = deployDialogCopy(view, false);
    assert.equal(copy.state, 'mac-only');
    assert.equal(copy.title, 'Deploy to main?');
    assert.equal(copy.lead, 'Nothing new to deploy. This releases only the Mac app, built from the deployed main commit 37c0fcf.');
    assert.deepEqual(copy.confirm!.mac, {
      label: 'Also release the Mac app',
      caption: 'Releases only the Mac app. Web stays as deployed.',
      ticked: true,
      disabled: false,
    });
    assert.deepEqual(copy.confirm!.targets, ['mac']);
    assert.equal(copy.confirm!.noMilestones, 'No milestone is waiting.');
    assert.equal(`${copy.confirm!.range} · ${copy.confirm!.count}`, '37c0fcf · deployed main, no new commits');
    assert.equal(copy.confirm!.parts, null);
    assert.equal(copy.confirm!.version, 'Mac app 1.4 → 1.5');
    assert.deepEqual(copy.note, { icon: 'InfoCircle', text: 'Web is not deployed again. Only the Mac app changes; the site stays as it is.' });
    assert.deepEqual([copy.cancel, copy.primary], ['Cancel', { label: 'Deploy to main', disabled: false, loading: false }]);
    const narrow = deployDialogCopy(view, true);
    assert.equal(narrow.lead, 'Nothing new to deploy. This releases only the Mac app from 37c0fcf.');
    assert.equal(narrow.confirm!.count, 'Deployed main, no new commits');
    assert.equal(narrow.note?.text, 'Web is not deployed again. Only the Mac app changes.');
    // Unticked, nothing would run.
    const off = deployDialogCopy(view, false, false);
    assert.deepEqual(off.confirm!.targets, []);
    assert.equal(off.primary?.disabled, true);
    assert.equal(off.confirm!.version, 'Mac app 1.4 · stays as it is');
  });

  it('says so when no milestone waits, with the singular for one commit', () => {
    const loose = deployFixture('loose')!;
    const copy = deployDialogCopy({ ...loose, commitTotal: 1, range: { from: '37c0fcf', to: 'fffffff', count: 1 } }, false);
    assert.equal(copy.lead, '1 commit goes to production from one main commit.');
    assert.deepEqual(copy.confirm!.milestones, []);
    assert.equal(copy.confirm!.noMilestones, 'No milestone is waiting.');
    assert.equal(copy.confirm!.count, '1 commit');
  });

  it('uses the singular for one Shipped milestone', () => {
    const one = { ...deployFixture('ready')!, milestones: deployFixture('ready')!.milestones.slice(0, 1) };
    assert.equal(deployDialogCopy(one, false).lead, '1 Shipped milestone and 4 commits go to production from one main commit.');
  });

  it('shows each step live with the GitHub run link while a run is going', () => {
    const copy = deployDialogCopy(deployFixture('running')!, false);
    assert.equal(copy.state, 'running');
    assert.equal(copy.title, 'Deploying to main');
    assert.equal(copy.lead, 'Deploying 2 milestones to production. You can close this and the deploy keeps running.');
    assert.equal(copy.confirm, null);
    assert.equal(copy.run!.line, '37c0fcf · Web only');
    assert.deepEqual(copy.run!.steps.map((step) => [step.label, step.status]), [
      ['CONVEX', 'Done'],
      ['VERCEL', 'Building…'],
      ['MAC APP BUILD', 'Skipped'],
      ['SIGN', 'Skipped'],
      ['NOTARIZE', 'Skipped'],
      ['PUBLISH', 'Skipped'],
    ]);
    assert.deepEqual(copy.run!.link, { label: 'View GitHub run', href: 'https://github.com/warehauscollective/warehaus/actions/runs/1' });
    assert.equal(copy.note?.text, 'Another deploy cannot start until this one finishes.');
    assert.deepEqual([copy.cancel, copy.primary], ['Close', { label: 'Deploying…', disabled: true, loading: true }]);
    assert.equal(deployDialogCopy(deployFixture('running')!, true).lead, 'Deploying 2 milestones. You can close this.');
  });

  it('runs the web first and holds the Mac app as waiting for web', () => {
    const copy = deployDialogCopy(deployFixture('deploying')!, false);
    assert.equal(copy.run!.line, '37c0fcf · Web, then Mac app 1.5');
    assert.deepEqual(copy.run!.steps.map((step) => step.status), ['Done', 'Building…', 'Waiting for web', 'Waiting', 'Waiting', 'Waiting']);
  });

  it('names each Mac app step while it runs', () => {
    const copy = deployDialogCopy(deployFixture('running-mac')!, false);
    assert.equal(copy.run!.line, '37c0fcf · Web, then Mac app 1.5');
    assert.deepEqual(copy.run!.steps.map((step) => step.status), ['Done', 'Done', 'Done', 'Done', 'Notarizing…', 'Waiting']);
    assert.equal(deployStepStatus('mac_build', 'running'), 'Building…');
    assert.equal(deployStepStatus('mac_sign', 'running'), 'Signing…');
    assert.equal(deployStepStatus('mac_publish', 'running'), 'Publishing…');
    assert.equal(deployStepStatus('convex', 'running'), 'Deploying…');
    assert.equal(deployTargetsLabel(['mac']), 'Mac app only');
  });

  it('names the failed step and offers Retry from the same commit', () => {
    const copy = deployDialogCopy(deployFixture('partly')!, false);
    assert.equal(copy.title, 'Partly deployed');
    assert.equal(
      copy.lead,
      'Convex deployed, then Vercel failed. Production runs the new Convex functions with the last Vercel build. The Mac app was not released.',
    );
    assert.deepEqual(copy.run!.steps.map((step) => step.status), ['Done', 'Failed', 'Not released', 'Not released', 'Not released', 'Not released']);
    assert.equal(deployDialogCopy(deployFixture('partly')!, true).lead, 'Convex deployed, Vercel failed. The site runs on the last Vercel build. The Mac app was not released.');
    const failed = deployDialogCopy(deployFixture('failed')!, false);
    assert.equal(failed.title, 'Deploy failed');
    assert.equal(failed.lead, 'Convex did not deploy. Nothing changed in production. The Mac app was not released.');
    assert.deepEqual(failed.run!.steps.map((step) => step.status).slice(0, 2), ['Failed', 'Not started']);
    assert.equal(failed.note?.text, 'Retry deploys Convex and Vercel again from 37c0fcf.');
    const webOnly = { ...deployFixture('partly')!.run!, targets: ['web' as const], failure: null };
    assert.equal(
      deployDialogCopy({ ...deployFixture('partly')!, run: webOnly }, false).lead,
      'Convex deployed, then Vercel failed. Production runs the new Convex functions with the last Vercel build.',
    );
    assert.deepEqual(copy.note, { icon: 'Refresh', text: 'Retry deploys Convex and Vercel again from 37c0fcf. Nothing is rolled back.' });
    assert.deepEqual([copy.cancel, copy.primary], ['Close', { label: 'Retry', disabled: false, loading: false }]);
    assert.equal(deployDialogCopy(deployFixture('partly')!, true).note?.text, 'Retry deploys Convex and Vercel again from 37c0fcf.');
  });

  it('on a failed Mac app release keeps the web, gives the reason and offers Retry Mac release', () => {
    const wide = deployDialogCopy(deployFixture('failed-mac-web-done')!, false);
    assert.equal(wide.state, 'failed-mac');
    assert.equal(wide.title, 'Mac app release failed');
    assert.equal(wide.lead, 'The Mac app release failed. Web deployed, so the site is live. Mac app 1.5 was not released.');
    assert.equal(wide.run!.line, '37c0fcf · Web, then Mac app 1.5');
    assert.deepEqual(wide.run!.steps.map((step) => step.status), ['Done', 'Done', 'Done', 'Done', 'Failed', 'Not started']);
    assert.equal(wide.run!.reason, 'Reason: Apple notarization rejected the build. The app is not signed with a valid Developer ID.');
    assert.deepEqual(wide.note, {
      icon: 'Refresh',
      text: 'Retry Mac release rebuilds the Mac app from the same main commit, 37c0fcf. Web stays as deployed. Nothing is rolled back.',
    });
    assert.deepEqual([wide.cancel, wide.primary], ['Close', { label: 'Retry Mac release', disabled: false, loading: false }]);
    const narrow = deployDialogCopy(deployFixture('failed-mac-web-done')!, true);
    assert.equal(narrow.lead, 'The Mac app release failed. The site is live. Mac app 1.5 was not released.');
    assert.equal(narrow.note?.text, 'Retry Mac release rebuilds from 37c0fcf. Web stays as deployed.');
    // No reason from the workflow: no reason line.
    assert.equal(deployDialogCopy(deployFixture('failed-mac')!, false).run!.reason, null);
    // A Mac app only release that failed names the step.
    const alone = { ...deployFixture('failed-mac')!.run!, targets: ['mac' as const] };
    assert.equal(deployDialogCopy({ ...deployFixture('failed-mac')!, run: alone }, false).lead, 'Notarize failed. The Mac app was not published.');
  });

  it('is read-only for staff other than Peter: the notice, no ticking, only Close', () => {
    const copy = deployDialogCopy(deployFixture('read-only')!, false);
    assert.equal(copy.readOnly, true);
    assert.equal(copy.title, 'Deploy to main');
    assert.equal(copy.notice, 'Only Peter can deploy to main');
    assert.equal(copy.confirm!.mac.disabled, true);
    assert.deepEqual([copy.cancel, copy.primary], ['Close', null]);
    const failed = deployDialogCopy({ ...deployFixture('failed-mac-web-done')!, isPeter: false }, false);
    assert.equal(failed.state, 'failed-mac');
    assert.equal(failed.notice, 'Only Peter can deploy to main');
    assert.equal(failed.primary, null);
    assert.equal(failed.note, null);
    assert.ok(failed.run!.link);
  });

  it('has a fixture for every modal state', () => {
    for (const state of ['ready', 'mac-off', 'mac-forced', 'mac-only', 'mac-only-zero', 'running', 'running-mac', 'failed', 'failed-mac', 'failed-mac-web-done', 'read-only'] as const) {
      assert.ok(DEPLOY_FIXTURE_STATES.includes(state));
      assert.ok(deployFixture(state));
    }
  });

  it('formats the merge day in UTC', () => {
    assert.equal(mergedDayLabel(Date.UTC(2026, 10, 27, 23, 59)), 'Nov 27');
  });
});

describe('project page wiring', () => {
  it('sits between the runner chip and New milestone', () => {
    const roadmap = read('../../src/components/projects/ProjectRoadmap.tsx');
    const runner = roadmap.indexOf('<RunnerHealth');
    const deploy = roadmap.indexOf('<DeployToMain');
    const create = roadmap.indexOf('New milestone</MilestoneListButton>', runner);
    assert.ok(runner > 0 && runner < deploy && deploy < create);
  });

  it('opens the detailed modal for staff, starts only for Peter and never queries for a client', () => {
    const component = read('../../src/components/projects/DeployToMain.tsx');
    assert.match(component, /open && openable \? \(\s*<DeployModal/);
    assert.match(component, /if \(!view\.isPeter \|\| view\.run \|\| !view\.sha\) return;/);
    assert.match(component, /start\(\{ projectId: projectId as Id<'projects'>, sha, targets, hostSlug \}\)/);
    // Retry Mac release stays Peter's; a transient outage's Retry and the Troubleshoot & fix presses are any staff's.
    assert.match(component, /if \(!view\.isPeter \|\| !failedRunId\) return;/);
    assert.match(component, /if \(!failedRunId \|\| !\(view\.isPeter \|\| transient\)\) return;/);
    assert.match(component, /approveFix\(\{ runId, hostSlug \}\)/);
    assert.match(component, /stopResolve\(\{ runId, hostSlug \}\)/);
    assert.doesNotMatch(component, /function DeployDialog/);
    assert.match(component, /const querying = staff && live && !fixtures;/);
    assert.match(component, /if \(!staff\) return null;/);
  });

  it('the staff roadmap carries the mark and clients do not', () => {
    const milestones = read('../milestones.ts');
    assert.match(milestones, /\.\.\.\(audience === 'staff' \? roadmapDeployMark\(milestone\) : \{\}\)/);
  });
});

describe('deploy log rows', () => {
  const base: DeployLogRow = {
    id: 'run-1',
    status: 'done',
    step: null,
    convexDone: true,
    sha: '37c0fcf',
    attempt: 1,
    startedAt: Date.UTC(2026, 10, 27, 20, 14),
    finishedAt: Date.UTC(2026, 10, 27, 20, 18, 12),
    startedBy: 'Peter',
    workflowUrl: null,
    looseCount: 1,
    failure: null,
    milestones: [
      { id: 'a', name: 'Add filters' },
      { id: 'b', name: 'Iconsax icons' },
    ],
  };
  const now = Date.UTC(2026, 10, 30);

  it('a finished run reads Done with its duration, start and summary', () => {
    assert.deepEqual(deployLogRowCopy(base, now), {
      status: 'Done',
      tone: 'success',
      duration: '4m 12s',
      started: 'Nov 27 · 20:14 UTC',
      summary: '2 milestones · 1 loose commit',
      release: null,
      failure: null,
    });
  });

  it('a run whose web deployed and whose Mac app release failed reads Mac app failed with the step', () => {
    const row: DeployLogRow = { ...base, status: 'failed', step: 'mac_notarize', targets: ['web', 'mac'], macVersion: '1.5', failure: 'x' };
    const copy = deployLogRowCopy(row, now);
    assert.equal(copy.status, 'Mac app failed');
    assert.equal(copy.tone, 'danger');
    assert.deepEqual(copy.release, { wide: 'Web and Mac app 1.5', narrow: 'Mac app 1.5' });
    assert.equal(copy.failure, 'Mac app failed at Notarize · Web deployed, so the site is live. Mac app 1.5 was not released.');
    // A web failure keeps the old line.
    assert.equal(deployLogRowCopy({ ...row, step: 'vercel' }, now).status, 'Failed · Vercel');
    assert.equal(deployLogRowCopy({ ...row, step: 'vercel' }, now).failure, 'x');
  });

  it('a failed run names the step that failed', () => {
    const copy = deployLogRowCopy({ ...base, status: 'failed', step: 'vercel', finishedAt: base.startedAt + 52_000 }, now);
    assert.equal(copy.status, 'Failed · Vercel');
    assert.equal(copy.tone, 'danger');
    assert.equal(copy.duration, '52s');
    assert.equal(deployLogRowCopy({ ...base, status: 'failed', step: 'convex' }, now).status, 'Failed · Convex');
    assert.equal(deployLogRowCopy({ ...base, status: 'failed', step: 'dispatch' }, now).status, 'Failed · Did not start');
  });

  it('a running run reads Deploying and Running…', () => {
    const copy = deployLogRowCopy({ ...base, status: 'running', step: 'convex', finishedAt: null, milestones: [], looseCount: 3 }, now);
    assert.equal(copy.status, 'Deploying');
    assert.equal(copy.tone, 'info');
    assert.equal(copy.duration, 'Running…');
    assert.equal(copy.summary, '0 milestones · 3 loose commits');
    assert.equal(deployLogRowCopy({ ...base, status: 'starting', finishedAt: null }, now).status, 'Deploying');
  });

  it('fixtures cover each state, newest first', () => {
    assert.equal(deployLogFixtureState('nope'), 'list');
    for (const state of DEPLOY_LOG_FIXTURE_STATES) {
      const rows = deployLogFixture(state);
      for (let i = 1; i < rows.length; i += 1) assert.ok(rows[i - 1]!.startedAt > rows[i]!.startedAt);
    }
    assert.deepEqual(deployLogFixture('empty'), []);
    assert.equal(deployLogFixture('failed')[0]?.status, 'failed');
    assert.equal(deployLogFixture('running')[0]?.finishedAt, null);
  });
});
