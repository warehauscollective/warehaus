import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { RUNNER_APP_RELEASE_PATH, RUNNER_PATHS } from '@warehaus/runner-protocol';
import {
  firstDownloadableRelease,
  parseRunnerAppRelease,
  recordRunnerAppRelease,
  type RunnerAppReleaseRow,
  RUNNER_APP_KEEP,
  RUNNER_APP_MAX_BYTES,
  RUNNER_APP_PRUNE_SCAN,
  RUNNER_APP_PUBLISH_PATHS,
  runnerAppNeedsUpdate,
  runnerAppPublishDecision,
} from './runnerApp';
import { runnerPausePatch, RUNNER_PAUSED } from './runnerRegistry';
import { runnerHealthCopy, runnerHealthState, RUNNER_PAUSED_HELPER, type RunnerHealthView } from './runnerHealth';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const SHA = 'a'.repeat(64);
const NOW = 1_800_000_000_000;
const good = { version: '1.4.0', build: 12, sha256: SHA, size: 30_000_000, minMacOS: '14.0' };

type FakeRow = RunnerAppReleaseRow<string, string>;

function row(build: number, storageId: string, sha256 = `${build}`.padStart(64, '0')): FakeRow {
  return { _id: `row-${build}`, build, sha256, storageId };
}

/** An in-memory store. `storage` lists the zips that exist; deleting a missing one throws, like Convex. */
function fakeStore(rows: FakeRow[], storage: string[]) {
  const files = new Set(storage);
  const state = {
    rows: [...rows].sort((a, b) => b.build - a.build),
    deletedStorage: [] as string[],
    deletedRows: [] as string[],
    latest: async () => state.rows[0] ?? null,
    recent: async (limit: number) => state.rows.slice(0, limit),
    insert: async (release: { build: number; sha256: string; storageId: string }) => {
      state.rows = [{ _id: `row-${release.build}`, build: release.build, sha256: release.sha256, storageId: release.storageId }, ...state.rows]
        .sort((a, b) => b.build - a.build);
    },
    storageExists: async (id: string) => files.has(id),
    deleteStorage: async (id: string) => {
      if (!files.has(id)) throw new Error(`storage id ${id} not found`);
      files.delete(id);
      state.deletedStorage.push(id);
    },
    deleteRow: async (id: string) => {
      state.rows = state.rows.filter((one) => one._id !== id);
      state.deletedRows.push(id);
    },
  };
  return state;
}

describe('publishing a runner app release', () => {
  it('takes a well-formed release and lowercases the hash', () => {
    const parsed = parseRunnerAppRelease({ ...good, sha256: SHA.toUpperCase() });
    assert.deepEqual(parsed, { ok: true, release: good });
  });

  it('refuses a bad version, build, hash or size with one reason', () => {
    for (const patch of [
      { version: 'v1' },
      { build: 0 },
      { build: 1.5 },
      { sha256: 'abc' },
      { size: 0 },
      { size: RUNNER_APP_MAX_BYTES + 1 },
    ]) {
      const parsed = parseRunnerAppRelease({ ...good, ...patch });
      assert.equal(parsed.ok, false, JSON.stringify(patch));
    }
  });

  it('takes a Deploy to main version (1.5) and the commit the release was built from', () => {
    const commit = 'B'.repeat(40);
    const parsed = parseRunnerAppRelease({ ...good, version: '1.5', sha: commit });
    assert.deepEqual(parsed, { ok: true, release: { ...good, version: '1.5', sha: commit.toLowerCase() } });
    assert.equal(parseRunnerAppRelease({ ...good, sha: 'abc' }).ok, false);
    assert.equal(parseRunnerAppRelease({ ...good, sha: '' }).ok, true);
    assert.equal(parseRunnerAppRelease({ ...good, version: '1' }).ok, false);
  });

  it('defaults the minimum macOS to 14.0', () => {
    const parsed = parseRunnerAppRelease({ ...good, minMacOS: undefined });
    assert.equal(parsed.ok && parsed.release.minMacOS, '14.0');
  });

  it('inserts a higher build, repeats nothing on a retry, and refuses an older build', () => {
    assert.equal(runnerAppPublishDecision(null, good), 'insert');
    assert.equal(runnerAppPublishDecision({ build: 11, sha256: SHA }, good), 'insert');
    assert.equal(runnerAppPublishDecision({ build: 12, sha256: SHA }, good), 'same');
    assert.equal(runnerAppPublishDecision({ build: 12, sha256: 'b'.repeat(64) }, good), 'stale');
    assert.equal(runnerAppPublishDecision({ build: 13, sha256: SHA }, good), 'stale');
  });

  it('keeps three releases and prunes with a bounded read', () => {
    assert.equal(RUNNER_APP_KEEP, 3);
    assert.ok(RUNNER_APP_PRUNE_SCAN > RUNNER_APP_KEEP);
    const source = read('../runnerApp.ts');
    assert.match(source, /\.take\(RUNNER_APP_PRUNE_SCAN\)/);
    assert.doesNotMatch(source, /\.collect\(\)/);
  });

  it('prunes an old row whose zip is already gone, without throwing, and records the new build', async () => {
    const store = fakeStore([row(5, 'zip-5'), row(4, 'zip-4'), row(3, 'zip-3-gone'), row(2, 'zip-2')], ['zip-5', 'zip-4', 'zip-2', 'zip-new']);
    const result = await recordRunnerAppRelease(store, { ...good, build: 6, storageId: 'zip-new' }, NOW);
    assert.deepEqual(result, { ok: true, duplicate: false, build: 6 });
    assert.deepEqual(store.rows.map((one) => one.build), [6, 5, 4]);
    assert.equal(store.rows[0]?.storageId, 'zip-new');
    assert.deepEqual(store.deletedStorage.sort(), ['zip-2']);
    assert.deepEqual(store.deletedRows.sort(), ['row-2', 'row-3']);
  });

  it('refuses a publish whose upload is missing, and writes nothing', async () => {
    const store = fakeStore([row(5, 'zip-5')], ['zip-5']);
    const result = await recordRunnerAppRelease(store, { ...good, build: 6, storageId: 'zip-missing' }, NOW);
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.status, 400);
    assert.deepEqual(store.rows.map((one) => one.build), [5]);
  });

  it('drops a stale or duplicate upload even when its file is already gone', async () => {
    const store = fakeStore([row(12, 'zip-12', SHA)], ['zip-12']);
    assert.deepEqual(await recordRunnerAppRelease(store, { ...good, storageId: 'gone' }, NOW), { ok: true, duplicate: true, build: 12 });
    const stale = await recordRunnerAppRelease(store, { ...good, build: 11, storageId: 'gone' }, NOW);
    assert.equal(!stale.ok && stale.status, 409);
    assert.deepEqual(store.deletedStorage, []);
    assert.deepEqual(store.rows.map((one) => one.build), [12]);
  });

  it('serves the newest build that still has a zip', async () => {
    const rows = [row(6, 'gone'), row(5, 'zip-5')];
    const found = await firstDownloadableRelease(rows, async (id) => (id === 'gone' ? null : `https://files/${id}`));
    assert.equal(found?.row.build, 5);
    assert.equal(found?.url, 'https://files/zip-5');
    assert.equal(await firstDownloadableRelease([row(6, 'gone')], async () => null), null);
  });

  it('takes the release storageId as a string so a malformed id is a 400', () => {
    const source = read('../runnerApp.ts');
    assert.match(source, /storageId: v\.string\(\)/);
    assert.match(source, /normalizeId\('_storage'/);
    assert.doesNotMatch(source, /storageId as never/);
  });

  it('guards the publish routes with a separate token, compared in constant time', () => {
    const source = read('../runnerApp.ts');
    assert.match(source, /process\.env\.RUNNER_APP_PUBLISH_TOKEN/);
    assert.match(source, /timingSafeEqualUtf8/);
    const http = read('../http.ts');
    assert.match(http, /RUNNER_APP_PUBLISH_PATHS/);
    assert.deepEqual(Object.values(RUNNER_APP_PUBLISH_PATHS), ['/runner-app/upload-url', '/runner-app/release']);
  });
});

describe('publish token check', async () => {
  const { publishAuthorized } = await import('../runnerApp');
  const token = 't'.repeat(40);
  it('lets in only the configured token', () => {
    assert.equal(publishAuthorized(`Bearer ${token}`, token), true);
    assert.equal(publishAuthorized(`Bearer ${'x'.repeat(40)}`, token), false);
    assert.equal(publishAuthorized(null, token), false);
  });
  it('refuses everything when the token is unset or short', () => {
    assert.equal(publishAuthorized('Bearer unset-runner-app-token', undefined), false);
    assert.equal(publishAuthorized('Bearer short', 'short'), false);
  });
});

describe('the app checking for an update', () => {
  it('updates only to a higher build', () => {
    assert.equal(runnerAppNeedsUpdate(12, null), false);
    assert.equal(runnerAppNeedsUpdate(12, { build: 12 }), false);
    assert.equal(runnerAppNeedsUpdate(12, { build: 13 }), true);
    assert.equal(runnerAppNeedsUpdate(undefined, { build: 1 }), true);
  });

  it('asks through the runner routes, with its runner secret', () => {
    assert.equal(RUNNER_APP_RELEASE_PATH, '/agent/app-release');
    const agentHttp = read('../agentHttp.ts');
    assert.match(agentHttp, /AGENT_ROUTES = \[[^\]]*RUNNER_APP_RELEASE_PATH,?\s*\] as const/);
    // The release check sits after the secret check, like every runner route.
    assert.ok(agentHttp.indexOf('internal.agent.touchRunner') < agentHttp.indexOf('internal.runnerApp.latestForRunner'));
  });

  it('has a ping path in the shared protocol', () => {
    assert.equal(RUNNER_PATHS.ping, '/agent/ping');
  });
});

describe('pausing a runner', () => {
  it('writes only when the paused state changes', () => {
    assert.equal(runnerPausePatch(undefined, undefined, NOW), null);
    assert.deepEqual(runnerPausePatch(undefined, true, NOW), { pausedAt: NOW });
    assert.equal(runnerPausePatch(NOW - 1, true, NOW), null);
    assert.deepEqual(runnerPausePatch(NOW - 1, false, NOW), { pausedAt: undefined });
    assert.equal(runnerPausePatch(undefined, false, NOW), null);
  });

  it('gives a paused runner no work', () => {
    const agentHttp = read('../agentHttp.ts');
    assert.match(agentHttp, /reason: RUNNER_PAUSED/);
    assert.match(RUNNER_PAUSED, /Resume it there/);
  });

  const view = (runners: RunnerHealthView['runners']): RunnerHealthView => ({
    repoSet: true,
    repo: 'warehauscollective/warehaus',
    production: true,
    runnerAllowed: true,
    runners,
    working: null,
    building: null,
  });

  it('reads Paused only when every runner seen is paused', () => {
    const paused = { id: 'studio-mac', lastSeenAt: NOW - 60_000, paused: true };
    const ready = { id: 'peter-mbp', lastSeenAt: NOW - 120_000 };
    assert.equal(runnerHealthState(view([paused]), NOW), 'paused');
    assert.equal(runnerHealthState(view([paused, ready]), NOW), 'ready');
    assert.equal(runnerHealthState(view([{ ...paused, lastSeenAt: NOW - 3_600_000 }]), NOW), 'offline');
  });

  it('shows the paused copy with no command', () => {
    const copy = runnerHealthCopy(view([{ id: 'studio-mac', lastSeenAt: NOW - 60_000, paused: true }]), NOW);
    assert.equal(copy.label, 'Runner paused');
    assert.equal(copy.compactLabel, 'Paused');
    assert.equal(copy.dot, 'warning');
    assert.equal(copy.meta, 'studio-mac · seen 1m ago');
    assert.equal(copy.helper, RUNNER_PAUSED_HELPER);
    assert.equal(copy.onTheMac, null);
  });
});
