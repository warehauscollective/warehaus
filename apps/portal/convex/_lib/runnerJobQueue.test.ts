import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { v } from 'convex/values';
import { RUNNER_PROTOCOL_HEADER, RUNNER_PROTOCOL_VERSION, jobRef, runnerClient } from '@warehaus/runner-protocol';
import { internalMutation } from '../_generated/server';
import type { Doc } from '../_generated/dataModel';
import {
  claimNext,
  completeTask,
  hostedLocalPreviews,
  releaseRun,
  releaseStuckRuns,
  reportJobKind,
  touchRunner,
} from '../agent';
import { agentHttp } from '../agentHttp';
import { assistReport } from '../milestoneAssist';
import { memoryCtx, type MemoryCtx, type RunCall } from './memoryCtx.testkit';
import { seedMilestoneWorld } from './seedRows.testkit';
import { refreshBuildJob } from './milestoneReconciler';
import { QUEUE_CLAIM_PER_KIND } from './queueClaim';
import { RUN_SILENT_BLOCK_AFTER_MS } from './buildRun';
import { sha256Hex } from './tokenCrypto';

/*
 * The runner job queue end to end (ADR-0015, milestone Runner job queue).
 * Each runner here is the real protocol client, sending to the real
 * `agentHttp` route; every query and mutation the route runs is the real
 * handler against the in-memory ctx. Nothing is stubbed between the runner's
 * claim or report and the rows it changes.
 */

const AT = 1_800_000_000_000;
const NOW = AT + 60_000;
const REPO = 'warehauscollective/warehaus';
const SOURCE = 'portal-milestone';
const SHA = 'b'.repeat(40);
const SILENT = NOW - RUN_SILENT_BLOCK_AFTER_MS - 60_000;
const URL = 'https://portal.test';

/** The functions `agentHttp` reaches, by the name Convex gives them. Any other call fails the test. */
const ROUTED: Record<string, unknown> = {
  'agent:touchRunner': touchRunner,
  'agent:claimNext': claimNext,
  'agent:hostedLocalPreviews': hostedLocalPreviews,
  'agent:reportJobKind': reportJobKind,
  'agent:completeTask': completeTask,
  'agent:releaseRun': releaseRun,
  'milestoneAssist:assistReport': assistReport,
};

const refresh = internalMutation({
  args: { milestoneId: v.id('milestones') },
  handler: async (ctx, args) => refreshBuildJob(ctx, args.milestoneId, AT),
});

type Work = { ok?: boolean; kind: string; runId: string; jobId?: string; attempt?: number; task?: { id: string }; reason?: string };

/** A paired runner: its registration row, and the real client wired to `agentHttp`. */
async function pair(t: MemoryCtx, runnerId: string) {
  const token = `${runnerId}-secret-`.padEnd(40, 'x');
  t.seed('agentRunners', { runnerId, windowStart: NOW, count: 0, tokenHash: await sha256Hex(token), registeredAt: 1 });
  const respond = (call: RunCall) => {
    const fn = ROUTED[call.name];
    if (!fn) throw new Error(`agentHttp called ${call.name}, which this test does not route`);
    return t.call(fn, call.args);
  };
  const send = (url: string, init: RequestInit) => t.callHttp(agentHttp, new Request(url, init), { respond });
  const client = runnerClient({ url: URL, token, runnerId, fetch: send as typeof fetch });
  /** The same runner on an older protocol: a raw claim with its version header. */
  const claimAs = async (protocol: number, body: Record<string, unknown> = {}) => {
    const response = await send(`${URL}/agent/claim`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'x-runner-id': runnerId,
        [RUNNER_PROTOCOL_HEADER]: String(protocol),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ mode: 'headless', repos: [REPO], ...body }),
    });
    return { status: response.status, body: (await response.json()) as Work & Record<string, unknown> };
  };
  const claim = (extra: Record<string, unknown> = {}) =>
    client.claim({ mode: 'headless', repos: [REPO], ...extra }) as Promise<Work>;
  return { client, claim, claimAs };
}

/** One Building milestone on its own project, with `tasks` To do tasks, and its build job queued. */
async function building(t: MemoryCtx, n: number, tasks = 1) {
  const w = seedMilestoneWorld(t, { branch: `milestone/queue-${n}`, name: `Milestone ${n}` }, { agentRepo: REPO });
  const taskIds = Array.from({ length: tasks }, (_, i) =>
    w.task({ notionPageId: `${SOURCE}:q:${n}:${i}`, source: SOURCE, milestoneOrder: i + 1 }),
  );
  await t.call(refresh, { milestoneId: w.milestoneId });
  return { ...w, taskIds };
}

/** A queued assist job as `milestoneAssist.request` inserts it. */
function assistJob(orgId: string, projectId: string) {
  return {
    orgId,
    kind: 'assist',
    tool: 'claude_code',
    mode: 'headless',
    status: 'queued',
    startedAt: AT,
    readyAt: AT,
    attempt: 1,
    assist: { projectId, kind: 'improve_brief', prompt: { system: 's', user: 'u' }, createdBy: 'user-1' },
  };
}

const run = (t: MemoryCtx, id: string) => t.row(id) as Doc<'agentRuns'>;
const task = (t: MemoryCtx, id: string) => t.row(id) as Doc<'tasks'>;
const stall = async (t: MemoryCtx, runId: string) => {
  await t.db.patch(runId, { aliveAt: SILENT });
  await t.call(releaseStuckRuns, {});
};

describe('runner job queue, through the runner client and agentHttp (ADR-0015)', () => {
  beforeEach(() => {
    mock.method(Date, 'now', () => NOW);
  });
  afterEach(() => {
    mock.restoreAll();
  });

  it('speaks protocol 11', () => {
    assert.equal(RUNNER_PROTOCOL_VERSION, 11);
  });

  it('with 30 Building milestones the 26th is claimed, reading at most 10 jobs per kind', async () => {
    const t = memoryCtx();
    const milestones = [];
    for (let n = 1; n <= 30; n += 1) milestones.push(await building(t, n));
    // 25 runners take the 25 oldest: each milestone then has a run going and no queued job.
    for (let n = 1; n <= 25; n += 1) {
      const runner = await pair(t, `mac-${n}`);
      const work = await runner.claim();
      assert.equal(work.task?.id, milestones[n - 1]!.taskIds[0]);
    }
    // The old claim would read those 25 first and stop. The queue holds only the 5 left.
    const queuedBuilds = t.rows('agentRuns').filter((row) => row.status === 'queued' && row.kind === 'build');
    assert.equal(queuedBuilds.length, 5);

    const next = await pair(t, 'mac-26');
    t.reads.reset();
    const work = await next.claim();
    assert.equal(work.kind, 'task');
    assert.equal(work.task?.id, milestones[25]!.taskIds[0]);
    assert.equal(work.attempt, 1);
    assert.equal(run(t, work.runId!).milestoneId, milestones[25]!.milestoneId);
    // A claim costs the same however many milestones exist: indexed, bounded, no milestone scan.
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
    const queueReads = t.reads.all.filter((read) => read.table === 'agentRuns' && read.index === 'by_status_kind_readyAt');
    assert.ok(queueReads.length > 0);
    for (const read of queueReads) assert.ok(read.limit != null && read.limit <= QUEUE_CLAIM_PER_KIND, JSON.stringify(read));
    // The only milestone query is the runner's own local previews, by its id.
    assert.deepEqual(
      t.reads.all.filter((read) => read.table === 'milestones' && read.index !== 'by_localPreviewRunner'),
      [],
    );
    for (const later of milestones.slice(26)) assert.equal(t.reads.gets.includes(later.milestoneId), false);
  });

  it('an assist job is claimed ahead of a waiting build, outside the run slots', async () => {
    const t = memoryCtx();
    const w = await building(t, 1);
    const assistId = t.seed('agentRuns', { ...assistJob(w.orgId, w.projectId), readyAt: AT + 30_000, startedAt: AT + 30_000 });
    const runner = await pair(t, 'peter-mbp');

    // The build job is older; assist still goes first.
    const first = await runner.claim({ assist: true });
    assert.deepEqual([first.kind, first.jobId, first.attempt], ['assist', assistId, 1]);
    assert.equal(run(t, assistId).status, 'running');
    assert.equal(t.rows('agentRuns').filter((row) => row.status === 'queued' && row.kind === 'build').length, 1);

    // Its answer goes back on the one report route, as the job and its attempt.
    const answered = await runner.client.report({ jobId: first.jobId!, attempt: first.attempt!, outcome: { status: 'answered', text: 'A better brief.' } });
    assert.equal(answered.ok, true);
    assert.deepEqual([run(t, assistId).status, run(t, assistId).assist?.result], ['succeeded', 'A better brief.']);

    // The build is next, and an assist job still comes to a runner whose one slot is full.
    const build = await runner.claim({ assist: true, slots: 1 });
    assert.deepEqual([build.kind, build.task?.id], ['task', w.taskIds[0]]);
    const second = t.seed('agentRuns', assistJob(w.orgId, w.projectId));
    const busy = await runner.claim({ assist: true, slots: 1, held: [build.runId] });
    assert.deepEqual([busy.kind, busy.jobId], ['assist', second]);
  });

  it('a stalled run requeues once for any runner, then Blocks', async () => {
    const t = memoryCtx();
    const w = await building(t, 1, 2);
    const mbp = await pair(t, 'peter-mbp');
    const mini = await pair(t, 'studio-mini');

    const first = await mbp.claim();
    assert.deepEqual([first.kind, first.attempt, first.task?.id], ['task', 1, w.taskIds[0]]);
    await stall(t, first.runId!);
    assert.deepEqual([run(t, first.runId!).status, run(t, first.runId!).attempt], ['queued', 2]);
    assert.equal(task(t, w.taskIds[0]!).status, 'To Do');

    // Another runner takes the same job at attempt 2.
    const second = await mini.claim();
    assert.deepEqual([second.jobId, second.attempt, second.task?.id], [first.runId, 2, w.taskIds[0]]);
    // The stalled runner's late report is for attempt 1: the route answers ignored and changes nothing.
    const late = await mbp.client.completeTask({ status: 'done', commitSha: SHA, ...jobRef(first) });
    assert.deepEqual(late, { ok: true, ignored: true });
    assert.equal(task(t, w.taskIds[0]!).status, 'In Progress');

    // The second stall is Blocked, cause Stalled, and the job ends.
    await stall(t, second.runId!);
    assert.equal(run(t, first.runId!).status, 'cancelled');
    assert.deepEqual([task(t, w.taskIds[0]!).status, task(t, w.taskIds[0]!).blockedCause], ['Blocked', 'stalled']);
  });

  it('a usage-limit release keeps its attempt, so the job can still requeue once', async () => {
    const t = memoryCtx();
    const w = await building(t, 1);
    const mbp = await pair(t, 'peter-mbp');
    const mini = await pair(t, 'studio-mini');

    const first = await mbp.claim();
    const released = await mbp.client.release({ reason: 'Claude usage limit', ...jobRef(first) });
    assert.equal(released.ok, true);
    assert.deepEqual([run(t, first.runId!).status, run(t, first.runId!).attempt], ['queued', 1]);
    assert.equal(task(t, w.taskIds[0]!).status, 'To Do');

    const again = await mini.claim();
    assert.deepEqual([again.jobId, again.attempt], [first.runId, 1]);
    await stall(t, again.runId!);
    assert.deepEqual([run(t, first.runId!).status, run(t, first.runId!).attempt], ['queued', 2]);

    // The requeued job finishes through the report route.
    const last = await mbp.claim();
    assert.equal(last.attempt, 2);
    const done = await mbp.client.completeTask({ status: 'done', commitSha: SHA, ...jobRef(last) });
    assert.equal(done.ok, true);
    assert.equal(task(t, w.taskIds[0]!).status, 'Done');
  });

  it('a protocol 10 runner still gets work during the overlap, and reports on its old route', async () => {
    const t = memoryCtx();
    const w = await building(t, 1, 2);
    const old = await pair(t, 'old-mac');

    const claimed = await old.claimAs(10);
    assert.equal(claimed.status, 200);
    assert.deepEqual([claimed.body.kind, claimed.body.task?.id], ['task', w.taskIds[0]]);
    // No job id on a protocol 10 answer: its result goes to /agent/complete by run id.
    assert.equal(claimed.body.jobId, undefined);
    assert.deepEqual(jobRef(claimed.body), { runId: claimed.body.runId });
    const done = await old.client.completeTask({ status: 'done', commitSha: SHA, ...jobRef(claimed.body) });
    assert.equal(done.ok, true);
    assert.equal(task(t, w.taskIds[0]!).status, 'Done');

    // The reconciler keeps the milestone's build job, and a protocol 11 runner takes the next task from it.
    const current = await pair(t, 'new-mac');
    const next = await current.claim();
    assert.deepEqual([next.kind, next.task?.id], ['task', w.taskIds[1]]);
    assert.equal(next.attempt, 1);
  });
});
