/**
 * The design check as a runner job (decision 0021): a visual milestone at
 * Ready to Ship with its design check pending is handed to a protocol 6
 * runner as a `design_check` run. Through the real handlers, against the
 * in-memory ctx.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DESIGN_CHECK_FRAMES, DESIGN_CHECK_PROTOCOL, RUNNER_PROTOCOL_HEADER, runnerClient } from '@warehaus/runner-protocol';
import { claimNext, completeTask, failDesignCheck, releaseRun, releaseStuckRuns, touchRunner } from '../agent';
import { agentHttp } from '../agentHttp';
import { STALLED_RUN_REASON } from './agentRun';
import { RUN_SILENT_BLOCK_AFTER_MS } from './buildRun';
import {
  DESIGN_CHECK_DEFAULT_FAILURE,
  DESIGN_CHECK_NOT_A_CHECK,
  designCheckClaim,
  designCheckPayload,
  designCheckPending,
  runnerTakesDesignChecks,
} from './designCheckRun';
import { memoryCtx, type MemoryCtx, type RunCall } from './memoryCtx.testkit';
import { seedMilestone, seedOrg, seedProject, seedTask } from './seedRows.testkit';
import { sha256Hex } from './tokenCrypto';

const RUNNER = 'peteroqs-laptop-prod';
const REPO = 'warehauscollective/warehaus';
const SECRET = 'runner-secret-for-tests';
const SOURCE_TASK = 'portal-milestone';
const FIGMA = 'https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1166-14090';
const STUDIO = 'https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio';
const MILESTONE_FIGMA = 'https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=689-31057';
const ENTERED = 1_000;

type Row = Record<string, unknown> & { _id: string };
type Claim = {
  kind: string;
  resumed: boolean;
  runId?: string;
  driver?: string;
  milestone?: { id: string; branch: string; status: string; sources?: unknown };
  check?: ReturnType<typeof designCheckPayload>;
  task?: { id: string };
};
type Outcome = { ok: boolean; duplicate?: boolean; status?: number; error?: string };

const rowOf = (t: MemoryCtx, id: string) => t.row(id) as Row;
const runs = (t: MemoryCtx) => t.rows('agentRuns') as Row[];
const events = (t: MemoryCtx) => (t.rows('agentEvents') as Row[]).map((row) => row.summary);
const openAsks = (t: MemoryCtx) => t.rows('milestoneNotes').filter((note) => note.open === true);
/** A claim from a protocol 6 runner, as `agentHttp` sends it. */
const claim = (t: MemoryCtx, extra: Record<string, unknown> = {}) =>
  t.call<Claim>(claimNext, { runnerId: RUNNER, repos: [REPO], signsOfLife: true, designChecks: true, ...extra });

function assertBounded(t: MemoryCtx) {
  assert.deepEqual(t.reads.unbounded(), []);
  assert.deepEqual(t.reads.unindexed(), []);
}

/** A project the runner serves, with a registered runner. */
async function world() {
  const t = memoryCtx();
  const orgId = seedOrg(t, { slug: 'warehaus', companyName: 'Warehaus' });
  const projectId = seedProject(t, orgId, {
    name: 'Warehaus Portal',
    agentRepo: REPO,
    sourceLinks: [{ id: 's1', url: STUDIO, kind: 'figma', name: 'Warehaus Studio', note: 'Every Portal screen' }],
  });
  t.seed('agentRunners', {
    runnerId: RUNNER,
    windowStart: 0,
    count: 0,
    tokenHash: await sha256Hex(SECRET),
    registeredAt: 1,
    protocolVersion: DESIGN_CHECK_PROTOCOL,
  });
  let n = 0;
  /** A milestone with one done task per kind given. A `design` kind makes it visual. */
  const milestone = (fields: Record<string, unknown> = {}, kinds: Array<'design' | 'build'> = ['design', 'build']) => {
    n += 1;
    const milestoneId = seedMilestone(t, orgId, projectId, {
      name: `Review card ${n}`,
      status: 'Ready to Ship',
      statusChangedAt: ENTERED,
      branch: `milestone/review-card-${n}`,
      iteration: 2,
      figmaFrameUrls: [FIGMA],
      ...fields,
    });
    const taskIds = kinds.map((kind, index) =>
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
    return { milestoneId, taskIds };
  };
  return { t, orgId, projectId, milestone };
}

describe('the design check rule', () => {
  it('is for protocol 6 runners only', () => {
    assert.equal(runnerTakesDesignChecks(DESIGN_CHECK_PROTOCOL), true);
    assert.equal(runnerTakesDesignChecks(DESIGN_CHECK_PROTOCOL + 1), true);
    assert.equal(runnerTakesDesignChecks(DESIGN_CHECK_PROTOCOL - 1), false);
    // A runner that sends no header is version 1.
    assert.equal(runnerTakesDesignChecks(null), false);
    assert.equal(runnerTakesDesignChecks(undefined), false);
  });

  it('is pending only at Ready to Ship, with no result and not archived', () => {
    assert.equal(designCheckPending({ status: 'Ready to Ship' }), true);
    assert.equal(designCheckPending({ status: 'Ready to Ship', designCheck: 'pending' }), true);
    assert.equal(designCheckPending({ status: 'Ready to Ship', designCheck: 'pass' }), false);
    assert.equal(designCheckPending({ status: 'Ready to Ship', designCheck: 'fixes' }), false);
    assert.equal(designCheckPending({ status: 'Ready to Ship', archivedAt: 5 }), false);
    assert.equal(designCheckPending({ status: 'Building' }), false);
    assert.equal(designCheckPending({ status: 'Shipped' }), false);
  });

  it('claims a pending visual milestone with nothing running', () => {
    const milestone = { status: 'Ready to Ship', statusChangedAt: ENTERED };
    assert.deepEqual(designCheckClaim({ milestone, visual: true, runs: [] }), { claim: true });
    assert.deepEqual(designCheckClaim({ milestone, visual: false, runs: [] }), { claim: false, why: 'not_visual' });
    assert.deepEqual(designCheckClaim({ milestone: { status: 'Building' }, visual: true, runs: [] }), { claim: false, why: 'not_pending' });
    const running = { kind: 'design_check', status: 'running', startedAt: ENTERED + 1 };
    assert.deepEqual(designCheckClaim({ milestone, visual: true, runs: [running] }), { claim: false, why: 'busy' });
    // Earlier task runs, done or failed, do not hold the check.
    const tasks = [
      { kind: 'task', status: 'failed', startedAt: ENTERED + 5 },
      { kind: 'task', status: 'succeeded', startedAt: ENTERED - 5 },
    ];
    assert.deepEqual(designCheckClaim({ milestone, visual: true, runs: tasks }), { claim: true });
  });

  it('does not start a check that could not run again, until the next entry into Ready to Ship', () => {
    const milestone = { status: 'Ready to Ship', statusChangedAt: ENTERED };
    const failed = { kind: 'design_check', status: 'failed', startedAt: ENTERED + 10 };
    assert.deepEqual(designCheckClaim({ milestone, visual: true, runs: [failed] }), { claim: false, why: 'could_not_run' });
    // Handed back, or closed by the stuck sweep: taken again.
    const cancelled = { kind: 'design_check', status: 'cancelled', startedAt: ENTERED + 20 };
    assert.deepEqual(designCheckClaim({ milestone, visual: true, runs: [cancelled, failed] }), { claim: true });
    // The newest check decides, whatever order the rows come in.
    assert.equal(designCheckClaim({ milestone, visual: true, runs: [failed, { ...cancelled, startedAt: ENTERED + 5 }] }).claim, false);
    // A new iteration came back to Ready to Ship after the failed check.
    const again = { status: 'Ready to Ship', statusChangedAt: ENTERED + 100 };
    assert.deepEqual(designCheckClaim({ milestone: again, visual: true, runs: [failed] }), { claim: true });
  });

  it('tells the runner the iteration, the four frames, the Figma screens and the build', () => {
    // The tasks a finding can name, by number: top level, not archived, not Parked.
    const tasks = [
      { name: 'Build the card', milestoneOrder: 3, lastCommitSha: ' abc1234 ' },
      { name: 'Design the card', milestoneOrder: 0, kind: 'design' },
      { name: 'A subtask', milestoneOrder: 1, parentTaskId: 'task1' },
      { name: 'Archived', milestoneOrder: 4, archivedAt: 5 },
      { name: 'Parked', milestoneOrder: 5, stage: 'Parked' },
    ];
    const sources = [{ url: STUDIO, kind: 'figma' as const, name: 'Warehaus Studio', main: true as const }];
    assert.deepEqual(designCheckPayload({ iteration: 3, figmaFrameUrls: [FIGMA], previewUrl: ' https://preview.test ', previewCommit: 'abc1234' }, tasks, sources), {
      iteration: 3,
      frames: DESIGN_CHECK_FRAMES.map((frame) => ({ ...frame })),
      figmaFrameUrls: [FIGMA],
      sources,
      tasks: [
        { number: 1, title: 'Design the card', kind: 'design', commit: null },
        { number: 4, title: 'Build the card', kind: 'build', commit: 'abc1234' },
      ],
      previewUrl: 'https://preview.test',
      commit: 'abc1234',
    });
    // A milestone with no iteration is on its first, and an empty preview is none.
    assert.deepEqual(designCheckPayload({ previewUrl: '' }), {
      iteration: 1,
      frames: DESIGN_CHECK_FRAMES.map((frame) => ({ ...frame })),
      figmaFrameUrls: [],
      sources: [],
      tasks: [],
      previewUrl: null,
      commit: null,
    });
  });
});

describe('claiming a design check', () => {
  it('hands a visual milestone at Ready to Ship to a protocol 6 runner, as its own kind of run', async () => {
    const { t, milestone } = await world();
    const { milestoneId } = milestone({ previewUrl: 'https://preview.test', previewCommit: 'abc1234', figmaUrl: MILESTONE_FIGMA });
    const work = await claim(t);
    assert.equal(work.kind, 'design_check');
    assert.equal(work.resumed, false);
    assert.equal(work.driver, 'claude_code');
    assert.equal(work.milestone?.id, milestoneId);
    assert.equal(work.milestone?.branch, 'milestone/review-card-1');
    assert.equal(work.milestone?.status, 'Ready to Ship');
    assert.equal(work.task, undefined);
    assert.equal((work.milestone as Record<string, unknown> | undefined)?.sources, undefined);
    assert.deepEqual(work.check?.tasks.map((task) => task.kind).sort(), ['build', 'design']);
    assert.deepEqual(work.check, {
      iteration: 2,
      frames: DESIGN_CHECK_FRAMES.map((frame) => ({ ...frame })),
      figmaFrameUrls: [FIGMA],
      // The project's source links, main first, then the milestone's Figma link. Also on the milestone.
      sources: [
        { url: STUDIO, kind: 'figma', name: 'Warehaus Studio', note: 'Every Portal screen', main: true },
        { url: MILESTONE_FIGMA, kind: 'figma', name: 'Milestone Figma' },
      ],
      tasks: (work.check?.tasks ?? []).map((task) => ({ ...task })),
      previewUrl: 'https://preview.test',
      commit: 'abc1234',
    });
    const [run] = runs(t);
    assert.equal(run?._id, work.runId);
    assert.equal(run?.kind, 'design_check');
    assert.equal(run?.status, 'running');
    assert.equal(run?.runnerId, RUNNER);
    assert.equal(run?.taskId, undefined);
    // Protocol 6 sends signs of life, so the run starts with one.
    assert.equal(typeof run?.aliveAt, 'number');
    assert.deepEqual(events(t), [`Design check started on ${RUNNER}`]);
    // The claim records no result and moves nothing.
    assert.equal(rowOf(t, milestoneId).status, 'Ready to Ship');
    assert.equal(rowOf(t, milestoneId).designCheck, undefined);
    assertBounded(t);
  });

  it('never hands one to an older runner', async () => {
    const { t, milestone } = await world();
    milestone();
    // A protocol 5 claim carries no `designChecks`.
    const work = await t.call<Claim>(claimNext, { runnerId: RUNNER, repos: [REPO], signsOfLife: true });
    assert.equal(work.kind, 'none');
    assert.deepEqual(runs(t), []);
  });

  it('leaves alone a milestone that is not visual, has a result, is archived or is not at Ready to Ship', async () => {
    const { t, milestone } = await world();
    milestone({}, ['build', 'build']);
    milestone({ designCheck: 'pass' });
    milestone({ designCheck: 'fixes' });
    milestone({ archivedAt: 5 });
    milestone({ status: 'Shipped' });
    milestone({ status: 'Awaiting Go' });
    assert.equal((await claim(t)).kind, 'none');
    assert.deepEqual(runs(t), []);
    assertBounded(t);
  });

  it('reads no tasks for a milestone that already has its result', async () => {
    const { t, milestone } = await world();
    const { taskIds } = milestone({ designCheck: 'pass' });
    await claim(t);
    for (const id of taskIds) assert.equal(t.reads.gets.includes(id), false);
    assert.equal(t.reads.all.some((read) => read.table === 'tasks'), false);
  });

  it('does not count a Parked or archived design task as visual', async () => {
    const { t, orgId, projectId, milestone } = await world();
    const { milestoneId } = milestone({}, ['build']);
    seedTask(t, orgId, projectId, { milestoneId, name: 'Parked design', kind: 'design', stage: 'Parked', notionPageId: 'p:1', source: SOURCE_TASK });
    seedTask(t, orgId, projectId, { milestoneId, name: 'Old design', kind: 'design', archivedAt: 3, notionPageId: 'p:2', source: SOURCE_TASK });
    assert.equal((await claim(t)).kind, 'none');
  });

  it('serves only a project the runner serves', async () => {
    const { t, milestone } = await world();
    milestone();
    assert.equal((await claim(t, { repos: ['someone/else'] })).kind, 'none');
    assert.equal((await claim(t, { repos: [] })).kind, 'none');
    // A registered runner that names no repository serves every project with one.
    assert.equal((await claim(t, { repos: [], anyRepo: true })).kind, 'design_check');
  });

  it('gives the same run back to a runner that lost it, and never starts a second', async () => {
    const { t, milestone } = await world();
    milestone();
    const first = await claim(t);
    const again = await claim(t);
    assert.equal(again.kind, 'design_check');
    assert.equal(again.resumed, true);
    assert.equal(again.runId, first.runId);
    assert.deepEqual(again.check, first.check);
    // Holding it, with a free slot, the runner gets nothing more for that milestone.
    assert.equal((await claim(t, { slots: 2, held: [first.runId] })).kind, 'none');
    assert.equal(runs(t).length, 1);
  });

  it('closes a lost check whose milestone has left Ready to Ship', async () => {
    const { t, milestone } = await world();
    const { milestoneId } = milestone();
    const first = await claim(t);
    await t.db.patch(milestoneId, { status: 'Building', statusChangedAt: ENTERED + 50 });
    const again = await claim(t);
    assert.equal(again.kind, 'none');
    assert.equal(rowOf(t, first.runId as string).status, 'cancelled');
  });

  it('comes before build work, and after a planning job', async () => {
    const { t, orgId, projectId, milestone } = await world();
    const buildingId = seedMilestone(t, orgId, projectId, { name: 'Filters', status: 'Building', branch: 'milestone/filters' });
    const taskId = seedTask(t, orgId, projectId, {
      milestoneId: buildingId,
      name: 'Filter bar',
      source: SOURCE_TASK,
      notionPageId: `${SOURCE_TASK}:b:0`,
      origin: 'manual',
      milestoneOrder: 0,
    });
    const { milestoneId } = milestone();
    const planningId = seedMilestone(t, orgId, projectId, { name: 'Next', status: 'Planning', planning: 'queued' });
    const order = [await claim(t, { slots: 3 })];
    order.push(await claim(t, { slots: 3, held: [order[0]!.runId] }));
    order.push(await claim(t, { slots: 3, held: [order[0]!.runId, order[1]!.runId] }));
    assert.deepEqual(
      order.map((work) => [work.kind, work.milestone?.id]),
      [
        ['planning', planningId],
        ['design_check', milestoneId],
        ['task', buildingId],
      ],
    );
    assert.equal(order[2]!.task?.id, taskId);
  });

  it('checks one milestone at a time per run, oldest first', async () => {
    const { t, milestone } = await world();
    const a = milestone();
    const b = milestone();
    const first = await claim(t, { slots: 2 });
    const second = await claim(t, { slots: 2, held: [first.runId] });
    assert.deepEqual([first.milestone?.id, second.milestone?.id], [a.milestoneId, b.milestoneId]);
    assert.equal((await claim(t, { slots: 3, held: [first.runId, second.runId] })).kind, 'none');
  });
});

describe('ending a design check that could not run', () => {
  it('fails the run with its reason, records no result, and opens no Ask', async () => {
    const { t, milestone } = await world();
    const { milestoneId } = milestone();
    const work = await claim(t);
    const result = await t.call<Outcome>(failDesignCheck, {
      runnerId: RUNNER,
      runId: work.runId,
      reason: 'The build did not start on port 3100',
    });
    assert.deepEqual(result, { ok: true, duplicate: false });
    const run = rowOf(t, work.runId as string);
    assert.equal(run.status, 'failed');
    assert.equal(run.blockedReason, 'The build did not start on port 3100');
    assert.equal(typeof run.settledAt, 'number');
    assert.equal(rowOf(t, milestoneId).status, 'Ready to Ship');
    assert.equal(rowOf(t, milestoneId).designCheck, undefined);
    assert.deepEqual(openAsks(t), []);
    assert.equal(events(t).at(-1), 'Design check could not run · The build did not start on port 3100');
  });

  it('is not handed out again until the milestone comes back to Ready to Ship', async () => {
    const { t, milestone } = await world();
    const { milestoneId } = milestone();
    const work = await claim(t);
    await t.call(failDesignCheck, { runnerId: RUNNER, runId: work.runId });
    assert.equal(rowOf(t, work.runId as string).blockedReason, DESIGN_CHECK_DEFAULT_FAILURE);
    assert.equal((await claim(t)).kind, 'none');
    assert.equal(runs(t).length, 1);
    // Changes were requested and built: the next iteration enters Ready to Ship.
    await t.db.patch(milestoneId, { statusChangedAt: Date.now() + 1, iteration: 3 });
    const next = await claim(t);
    assert.equal(next.kind, 'design_check');
    assert.equal(next.check?.iteration, 3);
    assert.notEqual(next.runId, work.runId);
  });

  it('writes nothing on a repeat, and masks a credential in the reason', async () => {
    const { t, milestone } = await world();
    milestone();
    const work = await claim(t);
    await t.call(failDesignCheck, { runnerId: RUNNER, runId: work.runId, reason: 'gh said ghp_abcdefghijklmnopqrstuvwxyz012345 was refused' });
    assert.equal(String(rowOf(t, work.runId as string).blockedReason).includes('ghp_abcdefghijklmnopqrstuvwxyz012345'), false);
    const before = events(t).length;
    assert.deepEqual(await t.call<Outcome>(failDesignCheck, { runnerId: RUNNER, runId: work.runId, reason: 'again' }), {
      ok: true,
      duplicate: true,
    });
    assert.equal(events(t).length, before);
  });

  it('refuses another runner, and a run that is not a design check', async () => {
    const { t, orgId, projectId, milestone } = await world();
    milestone();
    const check = await claim(t);
    const other = await t.call<Outcome>(failDesignCheck, { runnerId: 'someone-else', runId: check.runId });
    assert.equal(other.ok, false);
    assert.equal(other.status, 403);
    const buildingId = seedMilestone(t, orgId, projectId, { name: 'Filters', status: 'Building', branch: 'milestone/filters' });
    seedTask(t, orgId, projectId, { milestoneId: buildingId, source: SOURCE_TASK, notionPageId: `${SOURCE_TASK}:b:0`, origin: 'manual', milestoneOrder: 0 });
    const task = await claim(t, { slots: 2, held: [check.runId] });
    assert.equal(task.kind, 'task');
    const wrong = await t.call<Outcome>(failDesignCheck, { runnerId: RUNNER, runId: task.runId });
    assert.deepEqual([wrong.ok, wrong.status, wrong.error], [false, 400, DESIGN_CHECK_NOT_A_CHECK]);
    // And a design check is not a task run.
    const asTask = await t.call<Outcome>(completeTask, { runnerId: RUNNER, runId: check.runId, status: 'done', commitSha: 'c'.repeat(40) });
    assert.deepEqual([asTask.ok, asTask.status], [false, 400]);
    assert.equal(rowOf(t, check.runId as string).status, 'running');
  });
});

describe('a design check the runner lets go of', () => {
  it('is handed back for the usage limit, and taken again on the next claim', async () => {
    const { t, milestone } = await world();
    const { milestoneId } = milestone();
    const work = await claim(t);
    const released = await t.call<Outcome>(releaseRun, { runnerId: RUNNER, runId: work.runId, reason: 'Claude usage limit' });
    assert.deepEqual(released, { ok: true, duplicate: false });
    const run = rowOf(t, work.runId as string);
    assert.deepEqual([run.status, run.attempt], ['queued', 1]);
    assert.equal(events(t).at(-1), 'Design check went back to the queue · Claude usage limit');
    assert.deepEqual(openAsks(t), []);
    assert.equal(rowOf(t, milestoneId).designCheck, undefined);
    const next = await claim(t);
    assert.equal(next.kind, 'design_check');
    assert.equal(next.runId, work.runId);
  });

  it('is closed by the stuck sweep when the runner goes silent, with no Ask, and taken again', async () => {
    const { t, milestone } = await world();
    const { milestoneId } = milestone();
    const work = await claim(t);
    await t.db.patch(work.runId as string, { aliveAt: Date.now() - RUN_SILENT_BLOCK_AFTER_MS - 1_000 });
    await t.call(releaseStuckRuns, {});
    const run = rowOf(t, work.runId as string);
    assert.deepEqual([run.status, run.attempt], ['queued', 2]);
    assert.equal(events(t).at(-1), `Design check went back to the queue · ${STALLED_RUN_REASON}`);
    assert.deepEqual(openAsks(t), []);
    assert.equal(rowOf(t, milestoneId).designCheck, undefined);
    // Any runner takes it again, as the same job.
    const next = await claim(t);
    assert.equal(next.kind, 'design_check');
    assert.equal(next.runId, work.runId);
    // A second stall: the check could not run, for staff to mark by hand.
    await t.db.patch(next.runId as string, { aliveAt: Date.now() - RUN_SILENT_BLOCK_AFTER_MS - 1_000 });
    await t.call(releaseStuckRuns, {});
    assert.deepEqual([rowOf(t, work.runId as string).status, rowOf(t, work.runId as string).blockedReason], ['failed', STALLED_RUN_REASON]);
    assert.equal((await claim(t)).kind, 'none');
  });
});

describe('the design check on the wire', () => {
  const TOKEN = 'runner-token-0123456789abcdef';

  function wired() {
    const t = memoryCtx();
    const calls: RunCall[] = [];
    const respond = (call: RunCall) => {
      calls.push(call);
      if (call.name.endsWith('touchRunner')) return { ok: true };
      return { ok: true, kind: 'none' };
    };
    const send = (url: string, init: RequestInit) => t.callHttp(agentHttp, new Request(url, init), { respond });
    const client = runnerClient({ url: 'https://portal.test/', token: TOKEN, runnerId: 'mac-mini', fetch: send as typeof fetch });
    const landed = (name: string) =>
      calls.filter((call) => String(call.name).split(/[:.]/).pop() === name).map((call) => call.args as Record<string, unknown>);
    return { client, send, landed };
  }

  it('offers design checks to a claim from this runner, and not to a protocol 5 claim', async () => {
    const { client, send, landed } = wired();
    await client.claim({ mode: 'headless', repos: [REPO] });
    assert.equal(landed('claimNext')[0]?.designChecks, true);
    await send('https://portal.test/agent/claim', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${TOKEN}`,
        'x-runner-id': 'mac-mini',
        [RUNNER_PROTOCOL_HEADER]: String(DESIGN_CHECK_PROTOCOL - 1),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ mode: 'headless', repos: [REPO] }),
    });
    const older = landed('claimNext')[1];
    assert.equal(older !== undefined && 'designChecks' in older, false);
    // It still sends signs of life: only the new kind is held back.
    assert.equal(older?.signsOfLife, true);
  });

  it('lands a check that could not run on failDesignCheck, not on the task or planning mutation', async () => {
    const { client, landed } = wired();
    await client.failDesignCheck({ runId: 'run9', reason: 'The build did not start' });
    assert.deepEqual(landed('failDesignCheck'), [{ runnerId: 'mac-mini', runId: 'run9', reason: 'The build did not start' }]);
    assert.deepEqual(landed('completeTask'), []);
    assert.deepEqual(landed('failPlanning'), []);
  });

  it('stores the protocol version a runner claims with', async () => {
    const { t } = await world();
    await t.call(touchRunner, { runnerId: RUNNER, tokenHash: await sha256Hex(SECRET), protocolVersion: DESIGN_CHECK_PROTOCOL + 1 });
    const runner = (t.rows('agentRunners') as Row[]).find((row) => row.runnerId === RUNNER);
    assert.equal(runner?.protocolVersion, DESIGN_CHECK_PROTOCOL + 1);
  });
});
