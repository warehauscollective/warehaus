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
  compareMacVersions,
  nextMacVersion,
  MAC_VERSION_SOURCE_PATH,
  NO_DEPLOY_PARTS,
  defaultDeployTargets,
  deployParts,
  deploySkipSteps,
  deployStepPlan,
  deployStepStates,
  deployTargetsAllowed,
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
    assert.equal(cleanFailureReason('x'.repeat(400))?.length, 300);
    assert.equal(cleanFailureReason('   '), null);
    assert.equal(cleanFailureReason(7), null);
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
    assert.deepEqual(deploySkipSteps(retried), ['convex']);
    assert.deepEqual(deploySkipSteps({ convexDone: true }), ['convex']);
    assert.deepEqual(deploySkipSteps({ stepsDone: ['convex', 'vercel', 'mac_build'], targets: ['web', 'mac'] }), ['convex', 'vercel', 'mac_build']);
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

  it('only Peter starts or retries a deploy', () => {
    for (const name of ['start', 'retry']) {
      const body = source.slice(source.indexOf(`export const ${name} = adminMutation`));
      assert.match(body.slice(0, 400), /if \(!isPeter\(ctx\.identity\)\) return \{ ok: false, error: DEPLOY_ONLY_PETER \}/);
    }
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

  it('reads 0 to deploy with a disabled button for Peter when nothing waits', () => {
    assert.deepEqual(deployChipCopy(deployFixture('idle')), {
      state: 'idle',
      label: '0 to deploy',
      button: { label: 'Deploy to main', disabled: true },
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
    assert.deepEqual(deployChipCopy(deployFixture('failed')), {
      state: 'failed',
      label: 'Deploy failed',
      button: { label: 'Retry', disabled: false },
    });
  });

  it('has the Mac app fixtures', () => {
    for (const state of ['mac-only', 'running-mac', 'failed-mac'] as const) assert.ok(DEPLOY_FIXTURE_STATES.includes(state));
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

  it('falls back to the ready fixture for an unknown state', () => {
    assert.equal(deployFixtureState('nope'), 'ready');
    assert.equal(deployFixtureState('failed'), 'failed');
  });
});

describe('dialog copy', () => {
  it('shows the targets, milestones with pull requests, commits, parts and Mac version before a deploy', () => {
    const copy = deployDialogCopy(deployFixture('ready')!, false);
    assert.equal(copy.state, 'confirm');
    assert.equal(copy.readOnly, false);
    assert.equal(copy.title, 'Deploy to main?');
    assert.equal(copy.lead, '2 Shipped milestones and 4 commits go to production from one main commit.');
    assert.equal(copy.notice, null);
    assert.equal(copy.run, null);
    const confirm = copy.confirm!;
    assert.deepEqual(confirm.targets, [
      { key: 'web', label: 'Web', caption: 'Convex and Vercel', ticked: true, disabled: false },
      { key: 'mac', label: 'Mac app', caption: 'Build, sign, notarize, publish', ticked: true, disabled: false },
    ]);
    assert.deepEqual(confirm.milestones, [
      { name: 'Add filters in the project list', pr: 212, href: 'https://github.com/warehauscollective/warehaus/pull/212' },
      { name: 'Iconsax icons across the Portal', pr: 214, href: 'https://github.com/warehauscollective/warehaus/pull/214' },
    ]);
    assert.equal(confirm.range, '37c0fcf → fffffff');
    assert.equal(confirm.count, '4 commits');
    assert.deepEqual(confirm.parts.map((part) => [part.label, part.status]), [
      ['Convex functions', 'Changes'],
      ['Convex schema', 'No change'],
      ['Portal web', 'Changes'],
      ['Runner / Mac app', 'Changes'],
    ]);
    assert.equal(confirm.mac, 'Mac app 1.4 → 1.5');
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
    const mac = copy.confirm!.targets[1]!;
    assert.deepEqual(mac, { key: 'mac', label: 'Mac app', caption: 'No Mac app changes', ticked: false, disabled: false });
    assert.equal(copy.confirm!.parts[3]?.status, 'No change');
    assert.equal(copy.confirm!.mac, 'Mac app 1.4 · stays as it is');
    // Peter ticks it to force a release.
    const forced = deployDialogCopy(deployFixture('mac-off')!, false, ['web', 'mac']);
    assert.equal(forced.primary?.disabled, false);
    assert.equal(forced.confirm!.mac, 'Mac app 1.4 → 1.5');
  });

  it('lets the Mac app go on its own and disables Deploy to main with nothing ticked', () => {
    const view = deployFixture('mac-only')!;
    assert.equal(deployDialogCopy(view, false, ['mac']).primary?.disabled, false);
    assert.deepEqual(deployDialogCopy(view, false, ['mac']).confirm!.targets.map((target) => target.ticked), [false, true]);
    assert.equal(deployDialogCopy(view, false, []).primary?.disabled, true);
    assert.equal(deployDialogCopy({ ...view, sha: null }, false).primary?.disabled, true);
  });

  it('says so when no milestone waits, with the singular for one commit', () => {
    const copy = deployDialogCopy(deployFixture('mac-only')!, false);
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

  it('names each Mac app step while it runs', () => {
    const copy = deployDialogCopy(deployFixture('running-mac')!, false);
    assert.equal(copy.run!.line, '37c0fcf · Web and Mac app');
    assert.deepEqual(copy.run!.steps.map((step) => step.status), ['Done', 'Done', 'Done', 'Done', 'Notarizing…', 'Waiting']);
    assert.equal(deployStepStatus('mac_build', 'running'), 'Building…');
    assert.equal(deployStepStatus('mac_sign', 'running'), 'Signing…');
    assert.equal(deployStepStatus('mac_publish', 'running'), 'Publishing…');
    assert.equal(deployStepStatus('convex', 'running'), 'Deploying…');
    assert.equal(deployTargetsLabel(['mac']), 'Mac app only');
  });

  it('names the failed step and offers Retry from the same commit', () => {
    const copy = deployDialogCopy(deployFixture('failed')!, false);
    assert.equal(copy.title, 'Deploy failed');
    assert.equal(copy.lead, 'Convex deployed, then Vercel failed. The site is still on the last Vercel build.');
    assert.deepEqual(copy.run!.steps.slice(0, 2).map((step) => step.status), ['Done', 'Failed']);
    assert.deepEqual(copy.note, {
      icon: 'Refresh',
      text: 'Retry runs again from the same commit, 37c0fcf. Steps that passed stay done and are skipped.',
    });
    assert.deepEqual([copy.cancel, copy.primary], ['Close', { label: 'Retry', disabled: false, loading: false }]);
    assert.equal(deployDialogCopy(deployFixture('failed')!, true).note?.text, 'Retry runs again from 37c0fcf. Steps that passed stay done.');
  });

  it('on a failed Mac app step says the site is live and the later steps did not start', () => {
    const wide = deployDialogCopy(deployFixture('failed-mac')!, false);
    assert.equal(wide.lead, 'Notarize failed. Convex and Vercel deployed, so the site is live. The Mac app was not published.');
    assert.deepEqual(wide.run!.steps.map((step) => step.status), ['Done', 'Done', 'Done', 'Done', 'Failed', 'Not started']);
    assert.equal(deployDialogCopy(deployFixture('failed-mac')!, true).lead, 'Notarize failed. The site is live. The Mac app was not published.');
  });

  it('is read-only for staff other than Peter: the notice, no ticking, only Close', () => {
    const copy = deployDialogCopy(deployFixture('read-only')!, false);
    assert.equal(copy.readOnly, true);
    assert.equal(copy.title, 'Deploy to main');
    assert.equal(copy.notice, 'Only Peter can deploy to main');
    assert.ok(copy.confirm!.targets.every((target) => target.disabled));
    assert.deepEqual([copy.cancel, copy.primary], ['Close', null]);
    const failed = deployDialogCopy({ ...deployFixture('failed-mac')!, isPeter: false }, false);
    assert.equal(failed.notice, 'Only Peter can deploy to main');
    assert.equal(failed.primary, null);
    assert.equal(failed.note, null);
    assert.ok(failed.run!.link);
  });

  it('has a fixture for every modal state', () => {
    for (const state of ['ready', 'mac-off', 'mac-only', 'running', 'running-mac', 'failed', 'failed-mac', 'read-only'] as const) {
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
    assert.match(component, /if \(!view\.isPeter \|\| view\.run\?\.status !== 'failed'\) return;/);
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
    });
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
