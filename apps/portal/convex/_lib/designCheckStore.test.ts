/**
 * Recording the Product Design Lead check and gating Peter's approval Ask on
 * it (decision 0021). Through the real handlers, against the in-memory ctx.
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  DESIGN_CHECK_FRAMES,
  DESIGN_CHECK_MAX_SCREENS,
  DESIGN_CHECK_PROTOCOL,
  DESIGN_CHECK_SCREENSHOT_PATH,
  runnerClient,
} from '@warehaus/runner-protocol';
import {
  claimNext,
  failDesignCheck,
  releaseRun,
  reportDesignCheck,
  saveDesignCheckScreenshot,
} from '../agent';
import { AGENT_ROUTES, agentHttp } from '../agentHttp';
import { advance, designCheckResult, requestChanges, setStatus } from '../milestones';
import { DESIGN_CHECK_NOT_A_CHECK, DESIGN_CHECK_NOT_WANTED } from './designCheckRun';
import { DESIGN_CHECK_SCREENSHOT_INVALID, DESIGN_CHECK_TOO_MANY_SCREENS } from './designCheckStore';
import { memoryCtx, type MemoryCtx, type RunCall } from './memoryCtx.testkit';
import { seedMilestone, seedOrg, seedProject, seedTask } from './seedRows.testkit';
import { sha256Hex } from './tokenCrypto';

const RUNNER = 'peteroqs-laptop-prod';
const REPO = 'warehauscollective/warehaus';
const SOURCE_TASK = 'portal-milestone';
const SCREEN = 'milestone-overview';
const FRAMES = DESIGN_CHECK_FRAMES.map((frame) => frame.id);

type Row = Record<string, unknown> & { _id: string };
type Claim = { kind: string; runId?: string };
type Outcome = {
  ok: boolean;
  duplicate?: boolean;
  recorded?: boolean;
  result?: string;
  screenshots?: number;
  status?: number;
  error?: string;
};
type Kind = 'design' | 'build';

const rowOf = (t: MemoryCtx, id: string) => t.row(id) as Row;
const checks = (t: MemoryCtx) => t.rows('designChecks') as Row[];
const events = (t: MemoryCtx) => (t.rows('agentEvents') as Row[]).map((row) => row.summary);
const openAsks = (t: MemoryCtx) => (t.rows('milestoneNotes') as Row[]).filter((note) => note.open === true);
const claim = (t: MemoryCtx) =>
  t.call<Claim>(claimNext, { runnerId: RUNNER, repos: [REPO], signsOfLife: true, designChecks: true });

async function world() {
  const t = memoryCtx();
  const orgId = seedOrg(t, { slug: 'warehaus', companyName: 'Warehaus' });
  const projectId = seedProject(t, orgId, { name: 'Warehaus Portal', agentRepo: REPO });
  t.seed('agentRunners', {
    runnerId: RUNNER,
    windowStart: 0,
    count: 0,
    tokenHash: await sha256Hex('runner-secret-for-tests'),
    registeredAt: 1,
    protocolVersion: DESIGN_CHECK_PROTOCOL,
  });
  let n = 0;
  /** A milestone with one done task per kind. A `design` kind makes it visual. */
  const milestone = (fields: Record<string, unknown> = {}, kinds: Kind[] = ['design', 'build']) => {
    n += 1;
    const milestoneId = seedMilestone(t, orgId, projectId, {
      name: `Review card ${n}`,
      status: 'Ready to Ship',
      statusChangedAt: 1_000,
      branch: `milestone/review-card-${n}`,
      iteration: 2,
      ...fields,
    });
    kinds.forEach((kind, index) =>
      seedTask(t, orgId, projectId, {
        milestoneId,
        name: `${kind} task ${index + 1}`,
        source: SOURCE_TASK,
        notionPageId: `${SOURCE_TASK}:${n}:${index}`,
        origin: 'manual',
        milestoneOrder: index,
        status: 'Done',
        isDone: true,
        ...(kind === 'design' ? { kind: 'design' } : {}),
      }),
    );
    return milestoneId;
  };
  return { t, milestone };
}

/** The four screenshots of one screen, sent the way the route sends them. Returns their storage ids by frame. */
async function sendShots(t: MemoryCtx, runId: string, screen = SCREEN) {
  const ids: Record<string, string> = {};
  for (const frame of FRAMES) {
    const storageId = t.storeFile({ contentType: 'image/png', size: 10 });
    const saved = await t.call<Outcome>(saveDesignCheckScreenshot, { runnerId: RUNNER, runId, screen, frame, storageId });
    assert.equal(saved.ok, true);
    ids[frame] = storageId;
  }
  return ids;
}

function report(result: 'pass' | 'fail', extra: Record<string, unknown> = {}) {
  return {
    result,
    commit: 'ABC1234',
    screens: [{ screen: SCREEN, path: '/projects/p1/milestones/m1' }],
    findings:
      result === 'fail'
        ? [
            { frame: '1440-dark', screen: SCREEN, text: 'Focus ring is missing on the Approve button' },
            { frame: '390-light', screen: SCREEN, text: 'Sheet corner radius is 12, Figma has 18' },
          ]
        : [],
    screenshots: FRAMES.map((frame) => ({ screen: SCREEN, frame })),
    ...extra,
  };
}

describe('entering Ready to Ship', () => {
  it('opens the approval Ask at once on a milestone with no design task', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone({ status: 'Building' }, ['build']);
    await t.call(advance, { milestoneId, expectedStatus: 'Building' }, { as: 'staff' });
    assert.equal(rowOf(t, milestoneId).status, 'Ready to Ship');
    const asks = openAsks(t);
    assert.equal(asks.length, 1);
    assert.equal(asks[0]?.reason, 'approval');
    assert.match(String(asks[0]?.body), /is Ready to Ship and needs your review/);
    // Its design check is not touched: no runner is handed one.
    assert.equal(rowOf(t, milestoneId).designCheck, undefined);
    assert.equal((await claim(t)).kind, 'none');
  });

  it('opens no approval Ask on a visual milestone, and starts a new design check', async () => {
    const { t, milestone } = await world();
    // A pass from an earlier stay at Ready to Ship does not carry over.
    const milestoneId = milestone({ status: 'Building', designCheck: 'pass', designCheckNote: 'Checked by hand' });
    await t.call(advance, { milestoneId, expectedStatus: 'Building' }, { as: 'staff' });
    const row = rowOf(t, milestoneId);
    assert.equal(row.status, 'Ready to Ship');
    assert.equal(row.designCheck, 'pending');
    assert.equal(row.designCheckNote, undefined);
    assert.deepEqual(openAsks(t), []);
    assert.equal(events(t).some((line) => /^Moved to Ready to Ship by /.test(String(line))), true);
    assert.equal((await claim(t)).kind, 'design_check');
  });

  it('does the same by the status menu as by the play button', async () => {
    const { t, milestone } = await world();
    const visual = milestone({ status: 'Building' });
    const plain = milestone({ status: 'Building' }, ['build']);
    await t.call(setStatus, { milestoneId: visual, status: 'Ready to Ship' }, { as: 'staff' });
    await t.call(setStatus, { milestoneId: plain, status: 'Ready to Ship' }, { as: 'staff' });
    assert.deepEqual(
      openAsks(t).map((ask) => ask.milestoneId),
      [plain],
    );
  });
});

describe('recording the result', () => {
  it('records a pass with its screenshots and opens the approval Ask', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    const work = await claim(t);
    const runId = work.runId as string;
    const shots = await sendShots(t, runId);
    assert.deepEqual(openAsks(t), []);
    const done = await t.call<Outcome>(reportDesignCheck, { runnerId: RUNNER, runId, report: report('pass') });
    assert.equal(done.ok, true);
    assert.equal(done.recorded, true);
    assert.equal(done.result, 'pass');
    assert.equal(done.screenshots, 4);

    assert.equal(rowOf(t, milestoneId).designCheck, 'pass');
    assert.equal(rowOf(t, milestoneId).status, 'Ready to Ship');
    const run = rowOf(t, runId);
    assert.equal(run.status, 'succeeded');
    assert.equal(typeof run.settledAt, 'number');

    const [check] = checks(t);
    assert.equal(checks(t).length, 1);
    assert.equal(check?.milestoneId, milestoneId);
    assert.equal(check?.runId, runId);
    assert.equal(check?.runnerId, RUNNER);
    assert.equal(check?.iteration, 2);
    assert.equal(check?.result, 'pass');
    assert.equal(check?.commit, 'abc1234');
    assert.equal(typeof check?.checkedAt, 'number');
    assert.deepEqual(check?.findings, []);
    assert.deepEqual(check?.screens, [{ screen: SCREEN, path: '/projects/p1/milestones/m1' }]);
    assert.deepEqual(
      check?.screenshots,
      FRAMES.map((frame) => ({ screen: SCREEN, frame, storageId: shots[frame] })),
    );
    assert.deepEqual(t.storage.deleted, []);

    const asks = openAsks(t);
    assert.equal(asks.length, 1);
    assert.equal(asks[0]?.reason, 'approval');
    assert.equal(asks[0]?.addedBy, `runner:${RUNNER}`);
    assert.match(String(asks[0]?.body), /Review card 1 · Iteration 2 is Ready to Ship and needs your review/);
    assert.equal(events(t).at(-1), 'Design check passed · the build matches Figma');
    // The check has its result: it is not handed out again.
    assert.equal((await claim(t)).kind, 'none');
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
  });

  it('records a fail as fixes with its findings, and opens no approval Ask', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    const runId = (await claim(t)).runId as string;
    await sendShots(t, runId);
    const done = await t.call<Outcome>(reportDesignCheck, { runnerId: RUNNER, runId, report: report('fail') });
    assert.equal(done.result, 'fail');
    assert.equal(rowOf(t, milestoneId).designCheck, 'fixes');
    assert.equal(rowOf(t, runId).status, 'succeeded');
    const [check] = checks(t);
    assert.equal(check?.result, 'fail');
    assert.deepEqual(
      (check?.findings as Array<Record<string, unknown>>).map(({ taskId: _taskId, ...finding }) => finding),
      [
        { frame: '1440-dark', screen: SCREEN, text: 'Focus ring is missing on the Approve button' },
        { frame: '390-light', screen: SCREEN, text: 'Sheet corner radius is 12, Figma has 18' },
      ],
    );
    assert.deepEqual(openAsks(t).filter((ask) => ask.reason === 'approval'), []);
    assert.ok(events(t).includes('Design check failed · 2 findings'));
  });

  it('names only the files its own run sent, whatever storage id the report claims', async () => {
    const { t, milestone } = await world();
    milestone();
    const runId = (await claim(t)).runId as string;
    const shots = await sendShots(t, runId);
    // A screen the report does not name, and a file of someone else's.
    const stray = await sendShots(t, runId, 'task-modal');
    const foreign = t.storeFile({ contentType: 'application/pdf', size: 99 });
    const claimed = report('pass', { screenshots: FRAMES.map((frame) => ({ screen: SCREEN, frame, storageId: foreign })) });
    await t.call<Outcome>(reportDesignCheck, { runnerId: RUNNER, runId, report: claimed });
    const [check] = checks(t);
    assert.deepEqual(
      (check?.screenshots as Array<{ storageId: string }>).map((shot) => shot.storageId),
      FRAMES.map((frame) => shots[frame]),
    );
    assert.deepEqual([...t.storage.deleted].sort(), Object.values(stray).sort());
  });

  it('records a result whose screenshots never arrived, with none', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    const runId = (await claim(t)).runId as string;
    const done = await t.call<Outcome>(reportDesignCheck, { runnerId: RUNNER, runId, report: report('pass') });
    assert.equal(done.screenshots, 0);
    assert.deepEqual(checks(t)[0]?.screenshots, []);
    assert.equal(rowOf(t, milestoneId).designCheck, 'pass');
    assert.equal(openAsks(t).length, 1);
  });

  it('refuses a report that is not well formed and leaves the run going', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    const runId = (await claim(t)).runId as string;
    const bad = await t.call<Outcome>(reportDesignCheck, {
      runnerId: RUNNER,
      runId,
      report: report('pass', { findings: [{ frame: '1440-dark', screen: SCREEN, text: 'Wrong radius' }] }),
    });
    assert.equal(bad.ok, false);
    assert.equal(bad.status, 400);
    assert.equal(bad.error, 'A pass has no findings');
    assert.equal(rowOf(t, runId).status, 'running');
    assert.equal(rowOf(t, milestoneId).designCheck, undefined);
    assert.deepEqual(checks(t), []);
    assert.deepEqual(openAsks(t), []);
  });

  it('writes once: a repeat of the report changes nothing', async () => {
    const { t, milestone } = await world();
    milestone();
    const runId = (await claim(t)).runId as string;
    await t.call<Outcome>(reportDesignCheck, { runnerId: RUNNER, runId, report: report('pass') });
    const before = { asks: openAsks(t).length, events: events(t).length, checks: checks(t).length };
    const again = await t.call<Outcome>(reportDesignCheck, { runnerId: RUNNER, runId, report: report('fail') });
    assert.equal(again.duplicate, true);
    assert.deepEqual({ asks: openAsks(t).length, events: events(t).length, checks: checks(t).length }, before);
    assert.equal(checks(t)[0]?.result, 'pass');
  });

  it('records nothing for a milestone that left Ready to Ship while the check ran', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    const runId = (await claim(t)).runId as string;
    const shots = await sendShots(t, runId);
    await t.db.patch(milestoneId, { status: 'Building' });
    const done = await t.call<Outcome>(reportDesignCheck, { runnerId: RUNNER, runId, report: report('pass') });
    assert.equal(done.ok, true);
    assert.equal(done.recorded, false);
    assert.equal(rowOf(t, milestoneId).designCheck, undefined);
    assert.equal(rowOf(t, runId).status, 'cancelled');
    assert.deepEqual(checks(t), []);
    assert.deepEqual([...t.storage.deleted].sort(), Object.values(shots).sort());
    assert.deepEqual(openAsks(t), []);
    assert.equal(events(t).at(-1), `Design check result not recorded · ${DESIGN_CHECK_NOT_WANTED}`);
  });

  it('is for the runner that holds the run, and for design checks only', async () => {
    const { t, milestone } = await world();
    milestone();
    const runId = (await claim(t)).runId as string;
    const other = await t.call<Outcome>(reportDesignCheck, { runnerId: 'someone-else', runId, report: report('pass') });
    assert.equal(other.status, 403);
    await t.db.patch(runId, { kind: 'planning' });
    const wrong = await t.call<Outcome>(reportDesignCheck, { runnerId: RUNNER, runId, report: report('pass') });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.error, DESIGN_CHECK_NOT_A_CHECK);
    assert.deepEqual(checks(t), []);
  });

  it('starts over after a request for changes: the next iteration has no result', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone({ previewUrl: 'https://preview.test' });
    const runId = (await claim(t)).runId as string;
    await t.call<Outcome>(reportDesignCheck, { runnerId: RUNNER, runId, report: report('pass') });
    await t.call(
      requestChanges,
      { milestoneId, iteration: 2, notes: 'The pill wraps at 390', taskIds: [] },
      { as: 'peter' },
    );
    const row = rowOf(t, milestoneId);
    assert.equal(row.status, 'Building');
    assert.equal(row.designCheck, 'pending');
    assert.deepEqual(
      openAsks(t).filter((ask) => ask.reason === 'approval'),
      [],
    );
    // The first iteration's result stays on the record.
    assert.equal(checks(t)[0]?.result, 'pass');
  });
});

describe('the screenshots of a running check', () => {
  it('keeps one file per screen and frame: a second one replaces the first', async () => {
    const { t, milestone } = await world();
    milestone();
    const runId = (await claim(t)).runId as string;
    const shots = await sendShots(t, runId);
    const newer = t.storeFile({ contentType: 'image/png', size: 12 });
    await t.call<Outcome>(saveDesignCheckScreenshot, { runnerId: RUNNER, runId, screen: SCREEN, frame: '1440-dark', storageId: newer });
    assert.deepEqual(t.storage.deleted, [shots['1440-dark']]);
    const kept = (checks(t)[0]?.screenshots as Array<{ frame: string; storageId: string }>).filter((shot) => shot.frame === '1440-dark');
    assert.deepEqual(kept.map((shot) => shot.storageId), [newer]);
    assert.equal(checks(t)[0]?.result, undefined);
  });

  it('refuses an unknown frame, a seventh screen, another runner, and a run that is over', async () => {
    const { t, milestone } = await world();
    milestone();
    const runId = (await claim(t)).runId as string;
    const file = () => t.storeFile({ contentType: 'image/png', size: 10 });
    const save = (fields: Record<string, unknown>) =>
      t.call<Outcome>(saveDesignCheckScreenshot, { runnerId: RUNNER, runId, screen: SCREEN, frame: '1440-dark', storageId: file(), ...fields });
    assert.equal((await save({ frame: '1024-dark' })).error, DESIGN_CHECK_SCREENSHOT_INVALID);
    assert.equal((await save({ screen: 'Not A Slug' })).error, DESIGN_CHECK_SCREENSHOT_INVALID);
    for (let index = 0; index < DESIGN_CHECK_MAX_SCREENS; index += 1) {
      assert.equal((await save({ screen: `screen-${index}` })).ok, true);
    }
    assert.equal((await save({ screen: 'one-too-many' })).error, DESIGN_CHECK_TOO_MANY_SCREENS);
    assert.equal((await save({ runnerId: 'someone-else' })).status, 403);
    await t.call(failDesignCheck, { runnerId: RUNNER, runId, reason: 'Figma could not be read' });
    assert.equal((await save({})).status, 409);
  });

  it('are deleted with the check when it could not run, or is handed back', async () => {
    const { t, milestone } = await world();
    milestone();
    milestone();
    const first = (await claim(t)).runId as string;
    const a = await sendShots(t, first);
    await t.call(failDesignCheck, { runnerId: RUNNER, runId: first, reason: 'The build did not start' });
    assert.deepEqual(checks(t), []);
    assert.deepEqual([...t.storage.deleted].sort(), Object.values(a).sort());
    const second = (await claim(t)).runId as string;
    assert.notEqual(second, first);
    const b = await sendShots(t, second);
    await t.call(releaseRun, { runnerId: RUNNER, runId: second, reason: 'Claude usage limit' });
    assert.deepEqual(checks(t), []);
    assert.deepEqual([...t.storage.deleted].sort(), [...Object.values(a), ...Object.values(b)].sort());
  });
});

describe('a failed check', () => {
  const tasksOf = (t: MemoryCtx, milestoneId: string) =>
    (t.rows('tasks') as Row[]).filter((task) => task.milestoneId === milestoneId).sort((a, b) => Number(a.milestoneOrder) - Number(b.milestoneOrder));
  const failing = (extra: Record<string, unknown>[] = [{}, {}]) => {
    const base = report('fail');
    return { ...base, findings: base.findings.map((finding, index) => ({ ...finding, ...extra[index] })) };
  };

  it('adds one top-level iteration task per finding, linked to the task it revises, and moves the milestone to Building', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone({ designApprovedAt: 500 });
    const [, build] = tasksOf(t, milestoneId);
    const first = await claim(t);
    const runId = first.runId as string;
    // The runner is told the tasks by number, so a finding can name one.
    assert.deepEqual((first as unknown as { check: { tasks: unknown[] } }).check.tasks, [
      { number: 1, title: 'design task 1', kind: 'design', commit: null },
      { number: 2, title: 'build task 2', kind: 'build', commit: null },
    ]);
    await sendShots(t, runId);
    const done = await t.call<Outcome & { taskIds: string[]; iteration: number; milestoneStatus: string }>(reportDesignCheck, {
      runnerId: RUNNER,
      runId,
      report: failing([{ task: 2 }, {}]),
    });
    assert.equal(done.milestoneStatus, 'Building');
    assert.equal(done.iteration, 3);
    const after = rowOf(t, milestoneId);
    assert.equal(after.status, 'Building');
    assert.equal(after.iteration, 3);
    assert.equal(after.designCheck, 'fixes');
    const added = tasksOf(t, milestoneId).slice(2);
    assert.deepEqual(added.map((task) => task._id), done.taskIds);
    assert.deepEqual(
      added.map((task) => [task.name, task.milestoneOrder, task.origin, task.round, task.kind, task.status, task.isDone, task.stage, task.parentTaskId]),
      [
        ['Iteration 3: Focus ring is missing on the Approve button', 2, 'review', 3, 'build', 'To Do', false, 'Building', undefined],
        ['Iteration 3: Sheet corner radius is 12, Figma has 18', 3, 'review', 3, 'build', 'To Do', false, 'Building', undefined],
      ],
    );
    // The link is on the task, not a parent: the first finding named task 2, the second named none.
    assert.equal(added[0]?.revisesTaskId, build?._id);
    assert.equal(added[1]?.revisesTaskId, undefined);
    assert.equal(
      added[0]?.description,
      [
        'The Product Design Lead check on iteration 2 found that the build does not match Figma.',
        '',
        'Finding: Focus ring is missing on the Approve button',
        'Frame: 1440 Dark',
        `Screen: ${SCREEN} (/projects/p1/milestones/m1)`,
        'Revises: Task 02 · build task 2',
      ].join('\n'),
    );
    // Each finding on the record opens its task.
    const [check] = checks(t);
    assert.equal(check?.iteration, 2);
    assert.deepEqual((check?.findings as Array<{ taskId: string }>).map((finding) => finding.taskId), done.taskIds);
    const activity = (t.rows('activity') as Row[]).map((row) => String(row.summary));
    assert.ok(activity.some((line) => line.includes('Product Design Lead check') && line.includes('Building')), activity.join(' | '));
    assert.deepEqual(openAsks(t), []);
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
  });

  it('links no task when the finding names one that is not on the milestone', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone({ designApprovedAt: 500 });
    const runId = (await claim(t)).runId as string;
    await t.call<Outcome>(reportDesignCheck, { runnerId: RUNNER, runId, report: failing([{ task: 9 }, { task: 'two' }]) });
    const added = tasksOf(t, milestoneId).slice(2);
    assert.equal(added.length, 2);
    assert.deepEqual(added.map((task) => task.revisesTaskId), [undefined, undefined]);
    assert.doesNotMatch(String(added[0]?.description), /Revises/);
  });

  it('hands the new tasks to the runner, and checks again when the milestone is back at Ready to Ship', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone({ designApprovedAt: 500 });
    const runId = (await claim(t)).runId as string;
    const done = await t.call<Outcome & { taskIds: string[] }>(reportDesignCheck, { runnerId: RUNNER, runId, report: failing() });
    // No second check while it is Building: the runner takes the first iteration task.
    const next = await claim(t);
    assert.equal(next.kind, 'task');
    assert.equal((next as unknown as { task: { id: string } }).task.id, done.taskIds[0]);
    // A repeat of the report adds nothing.
    await t.call<Outcome>(reportDesignCheck, { runnerId: RUNNER, runId, report: failing() });
    assert.equal(tasksOf(t, milestoneId).length, 4);
    assert.equal(rowOf(t, milestoneId).iteration, 3);
  });

  it('adds nothing and stays at Ready to Ship on a pass', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    const runId = (await claim(t)).runId as string;
    await t.call<Outcome>(reportDesignCheck, { runnerId: RUNNER, runId, report: report('pass') });
    assert.equal(tasksOf(t, milestoneId).length, 2);
    assert.equal(rowOf(t, milestoneId).status, 'Ready to Ship');
    assert.equal(rowOf(t, milestoneId).iteration, 2);
  });
});

describe('the result for staff', () => {
  it('returns the newest recorded check with a link to each screenshot', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    assert.equal(await t.call(designCheckResult, { milestoneId }, { as: 'staff' }), null);
    const runId = (await claim(t)).runId as string;
    const shots = await sendShots(t, runId);
    // A check still running has no result to show.
    assert.equal(await t.call(designCheckResult, { milestoneId }, { as: 'staff' }), null);
    await t.call<Outcome>(reportDesignCheck, { runnerId: RUNNER, runId, report: report('fail') });
    const view = await t.call<{
      result: string;
      iteration: number;
      commit: string | null;
      runnerId: string;
      findings: unknown[];
      screenshots: Array<{ screen: string; frame: string; url: string }>;
    } | null>(designCheckResult, { milestoneId }, { as: 'staff' });
    assert.equal(view?.result, 'fail');
    assert.equal(view?.iteration, 2);
    assert.equal(view?.commit, 'abc1234');
    assert.equal(view?.runnerId, RUNNER);
    assert.equal(view?.findings.length, 2);
    assert.deepEqual(
      view?.screenshots,
      FRAMES.map((frame) => ({ screen: SCREEN, frame, url: `https://storage.test/${shots[frame]}` })),
    );
  });

  it('is not for clients', async () => {
    const { t, milestone } = await world();
    const milestoneId = milestone();
    await assert.rejects(() => t.call(designCheckResult, { milestoneId }, { as: 'client' }));
  });
});

describe('the result on the wire', () => {
  const TOKEN = 'runner-token-0123456789abcdef';
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

  function wired(answer: (call: RunCall) => unknown = () => ({ ok: true })) {
    const t = memoryCtx();
    const calls: RunCall[] = [];
    const respond = (call: RunCall) => {
      calls.push(call);
      if (call.name.endsWith('touchRunner')) return { ok: true };
      return answer(call);
    };
    const send = (url: string | URL | Request, init?: RequestInit) => t.callHttp(agentHttp, new Request(url, init), { respond });
    const client = runnerClient({ url: 'https://portal.test/', token: TOKEN, runnerId: 'mac-mini', fetch: send as typeof fetch });
    const landed = (name: string) =>
      calls.filter((call) => String(call.name).split(/[:.]/).pop() === name).map((call) => call.args as Record<string, unknown>);
    return { t, client, landed };
  }

  it('serves the screenshot route', () => {
    assert.equal((AGENT_ROUTES as readonly string[]).includes(DESIGN_CHECK_SCREENSHOT_PATH), true);
  });

  it('lands a result on reportDesignCheck, and a check that could not run on failDesignCheck', async () => {
    const { client, landed } = wired();
    await client.reportDesignCheck({ runId: 'run9', ...report('pass') } as Parameters<typeof client.reportDesignCheck>[0]);
    const [sent] = landed('reportDesignCheck');
    assert.equal(sent?.runnerId, 'mac-mini');
    assert.equal(sent?.runId, 'run9');
    assert.equal((sent?.report as { result?: string }).result, 'pass');
    assert.deepEqual(landed('failDesignCheck'), []);
    assert.deepEqual(landed('completeTask'), []);
    await client.failDesignCheck({ runId: 'run9', reason: 'The build did not start' });
    assert.equal(landed('failDesignCheck').length, 1);
    assert.equal(landed('reportDesignCheck').length, 1);
  });

  it('stores a screenshot and ties it to the run', async () => {
    const { t, client, landed } = wired((call) => ({ ok: true, storageId: call.args.storageId }));
    const stored = await client.uploadDesignCheckScreenshot({ runId: 'run9', screen: SCREEN, frame: '390-dark', bytes: PNG });
    const [saved] = landed('saveDesignCheckScreenshot');
    assert.equal(saved?.runnerId, 'mac-mini');
    assert.equal(saved?.runId, 'run9');
    assert.equal(saved?.screen, SCREEN);
    assert.equal(saved?.frame, '390-dark');
    assert.equal(stored.storageId, saved?.storageId);
    const file = t.row(String(saved?.storageId));
    assert.equal(file?.contentType, 'image/png');
    assert.equal(file?.size, PNG.byteLength);
    assert.deepEqual(t.storage.deleted, []);
  });

  it('deletes the file again when the run does not take it', async () => {
    const { t, client, landed } = wired(() => ({ ok: false, status: 409, error: 'That run has ended' }));
    await assert.rejects(
      () => client.uploadDesignCheckScreenshot({ runId: 'run9', screen: SCREEN, frame: '390-dark', bytes: PNG }),
      (error: Error & { status?: number }) => error.status === 409,
    );
    assert.deepEqual(t.storage.deleted, [landed('saveDesignCheckScreenshot')[0]?.storageId]);
  });

  it('stores nothing that is not a PNG, or names no known frame', async () => {
    const { t, client, landed } = wired();
    await assert.rejects(
      () => client.uploadDesignCheckScreenshot({ runId: 'run9', screen: SCREEN, frame: '390-dark', bytes: new Uint8Array([1, 2, 3, 4]) }),
      (error: Error & { status?: number }) => error.status === 400,
    );
    await assert.rejects(
      () => client.uploadDesignCheckScreenshot({ runId: 'run9', screen: SCREEN, frame: '1024-dark' as '390-dark', bytes: PNG }),
      (error: Error & { status?: number }) => error.status === 400,
    );
    assert.deepEqual(landed('saveDesignCheckScreenshot'), []);
    assert.deepEqual(t.rows('_storage'), []);
  });
});

describe('one writer', () => {
  it('no Convex file but the store writes a milestone design check', () => {
    const root = join(import.meta.dirname, '..');
    const files = [
      ...readdirSync(root).map((name) => join(root, name)),
      ...readdirSync(join(root, '_lib')).map((name) => join(root, '_lib', name)),
      ...readdirSync(join(root, 'sync')).map((name) => join(root, 'sync', name)),
    ].filter((file) => file.endsWith('.ts') && !file.includes('.test.') && !file.includes('.testkit.'));
    const writers = files.filter((file) => /\bdesignCheck: (next\b|args\.|'(pending|pass|fixes)'(,| \}))|\bdesignCheckNote: (undefined|args\.)/.test(readFileSync(file, 'utf8')));
    assert.deepEqual(
      writers.map((file) => file.slice(root.length + 1)),
      ['_lib/designCheckStore.ts'],
    );
    assert.doesNotMatch(readFileSync(join(root, 'milestones.ts'), 'utf8'), /setReviewBuild/);
  });
});
