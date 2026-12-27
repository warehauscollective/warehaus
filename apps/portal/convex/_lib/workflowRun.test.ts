/**
 * The Workflow run module (ADR-0014) through its real handlers on the
 * in-memory ctx: start, the dispatch through the GitHub fake, started and
 * finished reports, stale reports, and the deadline check that asks GitHub
 * before a run is failed.
 */

import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { internalMutation } from '../_generated/server';
import { memoryCtx } from './memoryCtx.testkit';
import { realWorkflowGithub, useWorkflowGithub } from './workflowGithub';
import { fakeWorkflowGithub } from './workflowGithub.testkit';
import {
  CHECK_GRACE_MS,
  DUE_BATCH,
  MAX_RUN_WINDOWS,
  START_WITHIN_MS,
  WORKFLOW_DID_NOT_START,
  WORKFLOW_NEVER_STARTED,
  WORKFLOW_NO_REPORT,
  WORKFLOW_POLICIES,
  WORKFLOW_TOO_LONG,
  reportWorkflowRun,
  startWorkflowRun,
  type StartInput,
  type WorkflowReport,
} from './workflowRun';
import { applyCheck, checkDeadlines, checkRun, dispatch, failDispatch, runForCheck } from '../workflowRuns';

type Row = Record<string, unknown>;
type Ctx = Parameters<typeof startWorkflowRun>[0];

const REPO = 'warehauscollective/warehaus';
const MINUTE = 60_000;

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

/** One real mutation that runs whatever module call a test hands it, so its writes and scheduled calls land in the in-memory ctx. */
let body: ((ctx: Ctx) => Promise<unknown>) | null = null;
const inMutation = internalMutation({ args: {}, handler: async (ctx) => body!(ctx) });

function setup() {
  const t = memoryCtx();
  const runIn = async <T>(fn: (ctx: Ctx) => Promise<T>): Promise<T> => {
    body = fn;
    return t.call<T>(inMutation, {});
  };
  const start = (input: Partial<StartInput> = {}) =>
    runIn((ctx) =>
      startWorkflowRun(ctx, {
        kind: 'merge',
        subject: 'milestones:1',
        concurrencyKey: 'merge',
        repo: REPO,
        workflow: 'portal-merge.yml',
        ref: 'main',
        inputs: { pr_number: '231' },
        at: Date.now(),
        ...input,
      }),
    );
  const report = (input: Partial<WorkflowReport> & { event: WorkflowReport['event'] }) =>
    runIn((ctx) =>
      reportWorkflowRun(ctx, {
        kind: 'merge',
        subject: 'milestones:1',
        attempt: 1,
        at: Date.now(),
        ...(input.event === 'started' ? { githubRunId: 77 } : { outcome: 'succeeded' }),
        ...input,
      } as WorkflowReport),
    );
  const runs = () => t.rows('workflowRuns') as Row[];
  return { t, start, report, runs };
}

describe('start', () => {
  it('inserts the attempt with its start deadline and schedules the dispatch', async () => {
    const { t, start, runs } = setup();
    const before = Date.now();
    const result = await start();
    assert.equal(result.ok, true);
    const [run] = runs();
    assert.equal(run?.status, 'dispatched');
    assert.equal(run?.attempt, 1);
    assert.deepEqual(run?.inputs, { pr_number: '231', attempt: '1' });
    assert.equal(WORKFLOW_POLICIES.merge.startWithinMs, 10 * MINUTE);
    assert.equal(START_WITHIN_MS, 10 * MINUTE);
    assert.ok(Number(run?.startDeadline) >= before + START_WITHIN_MS);
    assert.ok(Number(run?.startDeadline) < before + START_WITHIN_MS + 1000);
    assert.equal(run?.runDeadline, undefined);
    assert.equal(run?.tokenEnv, 'DEPLOY_GITHUB_TOKEN');
    assert.deepEqual(
      t.scheduled.map((call) => call.name),
      ['workflowRuns:dispatch'],
    );
  });

  it('refuses a second run under the same one-at-a-time key, and counts attempts per subject', async () => {
    const { start, report } = setup();
    assert.equal((await start()).ok, true);
    const busy = await start({ subject: 'milestones:2' });
    assert.equal(busy.ok, false);
    await report({ event: 'finished', outcome: 'failed' });
    const second = await start();
    assert.ok(second.ok);
    assert.equal(second.attempt, 2);
    const other = await start({ subject: 'milestones:2', concurrencyKey: 'other' });
    assert.ok(other.ok);
    assert.equal(other.attempt, 1);
  });
});

describe('dispatch', () => {
  it('sends the stored request through the GitHub seam', async () => {
    const { t, start } = setup();
    const github = fakeWorkflowGithub();
    restore = useWorkflowGithub(github);
    const started = await start();
    assert.ok(started.ok);
    const request = { repo: REPO, workflow: 'portal-merge.yml', ref: 'main', inputs: { pr_number: '231', attempt: '1' } };
    const result = await t.call<{ ok: boolean }>(
      dispatch,
      { runId: started.runId },
      { respond: () => ({ ...request, tokenEnv: 'DEPLOY_GITHUB_TOKEN' }) },
    );
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(github.dispatched, [request]);
    assert.equal(t.runs.filter((call) => call.kind === 'mutation').length, 0);
  });

  it('a refused dispatch finishes the attempt as did not start', async () => {
    const { t, start, runs } = setup();
    const github = fakeWorkflowGithub();
    github.failDispatch('GitHub answered 422');
    restore = useWorkflowGithub(github);
    const started = await start();
    assert.ok(started.ok);
    await t.call(dispatch, { runId: started.runId }, { respond: (call) => (call.kind === 'query' ? { repo: REPO, workflow: 'w.yml', ref: 'main', inputs: {} } : null) });
    const fail = t.runs.find((call) => call.name === 'workflowRuns:failDispatch');
    assert.deepEqual(fail?.args, { runId: started.runId, reason: 'GitHub answered 422' });
    await t.call(failDispatch, fail!.args);
    assert.equal(runs()[0]?.status, 'finished');
    assert.equal(runs()[0]?.outcome, 'did_not_start');
    assert.equal(runs()[0]?.reason, `${WORKFLOW_DID_NOT_START} GitHub answered 422.`);
    const handed = t.scheduled.find((call) => call.name === 'merges:workflowRunEnded');
    assert.deepEqual(handed?.args, {
      subject: 'milestones:1',
      attempt: 1,
      outcome: 'did_not_start',
      reason: `${WORKFLOW_DID_NOT_START} GitHub answered 422.`,
    });
  });
});

describe('reports', () => {
  it('started stores the run id and counts the run deadline from started', async () => {
    const { start, report, runs } = setup();
    await start();
    const at = Date.now() + 15 * MINUTE;
    const result = await report({ event: 'started', githubRunId: 991, workflowUrl: `https://github.com/${REPO}/actions/runs/991`, at });
    assert.equal(result.applied, true);
    const [run] = runs();
    assert.equal(run?.status, 'running');
    assert.equal(run?.githubRunId, 991);
    assert.equal(run?.startedAt, at);
    assert.equal(run?.runDeadline, at + WORKFLOW_POLICIES.merge.runWithinMs);
  });

  it('finished closes the run, and nothing changes it after', async () => {
    const { start, report, runs } = setup();
    await start();
    await report({ event: 'started' });
    assert.equal((await report({ event: 'finished', outcome: 'failed', reason: '  checks\n failed ' })).applied, true);
    assert.equal(runs()[0]?.outcome, 'failed');
    assert.equal(runs()[0]?.reason, 'checks failed');
    assert.deepEqual(await report({ event: 'finished', outcome: 'succeeded' }), { applied: false, why: 'finished' });
    assert.equal(runs()[0]?.outcome, 'failed');
  });

  it('a late report from an old attempt never changes the newer one', async () => {
    const { start, report, runs } = setup();
    await start();
    await report({ event: 'finished', outcome: 'cancelled' });
    await start();
    await report({ attempt: 2, event: 'started', githubRunId: 2 });
    assert.deepEqual(await report({ attempt: 1, event: 'finished', outcome: 'succeeded' }), { applied: false, why: 'stale' });
    assert.deepEqual(await report({ attempt: 1, event: 'started', githubRunId: 1 }), { applied: false, why: 'stale' });
    const [first, second] = runs();
    assert.equal(first?.outcome, 'cancelled');
    assert.equal(second?.status, 'running');
    assert.equal(second?.githubRunId, 2);
    assert.deepEqual(await report({ attempt: 3, event: 'started' }), { applied: false, why: 'unknown' });
  });

  it('a repeated started report moves nothing', async () => {
    const { start, report, runs } = setup();
    await start();
    await report({ event: 'started', at: 1000 });
    assert.deepEqual(await report({ event: 'started', at: 5000 }), { applied: false, why: 'no_change' });
    assert.equal(runs()[0]?.startedAt, 1000);
  });
});

describe('deadlines', () => {
  it('nothing due: two bounded indexed reads and no write', async () => {
    const { t, start } = setup();
    await start();
    t.scheduled.length = 0;
    const result = await t.call(checkDeadlines, {});
    assert.deepEqual(result, { settled: 0, asking: 0 });
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
    assert.equal(t.scheduled.length, 0);
  });

  it('a run that never reported started is settled as did not start without asking GitHub', async () => {
    const { t, start, runs } = setup();
    await start({ at: Date.now() - 30 * MINUTE });
    t.scheduled.length = 0;
    const result = await t.call(checkDeadlines, {});
    assert.deepEqual(result, { settled: 1, asking: 0 });
    assert.equal(runs()[0]?.outcome, 'did_not_start');
    assert.match(String(runs()[0]?.reason), new RegExp(`^${WORKFLOW_NEVER_STARTED} Waited 30 min\\.$`));
    // The caller hears of it: this replaces the merge's old expire timer.
    assert.deepEqual(t.scheduled.map((call) => call.name), ['merges:workflowRunEnded']);
  });

  it('the start deadline is ten minutes from dispatch', async () => {
    const { t, start, runs } = setup();
    await start({ at: Date.now() - 9 * MINUTE });
    assert.deepEqual(await t.call(checkDeadlines, {}), { settled: 0, asking: 0 });
    assert.equal(runs()[0]?.status, 'dispatched');
    await t.db.patch(runs()[0]!._id as never, { startDeadline: Date.now() - 1 });
    assert.deepEqual(await t.call(checkDeadlines, {}), { settled: 1, asking: 0 });
  });

  it('one sweep takes at most 25 runs, both deadlines together', async () => {
    const { t, start } = setup();
    const at = Date.now() - 30 * MINUTE;
    for (let n = 0; n < DUE_BATCH + 5; n += 1) {
      await start({ subject: `milestones:${n}`, concurrencyKey: `key:${n}`, at });
    }
    const result = await t.call<{ settled: number; asking: number }>(checkDeadlines, {});
    assert.equal(result.settled + result.asking, DUE_BATCH);
    assert.deepEqual(t.reads.unbounded(), []);
  });

  it('a started run past its deadline is checked with GitHub, not failed', async () => {
    const { t, start, report, runs } = setup();
    await start({ at: Date.now() - 200 * MINUTE });
    await report({ event: 'started', githubRunId: 77, at: Date.now() - 100 * MINUTE });
    t.scheduled.length = 0;
    assert.deepEqual(await t.call(checkDeadlines, {}), { settled: 0, asking: 1 });
    assert.deepEqual(t.scheduled.map((call) => call.name), ['workflowRuns:checkRun']);
    assert.equal(runs()[0]?.status, 'running');
  });

  it('checkRun asks GitHub for the stored run id', async () => {
    const { t, start } = setup();
    const github = fakeWorkflowGithub();
    github.setRun(77, { over: false, status: 'in_progress' });
    restore = useWorkflowGithub(github);
    const started = await start();
    assert.ok(started.ok);
    await t.call(checkRun, { runId: started.runId }, {
      respond: (call) => (call.kind === 'query' ? { repo: REPO, githubRunId: 77, tokenEnv: 'DEPLOY_GITHUB_TOKEN' } : null),
    });
    assert.deepEqual(github.reads, [{ repo: REPO, runId: 77 }]);
    const apply = t.runs.find((call) => call.name === 'workflowRuns:applyCheck');
    assert.deepEqual(apply?.args, {
      runId: started.runId,
      view: { asked: true, ok: true, run: { over: false, status: 'in_progress' } },
    });
  });

  it('GitHub says not over: the deadline moves on', async () => {
    const { t, start, report, runs } = setup();
    const started = await start({ at: Date.now() - 200 * MINUTE });
    assert.ok(started.ok);
    await report({ event: 'started', at: Date.now() - 100 * MINUTE });
    const before = Date.now();
    const result = await t.call(applyCheck, { runId: started.runId, view: { asked: true, ok: true, run: { over: false, status: 'in_progress' } } });
    assert.deepEqual(result, { finished: false, why: 'extended' });
    assert.equal(runs()[0]?.status, 'running');
    assert.ok(Number(runs()[0]?.runDeadline) >= before + CHECK_GRACE_MS);
  });

  it('a preview run is dispatched and read with the preview token', async () => {
    const { t, start, report, runs } = setup();
    const started = await start({ kind: 'preview_build', subject: 'milestones:9', concurrencyKey: 'preview' });
    assert.ok(started.ok);
    assert.equal(runs()[0]?.tokenEnv, 'REVIEW_PREVIEW_GITHUB_TOKEN');
    await report({ kind: 'preview_build', subject: 'milestones:9', event: 'started', githubRunId: 5 });
    const target = await t.call(runForCheck, { runId: started.runId });
    assert.deepEqual(target, { repo: REPO, githubRunId: 5, tokenEnv: 'REVIEW_PREVIEW_GITHUB_TOKEN' });
  });

  it('GitHub says over: the run ends as no report with GitHub\'s result', async () => {
    const { t, start, report, runs } = setup();
    const started = await start({ at: Date.now() - 200 * MINUTE });
    assert.ok(started.ok);
    await report({ event: 'started', at: Date.now() - 100 * MINUTE });
    const url = `https://github.com/${REPO}/actions/runs/77`;
    await t.call(applyCheck, { runId: started.runId, view: { asked: true, ok: true, run: { over: true, status: 'completed', conclusion: 'failure', url } } });
    assert.equal(runs()[0]?.outcome, 'no_report');
    assert.equal(runs()[0]?.reason, `${WORKFLOW_NO_REPORT} GitHub's result: failure.`);
    assert.equal(runs()[0]?.workflowUrl, url);
    assert.deepEqual(t.scheduled.at(-1)?.name, 'merges:workflowRunEnded');
  });

  it('still running or unanswered: the deadline moves on up to twice the run window, then the run times out', async () => {
    const { t, start, report, runs } = setup();
    const window = WORKFLOW_POLICIES.merge.runWithinMs;
    const startedAt = Date.now() - (MAX_RUN_WINDOWS * window - 5 * MINUTE);
    const started = await start({ at: startedAt - MINUTE });
    assert.ok(started.ok);
    await report({ event: 'started', at: startedAt });
    const cap = startedAt + MAX_RUN_WINDOWS * window;
    const unanswered = { asked: true, ok: false, reason: 'GitHub answered 502' } as const;
    await t.db.patch(started.runId as never, { runDeadline: Date.now() - 1 });
    assert.deepEqual(await t.call(applyCheck, { runId: started.runId, view: unanswered }), { finished: false, why: 'extended' });
    // Five minutes short of the cap: the deadline stops at the cap, not ten minutes on.
    assert.equal(runs()[0]?.runDeadline, cap);
    assert.equal(runs()[0]?.status, 'running');
    await t.db.patch(started.runId as never, { startedAt: startedAt - 10 * MINUTE, runDeadline: Date.now() - 1 });
    const running = { asked: true, ok: true, run: { over: false, status: 'in_progress' } } as const;
    assert.deepEqual(await t.call(applyCheck, { runId: started.runId, view: running }), { finished: true });
    assert.equal(runs()[0]?.outcome, 'timed_out');
    assert.match(String(runs()[0]?.reason), new RegExp(`^${WORKFLOW_TOO_LONG.replace('.', '\\.')} Ran \\d+ min\\. GitHub still says in_progress\\.$`));
  });

  it('a run that finished or moved its deadline since the sweep is left alone', async () => {
    const { t, start, report, runs } = setup();
    const started = await start();
    assert.ok(started.ok);
    const view = { asked: false } as const;
    assert.deepEqual(await t.call(applyCheck, { runId: started.runId, view }), { finished: false, why: 'not_due' });
    await report({ event: 'finished', outcome: 'succeeded' });
    assert.deepEqual(await t.call(applyCheck, { runId: started.runId, view }), { finished: false, why: 'gone' });
    assert.equal(runs()[0]?.outcome, 'succeeded');
  });
});

describe('the deadline sweep against the in-memory GitHub adapter', () => {
  /** One sweep, end to end: the cron, then each checkRun it scheduled, with its query and applyCheck really run. */
  async function sweep(t: ReturnType<typeof setup>['t']) {
    t.scheduled.length = 0;
    await t.call(checkDeadlines, {});
    const checks = t.scheduled.filter((call) => call.name === 'workflowRuns:checkRun');
    for (const check of checks) {
      await t.call(checkRun, check.args, {
        respond: (call) => {
          if (call.name === 'workflowRuns:runForCheck') return t.call(runForCheck, call.args);
          if (call.name === 'workflowRuns:applyCheck') return t.call(applyCheck, call.args);
          return null;
        },
      });
    }
  }

  it('a deadline extends while GitHub says running, and the run ends only when GitHub says it is over', async () => {
    const { t, start, report, runs } = setup();
    const github = fakeWorkflowGithub();
    restore = useWorkflowGithub(github);
    const window = WORKFLOW_POLICIES.merge.runWithinMs;
    const started = await start({ at: Date.now() - window - 2 * MINUTE });
    assert.ok(started.ok);
    await report({ event: 'started', githubRunId: 77, at: Date.now() - window - MINUTE });

    github.setRun(77, { over: false, status: 'in_progress' });
    await sweep(t);
    assert.deepEqual(github.reads, [{ repo: REPO, runId: 77 }]);
    assert.equal(runs()[0]?.status, 'running');
    assert.ok(Number(runs()[0]?.runDeadline) > Date.now());

    // Due again, GitHub still running: extended again, not failed.
    await t.db.patch(started.runId as never, { runDeadline: Date.now() - 1 });
    await sweep(t);
    assert.equal(runs()[0]?.status, 'running');
    assert.equal(github.reads.length, 2);

    // GitHub says over: no report, with GitHub's conclusion.
    await t.db.patch(started.runId as never, { runDeadline: Date.now() - 1 });
    github.setRun(77, { over: true, status: 'completed', conclusion: 'success' });
    await sweep(t);
    assert.equal(runs()[0]?.outcome, 'no_report');
    assert.equal(runs()[0]?.reason, `${WORKFLOW_NO_REPORT} GitHub's result: success.`);
  });

  it('no started report ends did_not_start, and GitHub is never asked', async () => {
    const { t, start, runs } = setup();
    const github = fakeWorkflowGithub();
    restore = useWorkflowGithub(github);
    await start({ at: Date.now() - START_WITHIN_MS - MINUTE });
    await sweep(t);
    assert.equal(runs()[0]?.outcome, 'did_not_start');
    assert.match(String(runs()[0]?.reason), new RegExp(`^${WORKFLOW_NEVER_STARTED}`));
    assert.deepEqual(github.reads, []);
  });

  it("an older attempt's report is ignored, and the newer attempt is still checked by its own run id", async () => {
    const { t, start, report, runs } = setup();
    const github = fakeWorkflowGithub();
    restore = useWorkflowGithub(github);
    await start();
    await report({ event: 'finished', outcome: 'cancelled' });
    const second = await start({ at: Date.now() - 2 * WORKFLOW_POLICIES.merge.runWithinMs });
    assert.ok(second.ok);
    await report({ attempt: 2, event: 'started', githubRunId: 88, at: Date.now() - WORKFLOW_POLICIES.merge.runWithinMs - MINUTE });
    assert.deepEqual(await report({ attempt: 1, event: 'finished', outcome: 'failed', reason: 'old' }), { applied: false, why: 'stale' });
    github.setRun(88, { over: false, status: 'queued' });
    await sweep(t);
    assert.deepEqual(github.reads, [{ repo: REPO, runId: 88 }]);
    assert.equal(runs()[1]?.status, 'running');
    assert.equal(runs()[1]?.reason, undefined);
  });
});

describe('real GitHub adapter', () => {
  it('dispatches with the token and reads a run', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (init.method === 'POST') return new Response(null, { status: 204 });
      return new Response(JSON.stringify({ status: 'completed', conclusion: 'success', html_url: 'https://github.com/x/y/actions/runs/5' }), { status: 200 });
    }) as typeof fetch;
    const github = realWorkflowGithub('tok', fetchImpl);
    assert.deepEqual(await github.dispatch({ repo: REPO, workflow: 'portal-deploy.yml', ref: 'main', inputs: { attempt: '1' } }), { ok: true });
    assert.equal(calls[0]?.url, `https://api.github.com/repos/${REPO}/actions/workflows/portal-deploy.yml/dispatches`);
    assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), { ref: 'main', inputs: { attempt: '1' } });
    assert.deepEqual(await github.readRun({ repo: REPO, runId: 5 }), {
      ok: true,
      run: { over: true, status: 'completed', conclusion: 'success', url: 'https://github.com/x/y/actions/runs/5' },
    });
    assert.equal(calls[1]?.url, `https://api.github.com/repos/${REPO}/actions/runs/5`);
  });

  it('never throws: no token, a bad status or a network error is a reason', async () => {
    assert.equal((await realWorkflowGithub(undefined).dispatch({ repo: REPO, workflow: 'w', ref: 'main', inputs: {} })).ok, false);
    const status = realWorkflowGithub('tok', (async () => new Response(null, { status: 422 })) as unknown as typeof fetch);
    assert.deepEqual(await status.dispatch({ repo: REPO, workflow: 'w', ref: 'main', inputs: {} }), { ok: false, reason: 'GitHub answered 422' });
    const down = realWorkflowGithub('tok', (async () => {
      throw new Error('down');
    }) as unknown as typeof fetch);
    assert.deepEqual(await down.readRun({ repo: REPO, runId: 1 }), { ok: false, reason: 'GitHub could not be reached' });
  });
});
