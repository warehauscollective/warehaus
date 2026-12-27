/**
 * Rules for the runner: the CLI on a staff Mac that claims a milestone task,
 * opens Claude Code on the milestone branch, and reports back. Pure. No
 * Convex imports. The portal and Convex hold no model API key and make no
 * model call: the runner only starts the official `claude` binary.
 */

import {
  COMPLETE_STATUSES,
  RUN_CAUSES,
  STOP_RUN_PROTOCOL,
  outputTail,
  type BlockedCause,
  type CompleteStatus,
  type RunCause,
} from '@warehaus/runner-protocol';
import { isBlockedTask } from './milestoneTasks';
import { isTaskDone } from './milestoneTaskSet';
import { RUN_SILENT_BLOCK_AFTER_MS } from './buildRun';

export const RUNNER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,39}$/;
export const RUNNER_UNAUTHORIZED = 'Unauthorized';
export const RUNNER_ID_INVALID = 'Runner id must be 2 to 40 lowercase letters, digits or hyphens';
export const RUNNER_RATE_LIMITED = 'Too many requests from this runner. Wait a minute.';
export const RUN_NOT_FOUND = 'Run not found';

/**
 * The runner that holds a claimed run. A queued job has no runner yet
 * (ADR-0015); it reads as the empty string, which matches no runner row
 * and no runner id (RUNNER_ID_PATTERN needs at least two characters).
 */
export function runnerOf(run: { runnerId?: string }): string {
  return run.runnerId ?? '';
}
export const RUN_NOT_YOURS = 'That run belongs to another runner';
export const RUN_ENDED = 'That run has ended';
export const PLAN_NOT_PLANNING = 'That run is not a planning run';

export const RUNNER_RATE_WINDOW_MS = 60_000;
export const RUNNER_RATE_LIMIT = 120;
/** How often a runner row is patched. Calls inside this window do not write. */
export const RUNNER_TOUCH_INTERVAL_MS = 60_000;
/** A runner that has not called in this long reads as offline. */
export const RUNNER_OFFLINE_AFTER_MS = 10 * 60_000;

export function runnerRateDecision(input: {
  windowStart: number | null | undefined;
  count: number | null | undefined;
  now: number;
}): { ok: true; windowStart: number; count: number } | { ok: false; reason: string } {
  const start = input.windowStart ?? 0;
  if (input.now - start >= RUNNER_RATE_WINDOW_MS) return { ok: true, windowStart: input.now, count: 1 };
  const count = (input.count ?? 0) + 1;
  if (count > RUNNER_RATE_LIMIT) return { ok: false, reason: RUNNER_RATE_LIMITED };
  return { ok: true, windowStart: start, count };
}

/**
 * One runner call. The row is patched at most once a minute. A call inside
 * that minute does not write. A stored count already at the limit still
 * rejects until the window rolls.
 */
export function runnerTouchDecision(input: {
  lastSeenAt: number | null | undefined;
  windowStart: number | null | undefined;
  count: number | null | undefined;
  now: number;
}):
  | { ok: true; write: false }
  | { ok: true; write: true; windowStart: number; count: number; lastSeenAt: number }
  | { ok: false; reason: string } {
  const fresh = input.lastSeenAt != null && input.now - input.lastSeenAt < RUNNER_TOUCH_INTERVAL_MS;
  const windowOpen = input.windowStart != null && input.now - input.windowStart < RUNNER_RATE_WINDOW_MS;
  if (fresh && windowOpen) {
    if ((input.count ?? 0) >= RUNNER_RATE_LIMIT) return { ok: false, reason: RUNNER_RATE_LIMITED };
    return { ok: true, write: false };
  }
  const rate = runnerRateDecision({ windowStart: input.windowStart, count: input.count, now: input.now });
  if (!rate.ok) return rate;
  return { ok: true, write: true, windowStart: rate.windowStart, count: rate.count, lastSeenAt: input.now };
}

export function runnerOnline(lastSeenAt: number | null | undefined, now: number): boolean {
  return lastSeenAt != null && now - lastSeenAt < RUNNER_OFFLINE_AFTER_MS;
}

export const RUN_MODES = ['interactive', 'headless'] as const;
export type RunMode = (typeof RUN_MODES)[number];
export const RUN_TOOLS = ['claude_code', 'cursor'] as const;
export type RunTool = (typeof RUN_TOOLS)[number];

export function runMode(value: unknown): RunMode {
  return value === 'headless' ? 'headless' : 'interactive';
}

export function runTool(value: unknown): RunTool {
  return value === 'cursor' ? 'cursor' : 'claude_code';
}

/** The project's build agent. Absent means Claude Code, the existing path. */
export function buildAgent(value: unknown): RunTool {
  return runTool(value);
}

export function runToolLabel(tool: string | null | undefined): string {
  return tool === 'cursor' ? 'Cursor' : 'Claude Code';
}

/** Event types the feed labels. Anything else is stored as `note`. */
export const EVENT_TYPES = ['run', 'tool', 'commit', 'blocked', 'note', 'planning', 'created', 'ready', 'stop', 'failed'] as const;
export type AgentEventType = (typeof EVENT_TYPES)[number];

export function eventType(value: unknown): AgentEventType {
  return typeof value === 'string' && (EVENT_TYPES as readonly string[]).includes(value)
    ? (value as AgentEventType)
    : 'note';
}

export const EVENT_SUMMARY_LIMIT = 240;
export const EVENT_PAYLOAD_LIMIT = 2000;
export const EVENT_SUMMARY_REQUIRED = 'An event needs a short summary';

const SECRET_KEY = /(token|secret|password|passwd|authorization|api[-_]?key|cookie|credential|private[-_]?key|session)/i;
const SECRET_VALUE =
  /(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|whp_[A-Za-z0-9_-]{12,}|xox[baprs]-[A-Za-z0-9-]{10,}|Bearer\s+[A-Za-z0-9._~+/=-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}|key_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/g;

/** Masks anything shaped like a credential. Applied to every stored string. */
export function redactSecrets(text: string): string {
  return text.replace(SECRET_VALUE, '[redacted]');
}

export function eventSummary(value: unknown): { ok: true; summary: string } | { ok: false; reason: string } {
  const text = typeof value === 'string' ? redactSecrets(value.replace(/\s+/g, ' ').trim()) : '';
  if (!text) return { ok: false, reason: EVENT_SUMMARY_REQUIRED };
  return { ok: true, summary: text.length > EVENT_SUMMARY_LIMIT ? `${text.slice(0, EVENT_SUMMARY_LIMIT - 1)}…` : text };
}

function scrub(value: unknown, depth: number): unknown {
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const clean = redactSecrets(value);
    return clean.length > 300 ? `${clean.slice(0, 299)}…` : clean;
  }
  if (depth >= 3) return '[trimmed]';
  if (Array.isArray(value)) return value.slice(0, 10).map((item) => scrub(item, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 20)) {
      // The environment and anything named like a credential never reach storage.
      if (key === 'env' || key === 'environment' || SECRET_KEY.test(key)) continue;
      out[key] = scrub(item, depth + 1);
    }
    return out;
  }
  return null;
}

/**
 * A hook payload, cut down for storage: no environment, no credential-named
 * keys, masked credential-shaped values, shallow, and capped in size. Returns
 * a JSON string, or null when nothing is worth keeping.
 */
export function trimEventPayload(payload: unknown): string | null {
  if (payload == null) return null;
  const scrubbed = scrub(payload, 0);
  if (scrubbed == null) return null;
  let text: string;
  try {
    text = JSON.stringify(scrubbed);
  } catch {
    return null;
  }
  if (!text || text === '{}' || text === '[]' || text === '""') return null;
  if (text.length <= EVENT_PAYLOAD_LIMIT) return text;
  return JSON.stringify({ trimmed: true, preview: text.slice(0, EVENT_PAYLOAD_LIMIT - 60) });
}

/**
 * A milestone created in Planning with no tasks is queued for a planning run,
 * whatever created it. Any other status waits until it enters Planning.
 */
export function planningForNewMilestone(input: { taskCount: number; status: string }): boolean {
  return input.taskCount === 0 && input.status === 'Planning';
}

export const PLANNING_RATE_LIMIT = 3;
export const PLANNING_RATE_WINDOW_MS = 60 * 60 * 1000;
export const PLANNING_RATE_SCAN = 20;
export const PLANNING_RATE_LIMITED = 'Planning is paused. Too many runs this hour.';
export const PLANNING_ALREADY_RUNNING = 'A planning run is already going.';

export type PlanningState = 'queued' | 'running' | 'blocked';

/**
 * One planning run per milestone and iteration. A second enter while that
 * run is queued writes nothing. Tasks that already exist are left alone
 * unless staff press Regenerate. A blocked plan waits for Retry.
 */
export function planningEnqueueDecision(input: {
  status: string;
  taskCount: number;
  planning?: PlanningState | null;
  planningIteration?: number | null;
  iteration: number;
  regenerate?: boolean;
  recentRuns: number;
}): { enqueue: boolean; replace: boolean; reason?: string } {
  if (input.status !== 'Planning') return { enqueue: false, replace: false };
  if (input.planning === 'running') {
    return { enqueue: false, replace: false, ...(input.regenerate ? { reason: PLANNING_ALREADY_RUNNING } : {}) };
  }
  if (input.recentRuns >= PLANNING_RATE_LIMIT) return { enqueue: false, replace: false, reason: PLANNING_RATE_LIMITED };
  if (input.planning === 'blocked' && !input.regenerate) return { enqueue: false, replace: false };
  const queuedHere = input.planning === 'queued' && (input.planningIteration ?? input.iteration) === input.iteration;
  if (queuedHere) return { enqueue: false, replace: false };
  if (input.planning === 'queued') return { enqueue: false, replace: false };
  if (input.regenerate) return { enqueue: true, replace: true };
  if (input.taskCount > 0) return { enqueue: false, replace: false };
  return { enqueue: true, replace: false };
}

export function planningRetryDecision(input: {
  status: string;
  planning?: PlanningState | null;
  recentRuns: number;
}): { ok: true } | { ok: false; reason: string } {
  if (input.status !== 'Planning' || input.planning !== 'blocked') {
    return { ok: false, reason: 'Nothing is waiting to retry.' };
  }
  if (input.recentRuns >= PLANNING_RATE_LIMIT) return { ok: false, reason: PLANNING_RATE_LIMITED };
  return { ok: true };
}

export function taskRetryDecision(task: { status: string; isDone: boolean } | null | undefined): { ok: true } | { ok: false; reason: string } {
  if (!task || !isBlockedTask(task)) return { ok: false, reason: 'That task is not blocked.' };
  return { ok: true };
}

/** How many planning runs in the window, from a bounded newest-first read. */
export function recentPlanningRuns(
  runs: readonly { kind: string; startedAt: number }[],
  now: number,
): number {
  return runs.filter((run) => run.kind === 'planning' && now - run.startedAt < PLANNING_RATE_WINDOW_MS).length;
}

/** A run from a runner older than protocol 4 is blocked after its runner has been quiet this long. A protocol 4 run uses RUN_SILENT_BLOCK_AFTER_MS (15 minutes without a sign of life). */
export const STUCK_RUN_AFTER_MS = 30 * 60_000;
/** Running runs looked at per sweep. */
export const STUCK_RUN_SCAN = 25;

/** A Cursor build still running after this long is blocked for Peter (ADR-0005). No money budget for now. */
export const CURSOR_BUILD_MAX_MS = 2 * 60 * 60_000;
export const CURSOR_BUILD_TOO_LONG = 'The Cursor agent ran for 2 hours without finishing';

export function cursorBuildTooLong(input: { agentStartedAt?: number | null; startedAt: number; now: number }): boolean {
  return input.now - (input.agentStartedAt ?? input.startedAt) >= CURSOR_BUILD_MAX_MS;
}

/**
 * A run from a protocol 4 runner carries its own sign of life (`aliveAt`) and
 * is stuck 15 minutes after the last one. An older run has none and keeps the
 * 30-minute rule on the runner's last call (decision 0014).
 */
export function runIsStuck(input: {
  lastSeenAt: number | null | undefined;
  startedAt: number;
  now: number;
  aliveAt?: number | null;
}): boolean {
  if (input.aliveAt != null) return input.now - input.aliveAt >= RUN_SILENT_BLOCK_AFTER_MS;
  const last = Math.max(input.lastSeenAt ?? 0, input.startedAt);
  return input.now - last >= STUCK_RUN_AFTER_MS;
}

/** The reason a stuck run is blocked with, shown on the task and in its Ask. */
export function stuckRunReason(aliveAt: number | null | undefined): string {
  return aliveAt != null ? STALLED_RUN_REASON : QUIET_RUN_REASON;
}
export const QUIET_RUN_REASON = 'Runner went quiet for 30 minutes';
export const STALLED_RUN_REASON = 'Stalled: no sign of life from the runner for 15 minutes';

/**
 * How long a run the Portal ended on its own still holds the milestone. The
 * runner has not said it stopped, so its process may still be committing.
 */
export const RUN_LEASE_GRACE_MS = 10 * 60_000;
export const RETRY_RUN_ACTIVE = 'A run is still going on this milestone. Retry opens when it ends.';
export const RETRY_RUN_WINDING_DOWN = 'The last run is still winding down. Try Retry again in a few minutes.';

export type LeaseRun = {
  status: string;
  kind: string;
  taskId?: string | null;
  endedAt?: number | null;
  /** When the runner itself said the run was over, or was seen idle after it. */
  settledAt?: number | null;
  /** Cursor cloud agent id. A new build follows this agent instead of starting another. */
  externalId?: string | null;
};

export type RunLease = { held: false } | { held: true; why: 'active' | 'winding_down'; until: number | null };

/**
 * One run's hold on its milestone. A running run holds it. A run the runner
 * closed itself, or one that succeeded, holds nothing. A run the Portal
 * closed (the stuck sweep) holds it for a grace window, unless the runner
 * settles it sooner. A Cursor build with an agent id holds nothing after it
 * ends, because the next build follows that same agent.
 */
export function runLease(run: LeaseRun, now: number): RunLease {
  if (run.status === 'running') return { held: true, why: 'active', until: null };
  if (run.status === 'succeeded' || run.settledAt != null) return { held: false };
  if (run.kind === 'build' && run.externalId) return { held: false };
  if (run.endedAt == null) return { held: false };
  const until = run.endedAt + RUN_LEASE_GRACE_MS;
  return now < until ? { held: true, why: 'winding_down', until } : { held: false };
}

/**
 * Whether staff may Retry now. A milestone retry (a blocked plan or a held
 * Cursor build) waits on every recent run. A task retry waits on that task's
 * own runs and on a build, never on another task's run: the claim already
 * keeps one run per milestone, so the retried task just queues behind it.
 */
export function retryLeaseDecision(input: {
  runs: readonly LeaseRun[];
  taskId?: string | null;
  now: number;
}): { ok: true } | { ok: false; reason: string; until: number | null } {
  let windingUntil: number | null = null;
  for (const run of input.runs) {
    if (input.taskId && run.kind !== 'build' && run.taskId !== input.taskId) continue;
    const lease = runLease(run, input.now);
    if (!lease.held) continue;
    if (lease.why === 'active') return { ok: false, reason: RETRY_RUN_ACTIVE, until: null };
    windingUntil = Math.max(windingUntil ?? 0, lease.until ?? 0);
  }
  if (windingUntil != null) return { ok: false, reason: RETRY_RUN_WINDING_DOWN, until: windingUntil };
  return { ok: true };
}

/**
 * The Cursor agent a new build should follow instead of starting another:
 * the newest build run that ran, when staff retried it (cancelled), the runner never
 * reported its agent finished, and it has an agent id. Otherwise null.
 */
export function cursorAgentToResume<T extends LeaseRun & { externalUrl?: string | null }>(
  runs: readonly T[],
): { externalId: string; externalUrl: string | null } | null {
  // A queued build job (ADR-0015) has not run, so it has no agent to follow.
  const latest = runs.find((run) => run.kind === 'build' && run.status !== 'queued');
  if (!latest || latest.status !== 'cancelled' || latest.settledAt != null || !latest.externalId) return null;
  return { externalId: latest.externalId, externalUrl: latest.externalUrl ?? null };
}

export { COMPLETE_STATUSES, type BlockedCause, type CompleteStatus, type RunCause };
export const COMPLETE_STATUS_INVALID = 'Status must be done, blocked, or failed';
export const BLOCKED_NEEDS_REASON = 'Say what the task is blocked on';
export const COMMIT_SHA_INVALID = 'Commit must be a git SHA';

/**
 * What finishing a task run writes. `blocked` and `failed` both leave the task
 * Blocked with a reason and a Blocked cause; neither puts it back in To do.
 */
export function completeDecision(input: {
  status: unknown;
  commitSha?: unknown;
  reason?: unknown;
  cause?: unknown;
  output?: unknown;
}):
  | {
      ok: true;
      status: CompleteStatus;
      commitSha: string | null;
      reason: string | null;
      /** Null on a done run. */
      cause: RunCause | null;
      /** The end of the agent's output. Only ever set with cause `failed`. */
      output: string | null;
      task: { status: string; isDone: boolean };
      run: 'succeeded' | 'failed';
    }
  | { ok: false; reason: string } {
  if (typeof input.status !== 'string' || !(COMPLETE_STATUSES as readonly string[]).includes(input.status)) {
    return { ok: false, reason: COMPLETE_STATUS_INVALID };
  }
  const status = input.status as CompleteStatus;
  const sha = typeof input.commitSha === 'string' ? input.commitSha.trim().toLowerCase() : '';
  if (sha && !/^[0-9a-f]{7,40}$/.test(sha)) return { ok: false, reason: COMMIT_SHA_INVALID };
  const reason = typeof input.reason === 'string' ? redactSecrets(input.reason.replace(/\s+/g, ' ').trim()).slice(0, 240) : '';
  if (status === 'blocked' && !reason) return { ok: false, reason: BLOCKED_NEEDS_REASON };
  if (status === 'done') {
    return {
      ok: true,
      status,
      commitSha: sha || null,
      reason: null,
      cause: null,
      output: null,
      task: { status: 'Done', isDone: true },
      run: 'succeeded',
    };
  }
  const cause = runCause(status, input.cause);
  return {
    ok: true,
    status,
    commitSha: sha || null,
    reason: status === 'blocked' ? reason : reason || 'The run failed',
    cause,
    output: cause === 'failed' ? failureOutput(input.output) : null,
    task: { status: 'Blocked', isDone: false },
    run: 'failed',
  };
}

/**
 * The cause a run that is not done reports. A runner older than protocol 5
 * sends none: its `blocked` was Claude's own note, so Needs input, and its
 * `failed` is Failed. `stalled` is never taken from a runner.
 */
export function runCause(status: 'blocked' | 'failed', value: unknown): RunCause {
  if (typeof value === 'string' && (RUN_CAUSES as readonly string[]).includes(value)) return value as RunCause;
  return status === 'blocked' ? 'needs_input' : 'failed';
}

/** The stored end of a failed run's output: the last 4 KB, credentials masked. Null when there is none. */
export function failureOutput(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  // Cut first so the mask sees what is kept, then again in case a mask grew it.
  return outputTail(redactSecrets(outputTail(value))) || null;
}

export const RERUN_ANSWER_LIMIT = 2000;
export const RERUN_ANSWER_REQUIRED = 'Write your answer first.';
export const RERUN_NOT_NEEDS_INPUT = 'That task is not waiting on an answer.';

/** Staff's answer for the next run's prompt: trimmed, credentials masked, cut to the limit. */
export function rerunAnswerText(value: unknown): { ok: true; answer: string } | { ok: false; reason: string } {
  const text = typeof value === 'string' ? redactSecrets(value.trim()).slice(0, RERUN_ANSWER_LIMIT) : '';
  return text ? { ok: true, answer: text } : { ok: false, reason: RERUN_ANSWER_REQUIRED };
}

export const STOP_NO_RUN = 'No run is going on that task.';
export const STOP_RUNNER_TOO_OLD = 'That runner cannot be stopped from the Portal. Update the runner first.';
export const STOP_KIND_INVALID = 'Only a task run can be stopped.';

/**
 * Whether staff may stop a run. Only a running run of a kind that can be
 * stopped (a task by default; a deploy diagnosis passes its own kind), and only
 * on a runner that honours stop (protocol 5): an older runner would keep working.
 */
export function stopRunDecision(input: {
  run: { status: string; kind: string } | null | undefined;
  runnerProtocol: number | null | undefined;
  kind?: 'task' | 'deploy_resolve';
}): { ok: true } | { ok: false; reason: string } {
  if (!input.run || input.run.status !== 'running') return { ok: false, reason: STOP_NO_RUN };
  if (input.run.kind !== (input.kind ?? 'task')) return { ok: false, reason: STOP_KIND_INVALID };
  if ((input.runnerProtocol ?? 0) < STOP_RUN_PROTOCOL) return { ok: false, reason: STOP_RUNNER_TOO_OLD };
  return { ok: true };
}

/** The reason a stopped task carries. */
export function stoppedReason(by: string): string {
  return `Stopped by ${by}`;
}

export const RELEASE_KIND_INVALID = 'Only a task, planning, design check, grilling or deploy diagnosis run can be handed back';
export const RELEASE_DEFAULT_REASON = 'The runner handed the run back';

/**
 * Why a run was handed back, for the feed and the run row: the runner's own
 * words, masked and cut down, or a plain default. A release is not a failure,
 * so it never blocks the task and never leaves an Ask.
 */
export function releaseReason(value: unknown): string {
  const summary = eventSummary(typeof value === 'string' && value.trim() ? value : RELEASE_DEFAULT_REASON);
  return summary.ok ? summary.summary : RELEASE_DEFAULT_REASON;
}

/** `milestone/<slug>`: lowercase words from the name, at most 48 characters. */
export function milestoneBranch(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[^\x00-\x7F]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return `milestone/${slug || 'untitled'}`;
}

/** A GitHub pull request link, or null. Nothing else is stored as the milestone's pull request. */
export function pullRequestUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d{1,7}$/.exec(value.trim());
  return match ? match[0] : null;
}

export function shortSha(sha: string | null | undefined): string | null {
  const value = sha?.trim() ?? '';
  return value ? value.slice(0, 7) : null;
}

export const FEED_PAGE = 20;
export const FEED_MAX = 200;

/** Rows the feed asks for. Starts at 20 and grows by 20 with Load earlier, up to 200. */
export function feedLimit(value: number | null | undefined): number {
  if (value == null || !Number.isFinite(value)) return FEED_PAGE;
  return Math.min(FEED_MAX, Math.max(FEED_PAGE, Math.floor(value)));
}

export const FEED_LABEL: Record<AgentEventType, string> = {
  run: 'RUN',
  tool: 'TOOL',
  commit: 'COMMIT',
  blocked: 'BLOCKED',
  note: 'NOTE',
  planning: 'PLANNING',
  created: 'CREATED',
  ready: 'READY',
  stop: 'STOP',
  failed: 'FAILED',
};

/** `owner/name` on GitHub. */
export const AGENT_REPO_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
export const AGENT_REPO_INVALID = 'Use a GitHub repository as owner/name';
export const RUNNER_NEEDS_REPO = 'Tell the runner which repository it serves';

/** A stored repo setting, or null. Compared without regard to case, as GitHub does. */
export function agentRepo(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  return AGENT_REPO_PATTERN.test(text) ? text.toLowerCase() : null;
}

/** The repositories a runner says it serves. Bad entries are dropped. At most 10. */
export function runnerRepos(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  const repos: string[] = [];
  for (const item of list) {
    const repo = agentRepo(item);
    if (repo && !repos.includes(repo)) repos.push(repo);
    if (repos.length >= 10) break;
  }
  return repos;
}

/**
 * Fail safe: a runner is handed work only for a project that names its
 * repository, and only when the runner serves that repository.
 */
export function projectServedBy(project: { agentRepo?: string | null } | null | undefined, repos: readonly string[]): boolean {
  const repo = agentRepo(project?.agentRepo);
  return repo != null && repos.includes(repo);
}

export const LOCAL_PREVIEW_DEFAULT = 'http://localhost:3100/';

export function localPreviewCommand(branch: string): string {
  return `npm run preview:pr -- ${branch}`;
}

/**
 * The note left for Peter when a milestone is ready for review. He approves
 * from the local preview. The Vercel preview is for staff and is not named here.
 */
export function approvalNote(input: {
  milestoneName: string;
  iteration: number;
  branch: string;
  prUrl?: string | null;
  prNumber?: number | null;
  localPreviewUrl: string;
}): string {
  const pull = input.prUrl ?? (input.prNumber != null ? `PR #${input.prNumber}` : 'No pull request yet');
  return [
    `${input.milestoneName} · Iteration ${input.iteration} is Ready to Ship and needs your review.`,
    `Pull request: ${pull}`,
    `Local preview: run \`${localPreviewCommand(input.branch)}\`, then open ${input.localPreviewUrl} (your Mac, shared dev Convex, test data).`,
    'Reply approve, or request changes with your notes. Approve records the decision. Merge and deploy stay separate steps.',
  ].join('\n');
}

export function blockedNote(input: { milestoneName: string; taskOrder: string; taskName: string; reason: string; runnerId: string }): string {
  return [
    `${input.milestoneName} · Task ${input.taskOrder} is blocked and needs you.`,
    `Task: ${input.taskName}`,
    `Blocked on: ${input.reason}`,
    `Runner ${input.runnerId} stopped on this task. The milestone stays in Building until it is unblocked.`,
  ].join('\n');
}

export function planningBlockedNote(input: { milestoneName: string; reason: string }): string {
  return [
    `${input.milestoneName} is blocked in Planning and needs you.`,
    `Blocked on: ${input.reason}`,
    'Retry in the Portal when it can be planned again. The milestone stays in Planning.',
  ].join('\n');
}

export type BuildTaskState = 'queued' | 'claimed' | 'in_progress' | 'done' | 'blocked';

/** Live task state while a milestone is Building: a view of `taskState`, with open split by claim and status. */
export function buildTaskState(task: { status: string; isDone: boolean; claimedBy?: string | null }): BuildTaskState {
  if (isTaskDone(task)) return 'done';
  if (isBlockedTask(task)) return 'blocked';
  if (/in[\s_-]*progress/i.test(task.status)) return 'in_progress';
  if (task.claimedBy) return 'claimed';
  return 'queued';
}

/** A Cursor agent link. Anything else is refused, so a model cannot store an arbitrary URL. */
export function cursorAgentUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^https:\/\/cursor\.com\/agents\/[A-Za-z0-9_-]{8,80}$/.exec(value.trim());
  return match ? match[0] : null;
}

/**
 * Commits the Cursor agent pushed, matched to tasks by the `Portal-Task:`
 * trailer. The first matching commit for a task wins. Unknown tasks are ignored.
 */
export function mapCursorCommits(
  commits: readonly { sha?: unknown; message?: unknown }[],
  tasks: readonly { id: string }[],
): { taskId: string; commitSha: string }[] {
  const wanted = new Set(tasks.map((task) => task.id));
  const done: { taskId: string; commitSha: string }[] = [];
  for (const commit of commits) {
    const sha = typeof commit.sha === 'string' ? commit.sha.trim().toLowerCase() : '';
    const message = typeof commit.message === 'string' ? commit.message : '';
    const match = /Portal-Task:\s*([A-Za-z0-9:_-]{4,120})/.exec(message);
    if (!match || !wanted.has(match[1]) || !/^[0-9a-f]{7,40}$/.test(sha)) continue;
    if (done.some((row) => row.taskId === match[1])) continue;
    done.push({ taskId: match[1], commitSha: sha });
  }
  return done;
}

/**
 * Parallel runs. A runner holds at most this many open runs at once, each on
 * a different milestone. One run per milestone stays the rule: tasks on a
 * milestone share one branch.
 */
export const RUNNER_MAX_SLOTS = 4;
export const RUNNER_BUSY = 'Every run slot on this runner is in use.';

/** The slots a claim asks for. A runner that sends none (protocol 2) has one. */
export function runnerSlots(raw: unknown): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : 1;
  return Math.min(RUNNER_MAX_SLOTS, Math.max(1, n));
}

/** The run ids the runner says it is working on, deduplicated and capped. */
export function heldRunIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const ids = raw.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 64);
  return [...new Set(ids)].slice(0, RUNNER_MAX_SLOTS * 2);
}

/**
 * What a claim does with the runner's open runs. An open run the runner did
 * not list is one it lost track of (it restarted, or a Cursor build came back
 * to be followed again): hand that back first, oldest first. Otherwise the
 * runner gets new work only while it has a free slot.
 */
export function openRunDecision(input: { open: string[]; held: string[]; slots: number }): { resume: string | null; full: boolean } {
  const held = new Set(input.held);
  const resume = input.open.find((id) => !held.has(id)) ?? null;
  const inUse = input.open.filter((id) => held.has(id)).length;
  return { resume, full: inUse >= input.slots };
}

/**
 * A model or effort name, as the runner checks `RUNNER_MODEL` (its
 * MODEL_PATTERN in tools/runner/src/lib.mjs): `claude-opus-5-5`, `opus`,
 * `claude-opus-5-5[1m]`.
 */
export const RUN_MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,99}$/;
export const RUN_AGENT_INVALID =
  'agent has to be { model, effort, usage } with a model name and usage counts of zero or more within bounds';

/** What a closed run keeps of its agent. Staff only: no client query reads it. */
export type RunUsage = {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  costUsd?: number;
  durationMs?: number;
  turns?: number;
};
export type RunAgentPatch = { model?: string; effort?: string; usage?: RunUsage };

const TOKEN_MAX = 1_000_000_000;
/** The wire name (runner protocol 7), the stored name, its upper bound, and whether it is a whole number. */
const USAGE_FIELDS: ReadonlyArray<readonly [string, keyof RunUsage, number, boolean]> = [
  ['inputTokens', 'inputTokens', TOKEN_MAX, true],
  ['outputTokens', 'outputTokens', TOKEN_MAX, true],
  ['cacheReadInputTokens', 'cacheReadTokens', TOKEN_MAX, true],
  ['cacheCreationInputTokens', 'cacheWriteTokens', TOKEN_MAX, true],
  ['costUsd', 'costUsd', 10_000, false],
  // A run never lasts a week.
  ['durationMs', 'durationMs', 7 * 24 * 60 * 60 * 1000, false],
  ['numTurns', 'turns', 100_000, true],
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Checks the `agent` a run's result carries (protocol 7) and turns it into
 * the fields written in the same patch that closes the run. Absent is fine
 * (an older runner sends nothing) and writes nothing. A model or effort that
 * is not a name, or a count that is not a number from zero to its bound, is
 * refused. The stored model is the one Claude reported using, else the one
 * the run was started with.
 */
export function runAgentPatch(agent: unknown): { ok: true; patch: RunAgentPatch } | { ok: false; reason: string } {
  if (agent === undefined || agent === null) return { ok: true, patch: {} };
  if (!isPlainObject(agent)) return { ok: false, reason: RUN_AGENT_INVALID };
  const name = (value: unknown): { ok: boolean; value?: string } => {
    if (value === undefined) return { ok: true };
    return typeof value === 'string' && RUN_MODEL_PATTERN.test(value) ? { ok: true, value } : { ok: false };
  };
  const model = name(agent.model);
  const effort = name(agent.effort);
  if (!model.ok || !effort.ok) return { ok: false, reason: RUN_AGENT_INVALID };
  let usedModel: string | undefined;
  let usage: RunUsage | undefined;
  if (agent.usage !== undefined) {
    if (!isPlainObject(agent.usage)) return { ok: false, reason: RUN_AGENT_INVALID };
    const used = name(agent.usage.model);
    if (!used.ok) return { ok: false, reason: RUN_AGENT_INVALID };
    usedModel = used.value;
    const counts: RunUsage = {};
    for (const [wire, stored, max, whole] of USAGE_FIELDS) {
      const value = agent.usage[wire];
      if (value === undefined) continue;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max || (whole && !Number.isInteger(value))) {
        return { ok: false, reason: RUN_AGENT_INVALID };
      }
      counts[stored] = value;
    }
    if (Object.keys(counts).length) usage = counts;
  }
  const storedModel = usedModel ?? model.value;
  return {
    ok: true,
    patch: {
      ...(storedModel ? { model: storedModel } : {}),
      ...(effort.value ? { effort: effort.value } : {}),
      ...(usage ? { usage } : {}),
    },
  };
}

/** Runs one usage total reads. A milestone rarely has more; the total says when it was cut. */
export const USAGE_RUN_SCAN = 200;
/** A runner's recent runs on its usage card. */
export const RUNNER_USAGE_RUNS = 20;

export type UsageTotals = {
  runs: number;
  /** Runs that reported usage: the averages divide by this. */
  measured: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  durationMs: number;
  turns: number;
};

export function emptyUsageTotals(): UsageTotals {
  return { runs: 0, measured: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0, durationMs: 0, turns: 0 };
}

/** Adds one run to a total. A run with no usage counts as a run only. */
export function addUsage(total: UsageTotals, usage: RunUsage | undefined): UsageTotals {
  total.runs += 1;
  if (!usage) return total;
  total.measured += 1;
  total.inputTokens += usage.inputTokens ?? 0;
  total.outputTokens += usage.outputTokens ?? 0;
  total.cacheReadTokens += usage.cacheReadTokens ?? 0;
  total.cacheWriteTokens += usage.cacheWriteTokens ?? 0;
  total.costUsd += usage.costUsd ?? 0;
  total.durationMs += usage.durationMs ?? 0;
  total.turns += usage.turns ?? 0;
  return total;
}

/** Per-run averages over the runs that reported usage. Null when none did. */
export function usageAverages(total: UsageTotals): Omit<UsageTotals, 'runs' | 'measured'> | null {
  if (total.measured === 0) return null;
  const n = total.measured;
  return {
    inputTokens: total.inputTokens / n,
    outputTokens: total.outputTokens / n,
    cacheReadTokens: total.cacheReadTokens / n,
    cacheWriteTokens: total.cacheWriteTokens / n,
    costUsd: total.costUsd / n,
    durationMs: total.durationMs / n,
    turns: total.turns / n,
  };
}

/** Runs the milestone run feed lists, newest first, each with its model and usage. */
export const FEED_RUNS = 5;

export type RunKind = 'planning' | 'task' | 'build' | 'design_check' | 'grilling' | 'deploy_resolve' | 'assist';

/** The kind column of a run row. A task run and a Cursor build are both a build. */
export const RUN_KIND_LABEL: Record<RunKind, string> = {
  planning: 'PLAN',
  task: 'BUILD',
  build: 'BUILD',
  design_check: 'DESIGN CHECK',
  grilling: 'GRILL',
  deploy_resolve: 'DIAGNOSE',
  assist: 'ASSIST',
};

/**
 * A run row's title: `Task 04 · Build milestone overview`, `Plan · <milestone>`
 * or `Design check · Ready to Ship screens`. A build with no task names the
 * milestone.
 */
export function runTitle(input: {
  kind: RunKind;
  task?: { name: string; milestoneOrder?: number | null } | null;
  milestoneName?: string | null;
}): string {
  if (input.kind === 'design_check') return 'Design check · Ready to Ship screens';
  if (input.kind === 'planning') return `Plan · ${input.milestoneName ?? 'Milestone'}`;
  if (input.kind === 'grilling') return `Grill · ${input.milestoneName ?? 'Project'}`;
  if (input.kind === 'deploy_resolve') return 'Diagnose · Failed deploy';
  if (input.kind === 'assist') return 'Assist · Milestone form';
  if (input.task) return `Task ${String((input.task.milestoneOrder ?? 0) + 1).padStart(2, '0')} · ${input.task.name}`;
  return `Build · ${input.milestoneName ?? 'Milestone'}`;
}

/** One run row as staff see it in the run feed and the runner status modal. */
export type RunRow = {
  runId: string;
  /** Null on a project grilling run and a deploy diagnosis, which have no milestone. */
  milestoneId: string | null;
  kind: RunKind;
  status: string;
  title: string;
  startedAt: number;
  endedAt: number | null;
  model: string | null;
  effort: string | null;
  usage: RunUsage | null;
};
