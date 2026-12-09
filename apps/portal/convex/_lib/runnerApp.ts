/**
 * Runner app releases (decision 0005). Pure: no Convex imports.
 *
 * CI publishes a signed, notarized zip on a production deploy that changes the
 * runner. The zip goes to Convex file storage, never a public release page.
 * The app asks for the latest build between runs and updates to a higher one.
 */

export const RUNNER_APP_PUBLISH_PATHS = Object.freeze({
  uploadUrl: '/runner-app/upload-url',
  release: '/runner-app/release',
});

/** Releases kept in storage. Older zips are deleted when a new one lands. */
export const RUNNER_APP_KEEP = 3;
/** Read at most this many rows when pruning, so a publish never scans the table. */
export const RUNNER_APP_PRUNE_SCAN = 10;
export const RUNNER_APP_MAX_BYTES = 200 * 1024 * 1024;
export const RUNNER_APP_MIN_MACOS = '14.0';

export type RunnerAppReleaseInput = {
  version: string;
  build: number;
  sha256: string;
  size: number;
  minMacOS: string;
  /** The `main` commit the release was built from. Absent on a release from before it was sent. */
  sha?: string;
};

export type RunnerAppReleaseView = {
  version: string;
  build: number;
  sha256: string;
  size: number;
  minMacOS: string;
  publishedAt: number;
  url: string;
};

/** Reads a publish request body. Anything off is refused with one plain reason. */
export function parseRunnerAppRelease(body: Record<string, unknown>): { ok: true; release: RunnerAppReleaseInput } | { ok: false; reason: string } {
  const version = typeof body.version === 'string' ? body.version.trim() : '';
  // Deploy to main numbers releases 1.4, 1.5; older builds were 0.1.0.
  if (!/^\d{1,3}\.\d{1,3}(\.\d{1,4})?$/.test(version)) return { ok: false, reason: 'version must look like 1.4 or 1.4.0' };
  const build = body.build;
  if (typeof build !== 'number' || !Number.isInteger(build) || build < 1) return { ok: false, reason: 'build must be a whole number from 1' };
  const sha256 = typeof body.sha256 === 'string' ? body.sha256.trim().toLowerCase() : '';
  if (!/^[0-9a-f]{64}$/.test(sha256)) return { ok: false, reason: 'sha256 must be 64 hex characters' };
  const size = body.size;
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > RUNNER_APP_MAX_BYTES) {
    return { ok: false, reason: 'size is missing or too large' };
  }
  const minMacOS = typeof body.minMacOS === 'string' && /^\d{2}\.\d$/.test(body.minMacOS) ? body.minMacOS : RUNNER_APP_MIN_MACOS;
  let sha: string | undefined;
  if (body.sha != null && body.sha !== '') {
    sha = typeof body.sha === 'string' ? body.sha.trim().toLowerCase() : '';
    if (!/^[0-9a-f]{40}$/.test(sha)) return { ok: false, reason: 'sha must be a full commit sha' };
  }
  return { ok: true, release: { version, build, sha256, size, minMacOS, ...(sha ? { sha } : {}) } };
}

/**
 * Whether a publish writes. A repeat of the latest build with the same hash is
 * a no-op, so a retried CI step is safe. A lower or equal build otherwise is refused.
 */
export function runnerAppPublishDecision(
  latest: { build: number; sha256: string } | null,
  next: { build: number; sha256: string },
): 'insert' | 'same' | 'stale' {
  if (!latest) return 'insert';
  if (latest.build === next.build && latest.sha256 === next.sha256) return 'same';
  return next.build > latest.build ? 'insert' : 'stale';
}

/** True when the app on a Mac should update to `latest`. */
export function runnerAppNeedsUpdate(installedBuild: number | null | undefined, latest: { build: number } | null): boolean {
  if (!latest) return false;
  return installedBuild == null || latest.build > installedBuild;
}

/** A stored release as `recordRunnerAppRelease` sees it. */
export type RunnerAppReleaseRow<RowId, StorageId> = {
  _id: RowId;
  build: number;
  sha256: string;
  storageId: StorageId;
};

/**
 * What `recordRunnerAppRelease` needs from Convex. The mutation passes the real
 * calls; tests pass fakes. `recent` reads newest first and at most `limit` rows.
 */
export type RunnerAppReleaseStore<RowId, StorageId> = {
  latest(): Promise<RunnerAppReleaseRow<RowId, StorageId> | null>;
  recent(limit: number): Promise<RunnerAppReleaseRow<RowId, StorageId>[]>;
  insert(release: RunnerAppReleaseInput & { storageId: StorageId; publishedAt: number }): Promise<void>;
  storageExists(id: StorageId): Promise<boolean>;
  deleteStorage(id: StorageId): Promise<void>;
  deleteRow(id: RowId): Promise<void>;
};

export type RunnerAppRecordResult =
  | { ok: true; duplicate: boolean; build: number }
  | { ok: false; status: 400 | 409; error: string };

/**
 * Deletes a stored zip only when it is still there. `ctx.storage.delete` throws
 * on a missing file, and that throw would roll back the whole publish.
 */
export async function deleteStoredZipIfPresent<StorageId>(
  store: Pick<RunnerAppReleaseStore<unknown, StorageId>, 'storageExists' | 'deleteStorage'>,
  id: StorageId,
): Promise<boolean> {
  if (!(await store.storageExists(id))) return false;
  await store.deleteStorage(id);
  return true;
}

/**
 * Records an uploaded zip as the latest build and prunes past RUNNER_APP_KEEP.
 * A row whose zip is already gone is still pruned, without throwing.
 */
export async function recordRunnerAppRelease<RowId, StorageId>(
  store: RunnerAppReleaseStore<RowId, StorageId>,
  args: RunnerAppReleaseInput & { storageId: StorageId },
  now: number,
): Promise<RunnerAppRecordResult> {
  const latest = await store.latest();
  const decision = runnerAppPublishDecision(latest, args);
  if (decision === 'same') {
    // A retried publish: keep the stored zip, drop the duplicate upload.
    if (latest && latest.storageId !== args.storageId) await deleteStoredZipIfPresent(store, args.storageId);
    return { ok: true, duplicate: true, build: args.build };
  }
  if (decision === 'stale') {
    await deleteStoredZipIfPresent(store, args.storageId);
    return { ok: false, status: 409, error: `Build ${args.build} is not newer than build ${latest?.build}` };
  }
  if (!(await store.storageExists(args.storageId))) {
    return { ok: false, status: 400, error: 'storageId does not match an uploaded file' };
  }
  await store.insert({ ...args, publishedAt: now });
  const recent = await store.recent(RUNNER_APP_PRUNE_SCAN);
  for (const old of recent.slice(RUNNER_APP_KEEP)) {
    await deleteStoredZipIfPresent(store, old.storageId);
    await store.deleteRow(old._id);
  }
  return { ok: true, duplicate: false, build: args.build };
}

/**
 * The newest release whose zip still has a URL. A row with a missing zip is
 * skipped instead of hiding every build behind it. `rows` are newest first.
 */
export async function firstDownloadableRelease<Row extends { storageId: unknown }>(
  rows: Row[],
  getUrl: (id: Row['storageId']) => Promise<string | null>,
): Promise<{ row: Row; url: string } | null> {
  for (const row of rows) {
    const url = await getUrl(row.storageId);
    if (url) return { row, url };
  }
  return null;
}
