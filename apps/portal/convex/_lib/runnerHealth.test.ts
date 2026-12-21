import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { RUNNER_TOUCH_INTERVAL_MS, runnerTouchDecision } from './agentRun';
import {
  RUNNER_HEARTBEAT_MS,
  RUNNER_READY_WITHIN_MS,
  agoLabel,
  agoLabelLong,
  latestRunner,
  runnerHealthCopy,
  runnerHealthState,
  RUNNER_ON_THE_MAC,
  RUNNER_SETUP_HELPER,
  RUNNER_USAGE_STALE_MS,
  RUNNER_USAGE_WRITE_MS,
  runnerUsageBars,
  runnerUsagePatch,
  usageResetLabel,
  type RunnerHealthRunner,
  type RunnerHealthView,
  type RunnerAppUpdate,
} from './runnerHealth';
import { runnerAppUpdatePatch } from './runnerAppUpdate';
import type { UsageLimitsReport as Usage } from '@warehaus/runner-protocol';
import { touchRunner } from '../agent';
import { memoryCtx } from './memoryCtx.testkit';
import { sha256Hex } from './tokenCrypto';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const NOW = 1_800_000_000_000;
const LAUNCH = { milestoneId: 'm1', milestoneName: 'Client experience launch' };

function view(patch: Partial<RunnerHealthView> = {}): RunnerHealthView {
  return {
    repoSet: true,
    repo: 'warehauscollective/warehaus',
    production: true,
    runnerAllowed: true,
    runners: [{ id: 'peter-mbp-prod', lastSeenAt: NOW - 4 * 60_000 }],
    working: null,
    building: null,
    ...patch,
  };
}

/** Replays the stored row the way `touchRunner` patches it. Returns the times it wrote. */
function replay(calls: readonly number[]): number[] {
  let row: { lastSeenAt: number; windowStart: number; count: number } | null = null;
  const writes: number[] = [];
  for (const now of calls) {
    const decision = runnerTouchDecision({ lastSeenAt: row?.lastSeenAt, windowStart: row?.windowStart, count: row?.count, now });
    if (!decision.ok || !decision.write) continue;
    row = { lastSeenAt: decision.lastSeenAt, windowStart: decision.windowStart, count: decision.count };
    writes.push(now);
  }
  return writes;
}

describe('runner heartbeat throttle', () => {
  it('writes lastSeenAt once, then not again inside the minute', () => {
    assert.deepEqual(replay([NOW, NOW + 1_000, NOW + 30_000, NOW + 59_999]), [NOW]);
  });

  it('never writes twice within a minute over five minutes of polling every 5 seconds', () => {
    const calls = Array.from({ length: 61 }, (_, index) => NOW + index * 5_000);
    const writes = replay(calls);
    assert.deepEqual(writes, [0, 1, 2, 3, 4, 5].map((minute) => NOW + minute * 60_000));
    for (let index = 1; index < writes.length; index += 1) {
      assert.equal(writes[index] - writes[index - 1] >= RUNNER_TOUCH_INTERVAL_MS, true);
    }
  });

  it('keeps an idle runner inside the Ready window on its heartbeat', () => {
    // Each ping lands after the one-minute throttle, so each one writes.
    assert.equal(RUNNER_HEARTBEAT_MS > RUNNER_TOUCH_INTERVAL_MS, true);
    assert.equal(RUNNER_HEARTBEAT_MS < RUNNER_READY_WITHIN_MS, true);
    const pings = Array.from({ length: 5 }, (_, index) => NOW + index * RUNNER_HEARTBEAT_MS);
    assert.deepEqual(replay(pings), pings);
    const http = read('../agentHttp.ts');
    assert.match(http, /'\/agent\/ping'/);
    // The ping is only the touch: it runs after it and reaches no other mutation.
    assert.equal(http.indexOf('internal.agent.touchRunner') < http.indexOf("path === '/agent/ping'"), true);
    assert.equal(http.indexOf("path === '/agent/ping'") < http.indexOf('internal.agent.claimNext'), true);
    const runnerLib = read('../../../../tools/runner/src/lib.mjs');
    assert.match(runnerLib, new RegExp(`HEARTBEAT_MS = ${RUNNER_HEARTBEAT_MS.toLocaleString('en-US').replace(/,/g, '_')}`));
  });
});

describe('no terminal commands', () => {
  it('never shows a command in any state', () => {
    const source = readFileSync(new URL('./runnerHealth.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /npm run|git pull/);
  });
});

describe('runner health state', () => {
  it('is Ready when seen within ten minutes, Offline after', () => {
    assert.equal(RUNNER_READY_WITHIN_MS, 10 * 60_000);
    assert.equal(runnerHealthState(view(), NOW), 'ready');
    assert.equal(runnerHealthState(view(), NOW + RUNNER_READY_WITHIN_MS - 4 * 60_000 - 1), 'ready');
    assert.equal(runnerHealthState(view(), NOW + RUNNER_READY_WITHIN_MS - 4 * 60_000), 'offline');
    assert.equal(runnerHealthState(view({ runners: [{ id: 'peter-mbp-prod', lastSeenAt: null }] }), NOW), 'offline');
  });

  it('is Working while a run is in progress, whatever else is true', () => {
    assert.equal(runnerHealthState(view({ working: LAUNCH, building: LAUNCH }), NOW), 'working');
    assert.equal(runnerHealthState(view({ working: LAUNCH }), NOW + 60 * 60_000), 'working');
  });

  it('warns when the runner is offline and a milestone is Building', () => {
    assert.equal(runnerHealthState(view({ building: LAUNCH }), NOW + 2 * 60 * 60_000), 'offline-building');
    // A Building milestone with a live runner is just Ready.
    assert.equal(runnerHealthState(view({ building: LAUNCH }), NOW), 'ready');
  });

  it('is not set up without a repository, or with no runner allowed', () => {
    assert.equal(runnerHealthState(view({ repoSet: false, runnerAllowed: false, runners: [] }), NOW), 'no-repo');
    assert.equal(runnerHealthState(view({ runnerAllowed: false, runners: [] }), NOW), 'no-runner');
    assert.equal(runnerHealthState(view({ repoSet: false, working: LAUNCH }), NOW), 'no-repo');
  });

  it('goes by the runner seen most recently', () => {
    const runners = [
      { id: 'studio-mini', lastSeenAt: NOW - 3 * 60 * 60_000 },
      { id: 'peter-mbp', lastSeenAt: NOW - 20_000 },
      { id: 'spare', lastSeenAt: null },
    ];
    assert.equal(latestRunner(runners)?.id, 'peter-mbp');
    assert.equal(runnerHealthState(view({ runners }), NOW), 'ready');
    assert.equal(latestRunner([]), null);
  });
});

describe('runner health copy', () => {
  it('matches the frames for each state', () => {
    const ready = runnerHealthCopy(view(), NOW);
    assert.equal(`${ready.label} · ${ready.meta}`, 'Runner ready · peter-mbp-prod · seen 4m ago');
    assert.deepEqual(
      [ready.compactLabel, ready.dot, ready.runner, ready.lastSeen, ready.milestone, ready.onTheMac, ready.helper],
      ['Ready', 'ready', 'peter-mbp-prod', '4m ago', '—', null, 'The runner will start an agent when a milestone moves to Building.'],
    );

    const working = runnerHealthCopy(view({ working: LAUNCH }), NOW);
    assert.equal(`${working.label} · ${working.meta}`, 'Runner working · Client experience launch');
    assert.deepEqual(
      [working.compactLabel, working.dot, working.warning, working.milestone, working.helper],
      ['Working', 'warning', false, 'Client experience launch', 'The runner is working on this milestone.'],
    );

    const late = NOW + 2 * 60 * 60_000 - 4 * 60_000;
    const command = RUNNER_ON_THE_MAC;
    const offline = runnerHealthCopy(view(), late);
    assert.equal(`${offline.label} · ${offline.meta}`, 'Runner offline · last seen 2h ago');
    assert.deepEqual(
      [offline.compactLabel, offline.dot, offline.warning, offline.runner, offline.lastSeen, offline.milestone, offline.onTheMac, offline.helper],
      [
        'Offline',
        'offline',
        false,
        'peter-mbp-prod',
        '2h ago',
        '—',
        command,
        "No runner serving this repository has been seen in the last 10 minutes. The runner app starts at login, so check the Mac is on and open Warehaus Portal if it was quit. Moving a milestone to Building won't start an agent until one is running.",
      ],
    );

    const held = runnerHealthCopy(view({ building: LAUNCH }), late);
    assert.equal(`${held.label} · ${held.meta}`, 'Runner offline · Client experience launch');
    assert.deepEqual(
      [held.compactLabel, held.dot, held.warning, held.lastSeen, held.milestone, held.onTheMac, held.helper],
      [
        'Offline',
        'warning',
        true,
        '2h ago',
        'Client experience launch',
        command,
        'Client experience launch is Building and waiting for the runner. Open Warehaus Portal on the Mac to pick the milestone up.',
      ],
    );

    const noRepo = runnerHealthCopy(view({ repoSet: false, runnerAllowed: false, runners: [] }), NOW);
    assert.equal(`${noRepo.label} · ${noRepo.meta}`, 'Runner not set up · Add repo');
    assert.deepEqual(
      [noRepo.compactLabel, noRepo.dot, noRepo.runner, noRepo.lastSeen, noRepo.milestone, noRepo.helper],
      ['Not set up', 'unset', '—', '—', '—', 'This project has no GitHub repo. Add a repo before the runner can start an agent.'],
    );

    const noRunner = runnerHealthCopy(view({ runnerAllowed: false, runners: [] }), NOW);
    assert.equal(`${noRunner.label} · ${noRunner.meta}`, 'Runner not set up · Set up runner');
    assert.deepEqual([noRunner.compactLabel, noRunner.dot, noRunner.helper], ['Not set up', 'unset', RUNNER_SETUP_HELPER]);
  });

  it('says so when an allowed runner has never called', () => {
    const never = runnerHealthCopy(view({ runners: [{ id: 'peter-mbp', lastSeenAt: null }], production: false }), NOW);
    assert.deepEqual(
      [never.state, never.meta, never.lastSeen, never.onTheMac],
      ['offline', 'not seen yet', '—', 'Open Warehaus Portal from Applications'],
    );
  });

  it('formats relative times', () => {
    assert.equal(agoLabel(NOW, NOW), '0s ago');
    assert.equal(agoLabel(NOW + 5_000, NOW), '0s ago');
    assert.equal(agoLabel(NOW - 59_999, NOW), '59s ago');
    assert.equal(agoLabel(NOW - 60_000, NOW), '1m ago');
    assert.equal(agoLabel(NOW - 2 * 60 * 60_000, NOW), '2h ago');
    assert.equal(agoLabel(NOW - 47 * 60 * 60_000, NOW), '47h ago');
    assert.equal(agoLabel(NOW - 72 * 60 * 60_000, NOW), '3d ago');
  });

  it('spells relative times out for the runner list, Revoke and Out of date', () => {
    assert.equal(agoLabelLong(NOW + 5_000, NOW), '0 sec ago');
    assert.equal(agoLabelLong(NOW - 59_999, NOW), '59 sec ago');
    assert.equal(agoLabelLong(NOW - 4 * 60_000, NOW), '4 min ago');
    assert.equal(agoLabelLong(NOW - 60 * 60_000, NOW), '1 hour ago');
    assert.equal(agoLabelLong(NOW - 47 * 60 * 60_000, NOW), '47 hours ago');
    assert.equal(agoLabelLong(NOW - 72 * 60 * 60_000, NOW), '3 days ago');
  });
});

describe('who can read runner health', () => {
  it('is a staff query that returns ids and names, never a token', () => {
    const agent = read('../agent.ts');
    assert.match(agent, /export const runnerHealth = adminQuery\(/);
    const block = agent.slice(agent.indexOf('export const runnerHealth'));
    // Only registered runners count: no environment fallback, and no token in the view.
    assert.equal(block.includes('RUNNER_TOKENS'), false);
    assert.equal(/token/i.test(block.replace(/a token never leaves/i, '')), false);
    // Indexed and capped: no bare collect.
    assert.equal(block.includes('.collect()'), false);
    assert.match(block, /registeredRunners\(ctx\)/);
    for (const index of ['by_runner_status', 'by_projectId']) assert.equal(block.includes(index), true, index);
    assert.match(read('./wrappers.ts'), /export const adminQuery = customQuery\(query, \{[\s\S]*?Staff role required/);
  });

  it('gives a client nothing', () => {
    for (const file of ['../portalData.ts', '../tasks.ts', '../milestones.ts', '../clients.ts', '../projects.ts', '../search.ts', '../me.ts']) {
      const source = read(file);
      for (const word of ['runnerHealth', 'agentRunners', 'lastSeenAt', 'RUNNER_TOKENS']) {
        assert.equal(source.includes(word), false, `${file} has ${word}`);
      }
    }
    const projects = read('../projects.ts');
    const clientShape = projects.slice(projects.indexOf('function toClientProject'), projects.indexOf('export const'));
    assert.equal(/runner|agentRepo|lastSeen/i.test(clientShape), false);
  });
});

describe('which runner the Runner status controls act on', () => {
  const release = { version: '1.2', publishedAt: NOW - 2 * 60 * 60_000 };

  it('Behind names the runner furthest behind, and its reported update phase stays on it', () => {
    const runners = [
      { id: 'peter-mbp-prod', lastSeenAt: NOW - 60_000, appVersion: '1.2' },
      { id: 'studio-mini-prod', lastSeenAt: NOW - 3 * 60_000, appVersion: '1.1', appUpdate: { phase: 'ready', version: '1.2' } as const },
    ];
    const health = view({ runners, latestRelease: release });
    const copy = runnerHealthCopy(health, NOW);
    assert.equal(copy.version?.state, 'behind');
    assert.equal(copy.version?.runner, 'studio-mini-prod');
    const target = health.runners.find((one) => one.id === copy.version?.runner);
    assert.deepEqual(target?.appUpdate, { phase: 'ready', version: '1.2' });
  });

  it('Behind says why from the reported update phase, not "within 15 minutes" when it is stuck', () => {
    const behind = (appUpdate?: RunnerAppUpdate) =>
      runnerHealthCopy(view({ runners: [{ id: 'peter-mbp-prod', lastSeenAt: NOW - 60_000, appVersion: '1.1', appUpdate }], latestRelease: release }), NOW).version
        ?.helper;
    assert.equal(behind(), 'peter-mbp-prod updates itself at its next check, within 15 minutes of coming online.');
    assert.equal(behind({ phase: 'up-to-date' }), 'peter-mbp-prod updates itself at its next check, within 15 minutes of coming online.');
    assert.equal(
      behind({ phase: 'ready', version: '1.2' }),
      'peter-mbp-prod downloaded 1.2 but has not installed it: it is waiting for the runner to stop between runs.',
    );
    assert.equal(behind({ phase: 'downloading', version: '1.2' }), 'peter-mbp-prod is downloading 1.2 now.');
    assert.equal(behind({ phase: 'installing', version: '1.2' }), 'peter-mbp-prod is installing 1.2 now. The runner restarts on its own.');
    assert.equal(behind({ phase: 'failed', reason: "the download didn't match" }), "peter-mbp-prod tried to update and could not: the download didn't match.");
    assert.equal(behind({ phase: 'failed' }), 'peter-mbp-prod tried to update and could not.');
    assert.match(behind({ phase: 'not-writable' }) ?? '', /cannot update itself where the Mac app is/);
    for (const phase of ['ready', 'failed', 'not-writable'] as const) assert.doesNotMatch(behind({ phase, version: '1.2' }) ?? '', /15 minutes/);
  });

  it('stores an update phase from a ping only when it changed', () => {
    assert.equal(runnerAppUpdatePatch({ phase: 'ready', version: '1.2' }, undefined), null);
    assert.equal(runnerAppUpdatePatch({ phase: 'ready', version: '1.2' }, { phase: 'ready', version: '1.2' }), null);
    assert.deepEqual(runnerAppUpdatePatch(undefined, { phase: 'up-to-date' }), { appUpdate: { phase: 'up-to-date' } });
    assert.deepEqual(runnerAppUpdatePatch({ phase: 'ready', version: '1.2' }, { phase: 'installing', version: '1.2' }), {
      appUpdate: { phase: 'installing', version: '1.2' },
    });
    assert.deepEqual(runnerAppUpdatePatch({ phase: 'failed', reason: 'a' }, { phase: 'failed', reason: 'b' }), { appUpdate: { phase: 'failed', reason: 'b' } });
  });

  it('inside the hour after a release it is Updating, with no Behind helper', () => {
    const runners = [{ id: 'peter-mbp-prod', lastSeenAt: NOW - 60_000, appVersion: '1.1' }];
    const copy = runnerHealthCopy(view({ runners, latestRelease: { version: '1.2', publishedAt: NOW - 10 * 60_000 } }), NOW);
    assert.equal(copy.version?.state, 'updating');
    assert.equal(copy.version?.helper, null);
  });

  it('Offline acts on the runner seen most recently', () => {
    const runners = [
      { id: 'studio-mini-prod', lastSeenAt: NOW - 5 * 60 * 60_000, appUpdate: { phase: 'failed', reason: 'the download didn\'t match' } as const },
      { id: 'peter-mbp-prod', lastSeenAt: NOW - 2 * 60 * 60_000 },
    ];
    const health = view({ runners });
    assert.equal(runnerHealthCopy(health, NOW).state, 'offline');
    assert.equal(runnerHealthCopy(view({ runners, building: LAUNCH }), NOW).state, 'offline-building');
    assert.equal(latestRunner(health.runners)?.id, 'peter-mbp-prod');
  });
});

describe('runner usage limits on the runner record (protocol 9)', () => {

  const RUNNER = 'peter-mbp';
  const SECRET = 'runner-secret-for-tests';
  const START = 1_800_000_000_000;
  const report = (fiveHour: number): Usage => ({
    claude: {
      limits: [
        { window: 'five_hour', usedPercent: fiveHour, resetsAt: START + 3 * 60 * 60_000 },
        { window: 'seven_day', usedPercent: 23, resetsAt: null },
      ],
    },
    cursor: { unavailable: true, reason: 'Cursor has no reliable usage source on the runner' },
  });

  /** A registered runner and a touch at a set time, like branchCleanup.test.ts. */
  async function world() {
    const t = memoryCtx();
    t.seed('agentRunners', { runnerId: RUNNER, windowStart: 0, count: 0, tokenHash: await sha256Hex(SECRET), registeredAt: 1 });
    const touch = async (at: number, fields: Record<string, unknown> = {}) => {
      const realNow = Date.now;
      Date.now = () => at;
      try {
        return await t.call<{ ok: boolean }>(touchRunner, { runnerId: RUNNER, tokenHash: await sha256Hex(SECRET), ...fields });
      } finally {
        Date.now = realNow;
      }
    };
    const row = () => (t.rows('agentRunners') as Array<Record<string, unknown>>)[0];
    return { t, touch, row };
  }

  it('writes the first report', async () => {
    const w = await world();
    assert.equal((await w.touch(START, { protocolVersion: 9, usage: report(59) })).ok, true);
    assert.deepEqual(w.row().usageLimits, report(59));
    assert.equal(w.row().usageReportedAt, START);
    assert.deepEqual(w.t.reads.unbounded(), []);
    assert.deepEqual(w.t.reads.unindexed(), []);
  });

  it('does not write an identical report, even after 5 minutes', async () => {
    const w = await world();
    await w.touch(START, { protocolVersion: 9, usage: report(59) });
    const later = START + RUNNER_USAGE_WRITE_MS + 60_000;
    await w.touch(later, { protocolVersion: 9, usage: report(59) });
    assert.equal(w.row().usageReportedAt, START);
    // Inside the once-a-minute window nothing else changed, so the row is not written at all.
    const before = JSON.stringify(w.row());
    await w.touch(later + 1_000, { protocolVersion: 9, usage: report(59) });
    assert.equal(JSON.stringify(w.row()), before);
  });

  it('does not write a changed report inside 5 minutes', async () => {
    const w = await world();
    await w.touch(START, { protocolVersion: 9, usage: report(59) });
    await w.touch(START + RUNNER_USAGE_WRITE_MS - 1, { protocolVersion: 9, usage: report(61) });
    assert.deepEqual(w.row().usageLimits, report(59));
    assert.equal(w.row().usageReportedAt, START);
  });

  it('writes a changed report after 5 minutes', async () => {
    const w = await world();
    await w.touch(START, { protocolVersion: 9, usage: report(59) });
    const later = START + RUNNER_USAGE_WRITE_MS;
    await w.touch(later, { protocolVersion: 9, usage: report(64) });
    assert.deepEqual(w.row().usageLimits, report(64));
    assert.equal(w.row().usageReportedAt, later);
  });

  it('leaves the usage fields untouched for a protocol 8 runner', async () => {
    const w = await world();
    await w.touch(START, { protocolVersion: 9, usage: report(59) });
    await w.touch(START + 2 * RUNNER_USAGE_WRITE_MS, { protocolVersion: 8 });
    assert.equal(w.row().protocolVersion, 8);
    assert.deepEqual(w.row().usageLimits, report(59));
    assert.equal(w.row().usageReportedAt, START);

    const fresh = await world();
    await fresh.touch(START, { protocolVersion: 8 });
    assert.equal('usageLimits' in fresh.row(), false);
    assert.equal('usageReportedAt' in fresh.row(), false);
  });

  it('compares reports by what they say, not key order', () => {
    const stored = { usageLimits: report(59), usageReportedAt: START };
    const reordered = { cursor: report(59).cursor, claude: report(59).claude } as Usage;
    assert.equal(runnerUsagePatch(stored, reordered, START + RUNNER_USAGE_WRITE_MS), null);
    assert.equal(runnerUsagePatch(stored, null, START + RUNNER_USAGE_WRITE_MS), null);
    const unavailable: Usage = { claude: { unavailable: true }, cursor: { unavailable: true } };
    assert.deepEqual(runnerUsagePatch(stored, unavailable, START + RUNNER_USAGE_WRITE_MS), {
      usageLimits: unavailable,
      usageReportedAt: START + RUNNER_USAGE_WRITE_MS,
    });
    assert.deepEqual(runnerUsagePatch(null, report(1), START), { usageLimits: report(1), usageReportedAt: START });
  });
});

describe('runnerUsageBars', () => {
  const MIN = 60_000;
  const view = (...runners: RunnerHealthRunner[]): RunnerHealthView => ({
    repoSet: true,
    repo: 'o/r',
    production: false,
    runnerAllowed: true,
    runners,
    working: null,
    building: null,
  });
  const runner = (id: string, usageLimits: Usage | null, extra: Partial<RunnerHealthRunner> = {}): RunnerHealthRunner => ({
    id,
    lastSeenAt: NOW - MIN,
    protocolVersion: 9,
    usageLimits,
    usageReportedAt: usageLimits ? NOW - 2 * MIN : null,
    ...extra,
  });
  const weekly = (usedPercent: number, resetsAt: number | null = NOW + 3 * 24 * 60 * MIN) => ({ window: 'seven_day' as const, usedPercent, resetsAt });
  const fiveHour = (usedPercent: number) => ({ window: 'five_hour' as const, usedPercent, resetsAt: NOW + 60 * MIN });
  const none = { unavailable: true as const };

  it('picks the shortest window, leaving out the 5-hour session, and the higher percent on the same window', () => {
    const [bar] = runnerUsageBars(view(runner('mbp', { claude: { limits: [fiveHour(91), weekly(62)] }, cursor: { limits: [weekly(18)] } })), NOW);
    assert.deepEqual(bar, {
      name: 'mbp',
      label: 'Claude · weekly',
      usedPercent: 62,
      resetsAt: NOW + 3 * 24 * 60 * MIN,
      notAvailable: [],
      muted: false,
      state: 'ok',
      asOf: NOW - MIN,
    });
    const [cursor] = runnerUsageBars(view(runner('mbp', { claude: { limits: [weekly(12)] }, cursor: { limits: [weekly(18, null)] } })), NOW);
    assert.equal(cursor.label, 'Cursor · weekly');
    assert.equal(cursor.usedPercent, 18);
    assert.equal(cursor.resetsAt, null);
  });

  it('lists a tool with no figures as not available', () => {
    const [bar] = runnerUsageBars(view(runner('mbp', { claude: { limits: [weekly(62)] }, cursor: none })), NOW);
    assert.equal(bar.state, 'ok');
    assert.deepEqual(bar.notAvailable, ['Cursor']);
    // Only a 5-hour figure gives the bar nothing from that tool.
    const [five] = runnerUsageBars(view(runner('mbp', { claude: { limits: [fiveHour(40)] }, cursor: { limits: [weekly(5)] } })), NOW);
    assert.equal(five.label, 'Cursor · weekly');
    assert.deepEqual(five.notAvailable, ['Claude']);
  });

  it('shows no figures at all as none, never an estimate', () => {
    const [bar] = runnerUsageBars(view(runner('mbp', { claude: none, cursor: none })), NOW);
    assert.equal(bar.state, 'none');
    assert.equal(bar.usedPercent, null);
    assert.equal(bar.label, null);
    assert.equal(bar.asOf, NOW - MIN);
    // A protocol 9 runner that has not reported yet has no figures and no time.
    const [pending] = runnerUsageBars(view(runner('mbp', null)), NOW);
    assert.equal(pending.state, 'none');
    assert.equal(pending.asOf, null);
  });

  it('asks for an update below the usage protocol', () => {
    for (const protocolVersion of [8, null, undefined]) {
      const [bar] = runnerUsageBars(view(runner('mbp', null, { protocolVersion })), NOW);
      assert.equal(bar.state, 'update');
      assert.equal(bar.asOf, null);
    }
  });

  it('mutes the bar when the runner is offline or the report is stale', () => {
    const usage = { claude: { limits: [weekly(62)] }, cursor: none };
    const offline = runnerUsageBars(view(runner('mbp', usage, { lastSeenAt: NOW - RUNNER_READY_WITHIN_MS, usageReportedAt: NOW - RUNNER_READY_WITHIN_MS })), NOW)[0];
    assert.equal(offline.muted, true);
    assert.equal(offline.state, 'ok');
    // The figures last changed long ago, but every recent ping confirmed them.
    const confirmed = runnerUsageBars(view(runner('mbp', usage, { usageReportedAt: NOW - 3 * 60 * MIN })), NOW)[0];
    assert.equal(confirmed.muted, false);
    assert.equal(confirmed.asOf, NOW - MIN);
    const atLimit = runnerUsageBars(view(runner('mbp', usage, { lastSeenAt: NOW - RUNNER_USAGE_STALE_MS, usageReportedAt: NOW - RUNNER_USAGE_STALE_MS })), NOW)[0];
    assert.equal(atLimit.muted, true, 'offline after 10 minutes');
    const stale = runnerUsageBars(view(runner('mbp', usage, { lastSeenAt: NOW - MIN, usageReportedAt: NOW - RUNNER_USAGE_STALE_MS - 1 })), NOW)[0];
    assert.equal(stale.muted, false, 'a fresh ping confirms the stored figures');
  });

  it('gives one bar per runner, labelled with its name', () => {
    const bars = runnerUsageBars(
      view(runner('mbp', { claude: { limits: [weekly(62)] }, cursor: none }), runner('mini', null, { protocolVersion: 8 })),
      NOW,
    );
    assert.deepEqual(
      bars.map((bar) => [bar.name, bar.state]),
      [
        ['mbp', 'ok'],
        ['mini', 'update'],
      ],
    );
  });

  it('reads the reset time as a weekday inside the week and a date after it', () => {
    const thu9 = Date.UTC(2027, 0, 7, 14, 0); // Thu Jan 7 2027, 9:00 AM New York
    assert.equal(usageResetLabel(thu9, thu9 - 2 * 24 * 60 * MIN, 'America/New_York'), 'Resets Thu 9:00 AM');
    assert.equal(usageResetLabel(thu9, thu9 - 10 * 24 * 60 * MIN, 'America/New_York'), 'Resets Jan 7');
    assert.equal(usageResetLabel(null, NOW), null);
  });
});
