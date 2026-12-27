/**
 * The setup Ask (protocol 10), the Convex side: a runner's setup check after a
 * claim opens one Ask per runner and repository on the runner's host, links
 * every milestone waiting on it, and closes it when a check passes. Through
 * the real handler, against the in-memory ctx.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RUNNER_PATHS, runnerClient } from '@warehaus/runner-protocol';
import { runnerSetupReport } from '../agent';
import { AGENT_ROUTES } from '../agentHttp';
import { memoryCtx, type MemoryCtx } from './memoryCtx.testkit';
import { SETUP_ASK_MILESTONES_MAX, linkMilestone, setupAskBody, setupNeedsAsk } from './runnerSetupAsk';
import { RUNNER_SETUP_BAD_REPORT, RUNNER_SETUP_WRONG_REPO } from './runnerSetupAskStore';
import { seedContact, seedMilestone, seedOrg, seedProject, seedTask } from './seedRows.testkit';

const RUNNER = 'maya-mbp';
const REPO = 'thevisitapp/visit-social';
const SECRETS = '/Users/maya/warehaus-runner/setup/thevisitapp/visit-social.env';

type Row = Record<string, unknown>;
type Result = { ok: boolean; ask?: string; status?: number; error?: string };

function world() {
  const t = memoryCtx();
  const orgId = seedOrg(t, { companyName: 'VISIT' });
  const projectId = seedProject(t, orgId, { name: 'VISIT', agentRepo: REPO });
  const host = seedContact(t, orgId, { role: 'Warehaus Staff', email: 'maya@warehaus.test' });
  t.seed('agentRunners', { runnerId: RUNNER, windowStart: 0, count: 0, tokenHash: 'h', registeredAt: 1, registeredByContact: host });
  const milestone = (fields: Row = {}, design = false) => {
    const milestoneId = seedMilestone(t, orgId, projectId, { name: 'Feed', status: 'Building', branch: 'milestone/feed', ...fields });
    seedTask(t, orgId, projectId, { name: 'Build it', stage: 'Building', source: 'portal-milestone', milestoneId, status: 'To Do', isDone: false });
    if (design) seedTask(t, orgId, projectId, { name: 'Design it', stage: 'Building', source: 'portal-milestone', milestoneId, status: 'Done', isDone: true, kind: 'design' });
    const runId = t.seed('agentRuns', { orgId, milestoneId, kind: 'task', runnerId: RUNNER, tool: 'claude_code', mode: 'headless', status: 'running', startedAt: 10 });
    return { milestoneId, runId };
  };
  const check = (runId: string, body: Row, runnerId = RUNNER) =>
    t.call<Result>(runnerSetupReport, { runnerId, runId, body: { runId, repo: REPO, secretsPath: SECRETS, ...body } });
  const asks = () => (t.rows('milestoneNotes') as Row[]).filter((row) => row.reason === 'setup');
  const open = () => asks().filter((row) => row.open === true);
  return { t, host, milestone, check, asks, open };
}

const missingKeys = { status: 'missing', problem: 'secrets', missing: ['SUPABASE_KEY', 'EXPO_TOKEN'], error: 'The Runner secrets are missing SUPABASE_KEY, EXPO_TOKEN' };

function assertBounded(t: MemoryCtx) {
  assert.deepEqual(t.reads.unbounded(), []);
  assert.deepEqual(t.reads.unindexed(), []);
}

describe('setup Ask on claim', () => {
  it('is a runner route', () => {
    assert.equal((AGENT_ROUTES as readonly string[]).includes(RUNNER_PATHS.runnerSetup), true);
    assert.equal(typeof runnerClient({ url: 'u', token: 't', runnerId: 'r' }).runnerSetup, 'function');
  });

  it('opens one Ask on the host naming the repository, runner, file and keys', async () => {
    const w = world();
    const { milestoneId, runId } = w.milestone();
    assert.deepEqual(await w.check(runId, missingKeys), { ok: true, ask: 'opened' });
    const [ask] = w.open();
    assert.equal(ask.milestoneId, milestoneId);
    assert.equal(ask.waitingOn, w.host);
    assert.equal(ask.setupRunnerId, RUNNER);
    assert.equal(ask.setupRepo, REPO);
    assert.deepEqual(ask.setupMilestoneIds, [milestoneId]);
    const body = String(ask.body);
    for (const part of [REPO, RUNNER, SECRETS, 'SUPABASE_KEY', 'EXPO_TOKEN']) assert.ok(body.includes(part), part);
    assertBounded(w.t);
  });

  it('never touches the run or its tasks', async () => {
    const w = world();
    const { runId } = w.milestone();
    await w.check(runId, missingKeys);
    assert.equal((w.t.row(runId) as Row).status, 'running');
    assert.ok((w.t.rows('tasks') as Row[]).every((task) => task.status === 'To Do'));
  });

  it('keeps one Ask per runner and repository, linking every waiting milestone', async () => {
    const w = world();
    const first = w.milestone();
    const second = w.milestone({ name: 'Profile', branch: 'milestone/profile' });
    await w.check(first.runId, missingKeys);
    assert.deepEqual(await w.check(second.runId, missingKeys), { ok: true, ask: 'linked' });
    assert.deepEqual(await w.check(second.runId, missingKeys), { ok: true, ask: 'kept' });
    assert.equal(w.open().length, 1);
    assert.deepEqual(w.open()[0].setupMilestoneIds, [first.milestoneId, second.milestoneId]);
  });

  it('a repeat with nothing new writes nothing', async () => {
    const w = world();
    const { runId } = w.milestone();
    await w.check(runId, missingKeys);
    const before = JSON.stringify(w.asks());
    await w.check(runId, missingKeys);
    assert.equal(JSON.stringify(w.asks()), before);
  });

  it('updates the text when the setup changes', async () => {
    const w = world();
    const { runId } = w.milestone();
    await w.check(runId, { status: 'missing', problem: 'recipe', error: 'No recipe' });
    assert.match(String(w.open()[0].body), /\.warehaus\/runner\.json/);
    await w.check(runId, missingKeys);
    assert.equal(w.open().length, 1);
    assert.match(String(w.open()[0].body), /SUPABASE_KEY/);
  });

  it('closes by itself when a check passes, and opens again if it goes missing', async () => {
    const w = world();
    const { runId } = w.milestone();
    await w.check(runId, missingKeys);
    assert.deepEqual(await w.check(runId, { status: 'ready', preview: true, designCheck: 'local' }), { ok: true, ask: 'closed' });
    assert.equal(w.open().length, 0);
    assert.equal(w.asks().length, 1);
    assert.deepEqual(await w.check(runId, { status: 'ready', preview: true, designCheck: 'local' }), { ok: true, ask: 'none' });
    assert.deepEqual(await w.check(runId, missingKeys), { ok: true, ask: 'opened' });
  });

  it('a refused setup names why', async () => {
    const w = world();
    const { runId } = w.milestone();
    await w.check(runId, { status: 'refused', error: 'The Runner secrets name production unique-turtle-383 in CONVEX_URL' });
    assert.match(String(w.open()[0].body), /refused: The Runner secrets name production unique-turtle-383 in CONVEX_URL/);
  });

  it('no preview and no design check URL raises the Ask on a visual milestone only', async () => {
    const w = world();
    const plain = w.milestone();
    const none = { status: 'ready', preview: false, designCheck: 'none' };
    assert.deepEqual(await w.check(plain.runId, none), { ok: true, ask: 'none' });
    const visual = w.milestone({ name: 'Look', branch: 'milestone/look' }, true);
    assert.deepEqual(await w.check(visual.runId, none), { ok: true, ask: 'opened' });
    assert.match(String(w.open()[0].body), /designCheck\.url/);
    assert.deepEqual(await w.check(visual.runId, { status: 'ready', preview: false, designCheck: 'branch-preview' }), { ok: true, ask: 'closed' });
  });

  it('refuses a run that is not this runner’s, a bad report, or another repository', async () => {
    const w = world();
    const { runId } = w.milestone();
    assert.equal((await w.check(runId, missingKeys, 'other-mac')).status, 403);
    const bad = await w.check(runId, { status: 'missing' });
    assert.equal(bad.status, 400);
    assert.ok(bad.error?.startsWith(RUNNER_SETUP_BAD_REPORT));
    const other = await w.check(runId, { ...missingKeys, repo: 'someone/else' });
    assert.deepEqual([other.status, other.error], [400, RUNNER_SETUP_WRONG_REPO]);
    assert.equal(w.asks().length, 0);
  });
});

describe('setup Ask text and links', () => {
  it('needs an Ask unless ready, or ready with nowhere to check a visual milestone', () => {
    const ready = { runId: 'r', repo: REPO, status: 'ready' as const, preview: true, designCheck: 'local' as const };
    assert.equal(setupNeedsAsk(ready, true), false);
    assert.equal(setupNeedsAsk({ ...ready, preview: false, designCheck: 'none' }, true), true);
    assert.equal(setupNeedsAsk({ ...ready, preview: false, designCheck: 'none' }, false), false);
    assert.equal(setupNeedsAsk({ runId: 'r', repo: REPO, status: 'missing', problem: 'recipe' }, false), true);
  });

  it('never claims a value, only key names', () => {
    const body = setupAskBody({ runId: 'r', repo: REPO, status: 'missing', problem: 'secrets', missing: ['A_KEY'], secretsPath: SECRETS }, RUNNER);
    assert.match(body, /Fill in \/Users\/maya\/warehaus-runner\/setup\/thevisitapp\/visit-social\.env on that Mac with A_KEY/);
    assert.match(body, /the build goes on/);
  });

  it('links each milestone once, up to the limit', () => {
    assert.deepEqual(linkMilestone(['a'], 'b'), ['a', 'b']);
    assert.equal(linkMilestone(['a'], 'a'), null);
    assert.equal(linkMilestone(Array.from({ length: SETUP_ASK_MILESTONES_MAX }, (_, i) => `m${i}`), 'z'), null);
  });
});
