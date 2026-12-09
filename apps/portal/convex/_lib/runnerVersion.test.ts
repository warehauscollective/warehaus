/**
 * The Mac app version on the runner chip, the Convex side: a ping carries
 * `appVersion`, `touchRunner` stores it on the runner row only when it changed,
 * and `runnerHealth` returns it with the latest release. Through the real
 * handlers, against the in-memory ctx.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runnerClient } from '@warehaus/runner-protocol';
import { runnerHealth, touchRunner } from '../agent';
import { agentHttp, runnerAppVersion } from '../agentHttp';
import { memoryCtx, type RunCall } from './memoryCtx.testkit';
import type { RunnerHealthView } from './runnerHealth';
import { seedOrg, seedProject } from './seedRows.testkit';
import { sha256Hex } from './tokenCrypto';

const RUNNER = 'peter-mbp';
const SECRET = 'runner-secret-for-tests';

type Row = Record<string, unknown>;

async function world() {
  const t = memoryCtx();
  const runnerRowId = t.seed('agentRunners', { runnerId: RUNNER, windowStart: 0, count: 0, tokenHash: await sha256Hex(SECRET), registeredAt: 1 });
  const touch = async (appVersion?: string) =>
    t.call<{ ok: boolean }>(touchRunner, {
      runnerId: RUNNER,
      tokenHash: await sha256Hex(SECRET),
      protocolVersion: 5,
      ...(appVersion ? { appVersion } : {}),
    });
  // Count the patches touchRunner makes, through the same db the handler gets.
  const patches: Row[] = [];
  const patch = t.db.patch.bind(t.db);
  t.db.patch = async (id: string, fields: Record<string, never>) => {
    patches.push(fields);
    return patch(id, fields);
  };
  return { t, runnerRowId, touch, patches };
}

describe('the runner ping stores the Mac app version', () => {
  it('stores the version on the runner row', async () => {
    const { t, runnerRowId, touch } = await world();
    assert.equal((await touch('1.4')).ok, true);
    assert.equal(t.row(runnerRowId)?.appVersion, '1.4');
  });

  it('skips the write when the version and everything else are unchanged', async () => {
    const { touch, patches } = await world();
    await touch('1.4');
    const after = patches.length;
    // Inside the one-minute window, with the same version: no write.
    await touch('1.4');
    assert.equal(patches.length, after);
    // A ping with no version never clears the stored one.
    await touch();
    assert.equal(patches.length, after);
  });

  it('writes a new version at once, even inside the minute', async () => {
    const { t, runnerRowId, touch, patches } = await world();
    await touch('1.4');
    const after = patches.length;
    await touch('1.5');
    assert.equal(patches.length, after + 1);
    assert.deepEqual(patches.at(-1), { appVersion: '1.5' });
    assert.equal(t.row(runnerRowId)?.appVersion, '1.5');
  });

  it('takes appVersion from the ping body through the runner client', async () => {
    const t = memoryCtx();
    const calls: RunCall[] = [];
    const client = runnerClient({
      url: 'https://portal.test/',
      token: SECRET,
      runnerId: RUNNER,
      fetch: ((url: string, init: RequestInit) =>
        t.callHttp(agentHttp, new Request(url, init), {
          respond: (call) => {
            calls.push(call);
            return { ok: true };
          },
        })) as typeof fetch,
    });
    await client.ping({ paused: false, appVersion: '1.4' });
    await client.ping({ paused: false });
    await client.ping({ paused: false, appVersion: 'not a version' });
    const sent = calls.filter((call) => call.name.endsWith('touchRunner')).map((call) => call.args.appVersion);
    assert.deepEqual(sent, ['1.4', undefined, undefined]);
  });

  it('accepts only a version number', () => {
    assert.equal(runnerAppVersion(' 1.4 '), '1.4');
    assert.equal(runnerAppVersion('1.10.2'), '1.10.2');
    assert.equal(runnerAppVersion('dev'), null);
    assert.equal(runnerAppVersion(14), null);
  });
});

describe('runnerHealth returns the version and the latest release', () => {
  it('reads one release row with .first() and returns each runner version', async () => {
    const { t, touch } = await world();
    await touch('1.4');
    const orgId = seedOrg(t, { companyName: 'Warehaus' });
    const projectId = seedProject(t, orgId, { name: 'Warehaus Portal', agentRepo: 'warehauscollective/warehaus' });
    const storageId = t.storeFile();
    t.seed('runnerAppReleases', { version: '1.4', build: 4, storageId, sha256: 'x', size: 1, minMacOS: '14.0', publishedAt: 100 });
    t.seed('runnerAppReleases', { version: '1.5', build: 5, storageId, sha256: 'x', size: 1, minMacOS: '14.0', publishedAt: 200 });
    t.reads.reset();
    const view = await t.call<RunnerHealthView>(runnerHealth, { projectId }, { as: 'staff' });
    assert.deepEqual(view.latestRelease, { version: '1.5', publishedAt: 200 });
    assert.equal(view.runners[0]?.appVersion, '1.4');
    const releaseReads = t.reads.all.filter((read) => read.table === 'runnerAppReleases');
    assert.deepEqual(releaseReads.map((read) => read.terminal), ['first']);
    assert.deepEqual(t.reads.unbounded(), []);
    assert.deepEqual(t.reads.unindexed(), []);
  });
});
