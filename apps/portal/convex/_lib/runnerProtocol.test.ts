import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { COMPLETE_STATUSES, PLAN_TASKS_MAX, PLAN_TASKS_MIN, isMilestoneBranch, runnerClient } from '@warehaus/runner-protocol';
import { touchRunner } from '../agent';
import { agentHttp } from '../agentHttp';
import { completeDecision, milestoneBranch } from './agentRun';
import { proposedTasksDecision } from './milestoneBot';
import { memoryCtx, type RunCall } from './memoryCtx.testkit';

/**
 * Contract test across the runner seam: the runner's own client posts to the
 * real agentHttp handler, and each call must land on the mutation and
 * arguments the portal expects.
 */
const TOKEN = 'runner-token-0123456789abcdef';

function wired() {
  const t = memoryCtx();
  const calls: RunCall[] = [];
  const respond = (call: RunCall) => {
    calls.push(call);
    if (call.name.endsWith('touchRunner')) return { ok: true };
    return { ok: true, echoed: call.name };
  };
  const client = runnerClient({
    url: 'https://portal.test/',
    token: TOKEN,
    runnerId: 'mac-mini',
    fetch: ((url: string, init: RequestInit) => t.callHttp(agentHttp, new Request(url, init), { respond })) as typeof fetch,
  });
  // The local preview list a protocol 8 claim reads is a read, like the touch: left out of what landed.
  const quiet = (name: string) => name.endsWith('touchRunner') || name.endsWith('hostedLocalPreviews');
  const landed = () => calls.filter((call) => !quiet(call.name)).map((call) => [call.name, call.args]);
  return { client, landed, calls };
}

describe('runner protocol', () => {
  it('lands each client call on the mutation the portal expects', async () => {
    const { client, landed } = wired();
    await client.claim({ mode: 'headless', repos: ['warehauscollective/warehaus'] });
    await client.event({ runId: 'run1', type: 'tool', summary: 'Edited a file' });
    await client.writeTasks({ runId: 'run1', tasks: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] });
    await client.completeTask({ runId: 'run1', status: 'done', commitSha: 'abc1234' });
    await client.failPlanning({ runId: 'run2', reason: 'No JSON' });
    await client.reportBuild({ runId: 'run3', status: 'failed', reason: 'Broke' });
    await client.release({ runId: 'run4', reason: 'Claude usage limit', until: 1 });
    const names = landed().map(([name]) => String(name).split(/[:.]/).pop());
    assert.deepEqual(names, ['claimNext', 'recordEvent', 'writePlannedTasks', 'completeTask', 'failPlanning', 'reportBuild', 'releaseRun']);
    assert.deepEqual(landed()[6]![1], { runnerId: 'mac-mini', runId: 'run4', reason: 'Claude usage limit' });
    const complete = landed()[3]![1] as Record<string, unknown>;
    assert.equal(complete.status, 'done');
    assert.equal(complete.commitSha, 'abc1234');
    assert.equal('figmaFrameUrls' in complete, false);
    const frame = 'https://www.figma.com/design/key/File?node-id=1-2';
    await client.completeTask({ runId: 'run5', status: 'done', figmaFrameUrls: [frame] });
    assert.deepEqual((landed()[7]![1] as Record<string, unknown>).figmaFrameUrls, [frame]);
    assert.deepEqual((landed()[0]![1] as { repos: string[] }).repos, ['warehauscollective/warehaus']);
  });

  it('a protocol 8 claim hosts local previews and reads the previews the runner hosts', async () => {
    const { client, landed, calls } = wired();
    await client.claim({ mode: 'headless', repos: ['warehauscollective/warehaus'] });
    assert.equal((landed()[0]![1] as { localPreviews?: boolean }).localPreviews, true);
    const names = calls.map((call) => String(call.name).split(/[:.]/).pop());
    assert.deepEqual(names, ['touchRunner', 'claimNext', 'hostedLocalPreviews']);
    assert.deepEqual(calls[2]!.args, { runnerId: 'mac-mini' });
  });

  it('carries the run\'s agent to every mutation that closes a run, and leaves it out for an older runner', async () => {
    const { client, landed } = wired();
    const agent = { model: 'claude-opus-5-5', effort: 'high', usage: { inputTokens: 10, outputTokens: 2, costUsd: 0.01, numTurns: 1 } };
    await client.writeTasks({ runId: 'run1', tasks: [{ title: 'A' }, { title: 'B' }, { title: 'C' }], agent });
    await client.completeTask({ runId: 'run2', status: 'done', commitSha: 'abc1234', agent });
    await client.failPlanning({ runId: 'run3', reason: 'No JSON', agent });
    await client.release({ runId: 'run4', reason: 'Claude usage limit', until: 1, agent });
    for (const [name, args] of landed()) assert.deepEqual((args as { agent?: unknown }).agent, agent, String(name));
    const older = wired();
    await older.client.completeTask({ runId: 'run5', status: 'done', commitSha: 'abc1234' });
    assert.equal('agent' in (older.landed()[0]![1] as Record<string, unknown>), false);
  });

  it('lands the grilling claim flag, a grilling round and a failed grilling turn on the mutations the portal expects', async () => {
    const { client, landed } = wired();
    const agent = { model: 'claude-opus-5-5', effort: 'high' };
    const question = { id: 'q1', title: 'Audience', question: 'Who is it for?', recommended: 'Staff' };
    await client.claim({ mode: 'headless', repos: ['warehauscollective/warehaus'], grilling: true });
    await client.claim({ mode: 'headless', repos: ['warehauscollective/warehaus'] });
    await client.reportGrillRound({ runId: 'g1', questions: [question], saves: { brief: 'So far' }, agent });
    await client.reportGrillRound({ runId: 'g2', done: true, summary: 'Settled', saves: { terms: [{ term: 'Ask', definition: 'A note' }] } });
    await client.failGrilling({ runId: 'g3', reason: 'No JSON', agent });
    const names = landed().map(([name]) => String(name).split(/[:.]/).pop());
    assert.deepEqual(names, ['claimNext', 'claimNext', 'reportGrillRound', 'reportGrillRound', 'failGrilling']);
    assert.equal((landed()[0]![1] as { grilling?: boolean }).grilling, true);
    // An older runner sends no flag, so the portal never hands it a grilling turn.
    assert.equal('grilling' in (landed()[1]![1] as Record<string, unknown>), false);
    assert.deepEqual(landed()[2]![1], { runnerId: 'mac-mini', runId: 'g1', questions: [question], saves: { brief: 'So far' }, agent });
    assert.deepEqual(landed()[3]![1], {
      runnerId: 'mac-mini',
      runId: 'g2',
      done: true,
      summary: 'Settled',
      saves: { terms: [{ term: 'Ask', definition: 'A note' }] },
    });
    assert.deepEqual(landed()[4]![1], { runnerId: 'mac-mini', runId: 'g3', reason: 'No JSON', agent });
  });

  it('lands the deploy diagnosis flag, a diagnosis and a failed one on the mutations the portal expects', async () => {
    const { client, landed } = wired();
    const agent = { model: 'claude-opus-5-5', effort: 'high' };
    const diagnosis = { category: 'transient' as const, summary: 'npm timed out.', nextAction: 'Press Retry.' };
    await client.claim({ mode: 'headless', repos: ['warehauscollective/warehaus'], deployResolve: true });
    await client.claim({ mode: 'headless', repos: ['warehauscollective/warehaus'] });
    await client.reportDeployDiagnosis({ runId: 'd1', ...diagnosis, agent });
    await client.failDeployResolve({ runId: 'd2', reason: 'No JSON' });
    const names = landed().map(([name]) => String(name).split(/[:.]/).pop());
    assert.deepEqual(names, ['claimNext', 'claimNext', 'reportDeployResolve', 'reportDeployResolve']);
    assert.equal((landed()[0]![1] as { deployResolve?: boolean }).deployResolve, true);
    assert.equal('deployResolve' in (landed()[1]![1] as Record<string, unknown>), false);
    assert.deepEqual(landed()[2]![1], { runnerId: 'mac-mini', runId: 'd1', diagnosis, agent });
    assert.deepEqual(landed()[3]![1], { runnerId: 'mac-mini', runId: 'd2', reason: 'No JSON' });
  });

  it('throws the portal error text on a refused call', async () => {
    const client = runnerClient({
      url: 'https://portal.test',
      token: 'wrong-token-0123456789abcdef',
      runnerId: 'mac-mini',
      fetch: ((url: string, init: RequestInit) => {
        const t = memoryCtx();
        // The real touchRunner decides: no registration for this runner, so it refuses.
        const respond = (call: RunCall) => (call.name.endsWith('touchRunner') ? t.call(touchRunner, call.args) : { ok: true });
        return t.callHttp(agentHttp, new Request(url, init), { respond });
      }) as typeof fetch,
    });
    await assert.rejects(client.claim({ mode: 'headless', repos: [] }), /^Error: \/agent\/claim: /);
  });

  it('agrees on every status, plan size and branch shape', () => {
    for (const status of COMPLETE_STATUSES) {
      const decision = completeDecision({ status, reason: 'why', commitSha: 'abc1234' });
      assert.equal(decision.ok, true, status);
    }
    const plan = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `Task ${i}` }));
    assert.equal(proposedTasksDecision(plan(PLAN_TASKS_MIN)).ok, true);
    assert.equal(proposedTasksDecision(plan(PLAN_TASKS_MAX)).ok, true);
    assert.equal(proposedTasksDecision(plan(PLAN_TASKS_MIN - 1)).ok, false);
    assert.equal(proposedTasksDecision(plan(PLAN_TASKS_MAX + 1)).ok, false);
    for (const name of ['Launch the site', 'Ünïcode — name', '', 'x'.repeat(80)]) {
      assert.equal(isMilestoneBranch(milestoneBranch(name)), true, name);
    }
  });
});
