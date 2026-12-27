import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { deployDialogCopy, deployFixture, deployLogFixture, type DeployFixtureState, type DeployLogRow } from '@convex/_lib/deploy';
import { resolutionFixture } from '@convex/_lib/deployClaude';
import { DeployLogView, deploySteps, workflowLabel, type DeployLogListState } from './DeployLog';
import { DeployModalContent } from './DeployModal';

// The test runner compiles JSX to React.createElement, so React has to be in scope.
Object.assign(globalThis, { React });

const NOW = Date.UTC(2026, 10, 30, 12);
const base: DeployLogRow = deployLogFixture('list')[0]!;
const view = (rows: DeployLogRow[], state: DeployLogListState = 'ready', narrow = false) =>
  renderToStaticMarkup(
    createElement(DeployLogView, { rows, summary: null, state, narrow, now: NOW, onLoadMore: () => undefined }),
  );
const states = (row: DeployLogRow) => deploySteps(row).map((step) => step.state);

describe('deploySteps', () => {
  it('a done run has every step done, the start on Dispatch and the finish on Vercel', () => {
    const steps = deploySteps(base);
    assert.deepEqual(states(base), ['done', 'done', 'done']);
    assert.equal(steps[0]?.note, 'Started 15:02 UTC');
    assert.equal(steps[2]?.note, 'Built 15:06 UTC');
  });

  it('a run failed at Vercel shows Dispatch and Convex done and Vercel failed', () => {
    const failed = deployLogFixture('failed')[0]!;
    assert.deepEqual(states(failed), ['done', 'done', 'failed']);
  });

  it('a run that never started fails at Dispatch and the rest did not run', () => {
    const steps = deploySteps({ ...base, status: 'failed', step: 'dispatch', convexDone: false });
    assert.deepEqual(steps.map((step) => step.state), ['failed', 'waiting', 'waiting']);
    assert.equal(steps[1]?.note, 'Did not run');
  });

  it('a running run marks the step in hand active', () => {
    assert.deepEqual(states(deployLogFixture('running')[0]!), ['done', 'done', 'active']);
    assert.deepEqual(states({ ...base, status: 'starting', step: null, finishedAt: null }), ['active', 'waiting', 'waiting']);
    assert.deepEqual(states({ ...base, status: 'running', step: null, convexDone: false, finishedAt: null }), ['done', 'active', 'waiting']);
  });
});

describe('deploySteps with the Mac app', () => {
  it('lists one Mac app step after the web steps, Released with its version once published', () => {
    const row: DeployLogRow = { ...base, targets: ['web', 'mac'], macVersion: '1.5' };
    const steps = deploySteps(row);
    assert.deepEqual(steps.map((step) => step.label), ['Dispatch', 'Convex', 'Vercel', 'Mac app']);
    assert.deepEqual(steps.map((step) => step.state), ['done', 'done', 'done', 'done']);
    assert.equal(steps[3]?.note, 'Released 1.5 15:06 UTC');
    assert.equal(steps[2]?.note, 'Built');
  });

  it('a Mac-app-only run has no web steps', () => {
    const steps = deploySteps({ ...base, targets: ['mac'], convexDone: false });
    assert.deepEqual(steps.map((step) => step.key), ['dispatch', 'mac']);
  });

  it('a run failed at notarize keeps the web done and the Mac app Failed at Notarize', () => {
    const row: DeployLogRow = { ...base, status: 'failed', step: 'mac_notarize', targets: ['web', 'mac'] };
    const steps = deploySteps(row);
    assert.deepEqual(steps.map((step) => step.state), ['done', 'done', 'done', 'failed']);
    assert.equal(steps[3]?.note, 'Failed at Notarize');
  });

  it('a running Mac step reads its verb, and waits while the web runs', () => {
    const steps = deploySteps({ ...base, status: 'running', step: 'mac_sign', finishedAt: null, targets: ['web', 'mac'] });
    assert.equal(steps.find((step) => step.state === 'active')?.note, 'Signing…');
    const web = deploySteps({ ...base, status: 'running', step: 'vercel', finishedAt: null, targets: ['web', 'mac'] });
    assert.deepEqual(web.map((step) => step.state), ['done', 'done', 'active', 'waiting']);
  });

  it('a web-only row keeps the three steps', () => {
    assert.equal(deploySteps({ ...base, targets: ['web'] }).length, 3);
  });
});

describe('DeployModalContent', () => {
  const render = (state: DeployFixtureState, narrow = false, ticked?: boolean) =>
    renderToStaticMarkup(
      createElement(DeployModalContent, {
        copy: deployDialogCopy(deployFixture(state)!, narrow, ticked),
        narrow,
        busy: false,
        error: null,
        onClose: () => undefined,
        onPrimary: () => undefined,
        onToggle: () => undefined,
        onAction: () => undefined,
        onOpenMilestone: () => undefined,
      }),
    );

  it('renders every fixture state at 1440 and 390', () => {
    for (const state of ['ready', 'mac-off', 'mac-forced', 'mac-only', 'mac-only-zero', 'running', 'running-mac', 'failed', 'failed-mac', 'failed-mac-web-done', 'read-only'] as const) {
      for (const narrow of [false, true]) assert.match(render(state, narrow), /data-deploy-dialog="/);
    }
  });

  it('ready shows the Mac app checkbox, milestones with PR links, commits, parts and the version', () => {
    const html = render('ready');
    assert.match(html, /data-deploy-dialog="confirm"/);
    assert.match(html, /MAC APP RELEASE/);
    assert.match(html, /data-testid="deploy-mac-box" data-ticked="true" data-disabled="false"/);
    assert.match(html, /Also release the Mac app/);
    assert.match(html, /Runner or Mac app code changed since 1.4/);
    assert.match(html, />VERSION</);
    assert.doesNotMatch(html, /TARGETS/);
    assert.match(html, /href="https:\/\/github.com\/warehauscollective\/warehaus\/pull\/212" target="_blank" rel="noreferrer"/);
    assert.match(html, /PR #(<!-- -->)?212/);
    assert.match(html, /37c0fcf → fffffff · 4 commits/);
    assert.match(html, /Runner \/ Mac app/);
    assert.match(html, /Mac app 1.4 → 1.5/);
    assert.match(html, /data-testid="deploy-confirm"/);
    assert.doesNotMatch(html, /data-testid="deploy-steps"/);
  });

  it('mac-off leaves the Mac app unticked but tickable, and mac-forced ticks it', () => {
    const html = render('mac-off');
    assert.match(html, /data-deploy-dialog="confirm-no-mac"/);
    assert.match(html, /data-testid="deploy-mac-box" data-ticked="false" data-disabled="false"/);
    assert.match(html, /No Mac app changes since 1.4. Tick to release it anyway./);
    assert.match(html, /Mac app 1.4 · stays as it is/);
    const forced = render('mac-forced');
    assert.match(forced, /data-testid="deploy-mac-box" data-ticked="true"/);
    assert.match(forced, /Mac app 1.4 → 1.5/);
  });

  it('mac-only-zero releases only the Mac app with no WHAT CHANGES row and Deploy to main enabled', () => {
    const html = render('mac-only-zero');
    assert.match(html, /data-deploy-dialog="mac-only"/);
    assert.match(html, /Releases only the Mac app. Web stays as deployed./);
    assert.match(html, /37c0fcf · deployed main, no new commits/);
    assert.doesNotMatch(html, /WHAT CHANGES/);
    assert.match(html, /data-testid="deploy-confirm"/);
    assert.doesNotMatch(html, /disabled=""[^>]*data-testid="deploy-confirm"/);
    const off = render('mac-only-zero', false, false);
    assert.match(off, /disabled=""[^>]*data-testid="deploy-confirm"/);
  });

  it('running shows each step and the GitHub run link, and no checkbox', () => {
    const html = render('running-mac');
    assert.match(html, /data-testid="deploy-step-mac_notarize" data-step-state="running"/);
    assert.match(html, /Notarizing…/);
    assert.match(html, /MAC APP BUILD/);
    assert.match(html, /data-testid="deploy-run-link" href="https:\/\/github.com\/warehauscollective\/warehaus\/actions\/runs\/1"/);
    assert.match(html, /View GitHub run/);
    assert.doesNotMatch(html, /data-testid="deploy-mac-box/);
  });

  it('a web failure offers Retry and says the Mac app was not released', () => {
    const html = render('failed');
    assert.match(html, /The Mac app was not released./);
    assert.match(html, /Not released/);
    assert.match(html, />Retry</);
  });

  it('failed-mac-web-done shows the reason and Retry Mac release', () => {
    const html = render('failed-mac-web-done');
    assert.match(html, /data-deploy-dialog="failed-mac"/);
    assert.match(html, /data-testid="deploy-step-mac_notarize" data-step-state="failed"/);
    assert.match(html, /Mac app 1.5 was not released./);
    assert.match(html, /data-testid="deploy-mac-reason"[^>]*>Reason: Apple notarization rejected the build/);
    assert.match(html, />Retry Mac release</);
  });

  it('a failed deploy, web or Mac app release, offers Troubleshoot & fix beside its retry', () => {
    for (const [state, retry, label] of [
      ['failed', 'Retry', 'Troubleshoot &amp; fix'],
      ['partly', 'Retry', 'Troubleshoot &amp; fix'],
      ['failed-mac-web-done', 'Retry Mac release', 'Troubleshoot &amp; fix'],
    ] as const) {
      const html = render(state);
      assert.match(html, /data-claude-state="(offer|partly)"/);
      assert.match(html, new RegExp(`data-testid="deploy-resolve"[^>]*>(<span[^>]*>)*${label}`));
      assert.match(html, new RegExp(`>${retry}<`));
    }
    assert.match(render('failed'), />TROUBLESHOOT &amp; FIX</);
    assert.match(render('failed-mac-web-done'), />TROUBLESHOOT &amp; FIX</);
    for (const state of ['ready', 'running', 'mac-only-zero'] as const) assert.doesNotMatch(render(state), /deploy-claude/);
  });

  it('needs Peter shows the steps and keeps the retry; transient keeps Retry in the footer only', () => {
    const operator = render('diagnosed');
    assert.match(operator, />Needs Peter</);
    assert.match(operator, />STEPS FOR PETER</);
    assert.match(operator, /Diagnosed in 1m 48s · Ask on Peter opened/);
    assert.match(operator, /data-testid="deploy-confirm"/);
    assert.doesNotMatch(operator, /data-testid="deploy-resolve"/);
    const transient = render('diagnosed-transient', true);
    assert.match(transient, />Transient</);
    assert.match(transient, /Press Retry. It deploys Convex and Vercel again from 37c0fcf.</);
    assert.doesNotMatch(transient, /data-testid="deploy-troubleshoot-retry"/);
    assert.match(render('diagnosed-transient-staff'), /data-testid="deploy-confirm"/);
  });

  it('a plan shows the plan, the files and Approve fix in the footer', () => {
    const html = render('plan-ready');
    assert.match(html, />PLAN</);
    assert.match(html, />FILES IT EXPECTS TO CHANGE</);
    assert.match(html, />apps\/portal\/next.config.ts</);
    assert.doesNotMatch(html, /data-testid="deploy-approve-fix"/);
    assert.match(html, /data-testid="deploy-confirm"[\s\S]*Approve fix/);
    assert.match(render('plan-ready-staff'), /data-testid="deploy-confirm"[\s\S]*Approve fix/);
  });

  it('a Deploy fix links its milestone and puts Open Deploy fix in place of the retry', () => {
    const html = render('fix-pr');
    assert.match(html, /href="\?milestone=fixture-fix"/);
    assert.match(html, /PR #275 open · Building/);
    assert.match(html, />Open Deploy fix</);
    assert.doesNotMatch(html, />Retry</);
    assert.doesNotMatch(html, /data-testid="deploy-note"/);
  });

  it('shows a diagnosis in progress with Stop run, and one that did not finish can be asked for again', () => {
    assert.match(render('resolving'), /Runner peteroqs-laptop-prod started the diagnosis/);
    assert.match(render('resolving'), /3:42 PM/);
    assert.match(render('resolving'), /data-testid="deploy-stop-run"/);
    assert.match(render('resolving-staff'), /data-testid="deploy-stop-run"/);
    assert.match(render('resolve-queued'), /Waiting for a runner/);
    const failed = render('resolve-failed');
    assert.match(failed, /data-testid="deploy-claude-failure"[^>]*>The diagnosis did not finish: the runner went offline.</);
    assert.match(failed, /data-testid="deploy-resolve"/);
  });

  it('renders every Troubleshoot & fix state at 1440 and 390, for Peter and other staff', () => {
    for (const state of ['failed', 'partly', 'resolve-queued', 'resolving', 'plan-ready', 'diagnosed-transient', 'needs-peter', 'fix-pr', 'resolve-failed'] as const) {
      for (const narrow of [false, true]) {
        assert.match(render(state, narrow), /data-testid="deploy-claude"/);
        assert.match(render(`${state}-staff`, narrow), /data-testid="deploy-claude"/);
      }
    }
  });

  it('a failed Mac app release with a plan shows Approve fix in the footer for any staff, Open Deploy fix while the fix is open, and Retry Mac release otherwise', () => {
    const renderMac = (state: Parameters<typeof resolutionFixture>[0] | null, isPeter = true, narrow = false) =>
      renderToStaticMarkup(
        createElement(DeployModalContent, {
          copy: deployDialogCopy({ ...deployFixture('failed-mac-web-done')!, isPeter, resolution: state ? resolutionFixture(state) : null }, narrow),
          narrow,
          busy: false,
          error: null,
          onClose: () => undefined,
          onPrimary: () => undefined,
          onToggle: () => undefined,
          onAction: () => undefined,
          onOpenMilestone: () => undefined,
        }),
      );
    for (const isPeter of [true, false]) {
      for (const narrow of [false, true]) {
        const plan = renderMac('plan-ready', isPeter, narrow);
        assert.match(plan, />TROUBLESHOOT &amp; FIX</);
        assert.match(plan, /data-claude-state="plan-ready"/);
        assert.match(plan, />PLAN</);
        assert.match(plan, />apps\/portal\/next.config.ts</);
        assert.match(plan, /data-testid="deploy-confirm"[\s\S]*Approve fix/);
        assert.doesNotMatch(plan, />Retry Mac release</);
        const open = renderMac('fix-pr', isPeter, narrow);
        assert.match(open, /href="\?milestone=fixture-fix"/);
        assert.match(open, /data-testid="deploy-confirm"[\s\S]*Open Deploy fix/);
        assert.doesNotMatch(open, />Retry Mac release</);
      }
    }
    const offer = renderMac(null);
    assert.match(offer, /data-claude-state="offer"/);
    assert.match(offer, /data-testid="deploy-confirm"[\s\S]*Retry Mac release/);
    assert.doesNotMatch(offer, /Approve fix/);
    assert.doesNotMatch(renderMac(null, false), /data-testid="deploy-confirm"/);
  });

  it('read-only shows the notice and only Close', () => {
    const html = render('read-only');
    assert.match(html, /data-read-only="true"/);
    assert.match(html, /Only Peter can deploy to main/);
    assert.doesNotMatch(html, /data-testid="deploy-confirm"/);
    assert.match(html, /disabled=""/);
  });
});

describe('workflowLabel', () => {
  it('names the run number from a GitHub Actions URL', () => {
    assert.equal(workflowLabel('https://github.com/o/r/actions/runs/152'), 'Workflow portal-deploy #152');
    assert.equal(workflowLabel('https://example.com'), 'Workflow');
  });
});

describe('DeployLogView', () => {
  it('lists one row per run, newest first, with the first row open at 1440', () => {
    const rows = deployLogFixture('list');
    const html = view(rows);
    assert.equal(html.match(/data-testid="deploy-log-row"/g)?.length, rows.length);
    assert.equal(html.match(/data-testid="deploy-log-detail"/g)?.length, 1);
    assert.ok(html.indexOf(rows[0]!.sha) < html.indexOf(rows[1]!.sha));
    assert.match(html, /Deploys · 3/);
  });

  it('opens workflow links in a new tab without a referrer', () => {
    const html = view(deployLogFixture('list'));
    assert.match(html, /href="https:\/\/github.com\/warehauscollective\/warehaus\/actions\/runs\/3" target="_blank" rel="noreferrer"/);
  });

  it('links released milestones to their tile', () => {
    const html = view(deployLogFixture('list'));
    assert.match(html, /href="\?milestone=fixture-filters"/);
    assert.match(html, /1 commit with no milestone/);
  });

  it('the mac-failed fixture holds a supervisor test failure with its first failing test, error line and run log link', () => {
    const row = deployLogFixture('mac-failed').find((entry) => entry.id === 'fixture-log-mac-tests')!;
    assert.equal(row.step, 'mac_build');
    assert.match(String(row.failureReason), /^Mac tests: SupervisorTests\.testRestartsAfterCrash: .*error: /);
    assert.deepEqual(deploySteps(row).find((step) => step.key === 'mac'), { key: 'mac', label: 'Mac app', state: 'failed', note: 'Failed at Mac tests' });
    const html = renderToStaticMarkup(
      createElement(DeployLogView, {
        rows: [row],
        summary: deployFixture('read-only'),
        state: 'ready',
        narrow: false,
        now: NOW,
        onLoadMore: () => undefined,
      }),
    );
    assert.match(html, /Mac app failed at Mac tests · Web deployed, so the site is live. Mac app 1.5 was not released./);
    assert.match(html, /data-testid="deploy-log-mac-reason" data-reason-step="mac_build"[^>]*>Mac tests: SupervisorTests.testRestartsAfterCrash: /);
    assert.match(html, /href="https:\/\/github.com\/warehauscollective\/warehaus\/actions\/runs\/5"/);
  });

  it('a failed web step shows its reason too', () => {
    const row = { ...deployLogFixture('failed')[0]!, failureReason: 'Vercel: Error: Command "npm run build" exited with 1' };
    const html = renderToStaticMarkup(
      createElement(DeployLogView, { rows: [row], summary: deployFixture('read-only'), state: 'ready', narrow: false, now: NOW, onLoadMore: () => undefined }),
    );
    assert.match(html, /data-testid="deploy-log-mac-reason" data-reason-step="vercel"[^>]*>Vercel: Error: Command &quot;npm run build&quot; exited with 1/);
    assert.match(html, /data-testid="deploy-log-step-vercel" data-step-state="failed"/);
  });

  it('a run with the web deployed and the Mac app failed shows Mac app failed, the reason and Retry Mac release for Peter', () => {
    const rows = deployLogFixture('mac-failed');
    const peter = renderToStaticMarkup(
      createElement(DeployLogView, {
        rows,
        summary: deployFixture('ready'),
        state: 'ready',
        narrow: false,
        now: NOW,
        onLoadMore: () => undefined,
        onRetryMac: () => undefined,
      }),
    );
    assert.match(peter, /data-testid="deploy-log-status"[^>]*>.*?Mac app failed/);
    assert.match(peter, /f44c86e · 2 milestones · Web and Mac app 1.5/);
    assert.match(peter, /Mac app failed at Notarize · Web deployed, so the site is live. Mac app 1.5 was not released./);
    assert.match(peter, /data-testid="deploy-log-step-mac" data-step-state="failed"/);
    assert.match(peter, /Failed at Notarize/);
    assert.match(peter, /data-testid="deploy-log-mac-reason"[^>]*>Apple notarization rejected the build/);
    assert.match(peter, /data-testid="deploy-log-retry-mac"/);
    assert.match(peter, />Retry Mac release</);
    // Other staff do not get the button.
    const staff = renderToStaticMarkup(
      createElement(DeployLogView, {
        rows,
        summary: deployFixture('read-only'),
        state: 'ready',
        narrow: false,
        now: NOW,
        onLoadMore: () => undefined,
        onRetryMac: () => undefined,
      }),
    );
    assert.doesNotMatch(staff, /deploy-log-retry-mac/);
    // 390 rows name the Mac app version only.
    assert.match(view(rows, 'ready', true), /f44c86e · 2 milestones · Mac app 1.5/);
  });

  it('shows the failure line on a failed run', () => {
    const html = view(deployLogFixture('failed'));
    assert.match(html, /data-deploy-status="failed"/);
    assert.match(html, /Failed · Vercel/);
    assert.match(html, /data-testid="deploy-log-failure"/);
  });

  it('has empty, loading and Show more states', () => {
    assert.match(view([]), /data-testid="deploy-log-empty"/);
    assert.match(view([], 'loading'), /data-testid="deploy-log-loading"/);
    const more = view(deployLogFixture('list'), 'more');
    assert.match(more, /data-testid="deploy-log-more"/);
    assert.match(more, /Show more/);
    assert.doesNotMatch(view(deployLogFixture('list')), /deploy-log-more/);
  });

  it('at 390 rows carry Details and no inline detail', () => {
    const html = view(deployLogFixture('list'), 'ready', true);
    assert.doesNotMatch(html, /data-testid="deploy-log-detail"/);
    assert.match(html, />Details</);
  });
});

describe('ProjectRoadmap Deploys tab', () => {
  const source = readFileSync(new URL('./ProjectRoadmap.tsx', import.meta.url), 'utf8');

  it('offers the tab only when useDeploysTab says so, and renders DeployLog only for staff', () => {
    assert.match(source, /\.\.\.\(deploysTab \? \[\{ id: 'deploys', label: 'Deploys' \}\] : \[\]\)/);
    assert.match(source, /projectTab === 'deploys' && page && staff \? \(\s*<DeployLog/);
    assert.match(source, /pane === 'deploys' && staff/);
  });
});

describe('useDeploysTab', () => {
  const source = readFileSync(new URL('./DeployLog.tsx', import.meta.url), 'utf8');

  it('skips the summary read for clients and fixtures', () => {
    assert.match(source, /const querying = staff && page && live && !fixtures;/);
    assert.match(source, /if \(!staff\) return null;/);
  });
});
