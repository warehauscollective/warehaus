/**
 * The merge run after Ship (ADR-0009 decisions 9 to 11, amendment A2 and A5),
 * through the real handlers on the in-memory ctx: the workflow dispatch, each
 * report the workflow sends to /merge-run, the timeout, Retry, and the GitHub
 * webhook beside the report.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { PortalAuthError } from './identity';
import { DEPLOY_GITHUB_TOKEN_ENV, DEPLOY_REPORT_SECRET_ENV } from './deploy';
import { memoryCtx } from './memoryCtx.testkit';
import { seedMilestone, seedOrg, seedProject, seedTask } from './seedRows.testkit';
import {
  MERGE_ASK_AUTHOR,
  MERGE_CHECKS_FAILED,
  MERGE_CONFLICT,
  MERGE_DID_NOT_START,
  MERGE_FIX_TASK,
  MERGE_NOTE_AUTHOR,
  MERGE_NO_MAC_MACHINE,
  MERGE_NO_REPORT,
  MERGE_RUN_PATH,
  MERGE_WORKFLOW,
  MERGE_WORKFLOW_FAILED,
  SHIP_ANOTHER_RUNNING,
  SHIP_ANOTHER_WAITING,
  SHIP_DEPLOY_LINE,
  SHIP_NO_RETRY,
  SHIP_ON_MAIN,
  SHIP_ONLY_PETER,
  currentMergeRun,
  type LegacyMergeFields,
  type MergeWorkflowRow,
} from './shipMerge';
import { expire, mergeRunHttp, report, retryShip, workflowRunEnded } from '../merges';
import { failDispatch as failWorkflowDispatch } from '../workflowRuns';
import { ship } from '../milestones';
import { applyInbound } from '../sync/inbound';

const REPO = 'warehauscollective/warehaus';
const PR = `https://github.com/${REPO}/pull/231`;
const BRANCH = 'milestone/ship-gate';
const SHA = 'd'.repeat(40);
const LOG = `https://github.com/${REPO}/actions/runs/77`;
const SECRET = 'test-secret';

type Row = Record<string, unknown>;
type Wrote = { ok: boolean; wrote: boolean };

const refusedWith = (message: string) => (error: unknown) => error instanceof PortalAuthError && error.message === message;

function seed(milestone: Row = {}, project: Row = {}) {
  const t = memoryCtx();
  const orgId = seedOrg(t, { companyName: 'Warehaus' });
  const projectId = seedProject(t, orgId, { name: 'Warehaus Portal', agentRepo: REPO, ...project });
  const milestoneId = seedMilestone(t, orgId, projectId, {
    name: 'Ship gate',
    status: 'Ready to Ship',
    branch: BRANCH,
    prUrl: PR,
    ...milestone,
  });
  seedTask(t, orgId, projectId, {
    name: 'Build it',
    stage: 'Building',
    source: 'portal-milestone',
    milestoneId,
    status: 'Done',
    isDone: true,
  });
  const row = () => t.row(milestoneId) as Row;
  const named = (name: string) => t.scheduled.filter((call) => call.name === name);
  const asks = () => (t.rows('milestoneNotes') as Row[]).filter((note) => note.addedBy === MERGE_ASK_AUTHOR);
  /** The how-to-deploy notes a landed merge left on the milestone. */
  const mergedNotes = () =>
    (t.rows('milestoneNotes') as Row[]).filter((note) => note.addedBy === MERGE_NOTE_AUTHOR).map((note) => String(note.body));
  const openAsks = () => asks().filter((note) => note.open === true);
  const statusRows = () => (t.rows('activity') as Row[]).filter((entry) => entry.type === 'milestone.status');
  const feed = () => (t.rows('agentEvents') as Row[]).map((event) => String(event.summary));
  const tasks = () => (t.rows('tasks') as Row[]).filter((task) => task.milestoneId === milestoneId);
  const pressShip = () => t.call<{ attempt: number; wrote: boolean }>(ship, { milestoneId }, { as: 'peter' });
  const send = (fields: Row) => t.call<Wrote>(report, { milestoneId, attempt: 1, prNumber: 231, ...fields });
  const webhookMerged = () =>
    t.call<{ wrote: boolean }>(applyInbound, {
      source: 'github',
      deliveryId: 'merged-231',
      milestone: { kind: 'pull', branch: BRANCH, repo: REPO, prUrl: PR, prNumber: 231, sha: 'c'.repeat(40), merged: true },
      items: [],
    });
  /** Everything a handler could have written, to prove a repeat writes nothing. */
  const snapshot = () =>
    JSON.stringify([row(), t.rows('milestoneNotes'), t.rows('agentEvents'), t.rows('activity'), t.rows('tasks'), t.scheduled]);
  const bounded = () => {
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
  };
  /** The Workflow run module's merge rows for this milestone (ADR-0014). */
  const moduleRuns = () =>
    (t.rows('workflowRuns') as Row[]).filter((run) => run.kind === 'merge' && run.subject === milestoneId);
  /**
   * GitHub refused the dispatch: the module finishes the attempt and hands it
   * to `merges.workflowRunEnded`, which runs here as the scheduler would.
   */
  const didNotStart = async (attempt = 1) => {
    const run = moduleRuns().find((row) => row.attempt === attempt)!;
    await t.call(failWorkflowDispatch, { runId: run._id as string, reason: 'GitHub answered 422' });
    const handed = named('merges:workflowRunEnded').slice(-1)[0]!;
    return t.call<{ wrote: boolean }>(workflowRunEnded, handed.args);
  };
  /** The merge run in hand, as the Portal reads it: the latest module row, or the old fields. */
  const merge = () => {
    const latest = moduleRuns().sort((a, b) => Number(b.attempt) - Number(a.attempt))[0];
    return currentMergeRun(row() as LegacyMergeFields, (latest ?? null) as unknown as MergeWorkflowRow | null) ?? undefined;
  };
  /**
   * The sweep ends an attempt: the module finishes its row, then hands it to
   * `merges.workflowRunEnded`, as `workflowRuns.applyCheck` does.
   */
  const sweepEnds = async (attempt: number, outcome: 'did_not_start' | 'no_report', reason?: string) => {
    const run = moduleRuns().find((row) => row.attempt === attempt);
    if (run && run.status !== 'finished') {
      await t.db.patch(run._id as never, { status: 'finished', outcome, finishedAt: Date.now(), ...(reason ? { reason } : {}) });
    }
    return t.call<{ wrote: boolean }>(workflowRunEnded, { subject: milestoneId, attempt, outcome, ...(reason ? { reason } : {}) });
  };
  return { t, milestoneId, row, named, moduleRuns, merge, sweepEnds, didNotStart, asks, mergedNotes, openAsks, statusRows, feed, tasks, pressShip, send, webhookMerged, snapshot, bounded };
}

describe('The merge run after Ship', () => {
  const saved: Record<string, string | undefined> = {};
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    for (const name of [DEPLOY_GITHUB_TOKEN_ENV, DEPLOY_REPORT_SECRET_ENV]) {
      saved[name] = process.env[name];
      process.env[name] = SECRET;
    }
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('Ship starts the attempt through the Workflow run module, and no fixed timer: the sweep ends a run', async () => {
    const world = seed();
    await world.pressShip();
    const runs = world.moduleRuns();
    assert.equal(runs.length, 1);
    assert.equal(runs[0]!.attempt, 1);
    assert.equal(runs[0]!.status, 'dispatched');
    assert.deepEqual(world.named('workflowRuns:dispatch').map((call) => call.args), [{ runId: runs[0]!._id }]);
    assert.deepEqual(world.named('merges:expire'), []);
    world.bounded();
  });

  it('Ship is refused while another merge on the same repository waits to start', async () => {
    const world = seed();
    const orgId = world.row().orgId as string;
    const projectId = world.row().projectId as string;
    const other = (status: string, prUrl: string) =>
      seedMilestone(world.t, orgId, projectId, {
        name: `Other ${status}`,
        status: 'Ready to Ship',
        prUrl,
        mergeRunStatus: status,
        mergeRunAttempt: 1,
        mergeRunStartedAt: 1,
      });
    // A run from before the module that already started holds the group; this one may wait behind it.
    other('running', `https://github.com/${REPO}/pull/230`);
    // A waiting run on another repository is in another workflow's group.
    other('dispatching', 'https://github.com/someone/else/pull/5');
    const waitingId = other('dispatching', `https://github.com/${REPO.toUpperCase()}/pull/229`);
    await assert.rejects(world.pressShip(), refusedWith(SHIP_ANOTHER_WAITING));
    assert.equal(world.merge()?.status, undefined);
    assert.deepEqual(world.moduleRuns(), []);
    assert.deepEqual(world.named('workflowRuns:dispatch'), []);
    world.bounded();
    // Once that run starts, Ship goes through and waits behind it on GitHub.
    await world.t.db.patch(waitingId, { mergeRunStatus: 'running' });
    await world.pressShip();
    assert.equal(world.merge()?.status, 'dispatching');
    world.bounded();
  });

  it('one merge per repository: Ship is refused while a module run of another milestone on it waits or runs', async () => {
    const world = seed();
    const orgId = world.row().orgId as string;
    const projectId = world.row().projectId as string;
    const otherId = seedMilestone(world.t, orgId, projectId, {
      name: 'Other',
      status: 'Ready to Ship',
      prUrl: `https://github.com/${REPO}/pull/230`,
    });
    seedTask(world.t, orgId, projectId, {
      name: 'Other task',
      stage: 'Building',
      source: 'portal-milestone',
      milestoneId: otherId,
      status: 'Done',
      isDone: true,
    });
    await world.t.call(ship, { milestoneId: otherId }, { as: 'peter' });
    await assert.rejects(world.pressShip(), refusedWith(SHIP_ANOTHER_WAITING));
    const otherRun = (world.t.rows('workflowRuns') as Row[]).find((run) => run.subject === otherId)!;
    // Its started report: GitHub runs it.
    await world.t.db.patch(otherRun._id as string, { status: 'running', githubRunId: 9, startedAt: 1, runDeadline: 2 });
    await world.t.db.patch(otherId, { mergeRunStatus: 'running' });
    await assert.rejects(world.pressShip(), refusedWith(SHIP_ANOTHER_RUNNING));
    assert.deepEqual(world.moduleRuns(), []);
    // Once it finishes, Ship goes through.
    await world.t.db.patch(otherRun._id as string, { status: 'finished', outcome: 'succeeded' });
    await world.t.db.patch(otherId, { mergeRunStatus: undefined });
    await world.pressShip();
    assert.equal(world.moduleRuns().length, 1);
    world.bounded();
  });

  it('the run dispatches portal-merge.yml on main with the four inputs', async () => {
    const world = seed();
    await world.pressShip();
    const run = world.moduleRuns()[0]!;
    assert.equal(run.repo, REPO);
    assert.equal(run.workflow, MERGE_WORKFLOW);
    assert.equal(run.ref, 'main');
    assert.equal(run.concurrencyKey, `merge:${REPO}`);
    assert.equal(run.tokenEnv, DEPLOY_GITHUB_TOKEN_ENV);
    assert.deepEqual(run.inputs, {
      pr_number: '231',
      milestone_id: world.milestoneId,
      attempt: '1',
      title: 'Ship gate (Portal milestone: Ship gate) (#231)',
    });
  });

  it('the attempt follows the count on the milestone, so the workflow input matches it', async () => {
    const world = seed({ mergeRunStatus: 'failed', mergeRunAttempt: 4 });
    await world.t.call(retryShip, { milestoneId: world.milestoneId }, { as: 'peter' });
    assert.equal(world.merge()?.attempt, 5);
    assert.equal(world.moduleRuns()[0]!.attempt, 5);
    assert.equal((world.moduleRuns()[0]!.inputs as Row).attempt, '5');
  });

  it('did not start: stays Ready to Ship with one Ask on Peter, and Retry starts the next attempt', async () => {
    const world = seed();
    await world.pressShip();
    assert.deepEqual(await world.didNotStart(1), { wrote: true });
    assert.equal(world.row().status, 'Ready to Ship');
    assert.equal(world.merge()?.status, 'failed');
    assert.equal(world.merge()?.failureKind, 'dispatch');
    assert.equal(world.merge()?.failureReason, MERGE_DID_NOT_START);
    assert.equal(world.openAsks().length, 1);
    const ask = world.openAsks()[0]!;
    assert.equal(ask.reason, 'blocked');
    assert.match(
      String(ask.body),
      /Merge failed · The merge workflow did not start\. Nothing merged\. GitHub did not start the workflow\. GitHub answered 422\. Press Retry on the milestone\./,
    );
    const peter = (world.t.rows('contacts') as Row[]).find((contact) => contact.name === 'Peter');
    assert.equal(ask.waitingOn, peter?._id);
    assert.deepEqual(world.statusRows(), []);
    assert.deepEqual(world.tasks().map((task) => task.name), ['Build it']);

    // The same failure again writes nothing.
    const before = world.snapshot();
    const handed = world.named('merges:workflowRunEnded')[0]!;
    assert.deepEqual(await world.t.call(workflowRunEnded, handed.args), { wrote: false });
    assert.equal(world.snapshot(), before);

    // Other staff cannot retry.
    await assert.rejects(world.t.call(retryShip, { milestoneId: world.milestoneId }, { as: 'staff' }), refusedWith(SHIP_ONLY_PETER));

    const retried = await world.t.call<{ attempt: number; wrote: boolean }>(retryShip, { milestoneId: world.milestoneId }, { as: 'peter' });
    assert.deepEqual([retried.wrote, retried.attempt], [true, 2]);
    assert.equal(world.merge()?.status, 'dispatching');
    assert.equal(world.merge()?.failureKind, undefined);
    assert.equal(world.openAsks().length, 0);
    assert.equal(world.asks().length, 1);
    assert.deepEqual(world.moduleRuns().map((run) => [run.attempt, run.status]), [[1, 'finished'], [2, 'dispatched']]);
    assert.deepEqual(world.named('merges:expire'), []);

    // A second press while it runs writes nothing.
    const again = await world.t.call<{ wrote: boolean }>(retryShip, { milestoneId: world.milestoneId }, { as: 'peter' });
    assert.equal(again.wrote, false);
    world.bounded();
  });

  it('Retry needs a merge run', async () => {
    const world = seed();
    await assert.rejects(world.t.call(retryShip, { milestoneId: world.milestoneId }, { as: 'peter' }), refusedWith(SHIP_NO_RETRY));
    assert.deepEqual(world.t.scheduled, []);
  });

  it('the sweep ends the run with no report: failed as no report, Ask on Peter, still Ready to Ship', async () => {
    const world = seed();
    await world.pressShip();
    await world.send({ event: 'started', url: LOG, githubRunId: 77 });
    const ended = (attempt: number) =>
      world.sweepEnds(attempt, 'no_report', "GitHub says the run is over, but its report never reached the Portal. GitHub's result: failure.");
    // The end of an older attempt changes nothing.
    assert.deepEqual(await ended(0), { wrote: false });
    assert.deepEqual(await ended(1), { wrote: true });
    assert.equal(world.row().status, 'Ready to Ship');
    assert.equal(world.merge()?.status, 'failed');
    assert.equal(world.merge()?.failureKind, 'no_report');
    assert.equal(world.merge()?.failureReason, MERGE_NO_REPORT);
    assert.equal(world.openAsks().length, 1);
    assert.match(String(world.openAsks()[0]!.body), new RegExp(`Workflow log: ${LOG}`));

    assert.match(String(world.openAsks()[0]!.body), /GitHub's result: failure\./);

    const before = world.snapshot();
    assert.deepEqual(await ended(1), { wrote: false });
    // A late failure report for the run that already timed out writes nothing either.
    assert.deepEqual(await world.send({ event: 'failed', kind: 'conflict' }), { ok: true, wrote: false });
    assert.equal(world.snapshot(), before);
    world.bounded();
  });

  it('the end of a run that finished writes nothing', async () => {
    const world = seed();
    await world.pressShip();
    await world.send({ event: 'merged', sha: SHA });
    const before = world.snapshot();
    assert.deepEqual(
      await world.t.call(workflowRunEnded, { subject: world.milestoneId, attempt: 1, outcome: 'no_report' }),
      { wrote: false },
    );
    assert.equal(world.snapshot(), before);
  });

  it('a workflow that never started is failed as did not start', async () => {
    const world = seed();
    await world.pressShip();
    assert.deepEqual(await world.sweepEnds(1, 'did_not_start'), { wrote: true });
    assert.equal(world.merge()?.failureKind, 'dispatch');
    assert.equal(world.row().status, 'Ready to Ship');
  });

  it('a timer scheduled before the sweep still fails its own attempt, a run from before the module (ADR-0014 decision 13)', async () => {
    // Dispatched before the module: the run lives on the old fields and has no module row.
    const world = seed({ mergeRunStatus: 'dispatching', mergeRunAttempt: 1, mergeRunStartedAt: 1 });
    assert.deepEqual(await world.t.call(expire, { milestoneId: world.milestoneId, attempt: 0 }), { wrote: false });
    assert.deepEqual(await world.t.call(expire, { milestoneId: world.milestoneId, attempt: 1 }), { wrote: true });
    assert.equal(world.merge()?.failureKind, 'no_report');
    assert.equal(world.merge()?.legacy, true);
    assert.equal(world.row().mergeRunStatus, 'failed');
    assert.equal(world.openAsks().length, 1);
    // Retry starts the next attempt on the module and drops the old fields.
    const retried = await world.t.call<{ attempt: number }>(retryShip, { milestoneId: world.milestoneId }, { as: 'peter' });
    assert.equal(retried.attempt, 2);
    assert.equal(world.merge()?.legacy, false);
    assert.equal(world.row().mergeRunStatus, undefined);
    assert.equal(world.row().mergeRunAttempt, undefined);
  });

  it('a timer for a run the module started writes nothing: the sweep ends it', async () => {
    const world = seed();
    await world.pressShip();
    assert.deepEqual(await world.t.call(expire, { milestoneId: world.milestoneId, attempt: 1 }), { wrote: false });
    assert.equal(world.merge()?.status, 'dispatching');
  });

  it('started: the run is running with its log link, and a repeat writes nothing', async () => {
    const world = seed();
    await world.pressShip();
    assert.deepEqual(await world.send({ event: 'started', url: LOG, githubRunId: 77 }), { ok: true, wrote: true });
    assert.equal(world.merge()?.status, 'running');
    assert.equal(world.merge()?.workflowUrl, LOG);
    assert.equal(world.row().status, 'Ready to Ship');
    const before = world.snapshot();
    assert.deepEqual(await world.send({ event: 'started', url: LOG, githubRunId: 77 }), { ok: true, wrote: false });
    assert.equal(world.snapshot(), before);
    world.bounded();
  });

  it('merged: Shipped by Peter, merge time and commit stored, run cleared, Deploy to main asked to count it', async () => {
    const world = seed();
    await world.pressShip();
    await world.send({ event: 'started', url: LOG, githubRunId: 77 });
    assert.deepEqual(await world.send({ event: 'merged', sha: SHA, url: LOG }), { ok: true, wrote: true });
    assert.equal(world.row().status, 'Shipped');
    assert.equal(typeof world.row().mergedAt, 'number');
    assert.equal(world.row().mergeCommit, SHA);
    assert.equal(world.merge()?.status, undefined);
    assert.equal(world.row().mergeRunStartedAt, undefined);
    assert.equal(world.statusRows().length, 1);
    assert.match(String(world.statusRows()[0]!.summary ?? JSON.stringify(world.statusRows()[0])), /Peter/);
    // One feed line and one note, the same words: the pull request, on main, not deployed, how it deploys.
    const line = 'Pull request #231 merged · ddddddd · On main · Not deployed · Peter presses Deploy to main on the project page';
    assert.deepEqual(world.feed().filter((entry) => entry.includes('merged')), [line]);
    assert.deepEqual(world.mergedNotes(), [line]);
    assert.equal(world.t.rows('milestoneNotes').length, 1);
    // It lists what waits for Deploy to main. It starts no deploy.
    assert.equal(world.named('deploys:refreshMain').length, 1);
    assert.deepEqual(world.t.scheduled.filter((call) => call.name.startsWith('deploys:') && call.name !== 'deploys:refreshMain'), []);
    assert.equal(world.openAsks().length, 0);

    // A repeated report writes nothing.
    const before = world.snapshot();
    assert.deepEqual(await world.send({ event: 'merged', sha: SHA, url: LOG }), { ok: true, wrote: false });
    assert.equal(world.snapshot(), before);

    // The GitHub webhook for the same merge is a no-op.
    const hook = await world.webhookMerged();
    assert.equal(hook.wrote, false);
    assert.equal(world.snapshot(), before);
    world.bounded();
  });

  it('merged on a project with no deploy target: the note and the feed say only that the code is on main', async () => {
    const world = seed({}, { agentRepo: undefined });
    await world.pressShip();
    assert.deepEqual(await world.send({ event: 'merged', sha: SHA, url: LOG }), { ok: true, wrote: true });
    assert.equal(world.row().status, 'Shipped');
    const line = `Pull request #231 merged · ddddddd · ${SHIP_ON_MAIN}`;
    assert.equal(line, 'Pull request #231 merged · ddddddd · On main');
    assert.deepEqual(world.feed().filter((entry) => entry.includes('merged')), [line]);
    assert.deepEqual(world.mergedNotes(), [line]);
    assert.deepEqual(world.t.scheduled.filter((call) => call.name.startsWith('deploys:')), []);

    const before = world.snapshot();
    assert.deepEqual(await world.send({ event: 'merged', sha: SHA, url: LOG }), { ok: true, wrote: false });
    assert.equal(world.snapshot(), before);
    world.bounded();
  });

  it('merged lands on a run that already timed out, and closes its Ask', async () => {
    const world = seed();
    await world.pressShip();
    await world.sweepEnds(1, 'no_report');
    assert.equal(world.openAsks().length, 1);
    assert.deepEqual(await world.send({ event: 'merged', sha: SHA }), { ok: true, wrote: true });
    assert.equal(world.row().status, 'Shipped');
    assert.equal(world.merge()?.status, undefined);
    assert.equal(world.merge()?.failureKind, undefined);
    assert.equal(world.openAsks().length, 0);
    world.bounded();
  });

  it('the webhook first, while the merge runs: Shipped in Peter\'s name, and the report only adds the commit', async () => {
    const world = seed();
    await world.pressShip();
    await world.webhookMerged();
    assert.equal(world.row().status, 'Shipped');
    assert.equal(world.row().mergeCommit, undefined);
    assert.deepEqual(world.feed().filter((line) => line.includes('merged')), [`Pull request #231 merged · ${SHIP_DEPLOY_LINE}`]);
    assert.deepEqual(world.mergedNotes(), [`Pull request #231 merged · ${SHIP_DEPLOY_LINE}`]);
    const mergedAt = world.row().mergedAt;

    assert.deepEqual(await world.send({ event: 'merged', sha: SHA }), { ok: true, wrote: true });
    assert.equal(world.row().mergeCommit, SHA);
    assert.equal(world.row().mergedAt, mergedAt);
    assert.equal(world.statusRows().length, 1);
    assert.equal(world.feed().filter((line) => line.includes('merged')).length, 1);
    assert.equal(world.mergedNotes().length, 1);
    assert.equal(world.named('deploys:refreshMain').length, 1);

    const before = world.snapshot();
    assert.deepEqual(await world.send({ event: 'merged', sha: SHA }), { ok: true, wrote: false });
    assert.equal(world.snapshot(), before);
    world.bounded();
  });

  it('a merge made outside the Portal still ships, recorded as Merged on GitHub', async () => {
    const world = seed();
    await world.webhookMerged();
    assert.equal(world.row().status, 'Shipped');
    assert.equal(typeof world.row().mergedAt, 'number');
    assert.deepEqual(world.feed().filter((line) => line.includes('Merged')), ['Merged on GitHub · pull request #231 · milestone is Shipped']);
    assert.deepEqual(world.mergedNotes(), []);
    assert.equal(world.named('deploys:refreshMain').length, 1);
    world.bounded();
  });

  for (const [kind, line] of [
    ['conflict', MERGE_CONFLICT],
    ['checks', MERGE_CHECKS_FAILED],
  ] as const) {
    it(`${kind}: adds the task and moves the milestone to Building`, async () => {
      const world = seed();
      await world.pressShip();
      await world.send({ event: 'started', url: LOG, githubRunId: 77 });
      assert.deepEqual(await world.send({ event: 'failed', kind, reason: 'Tests failed', url: LOG }), { ok: true, wrote: true });
      assert.equal(world.row().status, 'Building');
      assert.equal(world.merge()?.status, 'failed');
      assert.equal(world.merge()?.failureKind, kind);
      assert.equal(world.merge()?.failureReason, line);
      assert.equal(world.row().mergedAt, undefined);
      const added = world.tasks().filter((task) => task.name === MERGE_FIX_TASK);
      assert.equal(added.length, 1);
      assert.equal(added[0]!.stage, 'Building');
      assert.equal(added[0]!.isDone, false);
      assert.match(String(added[0]!.description), new RegExp(`Tests failed[\\s\\S]*Workflow log: ${LOG}`));
      assert.equal(world.statusRows().length, 1);
      // The branch's fault is the runner's to fix: no Ask on Peter.
      assert.equal(world.asks().length, 0);
      assert.equal(world.named('deploys:refreshMain').length, 0);

      const before = world.snapshot();
      assert.deepEqual(await world.send({ event: 'failed', kind, reason: 'Tests failed', url: LOG }), { ok: true, wrote: false });
      assert.equal(world.snapshot(), before);
      world.bounded();
    });
  }

  it('Mac supervisor tests failing on the merged branch: a failed check, back to Building with the first failing line', async () => {
    const world = seed();
    await world.pressShip();
    await world.send({ event: 'started', url: LOG, githubRunId: 77 });
    const reason =
      'Mac supervisor tests failed on the branch merged with main. apps/mac/Tests/RunnerSupervisorTests/AppUpdateTests.swift:42: error: -[RunnerSupervisorTests.AppUpdateTests testIdle] : XCTAssertTrue failed';
    assert.deepEqual(await world.send({ event: 'failed', kind: 'checks', reason, url: LOG }), { ok: true, wrote: true });
    assert.equal(world.row().status, 'Building');
    assert.equal(world.merge()?.failureKind, 'checks');
    assert.equal(world.merge()?.failureReason, MERGE_CHECKS_FAILED);
    const added = world.tasks().filter((task) => task.name === MERGE_FIX_TASK);
    assert.equal(added.length, 1);
    assert.match(String(added[0]!.description), /Mac supervisor tests failed on the branch merged with main\.[\s\S]*AppUpdateTests\.swift:42: error:/);
    assert.equal(world.asks().length, 0);
    world.bounded();
  });

  it('GitHub never gave the Mac tests a machine: stays at Ready to Ship, Ask says to retry later', async () => {
    const world = seed();
    await world.pressShip();
    await world.send({ event: 'started', url: LOG, githubRunId: 77 });
    assert.deepEqual(await world.send({ event: 'failed', kind: 'capacity', reason: MERGE_NO_MAC_MACHINE, url: LOG }), { ok: true, wrote: true });
    assert.equal(world.row().status, 'Ready to Ship');
    assert.equal(world.merge()?.status, 'failed');
    assert.equal(world.merge()?.failureKind, 'capacity');
    assert.equal(world.merge()?.failureReason, 'GitHub did not give the Mac tests a machine. Nothing merged. Press Retry later.');
    assert.equal(world.row().mergedAt, undefined);
    assert.equal(world.openAsks().length, 1);
    assert.equal(
      String(world.openAsks()[0]!.body),
      `Merge failed · GitHub did not give the Mac tests a machine. Nothing merged. Press Retry later.\nWorkflow log: ${LOG}`,
    );
    assert.deepEqual(world.tasks().map((task) => task.name), ['Build it']);
    assert.equal(world.statusRows().length, 0);
    world.bounded();
  });

  it('a workflow failure, or a kind the Portal does not know, is not blamed on the branch', async () => {
    for (const kind of ['workflow', 'something-new', undefined]) {
      const world = seed();
      await world.pressShip();
      assert.deepEqual(await world.send({ event: 'failed', ...(kind ? { kind } : {}), reason: 'main moved' }), { ok: true, wrote: true });
      assert.equal(world.row().status, 'Ready to Ship');
      assert.equal(world.merge()?.failureKind, 'workflow');
      assert.equal(world.merge()?.failureReason, MERGE_WORKFLOW_FAILED);
      assert.equal(world.openAsks().length, 1);
      assert.match(String(world.openAsks()[0]!.body), /main moved/);
      assert.deepEqual(world.tasks().map((task) => task.name), ['Build it']);
      world.bounded();
    }
  });

  it('a report for an older attempt, another pull request or no milestone writes nothing', async () => {
    const world = seed();
    await world.pressShip();
    await world.didNotStart(1);
    await world.t.call(retryShip, { milestoneId: world.milestoneId }, { as: 'peter' });
    const before = world.snapshot();
    assert.deepEqual(await world.send({ event: 'failed', kind: 'conflict' }), { ok: true, wrote: false });
    assert.deepEqual(await world.send({ event: 'started', attempt: 3 }), { ok: true, wrote: false });
    assert.deepEqual(await world.send({ event: 'merged', sha: SHA, attempt: 2, prNumber: 999 }), { ok: false, wrote: false });
    assert.deepEqual(await world.send({ event: 'merged', attempt: 2 }), { ok: false, wrote: false });
    assert.deepEqual(
      await world.t.call<Wrote>(report, { milestoneId: 'not-a-milestone', attempt: 2, prNumber: 231, event: 'merged', sha: SHA }),
      { ok: false, wrote: false },
    );
    assert.equal(world.snapshot(), before);
    world.bounded();
  });
});

describe('The /merge-run route', () => {
  const saved = process.env[DEPLOY_REPORT_SECRET_ENV];
  beforeEach(() => {
    process.env[DEPLOY_REPORT_SECRET_ENV] = SECRET;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env[DEPLOY_REPORT_SECRET_ENV];
    else process.env[DEPLOY_REPORT_SECRET_ENV] = saved;
  });

  const url = `https://example.test${MERGE_RUN_PATH}`;
  const post = (body: unknown, headers: Record<string, string> = { Authorization: `Bearer ${SECRET}` }) =>
    new Request(url, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers });

  it('refuses an unsigned or wrongly signed report, and is closed when the secret is not set', async () => {
    const t = memoryCtx();
    const body = { milestoneId: 'x', attempt: 1, prNumber: 231, event: 'merged', sha: SHA };
    assert.equal((await t.callHttp(mergeRunHttp, post(body, {}))).status, 401);
    assert.equal((await t.callHttp(mergeRunHttp, post(body, { Authorization: 'Bearer nope' }))).status, 401);
    assert.equal((await t.callHttp(mergeRunHttp, post(body, { Authorization: SECRET }))).status, 401);
    delete process.env[DEPLOY_REPORT_SECRET_ENV];
    assert.equal((await t.callHttp(mergeRunHttp, post(body))).status, 503);
    assert.equal(t.runs.length, 0);
  });

  it('refuses a report that is not one', async () => {
    const t = memoryCtx();
    const good = { milestoneId: 'x', attempt: 1, prNumber: 231, event: 'merged', sha: SHA };
    for (const body of [
      'not json',
      { ...good, milestoneId: 7 },
      { ...good, attempt: '1' },
      { ...good, attempt: 0 },
      { ...good, prNumber: undefined },
      { ...good, event: 'deployed' },
      { ...good, sha: 'abc' },
      { ...good, sha: undefined },
    ]) {
      assert.equal((await t.callHttp(mergeRunHttp, post(body))).status, 400);
    }
    assert.equal(t.runs.length, 0);
  });

  it('passes a signed report to the mutation', async () => {
    const t = memoryCtx();
    const merged = await t.callHttp(
      mergeRunHttp,
      post({ milestoneId: 'milestones:1', attempt: 2, prNumber: 231, event: 'merged', sha: SHA, kind: 'conflict', url: LOG }),
      { respond: () => ({ ok: true, wrote: true }) },
    );
    assert.equal(merged.status, 200);
    assert.deepEqual(await merged.json(), { ok: true, wrote: true });
    const failed = await t.callHttp(
      mergeRunHttp,
      post({ milestoneId: 'milestones:1', attempt: 2, prNumber: 231, event: 'failed', kind: 'checks', reason: 'Tests failed', sha: SHA }),
      { respond: () => ({ ok: false, wrote: false }) },
    );
    assert.equal(failed.status, 404);
    assert.deepEqual(
      t.runs.map((call) => [call.name, call.args]),
      [
        ['merges:report', { milestoneId: 'milestones:1', attempt: 2, prNumber: 231, event: 'merged', sha: SHA, url: LOG }],
        ['merges:report', { milestoneId: 'milestones:1', attempt: 2, prNumber: 231, event: 'failed', kind: 'checks', reason: 'Tests failed' }],
      ],
    );
  });
});
