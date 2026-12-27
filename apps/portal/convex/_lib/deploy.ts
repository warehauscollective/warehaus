/**
 * Deploy to main (ADR-0009, decisions 14 to 22). Pure rules, no Convex here.
 *
 * A project with a deploy target can release `main` to production from the
 * Portal. The Portal never deploys itself: it starts a GitHub workflow and the
 * workflow reports back. Only Peter starts a deploy run.
 */

import {
  APPROVE_FIX,
  deployClaudeCopy,
  fixStillOpen,
  isResolutionFixture,
  OPEN_DEPLOY_FIX,
  OPEN_FIX_MILESTONE,
  RESOLUTION_FIXTURE_STATES,
  resolutionFixture,
  TROUBLESHOOT_COUNTER,
  troubleshootCopy,
  troubleshootRowRetry,
  troubleshootState,
  type DeployClaudeCopy,
  type DeployClaudeTone,
  type DeployResolutionView,
  type TroubleshootState,
} from './deployClaude';

export type DeployTarget = {
  /** `owner/name`, matched against the project's `agentRepo`. */
  repo: string;
  /** The workflow file that deploys, dispatched on `main`. */
  workflow: string;
  /**
   * The `main` commit production ran before the Portal recorded any deploy.
   * Used until the first deploy run succeeds.
   */
  baselineCommit: string;
};

/** Warehaus Portal only, until other projects have a deploy setting. */
export const DEPLOY_TARGETS: readonly DeployTarget[] = [
  {
    repo: 'warehauscollective/warehaus',
    workflow: 'portal-deploy.yml',
    baselineCommit: '37c0fcf40b1d99dd47fbfcd36f6a188577652406',
  },
];

/**
 * Token that can start the deploy workflow and read commits on the repo.
 * It cannot write to the repository. Set on production Convex by Peter.
 */
export const DEPLOY_GITHUB_TOKEN_ENV = 'DEPLOY_GITHUB_TOKEN';
/** Shared secret the workflow sends with each report. Set on production Convex and in GitHub. */
export const DEPLOY_REPORT_SECRET_ENV = 'DEPLOY_REPORT_SECRET';
export const DEPLOY_RUN_PATH = '/deploy-run';

/** A run with no report for this long is marked failed. */
export const DEPLOY_RUN_TIMEOUT_MS = 45 * 60 * 1000;
/** The compare is not asked for again inside this window. */
export const DEPLOY_CHECK_MIN_MS = 60 * 1000;
/** A merge this recent may not be in a compare that is already on its way back. */
export const DEPLOY_SETTLE_MS = 30 * 1000;
/** Commits kept from one compare. The total is stored beside them. */
export const DEPLOY_COMMIT_LIMIT = 40;

export const DEPLOY_ONLY_PETER = 'Only Peter can deploy to main';
export const DEPLOY_NOT_SET_UP = 'Deploy to main is not set up yet';
export const DEPLOY_NO_TARGET = 'This project has no deploy set up';
export const DEPLOY_RUNNING = 'A deploy is already running';
export const DEPLOY_STALE = 'main changed since this list was made. Check it again.';
export const DEPLOY_NOTHING = 'Nothing to deploy';
export const DEPLOY_NO_REPORT = 'The workflow did not report back';
export const DEPLOY_DID_NOT_START = 'The deploy workflow did not start';
export const DEPLOY_NO_TARGETS = 'Pick at least one target';
export const DEPLOY_NO_MAC_CHANGES = 'No Mac app changes';
export const DEPLOY_MAC_ALREADY_RELEASED = 'The Mac app was already released from this commit. Check main again.';
export const DEPLOY_UNKNOWN_TARGET = 'Unknown deploy target';

export function deployTargetFor(agentRepo: string | null | undefined): DeployTarget | null {
  const repo = agentRepo?.trim().toLowerCase() ?? '';
  if (!repo) return null;
  return DEPLOY_TARGETS.find((target) => target.repo === repo) ?? null;
}

/** The `main` commit the production web runs: the last recorded deploy, else the baseline. */
export function deployedCommitOf(project: { deployedCommit?: string }, target: DeployTarget): string {
  return project.deployedCommit ?? target.baselineCommit;
}

const SHA = /^[0-9a-f]{40}$/;

export function cleanCommitSha(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const sha = value.trim().toLowerCase();
  return SHA.test(sha) ? sha : null;
}

/**
 * Whether two commit ids name the same commit: full or short, any case. A
 * short id of at least 7 characters matches the full id it starts.
 */
export function sameCommit(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = a?.trim().toLowerCase() ?? '';
  const right = b?.trim().toLowerCase() ?? '';
  if (Math.min(left.length, right.length) < 7) return false;
  return left.length <= right.length ? right.startsWith(left) : left.startsWith(right);
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

export type DeployCommit = {
  sha: string;
  /** First line of the commit message. */
  title: string;
  /** The pull request this commit merged, when the title names one. */
  pr?: number;
};

const SQUASH = /\(#(\d+)\)\s*$/;
const MERGE = /^Merge pull request #(\d+)\b/;

/** The pull request a `main` commit merged: a squash title ends `(#12)`, a merge commit starts `Merge pull request #12`. */
export function pullNumberFromTitle(title: string): number | null {
  const match = SQUASH.exec(title) ?? MERGE.exec(title);
  if (!match?.[1]) return null;
  const number = Number(match[1]);
  return Number.isInteger(number) && number > 0 ? number : null;
}

/** GitHub lists at most this many files in one compare. A list this long may be cut short. */
export const DEPLOY_COMPARE_FILE_LIMIT = 300;

/**
 * Reads GitHub's compare response into the commits on `main` after the
 * deployed commit, oldest first, and the paths they change. Returns null when
 * the body is not a compare. `filesComplete` is false when GitHub may have
 * cut the file list short.
 */
export function readCompare(
  body: unknown,
): { total: number; commits: DeployCommit[]; files: string[]; filesComplete: boolean } | null {
  if (!body || typeof body !== 'object') return null;
  const compare = body as { total_commits?: unknown; commits?: unknown; files?: unknown };
  if (!Array.isArray(compare.commits)) return null;
  const commits: DeployCommit[] = [];
  for (const entry of compare.commits) {
    if (!entry || typeof entry !== 'object') continue;
    const node = entry as { sha?: unknown; commit?: unknown };
    const sha = cleanCommitSha(node.sha);
    const message = node.commit && typeof node.commit === 'object' ? (node.commit as { message?: unknown }).message : null;
    if (!sha || typeof message !== 'string') continue;
    const title = (message.split('\n')[0] ?? '').trim().slice(0, 200);
    const pr = pullNumberFromTitle(title);
    commits.push({ sha, title, ...(pr != null ? { pr } : {}) });
  }
  const files: string[] = [];
  const rawFiles = Array.isArray(compare.files) ? compare.files : [];
  for (const entry of rawFiles) {
    if (!entry || typeof entry !== 'object') continue;
    const node = entry as { filename?: unknown; previous_filename?: unknown };
    if (typeof node.filename === 'string' && node.filename) files.push(node.filename);
    // A rename also changes the part it left.
    if (typeof node.previous_filename === 'string' && node.previous_filename) files.push(node.previous_filename);
  }
  const total = typeof compare.total_commits === 'number' && compare.total_commits >= commits.length ? compare.total_commits : commits.length;
  return {
    total,
    commits: commits.slice(-DEPLOY_COMMIT_LIMIT),
    files,
    filesComplete: rawFiles.length < DEPLOY_COMPARE_FILE_LIMIT,
  };
}

/** Which parts of the product the commits since the last deploy change. */
export type DeployParts = {
  /** `apps/portal/convex/**` except the schema. */
  convexFunctions: boolean;
  /** `apps/portal/convex/schema.ts`. */
  convexSchema: boolean;
  /** The rest of `apps/portal/**`. */
  portalWeb: boolean;
  /**
   * `apps/mac/**`, `tools/runner/**` or `packages/native-bridge/swift/**`: the
   * Mac app bundles the runner and compiles the native bridge in. Only these
   * tick the Mac app by default (ADR-0005); Peter can still force a release.
   */
  macApp: boolean;
};

export const NO_DEPLOY_PARTS: DeployParts = { convexFunctions: false, convexSchema: false, portalWeb: false, macApp: false };
export const ALL_DEPLOY_PARTS: DeployParts = { convexFunctions: true, convexSchema: true, portalWeb: true, macApp: true };

const CONVEX_SCHEMA_PATH = 'apps/portal/convex/schema.ts';

/** What goes into the Mac app: a change under one of these needs a new Mac app release. */
export const MAC_APP_PATHS: readonly string[] = ['apps/mac/', 'tools/runner/', 'packages/native-bridge/swift/'];

/**
 * Sorts changed paths into parts. Paths under `apps/web`, and any other path
 * outside the Portal and the Mac app, are out of scope and ignored.
 */
export function deployParts(files: readonly string[]): DeployParts {
  const parts = { ...NO_DEPLOY_PARTS };
  for (const raw of files) {
    const path = raw.trim().replace(/^\/+/, '');
    if (path === CONVEX_SCHEMA_PATH) parts.convexSchema = true;
    else if (path.startsWith('apps/portal/convex/')) parts.convexFunctions = true;
    else if (path.startsWith('apps/portal/')) parts.portalWeb = true;
    else if (MAC_APP_PATHS.some((prefix) => path.startsWith(prefix))) parts.macApp = true;
  }
  return parts;
}

/** Where the Mac app's version lives on `main`: build-release.sh reads it from the built Info.plist, which takes it from here. */
export const MAC_VERSION_SOURCE_PATH = 'apps/mac/App/WarehausRunner.xcodeproj/project.pbxproj';

const MARKETING_VERSION = /MARKETING_VERSION\s*=\s*"?([0-9]+(?:\.[0-9]+){0,3})"?\s*;/;

/** The `MARKETING_VERSION` (CFBundleShortVersionString) in the Xcode project, or null. */
export function readMacVersion(pbxproj: string): string | null {
  return MARKETING_VERSION.exec(pbxproj)?.[1] ?? null;
}

export type DeployTargetKey = 'web' | 'mac';
export const DEPLOY_TARGET_KEYS: readonly DeployTargetKey[] = ['web', 'mac'];

export function isDeployTargetKey(value: unknown): value is DeployTargetKey {
  return value === 'web' || value === 'mac';
}

/**
 * The targets ticked when the modal opens. `parts.macApp` is Mac app or runner
 * code changed since the last Mac app release, not since the last web deploy.
 * With `main` ahead of production the web always goes, with the Mac app ticked
 * when it changed. With nothing new on `main` the only run is a Mac app
 * release, so the Mac app starts ticked (Mac App Updates brief).
 */
export function defaultDeployTargets(parts: DeployParts | null | undefined, ahead = true): DeployTargetKey[] {
  if (!ahead) return ['mac'];
  return parts?.macApp ? ['web', 'mac'] : ['web'];
}

/**
 * Why the Mac app box cannot be ticked, or null when it can. Peter can always
 * tick it: a tick with no Mac app changes since the last release forces one.
 * Other staff see it read-only.
 */
export function macDisabledReason(isPeter: boolean): string | null {
  return isPeter ? null : DEPLOY_ONLY_PETER;
}

/**
 * Why the caller cannot press Retry on a failed run, or null when they can.
 * The one place the Retry rule lives: the brief leaves Retry against the
 * Peter-only deploy rule open for the ADR-0009 amendment. Peter can always
 * retry. Other staff can retry only when the newest Troubleshoot & fix
 * diagnosis of the run's current attempt found a transient outage. Pure.
 */
export function deployRetryRefusal(input: {
  isPeter: boolean;
  attempt: number;
  resolution: { status: string; category?: string | null; attempt: number } | null;
}): string | null {
  if (input.isPeter) return null;
  const last = input.resolution;
  const transient = last != null && last.status === 'done' && last.category === 'transient' && last.attempt === input.attempt;
  return transient ? null : DEPLOY_ONLY_PETER;
}

export const DEPLOY_WEB_FIRST ='main has new commits. The web deploys first, then the Mac app.';

/**
 * The one place the target rule lives (ADR-0009, amendment of 2026-12-08).
 * Callers have already checked the caller is Peter. Web needs `main` ahead of
 * production. The Mac app is allowed whether or not it changed, because a tick
 * forces a release. While `main` is ahead the web always goes: a Mac app
 * release alone is only for a `main` production already runs, so the app never
 * runs code the site does not. The Mac app is refused from the commit the
 * newest Mac app release was built from (`macAlreadyReleased`). Returns the
 * targets in a fixed order, without repeats.
 */
export function deployTargetsAllowed(
  targets: readonly unknown[],
  state: { ahead: boolean; sha?: string | null; macReleaseSha?: string | null },
): { ok: true; targets: DeployTargetKey[] } | { ok: false; error: string } {
  if (!targets.every(isDeployTargetKey)) return { ok: false, error: DEPLOY_UNKNOWN_TARGET };
  const picked = DEPLOY_TARGET_KEYS.filter((key) => targets.includes(key));
  if (picked.length === 0) return { ok: false, error: DEPLOY_NO_TARGETS };
  if (picked.includes('web') && !state.ahead) return { ok: false, error: DEPLOY_NOTHING };
  if (!picked.includes('web') && state.ahead) return { ok: false, error: DEPLOY_WEB_FIRST };
  if (picked.includes('mac') && macAlreadyReleased(state.sha, state.macReleaseSha)) {
    return { ok: false, error: DEPLOY_MAC_ALREADY_RELEASED };
  }
  return { ok: true, targets: picked };
}

/**
 * True when the newest Mac app release was built from this commit. A release
 * from it again can never publish: its build number is the commit's count on
 * `main`, so the Portal refuses it as not newer, after a full build, sign and
 * notarize. It happens when the deploy list is older than a merge (2026-12-21:
 * Deploy to main rebuilt 1.3's commit as 1.4 and the publish was refused).
 */
export function macAlreadyReleased(sha: string | null | undefined, macReleaseSha: string | null | undefined): boolean {
  return sameCommit(sha, macReleaseSha);
}

const MAC_VERSION = /^(\d{1,3})\.(\d{1,3})(?:\.(\d{1,4}))?$/;

/** `1.4` or `1.4.0` as numbers, or null. */
export function parseMacVersion(value: string | null | undefined): { major: number; minor: number; patch: number } | null {
  const match = MAC_VERSION.exec(value?.trim() ?? '');
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3] ?? 0) };
}

/** Negative, zero or positive, like a sort compare. An unreadable version sorts first. */
export function compareMacVersions(a: string | null | undefined, b: string | null | undefined): number {
  const left = parseMacVersion(a);
  const right = parseMacVersion(b);
  if (!left || !right) return (left ? 1 : 0) - (right ? 1 : 0);
  return left.major - right.major || left.minor - right.minor || left.patch - right.patch;
}

export const FIRST_MAC_VERSION = '1.0';

/**
 * The version the next Mac app release takes: the minor version after the
 * latest one (1.4 to 1.5, 1.9 to 1.10). No one types a version. The first
 * release, or one after a version below 1.0, is 1.0. Numbers never go back.
 */
export function nextMacVersion(latest: string | null | undefined): string {
  const parsed = parseMacVersion(latest);
  if (!parsed) return FIRST_MAC_VERSION;
  const next = `${parsed.major}.${parsed.minor + 1}`;
  return compareMacVersions(next, FIRST_MAC_VERSION) < 0 ? FIRST_MAC_VERSION : next;
}

/** The longest failure reason kept: "Mac tests: <test>: <first error line>" fits. */
export const DEPLOY_REASON_MAX = 500;

/** A failure reason from the workflow: one line, at most `DEPLOY_REASON_MAX` characters, or null. */
export function cleanFailureReason(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const line = value.replace(/\s+/g, ' ').trim().slice(0, DEPLOY_REASON_MAX);
  return line || null;
}

/** The longest failed-step log kept, in UTF-8 bytes: about the last 4 KB. scripts/deploy-report.mjs keeps the same. */
export const DEPLOY_LOG_MAX_BYTES = 4096;

/** What a masked token reads as in a stored log. */
export const DEPLOY_LOG_MASK = '[masked]';

/**
 * Anything in a log that looks like a token, key or secret. scripts/deploy-report.mjs
 * masks with the same patterns before it sends, and the Portal masks again on store.
 * A commit sha (40 lower-case hex) is not masked.
 */
const TOKEN_PATTERNS: readonly RegExp[] = [
  /\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g,
  /\b(prod|preview|dev|project):[A-Za-z0-9_-]+\|[A-Za-z0-9+/=_-]{16,}/g,
  /\b(sk|pk|rk)_(live|test)_[A-Za-z0-9]{8,}/g,
  /\b(sk-[A-Za-z0-9_-]{16,})/g,
  /\b([A-Z0-9_]*(TOKEN|SECRET|KEY|PASSWORD|PASSWD)[A-Z0-9_]*)\s*[=:]\s*("[^"\n]*"|'[^'\n]*'|\S+)/gi,
  /\b(?=[A-Za-z0-9+/_-]*[A-Z])(?=[A-Za-z0-9+/_-]*[a-z])(?=[A-Za-z0-9+/_-]*[0-9])[A-Za-z0-9+/_-]{32,}={0,2}/g,
];

/** The log with every token-like value replaced by `DEPLOY_LOG_MASK`. */
export function maskDeployLog(text: string): string {
  let out = text;
  for (const pattern of TOKEN_PATTERNS) {
    out = out.replace(pattern, (match, ...groups) => {
      // A `NAME=value` match keeps the name, so the log still says what was set.
      const name = typeof groups[0] === 'string' && /(TOKEN|SECRET|KEY|PASSWORD|PASSWD)/i.test(groups[0]) && /[=:]/.test(match) ? groups[0] : null;
      return name ? `${name}=${DEPLOY_LOG_MASK}` : DEPLOY_LOG_MASK;
    });
  }
  return out;
}

/** The last `max` UTF-8 bytes of `text`, never starting inside a character. */
export function tailBytes(text: string, max: number = DEPLOY_LOG_MAX_BYTES): string {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= max) return text;
  let start = bytes.length - max;
  // Skip UTF-8 continuation bytes so the tail starts on a whole character.
  while (start < bytes.length && (bytes[start]! & 0xc0) === 0x80) start += 1;
  return new TextDecoder().decode(bytes.subarray(start));
}

/**
 * The failed step's log from the workflow: line endings made plain, control
 * characters and ANSI colours removed, tokens masked, at most the last
 * `DEPLOY_LOG_MAX_BYTES` bytes. Null when nothing is left.
 */
export function cleanFailureLog(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const plain = value
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  const log = tailBytes(maskDeployLog(plain)).replace(/^\n+/, '').trimEnd();
  return log || null;
}

/** The prefix build-release.sh gives a supervisor test failure in the Mac app build step. */
export const MAC_TESTS_REASON_PREFIX = 'Mac tests:';

export type DeployPending = {
  /** `main` when it was last compared. */
  sha: string;
  /** Commits on `main` after the deployed commit. */
  total: number;
  commits: DeployCommit[];
  checkedAt: number;
  /** What the commits change. Absent on a list made before parts were read. */
  parts?: DeployParts;
  /** The Mac app version on `main`. No longer read: the Portal numbers each release. */
  macVersion?: string;
  /**
   * Mac app or runner code changed between the last Mac app release and `main`.
   * Absent on a list made before Mac changes were measured from the release.
   */
  macChanged?: boolean;
  /** The commit of the last Mac app release the Mac compare started from, when one is recorded. */
  macBase?: string;
};

/** True when `main` holds commits production does not run yet. */
export function mainIsAhead(pending: DeployPending | null | undefined, deployed: string): boolean {
  return pending != null && pending.total > 0 && pending.sha !== deployed;
}

export type DeployMark = 'none' | 'not-deployed' | 'deployed';

/**
 * The mark staff see on a Shipped milestone. A milestone with no recorded
 * merge (Figma-only work, or one merged before this field existed) has none.
 */
export function deployMark(milestone: {
  status: string;
  mergedAt?: number | null;
  deployFinishedAt?: number | null;
}): DeployMark {
  if (milestone.status !== 'Shipped') return 'none';
  if (milestone.deployFinishedAt != null) return 'deployed';
  return milestone.mergedAt != null ? 'not-deployed' : 'none';
}

export type DeployRunStatus = 'starting' | 'running' | 'failed' | 'done';
export type MacDeployStep = 'mac_build' | 'mac_sign' | 'mac_notarize' | 'mac_publish';
export type DeployStep = 'dispatch' | 'convex' | 'vercel' | MacDeployStep;
/** The steps a run works through, in order. `dispatch` is the Portal starting the workflow. */
export type DeployWorkStep = Exclude<DeployStep, 'dispatch'>;
export type DeployReportEvent =
  | 'started'
  | 'convex_ok'
  | 'vercel_ok'
  | 'mac_build_ok'
  | 'mac_sign_ok'
  | 'mac_notarize_ok'
  | 'mac_publish_ok'
  | 'failed';

export const DEPLOY_WORK_STEPS: readonly DeployWorkStep[] = ['convex', 'vercel', 'mac_build', 'mac_sign', 'mac_notarize', 'mac_publish'];
export const DEPLOY_STEPS: readonly DeployStep[] = ['dispatch', ...DEPLOY_WORK_STEPS];
export const DEPLOY_REPORT_EVENTS: readonly DeployReportEvent[] = [
  'started',
  ...DEPLOY_WORK_STEPS.map((step) => `${step}_ok` as DeployReportEvent),
  'failed',
];

/** The steps each target runs. */
const TARGET_STEPS: Record<DeployTargetKey, readonly DeployWorkStep[]> = {
  web: ['convex', 'vercel'],
  mac: ['mac_build', 'mac_sign', 'mac_notarize', 'mac_publish'],
};

export function isDeployReportEvent(value: unknown): value is DeployReportEvent {
  return (DEPLOY_REPORT_EVENTS as readonly unknown[]).includes(value);
}

export function isDeployStep(value: unknown): value is DeployStep {
  return (DEPLOY_STEPS as readonly unknown[]).includes(value);
}

function stepOfEvent(event: DeployReportEvent): DeployWorkStep | null {
  if (event === 'started' || event === 'failed') return null;
  return event.slice(0, -'_ok'.length) as DeployWorkStep;
}

export function deployRunActive(status: DeployRunStatus): boolean {
  return status === 'starting' || status === 'running';
}

/** A run with no targets stored is a web run from before targets existed. */
export function runTargets(targets: readonly DeployTargetKey[] | null | undefined): DeployTargetKey[] {
  const picked = DEPLOY_TARGET_KEYS.filter((key) => targets?.includes(key));
  return picked.length > 0 ? picked : ['web'];
}

/** The steps a run with these targets works through, in order. */
export function deployStepPlan(targets: readonly DeployTargetKey[] | null | undefined): DeployWorkStep[] {
  const picked = runTargets(targets);
  return DEPLOY_WORK_STEPS.filter((step) => picked.some((target) => TARGET_STEPS[target].includes(step)));
}

/** Steps that succeeded. A row from before `stepsDone` existed records Convex as `convexDone`. */
export function stepsDoneOf(run: { stepsDone?: readonly DeployStep[] | null; convexDone?: boolean | null }): DeployWorkStep[] {
  const done = new Set<DeployStep>(run.stepsDone ?? []);
  if (run.convexDone) done.add('convex');
  return DEPLOY_WORK_STEPS.filter((step) => done.has(step));
}

export function isMacStep(step: DeployStep | null | undefined): boolean {
  return step != null && step.startsWith('mac_');
}

/**
 * Why a stored failed run failed, from the workflow. Runs from before every
 * step kept its reason hold only a Mac app step's, in `macFailure`.
 */
export function storedFailureReason(run: { step?: DeployStep; failureReason?: string; macFailure?: string }): string | null {
  return run.failureReason ?? (isMacStep(run.step) ? (run.macFailure ?? null) : null);
}

/**
 * The steps a retry skips because they already succeeded on this commit.
 * Convex and Vercel redeploy together from one commit: the web steps are
 * skipped only when both are done (a Mac app retry after the web deployed).
 * A web retry after a Partly deployed run skips nothing on the web.
 */
export function deploySkipSteps(run: { stepsDone?: readonly DeployStep[] | null; convexDone?: boolean | null; targets?: readonly DeployTargetKey[] | null }): DeployWorkStep[] {
  const plan = deployStepPlan(run.targets);
  const done = stepsDoneOf(run);
  const webDone = done.includes('convex') && done.includes('vercel');
  return done.filter((step) => plan.includes(step) && (isMacStep(step) || webDone));
}

/**
 * The inputs portal-deploy.yml gets for a run: the commit, the run id, the
 * targets and the steps to skip, both comma separated, and the Mac app version
 * when the Mac app is a target. The Workflow run module adds `attempt`.
 */
export function deployDispatchInputs(run: {
  _id: string;
  sha: string;
  targets?: readonly DeployTargetKey[] | null;
  stepsDone?: readonly DeployStep[] | null;
  convexDone?: boolean | null;
  macVersion?: string | null;
}): Record<string, string> {
  const targets = runTargets(run.targets);
  return {
    sha: run.sha,
    run_id: run._id,
    targets: targets.join(','),
    skip: deploySkipSteps(run).join(','),
    ...(targets.includes('mac') && run.macVersion ? { mac_version: run.macVersion } : {}),
  };
}

/**
 * Partly deployed: a failed run whose Convex deployed and whose Vercel failed.
 * Production's backend runs the run's commit and its web the deployed commit,
 * which does not move. Urgent, on Peter. Nothing is rolled back.
 */
export function deployPartlyDeployed(run: {
  status: DeployRunStatus;
  step?: DeployStep | null;
  stepsDone?: readonly DeployStep[] | null;
  convexDone?: boolean | null;
  targets?: readonly DeployTargetKey[] | null;
}): boolean {
  if (run.status !== 'failed' || run.step !== 'vercel') return false;
  const done = stepsDoneOf(run);
  return done.includes('convex') && !done.includes('vercel');
}

export type DeployRunState = {
  status: DeployRunStatus;
  step?: DeployStep;
  convexDone?: boolean;
  stepsDone?: DeployStep[];
  targets?: DeployTargetKey[];
};

type RunNext = { status: DeployRunStatus; step?: DeployStep; convexDone?: boolean; stepsDone?: DeployWorkStep[] };

function withDone(next: { status: DeployRunStatus; step?: DeployStep }, done: DeployWorkStep[]): RunNext {
  return {
    ...next,
    ...(done.includes('convex') ? { convexDone: true } : {}),
    ...(done.length > 0 ? { stepsDone: done } : {}),
  };
}

/**
 * What one workflow report does to a run. A report for a finished run, or one
 * that repeats what is stored, changes nothing. Reports only move forward:
 * a late `started` never undoes `convex_ok`. Steps that already succeeded
 * (on an earlier attempt) count as done, so a retry picks up after them.
 */
export function applyDeployReport(
  run: DeployRunState,
  report: { event: DeployReportEvent; step?: DeployStep },
): { changed: false } | { changed: true; next: RunNext } {
  if (!deployRunActive(run.status)) return { changed: false };
  const plan = deployStepPlan(run.targets);
  const done = stepsDoneOf(run);
  const nextStep = (finished: DeployWorkStep[]) => plan.find((step) => !finished.includes(step));
  if (report.event === 'started') {
    if (run.status === 'running') return { changed: false };
    const step = nextStep(done);
    return { changed: true, next: withDone({ status: 'running', ...(step ? { step } : {}) }, done) };
  }
  const okStep = stepOfEvent(report.event);
  if (okStep) {
    if (done.includes(okStep)) return { changed: false };
    const finished = DEPLOY_WORK_STEPS.filter((step) => step === okStep || done.includes(step));
    const step = nextStep(finished);
    if (!step) return { changed: true, next: withDone({ status: 'done' }, finished) };
    return { changed: true, next: withDone({ status: 'running', step }, finished) };
  }
  const step = report.step ?? run.step ?? 'dispatch';
  return { changed: true, next: withDone({ status: 'failed', step }, done) };
}

const STEP_NAMES: Record<DeployStep, string> = {
  dispatch: 'Dispatch',
  convex: 'Convex',
  vercel: 'Vercel',
  mac_build: 'Mac app build',
  mac_sign: 'Sign',
  mac_notarize: 'Notarize',
  mac_publish: 'Publish',
};

/** The name a step goes by in the modal and the Deploys tab. */
export function deployStepName(step: DeployStep): string {
  return STEP_NAMES[step];
}

/**
 * The name of the step that failed, from the workflow's reason: the Mac app
 * build step is "Mac tests" when its supervisor tests failed (the reason
 * starts with "Mac tests:"), and the step's own name otherwise.
 */
export function deployFailedStepName(step: DeployStep, reason: string | null | undefined): string {
  if (step === 'mac_build' && reason?.startsWith(MAC_TESTS_REASON_PREFIX)) return 'Mac tests';
  return deployStepName(step);
}

/**
 * "Convex deployed, then Vercel failed." and its siblings, for the Ask and the
 * dialog. `targets` says whether the site was part of the run, for the Mac
 * app steps.
 */
export function deployFailureLine(
  step: DeployStep | undefined,
  convexDone: boolean,
  targets?: readonly DeployTargetKey[] | null,
): string {
  if (step === 'vercel') return 'Convex deployed, then Vercel failed. The site is still on the last Vercel build.';
  if (step === 'convex') return convexDone ? 'The deploy failed after Convex.' : 'Convex did not deploy. Nothing changed in production.';
  if (step && step !== 'dispatch') {
    const web = runTargets(targets).includes('web');
    return web
      ? `${deployStepName(step)} failed. Convex and Vercel deployed, so the site is live. The Mac app was not published.`
      : `${deployStepName(step)} failed. The Mac app was not published.`;
  }
  return 'The deploy did not start. Nothing changed in production.';
}

export type DeployStepState = 'done' | 'running' | 'waiting' | 'failed' | 'not-started' | 'skipped';

/**
 * Every step's state for one run, in order. A step for a target that is not
 * ticked is skipped. On a failed run the steps after the failure did not start.
 */
export function deployStepStates(run: DeployRunState): Array<{ step: DeployWorkStep; state: DeployStepState }> {
  const plan = deployStepPlan(run.targets);
  const done = stepsDoneOf(run);
  const failedAt = run.status === 'failed' ? run.step : undefined;
  let afterFailure = failedAt === 'dispatch' || failedAt == null;
  return DEPLOY_WORK_STEPS.map((step) => {
    if (!plan.includes(step)) return { step, state: 'skipped' as const };
    if (done.includes(step)) return { step, state: 'done' as const };
    if (run.status === 'failed') {
      if (step === failedAt) {
        afterFailure = true;
        return { step, state: 'failed' as const };
      }
      return { step, state: afterFailure ? ('not-started' as const) : ('waiting' as const) };
    }
    if (run.status === 'running' && step === run.step) return { step, state: 'running' as const };
    return { step, state: 'waiting' as const };
  });
}

export function deployReportUrl(siteUrl: string): string {
  return `${siteUrl.replace(/\/+$/, '')}${DEPLOY_RUN_PATH}`;
}

/** What the project page reads for the counter, the button and the dialog. Staff only. */
export type DeploySummary = {
  /** The secrets are set, so a deploy can start. Until then only the counter shows. */
  setUp: boolean;
  isPeter: boolean;
  /** `owner/name` on GitHub, for the pull request links. */
  repo: string;
  /** Short sha production runs. */
  deployed: string;
  /** Shipped milestones not deployed yet. */
  waiting: number;
  /** `main` holds commits production does not run. */
  ahead: boolean;
  /**
   * The commit a run starts from, sent back when it starts: `main` as last
   * compared when it is ahead, otherwise the deployed commit (a Mac app
   * release alone). Null until `main` is compared.
   */
  sha: string | null;
  /** The milestones that go out, with the pull request each merged in. */
  milestones: Array<{ id: string; name: string; mergedAt: number | null; pr: number | null }>;
  loose: Array<{ sha: string; title: string }>;
  /** Commits on `main` after the deployed commit, including ones not listed. */
  commitTotal: number;
  /** Short shas from the deployed commit to `main`'s latest, and the commits between. Null until `main` is compared. */
  range: { from: string; to: string; count: number } | null;
  /**
   * What the commits change. `macApp` is Mac app or runner code changed since
   * the last Mac app release. Null until `main` is compared with parts.
   */
  parts: DeployParts | null;
  /** The Mac app version published now, and the one a Mac app release takes next. */
  macVersion: { current: string | null; next: string | null };
  /** The targets ticked when the modal opens. */
  defaultTargets: DeployTargetKey[];
  /** Why the Mac app cannot be ticked, or null. */
  macDisabledReason: string | null;
  /**
   * Why the shown run failed, from the workflow: one line naming the first
   * failing test or error, for any step. Null otherwise.
   */
  failureReason: string | null;
  /**
   * The failure record's log: about the last 4 KB of the failed step's output,
   * tokens masked. Staff only, like the whole summary. Null otherwise.
   */
  failureLog: string | null;
  run: {
    id: string;
    status: 'starting' | 'running' | 'failed';
    step: DeployStep | null;
    convexDone: boolean;
    /** Convex deployed and Vercel failed (`deployPartlyDeployed`). */
    partlyDeployed: boolean;
    sha: string;
    milestoneCount: number;
    failure: string | null;
    workflowUrl: string | null;
    targets: DeployTargetKey[];
    /** The version this run's Mac app release takes, when the Mac app is a target. */
    macVersion: string | null;
    /** Every step in order, with its state. */
    steps: Array<{ step: DeployWorkStep; state: DeployStepState }>;
  } | null;
  /** Troubleshoot & fix on the shown failed run, for the attempt that failed. Null when nobody asked. */
  resolution: DeployResolutionView | null;
};

export type DeployChipState =
  | 'idle'
  | 'ready'
  | 'deploying'
  | 'failed'
  | 'partly'
  | 'diagnosing'
  | 'plan-ready'
  | 'transient'
  | 'needs-peter'
  | 'fix-open';

export type DeployChipCopy = {
  state: DeployChipState;
  /** The counter. */
  label: string;
  /** The counter's 6px dot, or the Building indicator for `live` and `queued`. Null for none. */
  tone?: DeployClaudeTone;
  /** Null when the viewer gets the counter only. */
  button: { label: string; disabled: boolean } | null;
};

export const DEPLOY_BUTTON = 'Deploy to main';
export const DEPLOY_BUTTON_BUSY = 'Deploying…';
export const DEPLOY_RETRY = 'Retry';
export const DEPLOY_PARTLY = 'Partly deployed';

/**
 * The counter and button on the project page (Figma Organism/DeployToMain).
 * Null only when there is no deploy target. With nothing waiting the counter
 * reads "0 to deploy" (Idle) and Peter's button stays, disabled. Only Peter
 * gets the button, and only once the secrets are set.
 */
export function deployChipCopy(view: DeploySummary | null | undefined): DeployChipCopy | null {
  if (!view) return null;
  const peter = view.isPeter && view.setUp;
  if (view.run && view.run.status !== 'failed') {
    return { state: 'deploying', label: DEPLOY_BUTTON_BUSY, button: peter ? { label: DEPLOY_BUTTON_BUSY, disabled: true } : null };
  }
  if (view.run && macReleaseFailed(view.run)) {
    return { state: 'failed', label: 'Deploy failed', tone: 'danger', button: peter ? { label: DEPLOY_RETRY, disabled: false } : null };
  }
  if (view.run) {
    const trouble = troubleshootState(view.resolution, view.run.partlyDeployed);
    const counter = TROUBLESHOOT_COUNTER[trouble];
    return {
      state: CHIP_STATE[trouble],
      label: counter.label,
      tone: counter.tone,
      // The row's Retry hides while a diagnosis runs, on a plan, on an open Deploy fix and on a diagnosis that did not finish.
      button: peter && troubleshootRowRetry(trouble) ? { label: DEPLOY_RETRY, disabled: false } : null,
    };
  }
  if (view.waiting === 0 && !view.ahead) {
    // Nothing new on `main`, but once it is compared Peter can still release
    // the Mac app alone from the deployed commit (Mac App Updates brief).
    return { state: 'idle', label: '0 to deploy', button: peter ? { label: DEPLOY_BUTTON, disabled: !view.sha } : null };
  }
  return {
    state: 'ready',
    label: `${view.waiting} to deploy`,
    // Without a compared `main` there is no commit to confirm yet, so the button stays disabled.
    button: peter ? { label: DEPLOY_BUTTON, disabled: !view.sha } : null,
  };
}

const CHIP_STATE: Record<TroubleshootState, DeployChipState> = {
  offer: 'failed',
  partly: 'partly',
  queued: 'diagnosing',
  diagnosing: 'diagnosing',
  'plan-ready': 'plan-ready',
  transient: 'transient',
  'needs-peter': 'needs-peter',
  'fix-open': 'fix-open',
  'diagnose-failed': 'failed',
};

/**
 * The Troubleshoot & fix panel under the Deploy to main row on the project
 * page (Figma Organism/DeployToMain, the panel). Only on a failed web deploy:
 * a failed Mac app release keeps its modal card. Staff only, like the whole
 * summary; any staff member gets the same panel.
 */
export type DeployPanelCopy = {
  state: TroubleshootState;
  /** What the failure did to production. */
  cause: string;
  /** "a41e0c2 · Vercel failed". */
  runLine: string;
  link: { label: string; href: string } | null;
  /** "Urgent · Ask on Peter opened" on a Partly deployed run, before anyone presses. */
  urgent: string | null;
  card: DeployClaudeCopy;
};

export const DEPLOY_PANEL_URGENT = 'Urgent · Ask on Peter opened';

function webFailureCause(run: NonNullable<DeploySummary['run']>): string {
  if (run.partlyDeployed) return 'Convex deployed, then Vercel failed. The site runs on the last Vercel build.';
  if (run.step === 'convex' && !run.convexDone) return deployFailureLine('convex', false);
  return run.failure ?? deployFailureLine(run.step ?? 'dispatch', run.convexDone, run.targets);
}

export function deployPanelCopy(view: DeploySummary | null | undefined, narrow: boolean): DeployPanelCopy | null {
  const run = view?.run;
  if (!view || !run || run.status !== 'failed' || macReleaseFailed(run)) return null;
  const card = webTroubleshootCopy(view, run, narrow);
  return {
    state: card.state as TroubleshootState,
    cause: webFailureCause(run),
    runLine: `${run.sha} · ${deployStepName(run.step ?? 'dispatch')} failed`,
    link: run.workflowUrl ? { label: DEPLOY_VIEW_RUN, href: run.workflowUrl } : null,
    urgent: card.state === 'partly' ? DEPLOY_PANEL_URGENT : null,
    card,
  };
}

function webTroubleshootCopy(view: DeploySummary, run: NonNullable<DeploySummary['run']>, narrow: boolean): DeployClaudeCopy {
  const { resolution } = view;
  const took = resolution?.tookMs != null ? deployDurationLabel(resolution.tookMs) : null;
  return troubleshootCopy(resolution, { narrow, partly: run.partlyDeployed, sha: run.sha, took });
}

function milestonesPhrase(count: number): string {
  return count === 1 ? '1 milestone' : `${count} milestones`;
}

function commitsPhrase(count: number): string {
  return count === 1 ? '1 commit' : `${count} commits`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Nov 27", in UTC so server and browser agree. */
export function mergedDayLabel(at: number): string {
  const date = new Date(at);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

export type DeployDialogState = 'confirm' | 'confirm-no-mac' | 'mac-only' | 'running' | 'failed' | 'failed-mac';

export type DeployPartRow = { key: keyof DeployParts; label: string; changes: boolean; status: string };
export type DeployStepRow = { step: DeployWorkStep; label: string; state: DeployStepState; status: string };

/** The "Also release the Mac app" box under MAC APP RELEASE. */
export type DeployMacBox = { label: string; caption: string; ticked: boolean; disabled: boolean };

/**
 * Everything the detailed Deploy modal shows (Figma Organism/ConfirmFrame,
 * Kind=deploy-main, docs/design/deploy-modal.md). Before a run: the Mac app
 * checkbox, milestones, the commit range, the parts and the version. During
 * or after a failed run: the run line, every step and the GitHub run link.
 */
export type DeployDialogCopy = {
  state: DeployDialogState;
  /** Staff other than Peter: the notice, no box to tick, only Close. */
  readOnly: boolean;
  title: string;
  lead: string;
  /** "Only Peter can deploy to main", read-only only. */
  notice: string | null;
  /** Before a run. Null during or after one. */
  confirm: {
    mac: DeployMacBox;
    /** What Deploy to main sends: web unless Mac app only, plus the Mac app when ticked. */
    targets: DeployTargetKey[];
    milestones: Array<{ name: string; pr: number | null; href: string | null }>;
    /** "No milestone is waiting." when the list is empty. */
    noMilestones: string;
    range: string;
    count: string;
    /** Null in the Mac app only state, which has no WHAT CHANGES row. */
    parts: DeployPartRow[] | null;
    /** The VERSION row: "Mac app 1.4 → 1.5". */
    version: string;
  } | null;
  /** During or after a failed run. Null before one. */
  run: {
    /** "a41e0c2 · Web, then Mac app 1.5". */
    line: string;
    steps: DeployStepRow[];
    /** "Reason: …" under the steps of a failed Mac app release. */
    reason: string | null;
    link: { label: string; href: string } | null;
  } | null;
  note: { icon: 'InfoCircle' | 'Refresh'; text: string } | null;
  /** The CLAUDE card, on a failed run only. */
  claude: DeployClaudeCopy | null;
  /** Set when the primary button opens the fix milestone instead of retrying. */
  fixMilestoneId: string | null;
  /**
   * What the primary does on a failed run: Retry (or Retry Mac release),
   * Approve fix, or open the fix milestone. Null before or during a run, and
   * when there is no primary.
   */
  footer: 'retry' | 'approve' | 'open-fix' | null;
  cancel: string;
  /** Null in read-only. */
  primary: { label: string; disabled: boolean; loading: boolean } | null;
};

export const DEPLOY_MAC_BOX_LABEL = 'Also release the Mac app';
export const DEPLOY_RETRY_MAC = 'Retry Mac release';

const PART_LABELS: Array<[keyof DeployParts, string]> = [
  ['convexFunctions', 'Convex functions'],
  ['convexSchema', 'Convex schema'],
  ['portalWeb', 'Portal web'],
  ['macApp', 'Runner / Mac app'],
];

const STEP_RUNNING: Record<DeployWorkStep, string> = {
  convex: 'Deploying…',
  vercel: 'Building…',
  mac_build: 'Building…',
  mac_sign: 'Signing…',
  mac_notarize: 'Notarizing…',
  mac_publish: 'Publishing…',
};

const STEP_STATUS: Record<Exclude<DeployStepState, 'running'>, string> = {
  done: 'Done',
  waiting: 'Waiting',
  failed: 'Failed',
  'not-started': 'Not started',
  skipped: 'Skipped',
};

export const DEPLOY_VIEW_RUN = 'View GitHub run';

/** "CONVEX", "MAC APP BUILD": the step labels in the modal. */
export function deployStepLabel(step: DeployWorkStep): string {
  return deployStepName(step).toUpperCase();
}

/** "Web only", "Web and Mac app", "Mac app only". */
export function deployTargetsLabel(targets: readonly DeployTargetKey[] | null | undefined): string {
  const picked = runTargets(targets);
  if (picked.length === 2) return 'Web and Mac app';
  return picked[0] === 'mac' ? 'Mac app only' : 'Web only';
}

export function deployStepStatus(step: DeployWorkStep, state: DeployStepState): string {
  return state === 'running' ? STEP_RUNNING[step] : STEP_STATUS[state];
}

function isMacWorkStep(step: DeployStep | null | undefined): step is MacDeployStep {
  return step != null && step.startsWith('mac_');
}

/** A run whose web deploy passed and whose Mac app release failed. */
export function macReleaseFailed(run: { status: DeployRunStatus; step?: DeployStep | null; targets?: readonly DeployTargetKey[] | null }): boolean {
  return run.status === 'failed' && isMacWorkStep(run.step) && runTargets(run.targets).includes('mac');
}

function pullUrl(repo: string, pr: number): string {
  return `https://github.com/${repo}/pull/${pr}`;
}

function runLine(run: NonNullable<DeploySummary['run']>): string {
  const targets = runTargets(run.targets);
  if (targets.length === 2 && run.macVersion) return `${run.sha} · Web, then Mac app ${run.macVersion}`;
  return `${run.sha} · ${deployTargetsLabel(targets)}`;
}

/**
 * One step's words. With both targets, the Mac app waits for the web: its
 * build reads "Waiting for web" until Vercel is done, and after a web failure
 * every Mac app step reads "Not released".
 */
function stepStatusInRun(run: NonNullable<DeploySummary['run']>, step: DeployWorkStep, state: DeployStepState): string {
  const both = runTargets(run.targets).length === 2;
  if (both && isMacWorkStep(step) && state !== 'skipped' && state !== 'done') {
    const webFailed = run.status === 'failed' && !isMacWorkStep(run.step);
    if (webFailed) return 'Not released';
    const webDone = run.steps.filter((row) => row.step === 'convex' || row.step === 'vercel').every((row) => row.state === 'done');
    if (!webDone && step === 'mac_build') return 'Waiting for web';
  }
  return deployStepStatus(step, state);
}

function runCopy(run: NonNullable<DeploySummary['run']>, failureReason: string | null): NonNullable<DeployDialogCopy['run']> {
  return {
    line: runLine(run),
    steps: run.steps.map(({ step, state }) => ({
      step,
      label: state === 'failed' ? deployFailedStepName(step, failureReason).toUpperCase() : deployStepLabel(step),
      state,
      status: stepStatusInRun(run, step, state),
    })),
    reason: failureReason ? `Reason: ${failureReason}` : null,
    link: run.workflowUrl ? { label: DEPLOY_VIEW_RUN, href: run.workflowUrl } : null,
  };
}

const MAC_NOT_RELEASED = 'The Mac app was not released.';

function failedLead(run: NonNullable<DeploySummary['run']>, narrow: boolean): string {
  const step = run.step ?? 'dispatch';
  const withMac = runTargets(run.targets).includes('mac');
  if (withMac && step === 'vercel') {
    return narrow
      ? `Vercel failed. The site is still on the last build. ${MAC_NOT_RELEASED}`
      : `${deployFailureLine('vercel', true)} ${MAC_NOT_RELEASED}`;
  }
  if (withMac && step === 'convex' && !run.convexDone) return `${deployFailureLine('convex', false)} ${MAC_NOT_RELEASED}`;
  return run.failure ?? deployFailureLine(step, run.convexDone, run.targets);
}

function partlyLead(withMac: boolean, narrow: boolean): string {
  const lead = narrow
    ? 'Convex deployed, Vercel failed. The site runs on the last Vercel build.'
    : 'Convex deployed, then Vercel failed. Production runs the new Convex functions with the last Vercel build.';
  return withMac ? `${lead} ${MAC_NOT_RELEASED}` : lead;
}

function failedMacLead(view: DeploySummary, run: NonNullable<DeploySummary['run']>, narrow: boolean): string {
  const step = run.step ?? 'mac_build';
  if (!runTargets(run.targets).includes('web')) return `${deployFailedStepName(step, view.failureReason)} failed. The Mac app was not published.`;
  const version = run.macVersion ?? 'release';
  return narrow
    ? `The Mac app release failed. The site is live. Mac app ${version} was not released.`
    : `The Mac app release failed. Web deployed, so the site is live. Mac app ${version} was not released.`;
}

/**
 * The detailed Deploy modal for the state the project is in. `narrow` is the
 * 390 bottom sheet, with shorter lines. `ticked` is whether Peter has ticked
 * "Also release the Mac app"; it defaults to the summary's default targets.
 */
export function deployDialogCopy(view: DeploySummary, narrow: boolean, ticked: boolean = view.defaultTargets.includes('mac')): DeployDialogCopy {
  const copy = deployStateCopy(view, narrow, ticked);
  const run = view.run;
  if (run?.status !== 'failed') return { ...copy, claude: null, fixMilestoneId: null, footer: null };
  const { resolution } = view;
  if (!macReleaseFailed(run)) return webFailedDialog(view, run, copy, narrow);
  const took = resolution?.tookMs != null ? deployDurationLabel(resolution.tookMs) : null;
  const claude = deployClaudeCopy(resolution, { narrow, isPeter: view.isPeter, took });
  const fix = resolution?.fix;
  // Until the fix ships a retry fails the same way, so the fix milestone takes the place of Retry.
  if (!fix || !fixStillOpen(resolution)) return { ...copy, claude, fixMilestoneId: null, footer: null };
  return {
    ...copy,
    claude,
    note: null,
    fixMilestoneId: fix.id,
    footer: 'open-fix',
    primary: copy.primary ? { label: OPEN_FIX_MILESTONE, disabled: false, loading: false } : null,
  };
}

/**
 * A failed web deploy with the TROUBLESHOOT & FIX card. The footer's primary
 * follows the card: Approve fix on a plan, Open Deploy fix while the fix is
 * open, and Retry otherwise. Approve fix, Open Deploy fix and Retry on a
 * transient outage are open to any staff member; the other Retry stays Peter's.
 */
function webFailedDialog(
  view: DeploySummary,
  run: NonNullable<DeploySummary['run']>,
  copy: Omit<DeployDialogCopy, 'claude' | 'fixMilestoneId' | 'footer'>,
  narrow: boolean,
): DeployDialogCopy {
  const claude = webTroubleshootCopy(view, run, narrow);
  const fix = view.resolution?.fix ?? null;
  const fixOpen = claude.state === 'fix-open' && fix != null && fixStillOpen(view.resolution);
  if (claude.state === 'plan-ready') {
    return { ...copy, claude, fixMilestoneId: null, footer: 'approve', primary: { label: APPROVE_FIX, disabled: false, loading: false } };
  }
  if (fixOpen) {
    return { ...copy, claude, note: null, fixMilestoneId: fix.id, footer: 'open-fix', primary: { label: OPEN_DEPLOY_FIX, disabled: false, loading: false } };
  }
  if (claude.state === 'transient' && !copy.primary) {
    return { ...copy, claude, fixMilestoneId: null, footer: 'retry', primary: { label: DEPLOY_RETRY, disabled: false, loading: false } };
  }
  return { ...copy, claude, fixMilestoneId: null, footer: copy.primary ? 'retry' : null };
}

/** The modal for the state the deploy is in, before what Claude found. */
function deployStateCopy(view: DeploySummary, narrow: boolean, ticked: boolean): Omit<DeployDialogCopy, 'claude' | 'fixMilestoneId' | 'footer'> {
  const readOnly = !view.isPeter;
  const notice = readOnly ? DEPLOY_ONLY_PETER : null;
  const run = view.run;
  if (run && run.status !== 'failed') {
    const count = milestonesPhrase(run.milestoneCount);
    return {
      state: 'running',
      readOnly,
      title: 'Deploying to main',
      lead: narrow ? `Deploying ${count}. You can close this.` : `Deploying ${count} to production. You can close this and the deploy keeps running.`,
      notice,
      confirm: null,
      run: runCopy(run, null),
      note: { icon: 'InfoCircle', text: 'Another deploy cannot start until this one finishes.' },
      cancel: 'Close',
      primary: readOnly ? null : { label: DEPLOY_BUTTON_BUSY, disabled: true, loading: true },
    };
  }
  if (run && macReleaseFailed(run)) {
    return {
      state: 'failed-mac',
      readOnly,
      title: 'Mac app release failed',
      lead: failedMacLead(view, run, narrow),
      notice,
      confirm: null,
      run: runCopy(run, view.failureReason),
      note: readOnly
        ? null
        : {
            icon: 'Refresh',
            text: narrow
              ? `Retry Mac release rebuilds from ${run.sha}. Web stays as deployed.`
              : `Retry Mac release rebuilds the Mac app from the same main commit, ${run.sha}. Web stays as deployed. Nothing is rolled back.`,
          },
      cancel: 'Close',
      primary: readOnly ? null : { label: DEPLOY_RETRY_MAC, disabled: false, loading: false },
    };
  }
  if (run) {
    const withMac = runTargets(run.targets).includes('mac');
    const note = run.partlyDeployed && !narrow
      ? `Retry deploys Convex and Vercel again from ${run.sha}. Nothing is rolled back.`
      : `Retry deploys Convex and Vercel again from ${run.sha}.`;
    return {
      state: 'failed',
      readOnly,
      title: run.partlyDeployed ? DEPLOY_PARTLY : 'Deploy failed',
      lead: run.partlyDeployed ? partlyLead(withMac, narrow) : failedLead(run, narrow),
      notice,
      confirm: null,
      run: runCopy(run, view.failureReason),
      note: readOnly ? null : { icon: 'Refresh', text: note },
      cancel: 'Close',
      primary: readOnly ? null : { label: DEPLOY_RETRY, disabled: false, loading: false },
    };
  }
  const macOnly = !view.ahead;
  const parts = view.parts ?? NO_DEPLOY_PARTS;
  const targets: DeployTargetKey[] = [...(macOnly ? [] : (['web'] as const)), ...(ticked ? (['mac'] as const) : [])];
  const last = view.macVersion.current ?? '—';
  const caption = macOnly
    ? 'Releases only the Mac app. Web stays as deployed.'
    : parts.macApp
      ? `Runner or Mac app code changed since ${last}`
      : `No Mac app changes since ${last}. Tick to release it anyway.`;
  const version = ticked && view.macVersion.next ? `Mac app ${last} → ${view.macVersion.next}` : `Mac app ${last} · stays as it is`;
  const allowed = deployTargetsAllowed(targets, { ahead: view.ahead });
  const milestones = view.milestones.map((milestone) => ({
    name: milestone.name,
    pr: milestone.pr,
    href: milestone.pr != null && view.repo ? pullUrl(view.repo, milestone.pr) : null,
  }));
  const mac: DeployMacBox = { label: DEPLOY_MAC_BOX_LABEL, caption, ticked, disabled: readOnly };
  const primary = readOnly ? null : { label: DEPLOY_BUTTON, disabled: !view.sha || !allowed.ok, loading: false };
  const title = readOnly ? 'Deploy to main' : 'Deploy to main?';
  const cancel = readOnly ? 'Close' : 'Cancel';
  if (macOnly) {
    return {
      state: 'mac-only',
      readOnly,
      title,
      lead: narrow
        ? `Nothing new to deploy. This releases only the Mac app from ${view.deployed}.`
        : `Nothing new to deploy. This releases only the Mac app, built from the deployed main commit ${view.deployed}.`,
      notice,
      confirm: {
        mac,
        targets,
        milestones,
        noMilestones: 'No milestone is waiting.',
        range: view.deployed,
        count: narrow ? 'Deployed main, no new commits' : 'deployed main, no new commits',
        parts: null,
        version,
      },
      run: null,
      note: {
        icon: 'InfoCircle',
        text: narrow
          ? 'Web is not deployed again. Only the Mac app changes.'
          : 'Web is not deployed again. Only the Mac app changes; the site stays as it is.',
      },
      cancel,
      primary,
    };
  }
  const milestoneCount = view.milestones.length;
  const commits = view.range?.count ?? view.commitTotal;
  const commitWord = commitsPhrase(commits);
  let lead: string;
  if (milestoneCount === 0) {
    const verb = commits === 1 ? 'goes' : 'go';
    lead = narrow ? `${commitWord} ${verb} to production.` : `${commitWord} ${verb} to production from one main commit.`;
  } else {
    const shipped = narrow ? milestonesPhrase(milestoneCount) : milestoneCount === 1 ? '1 Shipped milestone' : `${milestoneCount} Shipped milestones`;
    lead = narrow
      ? `${shipped} and ${commitWord} go to production.`
      : `${shipped} and ${commitWord} go to production from one main commit.`;
  }
  return {
    state: parts.macApp ? 'confirm' : 'confirm-no-mac',
    readOnly,
    title,
    lead,
    notice,
    confirm: {
      mac,
      targets,
      milestones,
      noMilestones: 'No milestone is waiting.',
      range: `${view.range?.from ?? view.deployed} → ${view.range?.to ?? view.deployed}`,
      count: commitWord,
      parts: PART_LABELS.map(([key, label]) => ({ key, label, changes: parts[key], status: parts[key] ? 'Changes' : 'No change' })),
      version,
    },
    run: null,
    note: {
      icon: 'InfoCircle',
      text: narrow
        ? 'Deploys main as it is now. Later merges wait for the next deploy.'
        : 'Deploys main as it is now. Anything merged during the run waits for the next deploy.',
    },
    cancel,
    primary,
  };
}

/**
 * `?deploy=` fixture states. The modal's states are ready, mac-off,
 * mac-forced (Mac app ticked by hand with no changes), mac-only,
 * mac-only-zero (0 to deploy, Mac app only), running, running-mac, failed,
 * failed-mac, failed-mac-web-done (with the workflow's reason) and
 * read-only. resolve-queued, resolving, diagnosed, diagnosed-transient, fix-pr
 * and resolve-failed are a failed run with Troubleshoot & fix; idle, loose and none cover the counter, and ready-staff and
 * deploying are older names kept for links already in use.
 */
export const DEPLOY_FIXTURE_STATES = [
  'idle',
  'ready',
  'ready-staff',
  'read-only',
  'loose',
  'mac-off',
  'mac-forced',
  'mac-only',
  'mac-only-zero',
  'deploying',
  'running',
  'running-mac',
  'failed',
  'partly',
  'failed-mac',
  'failed-mac-web-done',
  ...RESOLUTION_FIXTURE_STATES,
  'none',
] as const;
type DeployFixtureBase = (typeof DEPLOY_FIXTURE_STATES)[number];
/** Any state with `-staff` is the same state seen by staff other than Peter. */
export type DeployFixtureState = DeployFixtureBase | `${DeployFixtureBase}-staff`;

const STAFF_SUFFIX = '-staff';

function isFixtureBase(value: string): value is DeployFixtureBase {
  return (DEPLOY_FIXTURE_STATES as readonly string[]).includes(value);
}

export function deployFixtureState(value: string | null | undefined): DeployFixtureState {
  const raw = value ?? '';
  if (isFixtureBase(raw)) return raw;
  if (raw.endsWith(STAFF_SUFFIX) && isFixtureBase(raw.slice(0, -STAFF_SUFFIX.length))) return raw as DeployFixtureState;
  return 'ready';
}

const FIXTURE_RUN_URL = 'https://github.com/warehauscollective/warehaus/actions/runs/1';

function fixtureRun(state: DeployRunState & { status: 'starting' | 'running' | 'failed' }, workflowUrl: string | null): NonNullable<DeploySummary['run']> {
  const done = stepsDoneOf(state);
  const targets = runTargets(state.targets);
  return {
    id: 'fixture-run',
    status: state.status,
    step: state.step ?? null,
    convexDone: done.includes('convex'),
    partlyDeployed: deployPartlyDeployed({ ...state, targets }),
    sha: '37c0fcf',
    milestoneCount: 2,
    failure: state.status === 'failed' ? deployFailureLine(state.step, done.includes('convex'), targets) : null,
    workflowUrl,
    targets,
    macVersion: targets.includes('mac') ? '1.5' : null,
    steps: deployStepStates({ ...state, targets }),
  };
}

/** The reason in the Figma frame for a failed Mac app release. */
export const FIXTURE_MAC_FAILURE = 'Apple notarization rejected the build. The app is not signed with a valid Developer ID.';

/** A supervisor test failure, as build-release.sh writes it. */
export const FIXTURE_MAC_TESTS_FAILURE =
  "Mac tests: SupervisorTests.testRestartsAfterCrash: Tests/SupervisorTests/SupervisorTests.swift:42: error: -[SupervisorTests testRestartsAfterCrash] : XCTAssertEqual failed: (\"stopped\") is not equal to (\"running\")";

/** Fixture previews: `?deploy=` picks the state. The copy matches the Figma frames. */
export function deployFixture(state: DeployFixtureState): DeploySummary | null {
  if (state !== 'ready-staff' && state.endsWith(STAFF_SUFFIX)) {
    const view = deployFixture(state.slice(0, -STAFF_SUFFIX.length) as DeployFixtureBase);
    return view && { ...view, isPeter: false, macDisabledReason: macDisabledReason(false) };
  }
  if (state === 'none') return null;
  const parts: DeployParts = { convexFunctions: true, convexSchema: false, portalWeb: true, macApp: true };
  const base: DeploySummary = {
    setUp: true,
    isPeter: state !== 'ready-staff' && state !== 'read-only',
    repo: 'warehauscollective/warehaus',
    deployed: '37c0fcf',
    waiting: 2,
    ahead: true,
    sha: 'f'.repeat(40),
    milestones: [
      { id: 'fixture-filters', name: 'Add filters in the project list', mergedAt: Date.UTC(2026, 10, 27, 20), pr: 212 },
      { id: 'fixture-iconsax', name: 'Iconsax icons across the Portal', mergedAt: Date.UTC(2026, 10, 27, 21), pr: 214 },
    ],
    loose: [
      { sha: 'f44c86e', title: 'Docs: ADR-0009 Shipped merges, Deploy to main' },
      { sha: 'a41e0c2', title: 'Runner: wait out the usage limit' },
    ],
    commitTotal: 4,
    range: { from: '37c0fcf', to: 'fffffff', count: 4 },
    parts,
    macVersion: { current: '1.4', next: '1.5' },
    defaultTargets: defaultDeployTargets(parts),
    macDisabledReason: macDisabledReason(state !== 'ready-staff' && state !== 'read-only'),
    failureReason: null,
    failureLog: null,
    run: null,
    resolution: null,
  };
  if (isResolutionFixture(state)) {
    const failed = deployFixture('partly');
    return failed && { ...failed, resolution: resolutionFixture(state) };
  }
  const webOnly: DeployParts = { ...parts, macApp: false };
  if (state === 'idle') {
    return {
      ...base,
      waiting: 0,
      ahead: false,
      sha: null,
      milestones: [],
      loose: [],
      commitTotal: 0,
      range: null,
      parts: null,
      defaultTargets: defaultDeployTargets(null, false),
    };
  }
  if (state === 'loose') {
    return {
      ...base,
      waiting: 0,
      milestones: [],
      commitTotal: 2,
      range: { from: '37c0fcf', to: 'fffffff', count: 2 },
      parts: webOnly,
      defaultTargets: defaultDeployTargets(webOnly),
    };
  }
  if (state === 'mac-off') {
    return {
      ...base,
      parts: webOnly,
      defaultTargets: defaultDeployTargets(webOnly),
    };
  }
  if (state === 'mac-forced') {
    // No Mac app changes, and Peter ticked the box by hand to force a release.
    return { ...base, parts: webOnly, defaultTargets: ['web', 'mac'] };
  }
  if (state === 'mac-only-zero') {
    return {
      ...base,
      waiting: 0,
      ahead: false,
      sha: '37c0fcf'.padEnd(40, '0'),
      milestones: [],
      loose: [],
      commitTotal: 0,
      range: null,
      parts: NO_DEPLOY_PARTS,
      defaultTargets: defaultDeployTargets(NO_DEPLOY_PARTS, false),
    };
  }
  if (state === 'running') {
    return { ...base, run: fixtureRun({ status: 'running', step: 'vercel', stepsDone: ['convex'], targets: ['web'] }, FIXTURE_RUN_URL) };
  }
  if (state === 'mac-only') {
    const macOnly: DeployParts = { ...NO_DEPLOY_PARTS, macApp: true };
    return {
      ...base,
      waiting: 0,
      milestones: [],
      commitTotal: 1,
      range: { from: '37c0fcf', to: 'fffffff', count: 1 },
      ahead: false,
      parts: macOnly,
      defaultTargets: defaultDeployTargets(macOnly, false),
    };
  }
  if (state === 'deploying') {
    return { ...base, run: fixtureRun({ status: 'running', step: 'vercel', stepsDone: ['convex'], targets: ['web', 'mac'] }, null) };
  }
  if (state === 'running-mac') {
    return {
      ...base,
      run: fixtureRun({ status: 'running', step: 'mac_notarize', stepsDone: ['convex', 'vercel', 'mac_build', 'mac_sign'], targets: ['web', 'mac'] }, FIXTURE_RUN_URL),
    };
  }
  if (state === 'failed') {
    return { ...base, run: fixtureRun({ status: 'failed', step: 'convex', stepsDone: [], targets: ['web', 'mac'] }, FIXTURE_RUN_URL) };
  }
  if (state === 'partly') {
    return { ...base, run: fixtureRun({ status: 'failed', step: 'vercel', stepsDone: ['convex'], targets: ['web', 'mac'] }, FIXTURE_RUN_URL) };
  }
  if (state === 'failed-mac') {
    return {
      ...base,
      run: fixtureRun({ status: 'failed', step: 'mac_notarize', stepsDone: ['convex', 'vercel', 'mac_build', 'mac_sign'], targets: ['web', 'mac'] }, FIXTURE_RUN_URL),
    };
  }
  if (state === 'failed-mac-web-done') {
    return {
      ...base,
      waiting: 0,
      ahead: false,
      failureReason: FIXTURE_MAC_FAILURE,
      run: fixtureRun({ status: 'failed', step: 'mac_notarize', stepsDone: ['convex', 'vercel', 'mac_build', 'mac_sign'], targets: ['web', 'mac'] }, FIXTURE_RUN_URL),
    };
  }
  return base;
}

/** One Deploy to main run in the Deploys tab. Staff only. */
export type DeployLogRow = {
  id: string;
  status: DeployRunStatus;
  /** The step in hand, or the step that failed. */
  step: DeployStep | null;
  convexDone: boolean;
  /** Short sha of the `main` commit the run deploys. */
  sha: string;
  /** Starts at 1. Retry adds one. */
  attempt: number;
  startedAt: number;
  finishedAt: number | null;
  /** The contact who pressed Deploy to main. Null when the contact is gone. */
  startedBy: string | null;
  workflowUrl: string | null;
  /** Commits in the run that belong to no milestone. */
  looseCount: number;
  /** The failure line, when the run failed. */
  failure: string | null;
  /** The milestones the run released. Ones deleted since are left out. */
  milestones: Array<{ id: string; name: string }>;
  /** What the run deploys. Absent on a row from before targets: web. */
  targets?: DeployTargetKey[];
  /** Steps that succeeded, so a retry's skipped steps read done. */
  stepsDone?: DeployWorkStep[];
  /** Why the run failed, from the workflow: the first failing test or error line, for any step. */
  failureReason?: string | null;
  /** The version the run's Mac app release takes, when the Mac app is a target. */
  macVersion?: string | null;
};

/** The most rows one page of the Deploys tab reads. */
export const DEPLOY_LOG_PAGE_SIZE = 20;

export type DeployLogTone = 'info' | 'success' | 'danger';

export type DeployLogRowCopy = {
  status: string;
  tone: DeployLogTone;
  /** "4m 12s", or "Running…" while the run is not finished. */
  duration: string;
  /** "Nov 27 · 20:14 UTC". */
  started: string;
  /** "2 milestones · 1 loose commit". */
  summary: string;
  /** "Web and Mac app 1.5" at 1440 and "Mac app 1.5" at 390, on a run with the Mac app. Null otherwise. */
  release: { wide: string; narrow: string } | null;
  /** The failure line under the title, or null. */
  failure: string | null;
};

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** "4m 12s", "52s", "1h 3m". */
export function deployDurationLabel(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function failedStatusLabel(step: DeployStep | null, reason: string | null | undefined): string {
  if (step == null || step === 'dispatch') return 'Failed · Did not start';
  return `Failed · ${deployFailedStepName(step, reason)}`;
}

/**
 * The words on one Deploys tab row. `now` is unused today and kept so a
 * running row can show elapsed time without changing callers.
 */
export function deployLogRowCopy(row: DeployLogRow, now: number): DeployLogRowCopy {
  void now;
  const finished = row.status === 'done' || row.status === 'failed';
  const macFailed = macReleaseFailed(row) && runTargets(row.targets).includes('web');
  const status = macFailed ? 'Mac app failed' : row.status === 'done' ? 'Done' : row.status === 'failed' ? failedStatusLabel(row.step, row.failureReason) : 'Deploying';
  const tone: DeployLogTone = row.status === 'done' ? 'success' : row.status === 'failed' ? 'danger' : 'info';
  const targets = runTargets(row.targets);
  const version = row.macVersion ?? null;
  const release =
    targets.includes('mac') && version
      ? { wide: targets.length === 2 ? `Web and Mac app ${version}` : `Mac app ${version}`, narrow: `Mac app ${version}` }
      : null;
  const failure =
    macFailed && row.step
      ? `Mac app failed at ${deployFailedStepName(row.step, row.failureReason)} · Web deployed, so the site is live. Mac app ${version ?? 'release'} was not released.`
      : row.failure;
  const duration = finished && row.finishedAt != null ? deployDurationLabel(row.finishedAt - row.startedAt) : 'Running…';
  const at = new Date(row.startedAt);
  const started = `${mergedDayLabel(row.startedAt)} · ${pad2(at.getUTCHours())}:${pad2(at.getUTCMinutes())} UTC`;
  const parts = [milestonesPhrase(row.milestones.length)];
  if (row.looseCount > 0) parts.push(row.looseCount === 1 ? '1 loose commit' : `${row.looseCount} loose commits`);
  return { status, tone, duration, started, summary: parts.join(' · '), release, failure };
}

export const DEPLOY_LOG_FIXTURE_STATES = ['list', 'empty', 'failed', 'running', 'mac-failed'] as const;
export type DeployLogFixtureState = (typeof DEPLOY_LOG_FIXTURE_STATES)[number];

export function deployLogFixtureState(value: string | null | undefined): DeployLogFixtureState {
  return (DEPLOY_LOG_FIXTURE_STATES as readonly string[]).includes(value ?? '') ? (value as DeployLogFixtureState) : 'list';
}

const FIXTURE_WORKFLOW = 'https://github.com/warehauscollective/warehaus/actions/runs';

/** Fixture previews of the Deploys tab, newest first. The copy matches the Figma frames. */
export function deployLogFixture(state: DeployLogFixtureState): DeployLogRow[] {
  if (state === 'empty') return [];
  const done: DeployLogRow[] = [
    {
      id: 'fixture-log-3',
      status: 'done',
      step: null,
      convexDone: true,
      sha: '9c1d2e4',
      attempt: 1,
      startedAt: Date.UTC(2026, 10, 28, 15, 2),
      finishedAt: Date.UTC(2026, 10, 28, 15, 6, 41),
      startedBy: 'Peter',
      workflowUrl: `${FIXTURE_WORKFLOW}/3`,
      looseCount: 1,
      failure: null,
      milestones: [
        { id: 'fixture-filters', name: 'Add filters in the project list' },
        { id: 'fixture-iconsax', name: 'Iconsax icons across the Portal' },
      ],
    },
    {
      id: 'fixture-log-2',
      status: 'done',
      step: null,
      convexDone: true,
      sha: '6b0a7f3',
      attempt: 2,
      startedAt: Date.UTC(2026, 10, 27, 20, 14),
      finishedAt: Date.UTC(2026, 10, 27, 20, 18, 12),
      startedBy: 'Peter',
      workflowUrl: `${FIXTURE_WORKFLOW}/2`,
      looseCount: 0,
      failure: null,
      milestones: [{ id: 'fixture-building', name: 'Building indicator on the tile' }],
    },
    {
      id: 'fixture-log-1',
      status: 'done',
      step: null,
      convexDone: true,
      sha: '37c0fcf',
      attempt: 1,
      startedAt: Date.UTC(2026, 10, 27, 14, 30),
      finishedAt: Date.UTC(2026, 10, 27, 14, 33, 52),
      startedBy: 'Peter',
      workflowUrl: `${FIXTURE_WORKFLOW}/1`,
      looseCount: 3,
      failure: null,
      milestones: [],
    },
  ];
  if (state === 'failed') {
    return [
      {
        id: 'fixture-log-4',
        status: 'failed',
        step: 'vercel',
        convexDone: true,
        sha: 'f44c86e',
        attempt: 1,
        startedAt: Date.UTC(2026, 10, 29, 16, 40),
        finishedAt: Date.UTC(2026, 10, 29, 16, 45, 8),
        startedBy: 'Peter',
        workflowUrl: `${FIXTURE_WORKFLOW}/4`,
        looseCount: 2,
        failure: deployFailureLine('vercel', true),
        milestones: [{ id: 'fixture-figma', name: 'Figma Link Update' }],
      },
      ...done,
    ];
  }
  if (state === 'mac-failed') {
    return [
      {
        id: 'fixture-log-4',
        status: 'failed',
        step: 'mac_notarize',
        convexDone: true,
        sha: 'f44c86e',
        attempt: 1,
        startedAt: Date.UTC(2026, 11, 8, 16, 40),
        finishedAt: Date.UTC(2026, 11, 8, 16, 58, 21),
        startedBy: 'Peter',
        workflowUrl: `${FIXTURE_WORKFLOW}/4`,
        looseCount: 0,
        failure: deployFailureLine('mac_notarize', true, ['web', 'mac']),
        milestones: [
          { id: 'fixture-figma', name: 'Figma Link Update' },
          { id: 'fixture-mac', name: 'Mac App Updates' },
        ],
        targets: ['web', 'mac'],
        stepsDone: ['convex', 'vercel', 'mac_build', 'mac_sign'],
        failureReason: FIXTURE_MAC_FAILURE,
        macVersion: '1.5',
      },
      {
        id: 'fixture-log-mac-tests',
        status: 'failed',
        step: 'mac_build',
        convexDone: true,
        sha: 'c9a61d0',
        attempt: 1,
        startedAt: Date.UTC(2026, 11, 8, 11, 5),
        finishedAt: Date.UTC(2026, 11, 8, 11, 12, 47),
        startedBy: 'Peter',
        workflowUrl: `${FIXTURE_WORKFLOW}/5`,
        looseCount: 1,
        failure: deployFailureLine('mac_build', true, ['web', 'mac']),
        milestones: [{ id: 'fixture-mac', name: 'Mac App Updates' }],
        targets: ['web', 'mac'],
        stepsDone: ['convex', 'vercel'],
        failureReason: FIXTURE_MAC_TESTS_FAILURE,
        macVersion: '1.5',
      },
      ...done,
    ];
  }
  if (state === 'running') {
    return [
      {
        id: 'fixture-log-4',
        status: 'running',
        step: 'vercel',
        convexDone: true,
        sha: 'f44c86e',
        attempt: 1,
        startedAt: Date.UTC(2026, 10, 29, 16, 40),
        finishedAt: null,
        startedBy: 'Peter',
        workflowUrl: `${FIXTURE_WORKFLOW}/4`,
        looseCount: 2,
        failure: null,
        milestones: [{ id: 'fixture-figma', name: 'Figma Link Update' }],
      },
      ...done,
    ];
  }
  return done;
}
