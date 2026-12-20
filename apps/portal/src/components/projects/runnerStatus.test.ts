import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  RUNNER_BEFORE_AUTO_UPDATES,
  RUNNER_HEALTH_STATES,
  RUNNER_UPDATING_MS,
  runnerHealthCopy,
  runnerHealthState,
  runnerVersionCopy,
  runnerVersionRowLine,
  runnerVersionState,
  runnerUsageBars,
  type RunnerHealthView,
} from '@convex/_lib/runnerHealth';
import { MAC_APP_DOWNLOAD_PATH } from '@/lib/data/appDownloads';
import {
  RunnerBehindBody,
  RunnerConfirmBody,
  RunnerControls,
  RunnerControlsView,
  RunnerListBody,
  RunnerOutOfDateBody,
  RunnerPairedBody,
  RunnerRevokeBody,
  RunnerSetupBody,
  RunnerStatusBody,
  RunnerStatusChip,
  RunnerUsagePopover,
  HoverChip,
  RUNNER_USAGE_FIXTURES,
  runnerUsageFixtureState,
  runnerUsageViewFixture,
  runnerChipExpanded,
  runnerFixtureState,
  runnerHealthFixture,
  runnerIdPrefill,
  runnerModalStep,
  runnerUsageCopy,
  runnerUsageFixture,
  runnerVersionFixture,
  runnerVersionFixtureState,
  RUNNER_USAGE_ROWS,
  RUNNER_VERSION_FIXTURES,
} from './RunnerStatus';

// The test runner compiles JSX to React.createElement, so React has to be in scope.
Object.assign(globalThis, { React });

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const NOW = 1_800_000_000_000;
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
const chip = (state: (typeof RUNNER_HEALTH_STATES)[number], compact = false, onAddRepo?: () => void) =>
  renderToStaticMarkup(
    createElement(RunnerStatusChip, { copy: runnerHealthCopy(runnerHealthFixture(state, NOW), NOW), compact, onAddRepo }),
  );
const body = (state: (typeof RUNNER_HEALTH_STATES)[number]) =>
  renderToStaticMarkup(createElement(RunnerStatusBody, { copy: runnerHealthCopy(runnerHealthFixture(state, NOW), NOW) }));

describe('runner status fixtures', () => {
  it('has a fixture for every ?runner= value, and Ready by default', () => {
    assert.deepEqual([...RUNNER_HEALTH_STATES], ['ready', 'working', 'paused', 'offline', 'offline-building', 'no-repo', 'no-runner']);
    for (const state of RUNNER_HEALTH_STATES) {
      assert.equal(runnerFixtureState(state), state);
      assert.equal(runnerHealthState(runnerHealthFixture(state, NOW), NOW), state);
    }
    assert.equal(runnerFixtureState(null), 'ready');
    assert.equal(runnerFixtureState('nope'), 'ready');
  });
});

describe('runner status chip', () => {
  it('shows the 1440 line for each state', () => {
    assert.equal(text(chip('ready')), 'Runner ready · peter-mbp-prod · seen 4m ago');
    assert.equal(text(chip('working')), 'Runner working · Client experience launch');
    assert.equal(text(chip('paused')), 'Runner paused · peter-mbp-prod · seen 4m ago');
    assert.equal(text(chip('offline')), 'Runner offline · last seen 2h ago');
    assert.equal(text(chip('offline-building')), 'Runner offline · Client experience launch');
    assert.equal(text(chip('no-repo', false, () => undefined)), 'Runner not set up · Add repo');
    assert.equal(text(chip('no-runner')), 'Runner not set up · Set up runner');
  });

  it('shrinks to a dot and a short label at 390', () => {
    const labels = RUNNER_HEALTH_STATES.map((state) => text(chip(state, true, () => undefined)));
    assert.deepEqual(labels, ['Ready', 'Working', 'Paused', 'Offline', 'Offline', 'Not set up', 'Not set up']);
  });

  it('uses the right dot and the amber outline only for offline while Building', () => {
    const dots = RUNNER_HEALTH_STATES.map((state) => /data-runner-dot="(\w+)"/.exec(chip(state))?.[1]);
    assert.deepEqual(dots, ['ready', 'warning', 'warning', 'offline', 'warning', 'unset', 'unset']);
    for (const state of RUNNER_HEALTH_STATES) {
      const html = chip(state);
      assert.equal(html.includes('border:1px solid var(--warning)'), state === 'offline-building', state);
      // Not set up is the ring alone: one circle. Working is the Drift TL grid. Every other dot has a core.
      assert.equal((html.match(/<circle/g) ?? []).length, state === 'no-repo' || state === 'no-runner' ? 1 : state === 'working' ? 0 : 2, state);
    }
  });

  it('opens the modal from one button, with Add repo as its own control only when there is somewhere to go', () => {
    const linked = chip('no-repo', false, () => undefined);
    assert.equal((linked.match(/<button/g) ?? []).length, 2);
    assert.match(linked, /data-testid="runner-status-add-repo"/);
    assert.equal((chip('no-repo').match(/<button/g) ?? []).length, 1);
    assert.equal((chip('no-runner', false, () => undefined).match(/<button/g) ?? []).length, 1);
    assert.match(chip('ready'), /aria-haspopup="dialog"/);
  });
});

describe('runner status modal body', () => {
  it('shows the fields and helper for each state', () => {
    assert.equal(
      text(body('ready')),
      'Runner ready RUNNER peter-mbp-prod LAST SEEN 4m ago MILESTONE — The runner will start an agent when a milestone moves to Building.',
    );
    assert.equal(
      text(body('working')),
      'Runner working RUNNER peter-mbp-prod LAST SEEN 4m ago MILESTONE Client experience launch The runner is working on this milestone.',
    );
    assert.equal(
      text(body('offline')),
      "Runner offline RUNNER peter-mbp-prod LAST SEEN 2h ago MILESTONE — ON THE MAC Open Warehaus Portal from Applications No runner serving this repository has been seen in the last 10 minutes. The runner app starts at login, so check the Mac is on and open Warehaus Portal if it was quit. Moving a milestone to Building won't start an agent until one is running.",
    );
    assert.equal(
      text(body('offline-building')),
      'Runner offline RUNNER peter-mbp-prod LAST SEEN 2h ago MILESTONE Client experience launch ON THE MAC Open Warehaus Portal from Applications Client experience launch is Building and waiting for the runner. Open Warehaus Portal on the Mac to pick the milestone up.',
    );
    assert.equal(
      text(body('no-repo')),
      'Runner not set up RUNNER — LAST SEEN — MILESTONE — This project has no GitHub repo. Add a repo before the runner can start an agent.',
    );
    assert.equal(
      text(body('no-runner')),
      'Runner not set up RUNNER — LAST SEEN — MILESTONE — Download the app and open it. It asks you to sign in to GitHub and Claude Code, then sends you back here to confirm this Mac. No terminal needed.',
    );
  });
});

describe('runner status is staff only', () => {
  const source = read('./RunnerStatus.tsx');
  const roadmap = read('./ProjectRoadmap.tsx');

  it('renders nothing and asks Convex nothing for a client', () => {
    assert.match(source, /const querying = staff && live && !fixtures;/);
    assert.match(source, /querying \? \{ projectId: projectId as Id<'projects'>, hostSlug \} : 'skip'/);
    assert.match(source, /querying && open && step === 'confirm' \? \{ code, hostSlug \} : 'skip'/);
    assert.match(source, /if \(!staff \|\| now == null\) return null;/);
    // The chip sits inside the staff branch of the heading action (the Page header's full slot).
    const action = roadmap.slice(roadmap.indexOf('const headerAction ='), roadmap.indexOf('<RunnerHealth') + 1);
    assert.match(action, /staff \? \(/);
    assert.equal((roadmap.match(/<RunnerHealth/g) ?? []).length, 1);
  });

  it('uses one modal: PortalModal, 520 wide, a bottom sheet on a phone, no drawer', () => {
    assert.match(source, /<PortalModal[\s\S]*?header="default"[\s\S]*?width=\{520\}[\s\S]*?sheet=\{narrow \? 'bottom' : 'center'\}/);
    assert.equal(/drawer|aside|position: 'fixed'/i.test(source), false);
  });

  it('moves the relative times on a local clock, not a second query', () => {
    // The chip's one query, plus the pairing lookup that runs only while staff confirm a code.
    // Health, the pairing lookup while confirming, the download only while setting up
    // or while the status step shows Behind, and the runner's usage only while the modal shows its status.
    assert.equal((source.match(/useSafeQuery</g) ?? []).length, 4);
    assert.match(source, /querying && open && step === 'status' \? usageRunnerId/);
    assert.match(source, /querying && \(settingUp \|\| \(open && step === 'status' && behind\)\) \? \{ hostSlug \} : 'skip'/);
    assert.match(source, /RUNNER_CLOCK_MS = 20_000/);
    assert.match(source, /window\.setInterval\(\(\) => setNow\(Date\.now\(\)\), intervalMs\)/);
  });

  it('keeps runner data out of every client view', () => {
    const projects = read('../../../convex/projects.ts');
    const clientShape = projects.slice(projects.indexOf('function toClientProject'), projects.indexOf('export const'));
    assert.equal(/runner|lastSeen/i.test(clientShape), false);
    for (const block of projects.split('export const ').filter((part) => part.includes('= clientQuery('))) {
      assert.equal(/runner|lastSeen/i.test(block), false);
    }
    assert.equal(/runner/i.test(read('../../lib/data/view-models.ts')), false);
  });
});

describe('runner set-up states', () => {
  const noop = () => undefined;
  const view = runnerHealthFixture('ready', NOW);
  const copy = runnerHealthCopy(view, NOW);
  const html = (element: Parameters<typeof renderToStaticMarkup>[0]) => text(renderToStaticMarkup(element));

  it('sets up from the runner app, with no terminal', () => {
    const download = { version: '1.0.0' };
    assert.equal(
      html(createElement(RunnerSetupBody, { download, code: '', onCode: noop, onPair: noop })),
      'No runner set up RUNNER APP FOR MAC Apple silicon · macOS 14 or later · 1.0.0 Pairing code Download the app and open it. It asks you to sign in to GitHub and Claude Code, then sends you back here to confirm this Mac. No terminal needed. Download runner app',
    );
    assert.match(html(createElement(RunnerSetupBody, { download, code: 'K7QM-4XPA', onCode: noop, onPair: noop })), /Pair runner$/);
    assert.match(html(createElement(RunnerSetupBody, { download: null, code: '', onCode: noop, onPair: noop })), /no release on this deployment yet/);
    assert.equal(
      html(createElement(RunnerConfirmBody, { code: 'K7QM-4XPA', production: true, runnerId: 'peter-mbp-prod', onRunnerId: noop, onCancel: noop, onConfirm: noop })),
      'Confirm this runner CODE K7QM-4XPA DEPLOYMENT Production Runner id Only confirm a code you can see in the runner app on your Mac. Codes expire after 10 minutes. Cancel Confirm and pair',
    );
    assert.equal(
      html(createElement(RunnerPairedBody, { runnerId: 'peter-mbp-prod', lastSeen: 'Just now', onDone: noop })),
      'Runner paired RUNNER peter-mbp-prod LAST SEEN Just now SERVES Every project with a repository this Mac can reach KEEP IT RUNNING Starts at login from the runner app The runner app starts at login and restarts the runner if it stops. Pause it or remove it from the menu bar on the Mac. Done',
    );
  });

  it('says why Confirm is disabled, and stops once it is not', () => {
    const confirm = (runnerId: string) =>
      renderToStaticMarkup(createElement(RunnerConfirmBody, { code: 'K7QM-4XPA', production: true, runnerId, onRunnerId: noop, onCancel: noop, onConfirm: noop }));
    assert.match(confirm('  '), /aria-describedby="runner-confirm-hint"/);
    assert.match(text(confirm('  ')), /Confirm and pair Enter a runner id to pair\.$/);
    assert.doesNotMatch(confirm('peter-mbp-prod'), /runner-disabled-hint/);
  });

  it('fills the proposed runner id once for a code, so a cleared field stays cleared', () => {
    const found = { code: 'K7QM-4XPA', proposedRunnerId: 'peter-mbp-prod' };
    assert.equal(runnerIdPrefill({ step: 'confirm', found, filledFor: null }), 'peter-mbp-prod');
    assert.equal(runnerIdPrefill({ step: 'confirm', found, filledFor: 'K7QM-4XPA' }), null);
    assert.equal(runnerIdPrefill({ step: 'confirm', found: { code: 'ZZZZ-9999', proposedRunnerId: 'studio-mini-prod' }, filledFor: 'K7QM-4XPA' }), 'studio-mini-prod');
    assert.equal(runnerIdPrefill({ step: 'confirm', found: undefined, filledFor: null }), null);
    assert.equal(runnerIdPrefill({ step: 'setup', found, filledFor: null }), null);
  });

  it('draws the pairing inputs as the Figma Input: surface-2, a 2px ring border, 16 radius, 14/21', () => {
    const download = { version: '1.0.0' };
    const input = renderToStaticMarkup(createElement(RunnerSetupBody, { download, code: '', onCode: noop, onPair: noop })).match(/<input[^>]*>/)?.[0] ?? '';
    for (const rule of ['padding:10px 12px', 'border-radius:16px', 'border:2px solid var(--ring)', 'background:var(--surface-2)', 'font-size:14px', 'line-height:21px']) {
      assert.ok(input.includes(rule), rule);
    }
  });

  it('shows no terminal command anywhere in the runner UI', () => {
    for (const file of ['./RunnerStatus.tsx', './RunnerPairLink.tsx']) {
      assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), 'utf8'), /npm run|git pull|terminal command/, file);
    }
  });

  it('lists registered runners with Revoke, and asks before revoking the last one', () => {
    assert.equal(
      html(createElement(RunnerListBody, { copy, runners: view.runners, production: true, now: NOW, onRevoke: noop, onPairAnother: noop })),
      'Runner ready RUNNERS ON PRODUCTION 2 registered peter-mbp-prod SEEN 4 MIN AGO Revoke studio-mini-prod SEEN 3 DAYS AGO Revoke Revoking a runner stops it taking work at once. Any run in progress goes back to the queue. Pair another runner',
    );
    const runner = view.runners[0]!;
    assert.equal(
      html(createElement(RunnerRevokeBody, { runner, now: NOW, lastRunner: true, production: true, onCancel: noop, onRevoke: noop })),
      'Revoke peter-mbp-prod? RUNNER peter-mbp-prod LAST SEEN 4 min ago It stops taking work at once, and any run in progress goes back to the queue. This is the last production runner, so production milestones wait until another is paired. Cancel Revoke runner',
    );
  });

  it('colors the heading dots as Figma: muted on Confirm, amber ring with a danger core on Revoke', () => {
    const heading = (markup: string) => markup.match(/<svg[^>]*data-runner-dot[^>]*>.*?<\/svg>/)?.[0] ?? '';
    const confirm = heading(renderToStaticMarkup(createElement(RunnerConfirmBody, { code: 'K7QM-4XPA', production: true, runnerId: 'peter-mbp-prod', onRunnerId: noop, onCancel: noop, onConfirm: noop })));
    assert.match(confirm, /data-runner-dot="offline"/);
    assert.match(confirm, /color:var\(--muted\)/);
    assert.match(confirm, /r="4" fill="currentColor"/);
    const revoke = heading(renderToStaticMarkup(createElement(RunnerRevokeBody, { runner: view.runners[0]!, now: NOW, lastRunner: true, production: true, onCancel: noop, onRevoke: noop })));
    assert.match(revoke, /color:var\(--warning\)/);
    assert.match(revoke, /stroke="currentColor"/);
    assert.match(revoke, /r="4" fill="var\(--danger, #e5484d\)"/);
  });

  it('says a runner is out of date and that the app updates itself', () => {
    const old = { ...view, protocolMin: 4, runners: [{ ...view.runners[0]!, protocolVersion: 3 }] };
    assert.equal(
      html(createElement(RunnerOutOfDateBody, { view: old, now: NOW })),
      'Runner out of date RUNNER peter-mbp-prod LAST SEEN 4 min ago VERSION Protocol 3 · the Portal needs 4 UPDATE The runner app updates itself between runs The Portal refuses claims from this runner until it updates. The app installs the update after any run in progress. If it stays out of date, choose Check for update in its menu.',
    );
    assert.equal(html(createElement(RunnerOutOfDateBody, { view, now: NOW })), '');
  });

  it('offers Manage runners from the status body, and reads ?runnerModal= steps', () => {
    assert.match(text(renderToStaticMarkup(createElement(RunnerStatusBody, { copy, onManage: noop }))), /Manage runners$/);
    assert.equal(runnerModalStep('revoke'), 'revoke');
    assert.equal(runnerModalStep('open'), null);
  });

  it('shows the compact chip by default and the expanded line only on hover at 1440', () => {
    const source = read('./RunnerStatus.tsx');
    assert.match(source, /<RunnerStatusChip\s+copy=\{copy\}\s+compact\s+onOpen=\{!hover && hasUsage \? \(\) => setTapped\(\(open\) => !open\) : onOpen\}/);
    assert.match(source, /<HoverChip copy=\{copy\} hover=\{!phone\}/);
    assert.match(source, /position: 'absolute', top: 0, right: 0/);
    assert.match(chip('ready'), /data-size="default"/);
    assert.match(chip('ready', true), /data-size="compact"/);
  });

  it('expands on hover or keyboard focus at 1440, and never on a phone', () => {
    assert.equal(runnerChipExpanded({ hover: true, hovered: false, focused: false }), false);
    assert.equal(runnerChipExpanded({ hover: true, hovered: true, focused: false }), true);
    // Focus keeps the line open after the pointer leaves, so the focused button never unmounts.
    assert.equal(runnerChipExpanded({ hover: true, hovered: false, focused: true }), true);
    assert.equal(runnerChipExpanded({ hover: false, hovered: true, focused: true }), false);
  });

  it('gives the compact and the expanded chip the same button that opens the modal', () => {
    for (const compact of [true, false]) {
      const html = chip('ready', compact);
      assert.match(html, /<button type="button" data-testid="runner-status-open" aria-haspopup="dialog"/);
      assert.doesNotMatch(html, /tabindex="-1"/);
    }
  });
});

describe('pairing link from the runner app', async () => {
  const { runnerPairCode } = await import('./RunnerPairLink');
  const { runnerPairUrl, RUNNER_PAIR_QUERY } = await import('@warehaus/runner-protocol');
  it('reads the code from ?runnerPair= and ignores anything else', () => {
    assert.equal(runnerPairCode('k7qm-4xpa'), 'K7QM-4XPA');
    assert.equal(runnerPairCode('K7QM4XPA'), 'K7QM-4XPA');
    assert.equal(runnerPairCode('nope'), null);
    assert.equal(runnerPairCode(null), null);
  });
  it('round-trips the URL the app opens', () => {
    const url = new URL(runnerPairUrl('https://portal.example', 'k7qm-4xpa'));
    assert.equal(url.pathname, '/');
    assert.equal(runnerPairCode(url.searchParams.get(RUNNER_PAIR_QUERY)), 'K7QM-4XPA');
  });
  it('is mounted once in the Portal shell, staff only', () => {
    const shell = readFileSync(new URL('../layout/PortalShell.tsx', import.meta.url), 'utf8');
    assert.equal((shell.match(/<RunnerPairLink \/>/g) ?? []).length, 1);
    const link = readFileSync(new URL('./RunnerPairLink.tsx', import.meta.url), 'utf8');
    assert.match(link, /data\.tenant\.mode === 'team'/);
  });
});

describe('runner status modal usage', () => {
  const usageBody = (state: 'ready' | 'working') => {
    const copy = runnerHealthCopy(runnerHealthFixture(state, NOW), NOW);
    return renderToStaticMarkup(createElement(RunnerStatusBody, { copy, usage: runnerUsageCopy(runnerUsageFixture(NOW), NOW) }));
  };

  it('shows the model, the LAST RUNS line and the newest runs, as on the Ready frame', () => {
    const plain = text(usageBody('ready'));
    assert.match(
      plain,
      /^Runner ready RUNNER peter-mbp-prod MODEL claude-opus-5-5 · medium effort LAST SEEN 4m ago MILESTONE — LAST RUNS Last 5 runs · 2\.0M tokens · \$11\.40 · average 6m 12s 10:58 AM BUILD Task 03 · Approve responsive layout claude-opus-5-5 · medium effort IN 18\.2k OUT 6\.4k CACHE 412k COST \$1\.84 TIME 7m 03s TURNS 38 Yesterday BUILD Task 02 · Interactive session claude-opus-5-5 · medium effort Usage not reported The runner will start an agent when a milestone moves to Building\.$/,
    );
  });

  it('shows the same on the Working frame', () => {
    assert.match(text(usageBody('working')), /MODEL claude-opus-5-5 · medium effort .* MILESTONE Client experience launch LAST RUNS Last 5 runs/);
  });

  it('lists at most the newest rows and adds up the last five runs', () => {
    const copy = runnerUsageCopy(runnerUsageFixture(NOW), NOW)!;
    assert.equal(copy.runs.length, RUNNER_USAGE_ROWS);
    assert.equal(copy.summary, 'Last 5 runs · 2.0M tokens · $11.40 · average 6m 12s');
  });

  it('shows no usage for a runner with no runs, and a dash when no run named a model', () => {
    assert.equal(runnerUsageCopy({ runnerId: 'peter-mbp-prod', runs: [] }, NOW), null);
    assert.equal(runnerUsageCopy(null, NOW), null);
    const fixture = runnerUsageFixture(NOW);
    const unnamed = { ...fixture, runs: fixture.runs.map((run) => ({ ...run, model: null, effort: null })) };
    assert.equal(runnerUsageCopy(unnamed, NOW)?.model, '—');
  });
});

describe('Mac app version on the runner chip', () => {
  const HOUR = RUNNER_UPDATING_MS;
  const latest = { version: '1.5', publishedAt: NOW - 20 * 60_000 };
  const withRunners = (runners: RunnerHealthView['runners'], release = latest): RunnerHealthView => ({
    ...runnerHealthFixture('ready', NOW),
    runners,
    latestRelease: release,
  });
  const fresh = NOW - 4 * 60_000;

  it('rates one runner: up to date, Updating inside the hour, then Behind', () => {
    assert.equal(runnerVersionState('1.5', latest, NOW), 'up-to-date');
    assert.equal(runnerVersionState('1.6', latest, NOW), 'up-to-date');
    assert.equal(runnerVersionState('1.4', latest, NOW), 'updating');
    assert.equal(runnerVersionState('1.4', { ...latest, publishedAt: NOW - HOUR }, NOW), 'behind');
    assert.equal(runnerVersionState('1.9', { version: '1.10', publishedAt: NOW - 2 * HOUR }, NOW), 'behind');
    assert.equal(runnerVersionState(null, { ...latest, publishedAt: NOW - 2 * HOUR }, NOW), 'behind');
  });

  it('shows nothing new before the first release', () => {
    const view = runnerHealthFixture('ready', NOW);
    assert.equal(runnerVersionCopy(view, NOW), null);
    assert.equal(runnerHealthCopy(view, NOW).compactLabel, 'Ready');
  });

  it('Up to date: Ready · version, and the version line on hover', () => {
    const copy = runnerHealthCopy(withRunners([{ id: 'peter-mbp-prod', lastSeenAt: fresh, appVersion: '1.5' }]), NOW);
    assert.equal(copy.compactLabel, 'Ready · 1.5');
    assert.equal(copy.label, 'Runner ready');
    assert.equal(copy.meta, 'Version 1.5 · up to date');
    assert.equal(copy.version?.field, 'Mac app 1.5 · up to date');
    assert.equal(copy.warning, false);
    assert.equal(copy.dot, 'ready');
  });

  it('Updating: within the hour, the green dot', () => {
    const copy = runnerHealthCopy(withRunners([{ id: 'peter-mbp-prod', lastSeenAt: fresh, appVersion: '1.4' }]), NOW);
    assert.equal(copy.compactLabel, 'Updating');
    assert.equal(copy.meta, 'Version 1.4 → 1.5 · within the hour');
    assert.equal(copy.version?.field, 'Mac app 1.4 → 1.5 · updating');
    assert.equal(copy.dot, 'ready');
    assert.equal(copy.warning, false);
  });

  it('Behind: the warning style, naming the runner and both versions', () => {
    const release = { version: '1.5', publishedAt: NOW - 2 * HOUR };
    const copy = runnerHealthCopy(withRunners([{ id: 'studio-mini-prod', lastSeenAt: fresh, appVersion: '1.3' }], release), NOW);
    assert.equal(copy.compactLabel, 'Behind');
    assert.equal(copy.meta, '1.3 on studio-mini-prod · latest 1.5');
    assert.equal(copy.version?.field, 'Mac app 1.3 on this Mac · latest 1.5');
    assert.equal(copy.version?.helper, 'studio-mini-prod updates itself at its next check, within 15 minutes of coming online.');
    assert.equal(copy.dot, 'warning');
    assert.equal(copy.warning, true);
  });

  it('Behind with an app that sends no version asks for the one manual download', () => {
    const release = { version: '1.5', publishedAt: NOW - 2 * HOUR };
    const copy = runnerHealthCopy(withRunners([{ id: 'studio-mini-prod', lastSeenAt: fresh, appVersion: null }], release), NOW);
    assert.equal(copy.meta, '— on studio-mini-prod · latest 1.5');
    assert.equal(copy.version?.helper, RUNNER_BEFORE_AUTO_UPDATES);
  });

  it('with several runners shows the worst case and the runner furthest behind', () => {
    const old = { version: '1.5', publishedAt: NOW - 2 * HOUR };
    const runners = [
      { id: 'a', lastSeenAt: fresh, appVersion: '1.5' },
      { id: 'b', lastSeenAt: fresh, appVersion: '1.4' },
      { id: 'c', lastSeenAt: fresh, appVersion: '1.2' },
    ];
    assert.equal(runnerVersionCopy(withRunners(runners, old), NOW)?.runner, 'c');
    assert.equal(runnerVersionCopy(withRunners(runners, old), NOW)?.state, 'behind');
    assert.equal(runnerVersionCopy(withRunners(runners), NOW)?.state, 'updating');
    assert.equal(runnerVersionCopy(withRunners([runners[0]!]), NOW)?.state, 'up-to-date');
  });

  it('only replaces Ready: Working and Offline stay as they are', () => {
    const working = { ...withRunners([{ id: 'a', lastSeenAt: fresh, appVersion: '1.3' }]), working: { milestoneId: 'm', milestoneName: 'M' } };
    assert.equal(runnerHealthCopy(working, NOW).compactLabel, 'Working');
    assert.equal(runnerHealthCopy(working, NOW).version, null);
  });

  it('lists each runner with its version before when it was seen', () => {
    const release = { version: '1.5', publishedAt: NOW - 2 * HOUR };
    assert.equal(runnerVersionRowLine({ id: 'a', lastSeenAt: NOW - 4 * 60_000, appVersion: '1.5' }, release, NOW), 'Version 1.5 · up to date · seen 4 min ago');
    assert.equal(runnerVersionRowLine({ id: 'a', lastSeenAt: NOW - 4 * 60_000, appVersion: '1.3' }, release, NOW), 'Version 1.3 · behind · seen 4 min ago');
    assert.equal(runnerVersionRowLine({ id: 'a', lastSeenAt: NOW - 4 * 60_000, appVersion: '1.4' }, latest, NOW), 'Version 1.4 · updating · seen 4 min ago');
    assert.equal(runnerVersionRowLine({ id: 'a', lastSeenAt: null }, null, NOW), null);
  });

  it('reads the version fixtures and renders each chip at both sizes', () => {
    assert.equal(runnerVersionFixtureState('version-behind'), 'version-behind');
    assert.equal(runnerVersionFixtureState('ready'), null);
    const expected = {
      'version-current': ['Ready · 1.4', 'Version 1.4 · up to date'],
      'version-updating': ['Updating', 'Version 1.4 → 1.5 · within the hour'],
      'version-behind': ['Behind', '1.3 on studio-mini-prod · latest 1.5'],
    } as const;
    for (const state of RUNNER_VERSION_FIXTURES) {
      const copy = runnerHealthCopy(runnerVersionFixture(state, NOW), NOW);
      const compact = text(renderToStaticMarkup(createElement(RunnerStatusChip, { copy, compact: true })));
      const expanded = text(renderToStaticMarkup(createElement(RunnerStatusChip, { copy })));
      assert.equal(compact, expected[state][0], state);
      assert.equal(expanded, `${copy.label} · ${expected[state][1]}`, state);
    }
    const behindChip = renderToStaticMarkup(createElement(RunnerStatusChip, { copy: runnerHealthCopy(runnerVersionFixture('version-behind', NOW), NOW) }));
    assert.match(behindChip, /data-runner-version="behind"/);
    assert.match(behindChip, /border:1px solid var\(--warning\)/);
  });

  it('the Ready body shows VERSION after RUNNER', () => {
    const copy = runnerHealthCopy(runnerVersionFixture('version-current', NOW), NOW);
    assert.match(text(renderToStaticMarkup(createElement(RunnerStatusBody, { copy }))), /RUNNER peter-mbp-prod VERSION Mac app 1.4 · up to date LAST SEEN/);
  });

  it('the Behind body names the runner and links the download, with no runs or Manage runners', () => {
    const copy = runnerHealthCopy(runnerVersionFixture('version-behind', NOW), NOW);
    const html = renderToStaticMarkup(createElement(RunnerBehindBody, { copy, now: NOW, download: { version: '1.5' } }));
    assert.match(
      text(html),
      /^Behind RUNNER studio-mini-prod VERSION Mac app 1.3 on this Mac · latest 1.5 LAST SEEN 3d ago MILESTONE — studio-mini-prod updates itself at its next check, within 15 minutes of coming online. Download the Mac app$/,
    );
    assert.ok(html.includes(`href="${MAC_APP_DOWNLOAD_PATH}"`));
    assert.doesNotMatch(html, /runner-manage|runner-last-runs/);
    const none = renderToStaticMarkup(createElement(RunnerBehindBody, { copy, now: NOW, download: null }));
    assert.doesNotMatch(none, /runner-download-mac-app/);
  });

  it('the Runners list shows each version', () => {
    const view = runnerVersionFixture('version-behind', NOW);
    const html = renderToStaticMarkup(
      createElement(RunnerListBody, {
        copy: runnerHealthCopy(view, NOW),
        runners: view.runners,
        production: true,
        now: NOW,
        latestRelease: view.latestRelease,
        onRevoke: () => undefined,
        onPairAnother: () => undefined,
      }),
    );
    assert.match(text(html), /peter-mbp-prod Version 1.5 · up to date · seen 4 min ago Revoke studio-mini-prod Version 1.3 · behind · seen 3 days ago Revoke/);
  });
});

describe('runner status modal controls', () => {
  const here = { kind: 'here' } as const;

  it('shows Update now and Restart runner with the progress line inside the Mac app', () => {
    const html = renderToStaticMarkup(
      createElement(RunnerControlsView, {
        reach: here,
        buttons: [
          { action: 'updateNow', label: 'Update now', primary: true, disabled: false },
          { action: 'restartRunner', label: 'Restart runner', primary: false, disabled: false },
        ],
        progress: { text: '1.2 is downloaded. It installs as soon as the runner is between runs.', tone: 'muted', busy: true },
        onRun: () => undefined,
      }),
    );
    assert.match(text(html), /^Update now Restart runner 1\.2 is downloaded\./);
    assert.match(html, /data-testid="runner-updateNow"/);
    assert.match(html, /data-testid="runner-restartRunner"/);
    assert.match(html, /role="status"/);
  });

  it('elsewhere says which Mac to open and links into the app, with no buttons', () => {
    const html = renderToStaticMarkup(
      createElement(RunnerControlsView, {
        reach: { kind: 'elsewhere', line: 'Open this page on the Mac that runs peter-mac.', link: 'warehaus://project/p1' },
        buttons: [{ action: 'updateNow', label: 'Update now', primary: true, disabled: false }],
        progress: null,
        onRun: () => undefined,
      }),
    );
    assert.match(text(html), /^Open this page on the Mac that runs peter-mac\. Open in the Mac app$/);
    assert.ok(html.includes('href="warehaus://project/p1"'));
    assert.doesNotMatch(html, /runner-updateNow/);
  });

  it('on the web the Behind body names the Mac and shows the reported phase', () => {
    const view = runnerVersionFixture('version-behind', NOW);
    const copy = runnerHealthCopy(view, NOW);
    const runner = { ...view.runners.find((one) => one.id === copy.version?.runner)!, appUpdate: { phase: 'ready', version: '1.5' } as const };
    const controls = createElement(RunnerControls, { mode: 'behind', runner, projectId: 'p1' });
    const html = renderToStaticMarkup(createElement(RunnerBehindBody, { copy, now: NOW, download: null, controls }));
    assert.match(text(html), /1\.5 is downloaded\. It installs as soon as the runner is between runs\. To update or restart studio-mini-prod, open this page in the Warehaus Portal app on the Mac that runs studio-mini-prod\. Open in the Mac app$/);
  });
});

describe('runner status modal: stuck update and offline', () => {
  const here = { kind: 'here' } as const;

  it('greys out both buttons while an action waits, and the progress line says so', () => {
    const html = renderToStaticMarkup(
      createElement(RunnerControlsView, {
        reach: here,
        buttons: [
          { action: 'updateNow', label: 'Update now', primary: true, disabled: true },
          { action: 'restartRunner', label: 'Restart runner', primary: false, disabled: true },
        ],
        progress: { text: 'Checking for an update…', tone: 'muted', busy: true },
        onRun: () => undefined,
      }),
    );
    assert.equal((html.match(/disabled=""/g) ?? []).length, 2);
    assert.match(html, /aria-busy="true"/);
  });

  it('a failed update reads Try again with the reason in the danger tone', () => {
    const html = renderToStaticMarkup(
      createElement(RunnerControlsView, {
        reach: here,
        buttons: [
          { action: 'restartRunner', label: 'Restart runner', primary: true, disabled: false },
          { action: 'updateNow', label: 'Try again', primary: false, disabled: false },
        ],
        progress: { text: "The update didn't finish: the download didn't match", tone: 'danger', busy: false },
        onRun: () => undefined,
      }),
    );
    assert.match(text(html), /^Restart runner Try again The update didn't finish: the download didn't match$/);
    assert.match(html, /data-tone="danger"/);
    assert.doesNotMatch(html, /aria-busy/);
  });

  it('on the web the Offline body names the Mac to open after the helper', () => {
    const view = runnerHealthFixture('offline', NOW);
    const copy = runnerHealthCopy(view, NOW);
    const runner = { ...view.runners[0], appUpdate: { phase: 'failed', reason: 'the new version didn\'t start' } as const };
    const controls = createElement(RunnerControls, { mode: 'offline', runner, projectId: 'p 1' });
    const html = renderToStaticMarkup(createElement(RunnerStatusBody, { copy, controls }));
    assert.match(
      text(html),
      /won't start an agent until one is running\. The update didn't finish: the new version didn't start To update or restart peter-mbp-prod, open this page in the Warehaus Portal app on the Mac that runs peter-mbp-prod\. Open in the Mac app$/,
    );
    assert.ok(html.includes('href="warehaus://project/p%201"'));
  });

  it('shows no controls for a runner never named', () => {
    const html = renderToStaticMarkup(createElement(RunnerControls, { mode: 'offline', runner: null, projectId: 'p1' }));
    assert.equal(html, '');
  });
});

describe('runner usage popover', () => {
  const TZ = 'America/New_York';
  const popover = (state: (typeof RUNNER_USAGE_FIXTURES)[number], onDetails?: () => void) =>
    renderToStaticMarkup(
      createElement(RunnerUsagePopover, { bars: runnerUsageBars(runnerUsageViewFixture(state, NOW), NOW), now: NOW, onDetails, timeZone: TZ }),
    );
  const reset = (days: number) => {
    const at = NOW + days * 24 * 60 * 60_000;
    const day = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' }).format(at);
    const time = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(at).replace(/\u202f/g, ' ');
    return `Resets ${day} ${time}`;
  };

  it('has a fixture for every usage ?runner= value', () => {
    for (const state of RUNNER_USAGE_FIXTURES) assert.equal(runnerUsageFixtureState(state), state);
    assert.equal(runnerUsageFixtureState('ready'), null);
  });

  it('shows one runner with no name: the shortest-window limit, percent, reset and as of', () => {
    const html = popover('usage-one');
    assert.equal(text(html), `USAGE Claude · weekly 62% ${reset(3)} as of 2m ago`);
    assert.ok(!html.includes('peter-mbp-prod'));
    assert.match(html, /data-usage-fill="true" style="height:4px;width:62%;border-radius:2px;background:var\(--fg\)"/);
    assert.equal((html.match(/data-testid="runner-usage-bar"/g) ?? []).length, 1);
  });

  it('shows a bar per runner, labelled with its name, with as of on the reset line', () => {
    const html = popover('usage-several');
    assert.match(text(html), /^USAGE peter-mbp-prod Claude · weekly 62% Resets .+ · as of 2m ago studio-mini-prod Cursor · weekly 18% Resets [A-Z][a-z]{2} \d+ · as of 6m ago$/);
    assert.equal((html.match(/data-testid="runner-usage-bar"/g) ?? []).length, 2);
  });

  it('adds a line for a tool with no figures', () => {
    assert.equal(text(popover('usage-tool-missing')), `USAGE Claude · weekly 62% ${reset(3)} Cursor: not available as of 2m ago`);
  });

  it('says Usage not available with no figures at all', () => {
    const html = popover('usage-none');
    assert.equal(text(html), 'USAGE Usage not available as of 2m ago');
    assert.ok(!html.includes('%'));
  });

  it('asks for a runner update below the usage protocol, with no time', () => {
    assert.equal(text(popover('usage-update')), 'USAGE Update the runner to see usage');
  });

  it('mutes everything when the runner is offline, in one colour', () => {
    const html = popover('usage-muted');
    assert.equal(text(html), `USAGE Claude · weekly 62% ${reset(3)} Cursor: not available as of 2h ago`);
    assert.ok(!html.includes('var(--fg)'));
    assert.match(html, /background:var\(--muted\)"/);
    // The live bar is always --fg, whatever the percent: no colour thresholds.
    assert.ok(!popover('usage-one').includes('--warning'));
  });

  it('ends with Runner details on touch', () => {
    assert.match(text(popover('usage-one', () => undefined)), /Runner details$/);
    assert.match(popover('usage-one', () => undefined), /role="dialog"/);
    assert.match(popover('usage-one'), /role="tooltip"/);
  });

  it('leaves the chip at rest exactly as it was', () => {
    for (const hover of [true, false]) {
      for (const state of RUNNER_USAGE_FIXTURES) {
        const view = runnerUsageViewFixture(state, NOW);
        const copy = runnerHealthCopy(view, NOW);
        const rest = renderToStaticMarkup(createElement(HoverChip, { copy, hover, onOpen: () => undefined }));
        const withUsage = renderToStaticMarkup(
          createElement(HoverChip, { copy, hover, onOpen: () => undefined, usage: runnerUsageBars(view, NOW), now: NOW }),
        );
        assert.equal(withUsage, rest, `${state} hover=${hover}`);
        assert.ok(!withUsage.includes('runner-usage'));
        assert.ok(!withUsage.includes('aria-describedby') && !withUsage.includes('aria-expanded'));
        // The compact chip inside is the same markup the chip has always rendered.
        assert.ok(withUsage.includes(renderToStaticMarkup(createElement(RunnerStatusChip, { copy, compact: true, onOpen: () => undefined }))));
      }
    }
  });
});
