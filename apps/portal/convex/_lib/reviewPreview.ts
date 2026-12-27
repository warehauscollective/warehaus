/**
 * Review-time Vercel previews for one milestone.
 * The preview always builds against shared dev graceful-mastiff-960, never
 * production unique-turtle-383. Production only stores the preview link on its
 * own milestone (ADR-0009 decision 2); see `reviewPreviewRouteScope`.
 * Preview state stays on the milestone. Clients never receive it.
 */

import { timingSafeEqualUtf8 } from './constantTime';
import { isPeterEmail } from './milestoneReview';

export { isPeterEmail };

export const SHARED_DEV_DEPLOYMENT = 'graceful-mastiff-960';
export const SHARED_DEV_CLOUD_HOST = 'graceful-mastiff-960.convex.cloud';
export const SHARED_DEV_SITE_HOST = 'graceful-mastiff-960.convex.site';
export const PRODUCTION_DEPLOYMENT = 'unique-turtle-383';
export const PRODUCTION_SITE_HOST = 'unique-turtle-383.convex.site';
export const PRODUCTION_APP_HOST = 'warehaus-portal.vercel.app';
export const VERCEL_TEAM_ID = 'team_gk8AwUegrHijeRwyTvHBsWhO';
export const VERCEL_PROJECT_ID = 'prj_5QsXPIEeRT2NCFovhsV3wqMt3bW5';
export const VERCEL_PROJECT_NAME = 'warehaus-portal';
export const REVIEW_PREVIEW_PATH = '/review-preview';
export const PREVIEW_DELETED_ACTIVITY = 'milestone.preview_deleted';
export const PREVIEW_READY_ACTIVITY = 'milestone.preview_ready';

export const REVIEW_PREVIEW_STATES = ['building', 'ready', 'failed', 'removed'] as const;
export type ReviewPreviewState = (typeof REVIEW_PREVIEW_STATES)[number];

export type ReviewPreviewRecord = {
  state?: ReviewPreviewState | null;
  url?: string | null;
  sha?: string | null;
  deploymentId?: string | null;
  prNumber?: number | null;
  iteration?: number | null;
  branch?: string | null;
  builtAt?: number | null;
  deleteState?: PreviewDeleteState | null;
  deleteAttempts?: number | null;
  deleteFailedAt?: number | null;
};

/** Writes onto the milestone preview fields. Iteration stays on `iteration`. */
export type ReviewPreviewPatch = {
  previewUrl?: string;
  previewCommit?: string;
  previewDeploymentId?: string;
  previewPrNumber?: number;
  previewBranch?: string;
  previewBuiltAt?: number;
  previewBuild?: 'building' | 'failed';
  previewDelete?: 'removed';
};

const NOTION_WRITE_FLAGS = [
  'NOTION_WRITEBACK_ENABLED',
  'INVITE_EMAIL_ENABLED',
] as const;

/** Tokens and webhook secrets. Blank on the preview deployment so a project env cannot leak in. */
const NOTION_SECRET_KEYS = ['NOTION_WAREHAUS_TOKEN', 'NOTION_WEBHOOK_SECRET'] as const;

/** Automatic Vercel deletes. Attempt 3 is the last; the card then waits for a person. */
export const PREVIEW_DELETE_ATTEMPT_LIMIT = 3;

const DELETE_BACKOFF_MS = [30_000, 120_000, 480_000] as const;

/** `removing` is the automatic retry. `failed` means the attempt limit was reached. */
export type PreviewDeleteState = 'removing' | 'failed';

/** The workflow and the close job do nothing unless both secrets are set. */
export function reviewPreviewCliShouldRun(env: { vercelToken?: string | null; previewSecret?: string | null }): boolean {
  return Boolean(env.vercelToken?.trim() && env.previewSecret?.trim());
}

export function retryActorAllowed(email: string | null | undefined): { ok: true } | { ok: false; reason: string } {
  if (isPeterEmail(email)) return { ok: false, reason: 'Peter cannot retry a review preview' };
  return { ok: true };
}

export function isReviewPreviewState(value: string): value is ReviewPreviewState {
  return (REVIEW_PREVIEW_STATES as readonly string[]).includes(value);
}

export function shortSha(sha: string | null | undefined): string | null {
  const value = sha?.trim().toLowerCase() ?? '';
  if (!/^[0-9a-f]{7,40}$/.test(value)) return null;
  return value.slice(0, 7);
}

export function assertReviewConvexUrl(
  url: string | undefined | null,
): { ok: true; cloud: string; site: string } | { ok: false; reason: string } {
  const raw = url?.trim() ?? '';
  if (!raw) return { ok: false, reason: 'Convex URL is missing' };
  if (raw.includes(PRODUCTION_DEPLOYMENT)) {
    return { ok: false, reason: 'Convex URL points at unique-turtle-383' };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, reason: 'Convex URL is not a URL' };
  }
  if (parsed.protocol !== 'https:') return { ok: false, reason: 'Convex URL is not https' };
  if (parsed.host !== SHARED_DEV_CLOUD_HOST) {
    return { ok: false, reason: 'Convex URL is not graceful-mastiff-960' };
  }
  return {
    ok: true,
    cloud: `https://${SHARED_DEV_CLOUD_HOST}`,
    site: `https://${SHARED_DEV_SITE_HOST}`,
  };
}

/** What the `/review-preview` route accepts on the deployment it runs on. */
export type ReviewPreviewRouteScope = 'all' | 'link';

export const PREVIEW_ROUTE_WRONG_DEPLOYMENT = 'Review previews are stored on shared dev and production only';
export const PREVIEW_ROUTE_LINK_ONLY = 'Production stores the preview link only';

/**
 * Shared dev takes every write: the link, the local preview and the close.
 * Production takes the link, so a real milestone's tile can show it
 * (ADR-0009 decision 2), and the two holder questions (`isBackendHolderOp`,
 * decision 6). Any other deployment is refused.
 */
export function reviewPreviewRouteScope(cloudUrl: string | undefined | null): ReviewPreviewRouteScope | null {
  if (assertReviewConvexUrl(cloudUrl).ok) return 'all';
  let parsed: URL;
  try {
    parsed = new URL(cloudUrl?.trim() ?? '');
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.host !== `${PRODUCTION_DEPLOYMENT}.convex.cloud`) return null;
  return 'link';
}

/** The deployment whose milestone a workflow run reports to. The build itself is always shared dev. */
export type ReviewPreviewStore = 'production' | 'dev';

/**
 * Where the workflow stores what it built. Real milestones live on production,
 * so that is the answer when nothing is given (the ready-for-review label and a
 * start from production). Shared dev names itself in its dispatch.
 */
export function reviewPreviewStore(
  given: string | null | undefined,
): { ok: true; store: ReviewPreviewStore } | { ok: false; reason: string } {
  const value = given?.trim() ?? '';
  if (value === '' || value === 'production') return { ok: true, store: 'production' };
  if (value === 'dev') return { ok: true, store: 'dev' };
  return { ok: false, reason: 'Preview store must be production or dev' };
}

/** The `store` input a deployment sends with its dispatch. Only shared dev names itself. */
export function previewDispatchStore(cloudUrl: string | undefined | null): { store: 'dev' } | Record<string, never> {
  return assertReviewConvexUrl(cloudUrl).ok ? { store: 'dev' } : {};
}

/**
 * The route a workflow write goes to. The link (building, ready, failed) and
 * the two holder questions go to the named deployment. Every other write
 * stays on shared dev, because production refuses it.
 */
export function reviewPreviewStoreUrl(store: ReviewPreviewStore, payload: { op?: unknown; state?: unknown }): string {
  const toProduction =
    store === 'production' && (isPreviewLinkWrite(payload) || isBackendHolderOp(payload) || payload.op === PREVIEW_STARTED_OP);
  const host = toProduction ? PRODUCTION_SITE_HOST : SHARED_DEV_SITE_HOST;
  return `https://${host}${REVIEW_PREVIEW_PATH}`;
}

export type ReviewPreviewStored = { ok?: boolean; reason?: string; previousDeploymentId?: string | null };

/**
 * Sends one signed write to the `/review-preview` route. A 400 with a reason
 * is the route refusing the write (stale iteration, unknown milestone): it
 * comes back as `ok: false` so the caller can delete what it built. Any other
 * failure throws. The message never carries the secret.
 */
export async function postReviewPreview(input: {
  store: ReviewPreviewStore;
  secret: string | undefined;
  payload: Record<string, unknown>;
  fetchImpl?: typeof fetch;
}): Promise<ReviewPreviewStored> {
  const secret = input.secret?.trim();
  if (!secret) throw new Error('REVIEW_PREVIEW_SECRET is not set');
  const fetchImpl = input.fetchImpl ?? fetch;
  const response = await fetchImpl(reviewPreviewStoreUrl(input.store, input.payload), {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input.payload),
  });
  const text = await response.text();
  if (response.ok || response.status === 400) {
    try {
      const body = JSON.parse(text) as ReviewPreviewStored | null;
      if (body && typeof body === 'object') {
        if (response.ok) return body;
        if (body.ok === false) return { ok: false, reason: body.reason ?? 'Review preview store refused the write' };
      }
    } catch {
      // Not JSON: reported below with the status.
    }
  }
  throw new Error(`Review preview store returned ${response.status}: ${text.slice(0, 180)}`);
}

/**
 * A link write is the build of the Vercel preview: building, ready with its
 * URL, or failed. It has no `op`. The local preview, the close and `removed`
 * are not link writes.
 * A build report may also carry the backend push to shared dev (`backend`,
 * `backendBranch`, `backendSha`, `backendLogUrl`). Those fields ride on a
 * build report only: a backend state the workflow does not report, or a log
 * link that is not a run of this repository, makes the whole write refused.
 * The mutation still checks the iteration (`previewIterationDecision`).
 */
export function isPreviewLinkWrite(body: {
  op?: unknown;
  state?: unknown;
  backend?: unknown;
  backendBranch?: unknown;
  backendSha?: unknown;
  backendLogUrl?: unknown;
}): boolean {
  if (body.op != null) return false;
  if (body.state !== 'building' && body.state !== 'ready' && body.state !== 'failed') return false;
  if (body.backend == null) {
    return body.backendBranch == null && body.backendSha == null && body.backendLogUrl == null;
  }
  if (typeof body.backend !== 'string' || !isReportedBackendState(body.backend)) return false;
  if (body.backendBranch != null && typeof body.backendBranch !== 'string') return false;
  if (body.backendSha != null && (typeof body.backendSha !== 'string' || !shortSha(body.backendSha))) return false;
  if (body.backendLogUrl != null && (typeof body.backendLogUrl !== 'string' || !assertBackendLogUrl(body.backendLogUrl).ok)) {
    return false;
  }
  return true;
}

/**
 * The branch's Convex code on shared dev (ADR-0009 decisions 3, 4 and 6).
 * `pushing` and `pushed` are the workflow's push. `failed` is a push that did
 * not land; the preview still builds and the tile links the log. `replaced`
 * means another branch's backend, or main's, now runs on shared dev.
 */
export const PREVIEW_BACKEND_STATES = ['pushing', 'pushed', 'failed', 'replaced'] as const;
export type PreviewBackendState = (typeof PREVIEW_BACKEND_STATES)[number];

export function isPreviewBackendState(value: string): value is PreviewBackendState {
  return (PREVIEW_BACKEND_STATES as readonly string[]).includes(value);
}

/** What the workflow reports about its own push. `replaced` is decided by the store, never sent. */
export function isReportedBackendState(value: string): value is Exclude<PreviewBackendState, 'replaced'> {
  return value === 'pushing' || value === 'pushed' || value === 'failed';
}

export const DEPLOY_KEY_MISSING = 'Deploy key is missing';
export const DEPLOY_KEY_PRODUCTION = 'Deploy key is for production; the backend push uses shared dev only';
export const DEPLOY_KEY_NOT_SHARED_DEV = 'Deploy key is not a dev key for graceful-mastiff-960';

/**
 * The backend push runs only with a dev deploy key for shared dev: the text
 * before the `|` must be exactly `dev:graceful-mastiff-960`. A `prod:` key,
 * unique-turtle-383 and every other deployment or key kind are refused.
 * The answer and its reason are fixed strings. The key is never returned,
 * thrown or logged.
 */
export function assertSharedDevDeployKey(
  key: string | null | undefined,
): { ok: true; deployment: typeof SHARED_DEV_DEPLOYMENT } | { ok: false; reason: string } {
  const raw = typeof key === 'string' ? key.trim() : '';
  if (!raw) return { ok: false, reason: DEPLOY_KEY_MISSING };
  const bar = raw.indexOf('|');
  const target = bar < 0 ? raw : raw.slice(0, bar);
  const token = bar < 0 ? '' : raw.slice(bar + 1);
  if (target.startsWith('prod:') || target.includes(PRODUCTION_DEPLOYMENT)) {
    return { ok: false, reason: DEPLOY_KEY_PRODUCTION };
  }
  if (target !== `dev:${SHARED_DEV_DEPLOYMENT}` || !token || /[\s|]/.test(token)) {
    return { ok: false, reason: DEPLOY_KEY_NOT_SHARED_DEV };
  }
  return { ok: true, deployment: SHARED_DEV_DEPLOYMENT };
}

const BACKEND_LOG_URL = /^https:\/\/github\.com\/warehauscollective\/warehaus\/actions\/runs\/([1-9][0-9]{0,19})$/;

/** The log link on the tile: one Actions run of this repository, and nothing else. */
export function assertBackendLogUrl(
  url: string | null | undefined,
): { ok: true; href: string; runId: string } | { ok: false; reason: string } {
  if (typeof url !== 'string' || !url) return { ok: false, reason: 'Backend log link is missing' };
  const match = BACKEND_LOG_URL.exec(url);
  if (!match) return { ok: false, reason: 'Backend log link is not a warehauscollective/warehaus Actions run' };
  return { ok: true, href: url, runId: match[1]! };
}

export type PreviewBackendRecord = {
  state?: PreviewBackendState | null;
  branch?: string | null;
  sha?: string | null;
  logUrl?: string | null;
};

/** Writes onto the milestone backend fields. */
export type PreviewBackendPatch = {
  previewBackend: PreviewBackendState;
  previewBackendBranch?: string;
  previewBackendCommit?: string;
  previewBackendLogUrl?: string;
};

function sameBackend(current: PreviewBackendRecord, next: PreviewBackendRecord): boolean {
  return (
    (current.state ?? null) === (next.state ?? null) &&
    (current.branch || null) === (next.branch || null) &&
    (current.sha || null) === (next.sha || null) &&
    (current.logUrl || null) === (next.logUrl || null)
  );
}

/**
 * Decides the milestone patch for one backend report, and skips a no-op write.
 * A push names its branch. `failed` needs the log link; a link that is not an
 * Actions run of this repository refuses the report. `replaced` only marks a
 * milestone whose backend was on shared dev (pushing or pushed); it keeps the
 * branch and commit and drops the log link. `clearCommit` and `clearLogUrl`
 * tell the caller which stored fields to drop.
 */
export function previewBackendSetPatch(input: {
  current: PreviewBackendRecord;
  next: PreviewBackendRecord;
}):
  | { ok: true; patch: null }
  | { ok: true; patch: PreviewBackendPatch; clearCommit: boolean; clearLogUrl: boolean }
  | { ok: false; reason: string } {
  const state = input.next.state;
  if (!state || !isPreviewBackendState(state)) {
    return { ok: false, reason: 'Backend state must be pushing, pushed, failed, or replaced' };
  }
  let normalized: PreviewBackendRecord;
  if (state === 'replaced') {
    if (input.current.state !== 'pushing' && input.current.state !== 'pushed') return { ok: true, patch: null };
    normalized = { state, branch: input.current.branch || null, sha: input.current.sha || null, logUrl: null };
  } else {
    const branch = input.next.branch?.trim() || input.current.branch?.trim() || null;
    if (!branch) return { ok: false, reason: 'Backend branch is missing' };
    let sha: string | null = null;
    if (input.next.sha?.trim()) {
      if (!shortSha(input.next.sha)) return { ok: false, reason: 'Backend sha is not a commit' };
      sha = input.next.sha.trim().toLowerCase();
    } else if (branch === (input.current.branch?.trim() || null)) {
      sha = input.current.sha || null;
    }
    let logUrl: string | null = null;
    if (input.next.logUrl != null && input.next.logUrl !== '') {
      const log = assertBackendLogUrl(input.next.logUrl);
      if (!log.ok) return log;
      logUrl = log.href;
    } else if (state === 'failed') {
      return { ok: false, reason: 'Backend log link is missing' };
    }
    normalized = { state, branch, sha, logUrl };
  }
  if (sameBackend(input.current, normalized)) return { ok: true, patch: null };
  return {
    ok: true,
    patch: {
      previewBackend: state,
      ...(normalized.branch ? { previewBackendBranch: normalized.branch } : {}),
      ...(normalized.sha ? { previewBackendCommit: normalized.sha } : {}),
      ...(normalized.logUrl ? { previewBackendLogUrl: normalized.logUrl } : {}),
    },
    clearCommit: !normalized.sha && Boolean(input.current.sha),
    clearLogUrl: !normalized.logUrl && Boolean(input.current.logUrl),
  };
}

/**
 * The backend fields the preview script adds to one build report, from the
 * backend job's result and the run that pushed (GITHUB_SERVER_URL,
 * GITHUB_REPOSITORY, GITHUB_RUN_ID). A failed push says `failed`, with the
 * log link, in every phase. A landed push says `pushing` while the build is
 * `building`, then `pushed` with the log link. A skipped push, or any
 * result that is not `pushed` or `failed`, adds nothing, so the tile shows
 * nothing new. A failed push whose log link cannot be built also adds
 * nothing: the store refuses `failed` without the link, and that refusal
 * would cost the preview link.
 */
export function backendReportFields(input: {
  phase: 'building' | 'ready' | 'failed';
  result: string | null | undefined;
  branch: string;
  sha: string;
  serverUrl: string | null | undefined;
  repository: string | null | undefined;
  runId: string | null | undefined;
}): { backend?: 'pushing' | 'pushed' | 'failed'; backendBranch?: string; backendSha?: string; backendLogUrl?: string } {
  const result = input.result?.trim();
  if (result !== 'pushed' && result !== 'failed') return {};
  const server = input.serverUrl?.trim().replace(/\/+$/, '') ?? '';
  const log = assertBackendLogUrl(`${server}/${input.repository?.trim() ?? ''}/actions/runs/${input.runId?.trim() ?? ''}`);
  if (result === 'failed' && !log.ok) return {};
  const branch = input.branch.trim();
  if (!branch) return {};
  const pushed = {
    backendBranch: branch,
    ...(shortSha(input.sha) ? { backendSha: input.sha.trim().toLowerCase() } : {}),
  };
  // A failed push says failed in every phase, so the card never sits on
  // Pushing… through the Vercel build, and the store never counts the branch
  // as holding shared dev.
  if (result === 'failed') return { backend: 'failed', ...pushed, ...(log.ok ? { backendLogUrl: log.href } : {}) };
  if (input.phase === 'building') return { backend: 'pushing', ...pushed };
  return { backend: result, ...pushed, ...(log.ok ? { backendLogUrl: log.href } : {}) };
}

/** The preview build's started report (ADR-0014). */
export const PREVIEW_STARTED_OP = 'started';

function wholeNumber(value: string | null | undefined): number | null {
  const text = value?.trim() ?? '';
  return /^[1-9][0-9]{0,15}$/.test(text) ? Number(text) : null;
}

/**
 * The workflow run fields every preview build report carries (ADR-0014): the
 * attempt the Portal dispatched and the GitHub run id. A run from the
 * ready-for-review label has no attempt, so it sends the run id alone. A value
 * that is not a whole number is left out.
 */
export function previewRunFields(input: {
  attempt: string | null | undefined;
  runId: string | null | undefined;
}): { attempt?: number; githubRunId?: number } {
  const attempt = wholeNumber(input.attempt);
  const githubRunId = wholeNumber(input.runId);
  return { ...(attempt != null ? { attempt } : {}), ...(githubRunId != null ? { githubRunId } : {}) };
}

/**
 * The started report the preview job sends before anything else, so the
 * Portal holds the GitHub run id and asks GitHub before it fails the build.
 * Null when the Portal did not start this run (no attempt), or the milestone
 * or the GitHub run id is missing: there is nothing to report.
 */
export function previewStartedPayload(input: {
  milestoneId: string | null | undefined;
  attempt: string | null | undefined;
  serverUrl: string | null | undefined;
  repository: string | null | undefined;
  runId: string | null | undefined;
}): { op: typeof PREVIEW_STARTED_OP; milestoneId: string; attempt: number; githubRunId: number; workflowUrl?: string } | null {
  const milestoneId = input.milestoneId?.trim();
  const { attempt, githubRunId } = previewRunFields(input);
  if (!milestoneId || attempt == null || githubRunId == null) return null;
  const server = input.serverUrl?.trim().replace(/\/+$/, '') ?? '';
  const log = assertBackendLogUrl(`${server}/${input.repository?.trim() ?? ''}/actions/runs/${githubRunId}`);
  return { op: PREVIEW_STARTED_OP, milestoneId, attempt, githubRunId, ...(log.ok ? { workflowUrl: log.href } : {}) };
}

/** How many `pushed` holders one report reads. Shared dev runs one backend, so one is expected. */
export const PREVIEW_BACKEND_HOLDER_LIMIT = 5;

/**
 * Drops every backend field a milestone still carries, for a request for
 * changes or a new iteration. Null when there is nothing to drop.
 */
export function clearedBackendFields(milestone: {
  previewBackend?: unknown;
  previewBackendBranch?: unknown;
  previewBackendCommit?: unknown;
  previewBackendLogUrl?: unknown;
  previewBackendAt?: unknown;
  previewBackendBy?: unknown;
}): Partial<Record<
  'previewBackend' | 'previewBackendBranch' | 'previewBackendCommit' | 'previewBackendLogUrl' | 'previewBackendAt' | 'previewBackendBy',
  undefined
>> | null {
  const patch = {
    ...(milestone.previewBackend != null ? { previewBackend: undefined } : {}),
    ...(milestone.previewBackendBranch != null ? { previewBackendBranch: undefined } : {}),
    ...(milestone.previewBackendCommit != null ? { previewBackendCommit: undefined } : {}),
    ...(milestone.previewBackendLogUrl != null ? { previewBackendLogUrl: undefined } : {}),
    ...(milestone.previewBackendAt != null ? { previewBackendAt: undefined } : {}),
    ...(milestone.previewBackendBy != null ? { previewBackendBy: undefined } : {}),
  };
  return Object.keys(patch).length > 0 ? patch : null;
}

/** A milestone whose branch shared dev runs, or is about to: its push landed or is still running. */
export function holdsSharedDev(state: unknown): state is 'pushing' | 'pushed' {
  return state === 'pushing' || state === 'pushed';
}

/**
 * The two questions the workflow asks when a pull request closes (ADR-0009
 * decision 6). `backend-holder` asks whether shared dev runs that pull
 * request's branch. `backend-restored` says main's backend was pushed back,
 * so the holder is cleared. Production accepts both: real milestones live
 * there, and neither can change anything but the backend fields of a
 * milestone on that branch.
 */
export const BACKEND_HOLDER_OP = 'backend-holder';
export const BACKEND_RESTORED_OP = 'backend-restored';
export const BACKEND_HOLDER_OP_INVALID = 'Backend holder request is not valid';

/** A branch name as GitHub reports it: no spaces or control characters, 255 at most. */
export function isBackendBranchName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 255 && !/[\s\u0000-\u001f\u007f]/.test(value);
}

/** Exactly `{ op, branch }`. Anything else riding along refuses the request. */
export function isBackendHolderOp(body: unknown): body is { op: typeof BACKEND_HOLDER_OP | typeof BACKEND_RESTORED_OP; branch: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const record = body as Record<string, unknown>;
  if (record.op !== BACKEND_HOLDER_OP && record.op !== BACKEND_RESTORED_OP) return false;
  if (!isBackendBranchName(record.branch)) return false;
  return Object.keys(record).every((key) => key === 'op' || key === 'branch');
}

/**
 * The branch shared dev runs, from the milestones that are `pushing` or
 * `pushed`: the one whose backend state changed last. A push still running
 * counts, so a branch that is taking shared dev over is not pushed back to
 * main by an older pull request closing. Null when no branch holds it.
 */
export function sharedDevHolderBranch(
  rows: ReadonlyArray<{ previewBackend?: unknown; previewBackendBranch?: string | null; previewBackendAt?: number | null }>,
): string | null {
  let latest: { branch: string; at: number } | null = null;
  for (const row of rows) {
    if (!holdsSharedDev(row.previewBackend)) continue;
    const branch = row.previewBackendBranch?.trim();
    if (!branch) continue;
    const at = row.previewBackendAt ?? 0;
    if (!latest || at > latest.at) latest = { branch, at };
  }
  return latest?.branch ?? null;
}

/**
 * What main's backend going back on shared dev does to a milestone that held
 * it. A Shipped milestone drops every backend field. Any other (its pull
 * request closed without shipping) reads `replaced` by main. Null when the
 * milestone did not hold shared dev.
 */
export function backendAfterMainRestored(
  milestone: Parameters<typeof clearedBackendFields>[0] & { status?: unknown; previewBackendBranch?: string | null; previewBackendCommit?: string | null },
  now: number,
): Record<string, undefined | string | number> | null {
  if (!holdsSharedDev(milestone.previewBackend)) return null;
  if (milestone.status === 'Shipped') return clearedBackendFields(milestone);
  return {
    previewBackend: 'replaced',
    ...(milestone.previewBackendLogUrl != null ? { previewBackendLogUrl: undefined } : {}),
    previewBackendBy: 'main',
    previewBackendAt: now,
  };
}

/** What one store answers to a holder question, as the workflow reads it. */
export type BackendHolderAnswer = { ok?: boolean; holder?: boolean; cleared?: number; reason?: string };

/**
 * Asks every store whether shared dev runs this branch. Real milestones live
 * on production and test ones on shared dev, so both are asked. A store that
 * cannot answer (an older backend without this route, or a refusal) counts as
 * no, and is named in `unanswered`. Held only when a store says yes.
 */
export async function askSharedDevHolder(input: {
  branch: string;
  secret: string | undefined;
  fetchImpl?: typeof fetch;
}): Promise<{ held: boolean; unanswered: ReviewPreviewStore[] }> {
  let held = false;
  const unanswered: ReviewPreviewStore[] = [];
  for (const store of ['production', 'dev'] as const) {
    try {
      const answer = (await postReviewPreview({
        store,
        secret: input.secret,
        payload: { op: BACKEND_HOLDER_OP, branch: input.branch },
        fetchImpl: input.fetchImpl,
      })) as BackendHolderAnswer;
      if (answer.ok === true && typeof answer.holder === 'boolean') held = held || answer.holder;
      else unanswered.push(store);
    } catch {
      unanswered.push(store);
    }
  }
  return { held, unanswered };
}

/**
 * A preview is stored for the milestone's current iteration. A build that
 * names another iteration is stale and is refused. No iteration means current.
 */
export function previewIterationDecision(input: {
  given: number | null | undefined;
  current: number;
}): { ok: true } | { ok: false; reason: string } {
  if (input.given == null || input.given === input.current) return { ok: true };
  return { ok: false, reason: `Preview is for iteration ${input.given}; the milestone is on iteration ${input.current}` };
}

export function assertPreviewAppUrl(
  url: string | null | undefined,
): { ok: true; href: string; host: string } | { ok: false; reason: string } {
  const raw = url?.trim() ?? '';
  if (!raw) return { ok: false, reason: 'Preview URL is missing' };
  if (raw.includes(PRODUCTION_DEPLOYMENT)) {
    return { ok: false, reason: 'Preview URL points at unique-turtle-383' };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, reason: 'Preview URL is not a URL' };
  }
  if (parsed.protocol !== 'https:') return { ok: false, reason: 'Preview URL is not https' };
  if (parsed.host === PRODUCTION_APP_HOST || parsed.host.endsWith('.convex.cloud') || parsed.host.endsWith('.convex.site')) {
    return { ok: false, reason: 'Preview URL is a production host' };
  }
  if (!parsed.host.endsWith('.vercel.app')) {
    return { ok: false, reason: 'Preview URL is not a Vercel preview host' };
  }
  parsed.hash = '';
  parsed.search = '';
  return { ok: true, href: parsed.toString().replace(/\/$/, ''), host: parsed.host };
}

/**
 * Inspects the env object that will be sent on the deployment.
 * Every Notion token and write flag must be present and safe.
 * An empty object fails: missing keys are not a blank override.
 */
export function assertPreviewNotionFlags(
  env: Record<string, string | undefined>,
): { ok: true } | { ok: false; reason: string } {
  for (const name of NOTION_SECRET_KEYS) {
    if (!(name in env)) return { ok: false, reason: `${name} must be set on a review preview` };
    if (env[name]?.trim()) return { ok: false, reason: `${name} must be blank on a review preview` };
  }
  for (const name of NOTION_WRITE_FLAGS) {
    if (!(name in env)) return { ok: false, reason: `${name} must be set on a review preview` };
    if (env[name] === 'true') return { ok: false, reason: `${name} must not be enabled on a review preview` };
    if (env[name] !== 'false') return { ok: false, reason: `${name} must be false on a review preview` };
  }
  return { ok: true };
}

export function blankPreviewNotionEnv(): Record<(typeof NOTION_SECRET_KEYS)[number] | (typeof NOTION_WRITE_FLAGS)[number], string> {
  return {
    NOTION_WAREHAUS_TOKEN: '',
    NOTION_WEBHOOK_SECRET: '',
    NOTION_WRITEBACK_ENABLED: 'false',
    INVITE_EMAIL_ENABLED: 'false',
  };
}

export function ignoreBuildExitCode(env: { REVIEW_PREVIEW?: string }): 0 | 1 {
  return env.REVIEW_PREVIEW === '1' ? 1 : 0;
}

export function previewProtectionCoversPreviews(project: {
  ssoProtection?: { deploymentType?: string } | null;
}): boolean {
  const type = project.ssoProtection?.deploymentType;
  return (
    type === 'all' ||
    type === 'preview' ||
    type === 'prod_deployment_urls_and_all_previews' ||
    type === 'all_except_custom_domains'
  );
}

export function reviewReadyChatMessage(input: { prNumber: number; iteration: number; url: string }): string {
  return `PR #${input.prNumber} · Iteration ${input.iteration} is ready. Open preview: ${input.url} (test data, sign in). Reply approve, or request changes with your notes.`;
}

export function builtFromLine(sha: string, iteration: number): string | null {
  const short = shortSha(sha);
  if (!short || !Number.isInteger(iteration) || iteration < 1) return null;
  return `Built from ${short} · Iteration ${iteration}`;
}

export const PROTECTED_PREVIEW_LINE = 'Protected Vercel preview · test data · sign in';

export function reviewPreviewForAudience(
  audience: 'staff' | 'client',
  record: ReviewPreviewRecord | null | undefined,
): ReviewPreviewRecord | null {
  if (audience !== 'staff' || !record?.state || !isReviewPreviewState(record.state)) return null;
  const href = record.url ? assertPreviewAppUrl(record.url) : null;
  return {
    state: record.state,
    url: href && href.ok ? href.href : null,
    sha: shortSha(record.sha) ? record.sha!.trim().toLowerCase() : null,
    deploymentId: null,
    prNumber: record.prNumber ?? null,
    iteration: record.iteration ?? null,
    branch: record.branch?.trim() || null,
    builtAt: record.builtAt ?? null,
  };
}

export function previewDeleteAfterFailure(input: { attempts: number; now: number; terminal?: boolean }): {
  state: PreviewDeleteState;
  attempts: number;
  failedAt: number;
  delayMs: number | null;
} {
  const attempts = input.attempts;
  const failedAt = input.now;
  if (input.terminal || attempts >= PREVIEW_DELETE_ATTEMPT_LIMIT) {
    return { state: 'failed', attempts, failedAt, delayMs: null };
  }
  const delayMs = DELETE_BACKOFF_MS[Math.max(0, attempts - 1)] ?? DELETE_BACKOFF_MS[DELETE_BACKOFF_MS.length - 1];
  return { state: 'removing', attempts, failedAt, delayMs };
}

function sameRecord(current: ReviewPreviewRecord, next: ReviewPreviewRecord): boolean {
  return (
    (current.state ?? null) === (next.state ?? null) &&
    (current.url ?? null) === (next.url ?? null) &&
    (current.sha ?? null) === (next.sha ?? null) &&
    (current.deploymentId ?? null) === (next.deploymentId ?? null) &&
    (current.prNumber ?? null) === (next.prNumber ?? null) &&
    (current.iteration ?? null) === (next.iteration ?? null) &&
    (current.branch ?? null) === (next.branch ?? null) &&
    (current.builtAt ?? null) === (next.builtAt ?? null)
  );
}

export function reviewPreviewSetPatch(input: {
  current: ReviewPreviewRecord;
  next: ReviewPreviewRecord;
}):
  | { ok: true; patch: null }
  | {
      ok: true;
      patch: ReviewPreviewPatch;
      clearUrl: boolean;
      clearDeploymentId: boolean;
      previousDeploymentId: string | null;
      chat: string | null;
    }
  | { ok: false; reason: string } {
  if (!input.next.state || !isReviewPreviewState(input.next.state)) {
    return { ok: false, reason: 'Preview state must be building, ready, failed, or removed' };
  }
  if (input.next.state === 'ready') {
    const href = assertPreviewAppUrl(input.next.url);
    if (!href.ok) return href;
    if (!shortSha(input.next.sha)) return { ok: false, reason: 'Preview sha is missing' };
    if (!input.next.prNumber || input.next.prNumber < 1) return { ok: false, reason: 'Pull request number is missing' };
    const iteration = input.next.iteration ?? input.current.iteration ?? 1;
    const normalized: ReviewPreviewRecord = {
      state: 'ready',
      url: href.href,
      sha: input.next.sha!.trim().toLowerCase(),
      deploymentId: input.next.deploymentId?.trim() || null,
      prNumber: input.next.prNumber,
      iteration,
      branch: input.next.branch?.trim() || null,
      builtAt: input.next.builtAt ?? null,
    };
    if (sameRecord(input.current, normalized)) return { ok: true, patch: null };
    return {
      ok: true,
      patch: toPatch(normalized),
      clearUrl: false,
      clearDeploymentId: false,
      previousDeploymentId:
        input.current.deploymentId && input.current.deploymentId !== normalized.deploymentId
          ? input.current.deploymentId
          : null,
      chat: reviewReadyChatMessage({ prNumber: normalized.prNumber!, iteration, url: href.href }),
    };
  }
  const normalized: ReviewPreviewRecord = {
    state: input.next.state,
    url: null,
    sha: input.next.sha ? input.next.sha.trim().toLowerCase() : input.current.sha ?? null,
    deploymentId: input.next.state === 'building' ? null : input.current.deploymentId ?? null,
    prNumber: input.next.prNumber ?? input.current.prNumber ?? null,
    iteration: input.next.iteration ?? input.current.iteration ?? 1,
    branch: input.next.branch?.trim() || input.current.branch || null,
    builtAt: input.current.builtAt ?? null,
  };
  if (input.next.state === 'failed' || input.next.state === 'building') {
    normalized.url = null;
  }
  if (sameRecord({ ...input.current, url: input.current.url ?? null }, normalized)) {
    return { ok: true, patch: null };
  }
  return {
    ok: true,
    patch: toPatch(normalized),
    clearUrl: true,
    clearDeploymentId: input.next.state === 'building',
    previousDeploymentId: null,
    chat: null,
  };
}

function toPatch(record: ReviewPreviewRecord): ReviewPreviewPatch {
  const patch: ReviewPreviewPatch = {};
  if (record.state === 'building' || record.state === 'failed') patch.previewBuild = record.state;
  if (record.state === 'removed') patch.previewDelete = 'removed';
  if (record.url) patch.previewUrl = record.url;
  if (record.sha) patch.previewCommit = record.sha;
  if (record.deploymentId) patch.previewDeploymentId = record.deploymentId;
  if (record.prNumber) patch.previewPrNumber = record.prNumber;
  if (record.branch) patch.previewBranch = record.branch;
  if (record.builtAt) patch.previewBuiltAt = record.builtAt;
  return patch;
}

/** Fields cleared when a preview URL must leave the milestone. Undefined drops the field. */
export function clearedPreviewFields(): {
  previewUrl: undefined;
  previewDeploymentId: undefined;
} {
  return { previewUrl: undefined, previewDeploymentId: undefined };
}

/**
 * What leaves a milestone when it lands on Shipped (ADR-0009 decision 6). The
 * preview lives until then: approving keeps the link.
 *
 * The link, the build state and the staff attach stamp are dropped. The pull
 * request, branch and commit stay as the record of what was reviewed.
 *
 * On shared dev the Vercel build is deleted from here: the deployment id stays
 * and `previewDelete` reads `removing` until the delete reports. Anywhere else
 * no Vercel call is made (VERCEL_TOKEN is not set on production), so the id is
 * dropped and the workflow's `cleanup` job deletes the build when the pull
 * request closes.
 *
 * The backend fields are dropped too, unless shared dev still runs this
 * branch (`pushing` or `pushed`). Those stay so the workflow can ask whether
 * to put main's backend back; its report then drops them
 * (`backendAfterMainRestored`).
 */
export function previewCleanupAtShipped(
  milestone: {
    previewUrl?: unknown;
    previewDeploymentId?: string | null;
    previewAttachedBy?: unknown;
    previewAttachedAt?: unknown;
    previewBuild?: unknown;
    previewBuildAttempt?: unknown;
    previewBuildAt?: unknown;
    previewDispatchIteration?: unknown;
    previewDelete?: unknown;
    previewDeleteAttempt?: unknown;
    previewDeleteAt?: unknown;
  } & Parameters<typeof clearedBackendFields>[0],
  input: { sharedDev: boolean },
): { patch: Record<string, undefined | 'removing'> | null; deploymentId: string | null } {
  const deploymentId = input.sharedDev ? milestone.previewDeploymentId?.trim() || null : null;
  const drop = (
    [
      'previewUrl',
      'previewAttachedBy',
      'previewAttachedAt',
      'previewBuild',
      'previewBuildAttempt',
      'previewBuildAt',
      'previewDispatchIteration',
    ] as const
  ).filter((key) => milestone[key] != null);
  const patch: Record<string, undefined | 'removing'> = {};
  for (const key of drop) patch[key] = undefined;
  if (deploymentId) {
    if (milestone.previewDelete !== 'removing') patch.previewDelete = 'removing';
    if (milestone.previewDeleteAttempt != null) patch.previewDeleteAttempt = undefined;
    if (milestone.previewDeleteAt != null) patch.previewDeleteAt = undefined;
  } else if (milestone.previewDeploymentId != null) {
    patch.previewDeploymentId = undefined;
  }
  if (!holdsSharedDev(milestone.previewBackend)) Object.assign(patch, clearedBackendFields(milestone) ?? {});
  return { patch: Object.keys(patch).length > 0 ? patch : null, deploymentId };
}

export function removalAfterDelete(input: {
  outcome: 'deleted' | 'already-gone' | 'failed' | 'unconfigured';
  record: ReviewPreviewRecord;
  /** Recorded only when the deployment is actually gone. */
  removedAt: number;
}): { patch: null } | {
  patch: {
    previewDelete: 'removed';
    previewUrl: undefined;
    previewDeploymentId: undefined;
    previewBuild: undefined;
    previewDeleteAttempt: undefined;
    previewDeleteAt: number;
  };
} {
  if (input.outcome !== 'deleted' && input.outcome !== 'already-gone') return { patch: null };
  if (!Number.isFinite(input.removedAt)) return { patch: null };
  if (input.record.state === 'removed' && !input.record.url && !input.record.deploymentId) return { patch: null };
  return {
    patch: {
      previewDelete: 'removed',
      previewUrl: undefined,
      previewDeploymentId: undefined,
      previewBuild: undefined,
      previewDeleteAttempt: undefined,
      previewDeleteAt: input.removedAt,
    },
  };
}

export function retryPreviewPatch(
  record: ReviewPreviewRecord,
): { patch: null } | { patch: ReviewPreviewPatch & { previewUrl: undefined; previewDeploymentId: undefined } } {
  if (record.state !== 'failed') return { patch: null };
  return {
    patch: {
      previewBuild: 'building',
      previewUrl: undefined,
      previewDeploymentId: undefined,
      ...(record.prNumber ? { previewPrNumber: record.prNumber } : {}),
      ...(record.branch ? { previewBranch: record.branch } : {}),
    },
  };
}

export function deleteVercelResult(status: number): 'deleted' | 'already-gone' | 'failed' {
  if (status === 200 || status === 204) return 'deleted';
  if (status === 404 || status === 410) return 'already-gone';
  return 'failed';
}

export function previewDeletedActivity(input: {
  orgId: string;
  projectId: string;
  milestoneId: string;
  name: string;
  sha: string | null;
  outcome: 'deleted' | 'already-gone' | 'failed' | 'unconfigured';
  timestamp: number;
}): {
  orgId: string;
  projectId: string;
  milestoneId: string;
  name: string;
  summary: string;
  type: string;
  tone: 'warn' | 'accent';
  timestamp: number;
} {
  const sha = shortSha(input.sha) ?? 'unknown';
  const summary =
    input.outcome === 'deleted'
      ? `Preview ${sha} deleted`
      : input.outcome === 'already-gone'
        ? `Preview ${sha} already deleted`
        : input.outcome === 'unconfigured'
          ? `Preview ${sha} delete skipped; VERCEL_TOKEN is not set`
          : `Preview ${sha} delete failed`;
  return {
    orgId: input.orgId,
    projectId: input.projectId,
    milestoneId: input.milestoneId,
    name: input.name,
    summary,
    type: PREVIEW_DELETED_ACTIVITY,
    tone: input.outcome === 'deleted' || input.outcome === 'already-gone' ? 'accent' : 'warn',
    timestamp: input.timestamp,
  };
}

export function authorizeReviewPreview(input: {
  configuredSecret: string | undefined;
  authorizationHeader: string | null;
}): 'ok' | 'unconfigured' | 'unauthorized' {
  const secret = input.configuredSecret?.trim() ?? '';
  if (!secret) return 'unconfigured';
  const match = /^Bearer\s+(\S+)\s*$/.exec(input.authorizationHeader ?? '');
  if (!match?.[1] || !timingSafeEqualUtf8(match[1], secret)) return 'unauthorized';
  return 'ok';
}

export function reviewDeploymentBody(input: {
  projectId: string;
  org: string;
  repo: string;
  ref: string;
  sha: string;
  prNumber: number;
  milestoneId: string;
  convexUrl: string;
  convexSite: string;
}): { ok: true; body: Record<string, unknown> } | { ok: false; reason: string } {
  const convex = assertReviewConvexUrl(input.convexUrl);
  if (!convex.ok) return convex;
  if (input.projectId !== VERCEL_PROJECT_ID) return { ok: false, reason: 'Vercel project is not warehaus-portal' };
  const env = {
    REVIEW_PREVIEW: '1',
    NEXT_PUBLIC_CONVEX_URL: convex.cloud,
    NEXT_PUBLIC_CONVEX_SITE_URL: input.convexSite,
    ...blankPreviewNotionEnv(),
  };
  const notion = assertPreviewNotionFlags(env);
  if (!notion.ok) return notion;
  return {
    ok: true,
    body: {
      name: VERCEL_PROJECT_NAME,
      project: input.projectId,
      gitSource: { type: 'github', org: input.org, repo: input.repo, ref: input.ref, sha: input.sha },
      projectSettings: { framework: 'nextjs', rootDirectory: 'apps/portal' },
      meta: {
        reviewPreview: '1',
        prNumber: String(input.prNumber),
        milestoneId: input.milestoneId,
        githubCommitSha: input.sha,
      },
      env,
      build: { env },
    },
  };
}

export async function deleteVercelDeployment(input: {
  token: string | undefined;
  teamId: string;
  deploymentId: string;
  fetchImpl?: typeof fetch;
}): Promise<{ status: 'deleted' | 'already-gone' | 'failed' | 'unconfigured'; httpStatus: number }> {
  const fetchImpl = input.fetchImpl ?? fetch;
  if (!input.token?.trim()) return { status: 'unconfigured', httpStatus: 0 };
  if (!input.deploymentId.trim()) return { status: 'already-gone', httpStatus: 0 };
  const url = `https://api.vercel.com/v13/deployments/${encodeURIComponent(input.deploymentId)}?teamId=${encodeURIComponent(input.teamId)}`;
  const response = await fetchImpl(url, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${input.token}` },
  });
  return { status: deleteVercelResult(response.status), httpStatus: response.status };
}

export function redactSecrets(text: string, secrets: readonly string[]): string {
  let next = text;
  for (const secret of secrets) {
    if (secret) next = next.split(secret).join('[redacted]');
  }
  return next;
}
