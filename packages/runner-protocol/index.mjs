/**
 * Runner protocol: the one place the build runner (tools/runner) and the
 * portal's /agent routes (apps/portal/convex/agentHttp.ts) agree on the wire.
 * ADR-0001 decisions are unchanged; this only stops each rule being written
 * twice. Plain ESM with no imports, so the runner loads it with no build.
 */

/** Every /agent route the runner calls. */
export const RUNNER_PATHS = Object.freeze({
  claim: '/agent/claim',
  events: '/agent/events',
  tasks: '/agent/tasks',
  complete: '/agent/complete',
  // Hands a task or planning run back untouched: Claude hit the account usage limit.
  release: '/agent/release',
  build: '/agent/build',
  ping: '/agent/ping',
  unpair: '/agent/unpair',
  // The runner's word on one merged milestone branch: cleaned, or kept with why.
  branchCleanup: '/agent/branch-cleanup',
  // A grilling turn's result: the next round of questions, or done with its summary. Saves can ride on either.
  grillRound: '/agent/grill-round',
  // Protocol 8: the state of a milestone's automatic local preview, sent only when it changes.
  localPreview: '/agent/local-preview',
  // Protocol 10: the Runner setup check for one claimed milestone's repository. Missing setup opens the setup Ask.
  runnerSetup: '/agent/runner-setup',
  // Protocol 11 (ADR-0015 decision 9): one report for every job kind, with its job id, attempt and outcome.
  report: '/agent/report',
});

/** The latest runner app build. The app asks between runs, with its runner secret. */
export const RUNNER_APP_RELEASE_PATH = '/agent/app-release';

/**
 * The Portal page the runner app opens to pair: any Portal page with
 * `?runnerPair=<code>` opens Confirm pairing with the code filled in, for a
 * signed-in staff member. The code is not a secret: confirming it is.
 */
export const RUNNER_PAIR_QUERY = 'runnerPair';

/** `https://portal.example/?runnerPair=K7QM-4XPA` from a Portal origin and a code. */
export function runnerPairUrl(portalOrigin, code) {
  const url = new URL('/', portalOrigin);
  url.searchParams.set(RUNNER_PAIR_QUERY, String(code).trim().toUpperCase());
  return url.toString();
}

/** Pairing a new runner. These two routes take no runner token. */
export const RUNNER_PAIR_PATHS = Object.freeze({
  start: '/agent/pair/start',
  poll: '/agent/pair/poll',
});

/**
 * The wire version this runner speaks, sent on every call as
 * `X-Runner-Protocol`. The Portal refuses claims from a registered runner
 * below `RUNNER_PROTOCOL_MIN` and shows "Runner out of date". A runner that
 * sends no header is version 1. Version 3 adds parallel runs: a claim sends
 * `slots` and the run ids it `held`s. Version 4 adds signs of life: pings send
 * `held` too, and the Portal stamps each held run so a run whose runner stops
 * answering shows Stalled after 5 minutes. Version 5 adds run troubleshooting:
 * a task result carries its `cause` and, on failure, the last output; and the
 * answer to a claim or a ping can list runs to `stop`. Version 6 adds the
 * design check: a claim can answer with a `design_check` job. Version 7 adds
 * run usage: a task result, a plan, a failed plan, a released run and a design
 * check carry `agent`, the model and effort the run used and, when Claude
 * reported it, its tokens, cost and time. Version 8 adds automatic local
 * previews: claim and ping answers list the `previews` the runner hosts, and
 * it reports each one's state on `/agent/local-preview` when it changes.
 * Version 9 adds usage limits (ADR-0012): a ping carries `usage`, the plan
 * limits used by the Claude and Cursor accounts signed in on the runner's Mac,
 * cleaned by `usageLimitsReport`. The Portal stores it on the runner record
 * for the Runner chip's staff-only usage hover.
 * Version 10 adds the setup check: after it claims a milestone, the runner
 * reads the repository's Runner setup (files only) and sends the result on
 * `/agent/runner-setup`, cleaned by `runnerSetupReport`. Missing setup opens
 * the setup Ask; a later report that passes closes it.
 * Version 11 claims from the runner job queue (ADR-0015): the claim answer
 * names its `jobId` and `attempt`, and every result, Cursor build step, usage
 * release and assist answer goes to `/agent/report` with them (see jobRef).
 * Milestone form assist jobs come from the claim too, outside the run slots.
 * Version 2 still works, one run at a time.
 */
export const RUNNER_PROTOCOL_VERSION = 11;
/** The first version that honours `stop`. The Portal offers Stop run only on a run from such a runner. */
export const STOP_RUN_PROTOCOL = 5;
/** The first version that takes a design check. An older runner is never handed one. */
export const DESIGN_CHECK_PROTOCOL = 6;
/** The first version that sends `agent` with a run's result. */
export const RUN_USAGE_PROTOCOL = 7;
/** The first version that hosts automatic local previews. An older runner gets the default link and the command. */
export const LOCAL_PREVIEW_PROTOCOL = 8;
/** The first version whose pings carry `usage`. An older runner shows "Update the runner to see usage". */
export const USAGE_LIMITS_PROTOCOL = 9;
/** The first version that sends the setup check. An older runner raises no setup Ask. */
export const RUNNER_SETUP_PROTOCOL = 10;
/**
 * The first version that can work a grilling turn. Grilling shipped on
 * version 7 and is switched on by `grilling: true` on a claim, not a new
 * version, so a runner below this is never handed one.
 */
export const GRILLING_PROTOCOL = 7;
/**
 * The first version that claims from the runner job queue (ADR-0015): the
 * claim reads queued jobs by kind, and assist jobs come through it. A runner
 * below it keeps the scanning claim for one release.
 */
export const JOB_QUEUE_PROTOCOL = 11;
export const RUNNER_PROTOCOL_MIN = 2;
export const RUNNER_PROTOCOL_HEADER = 'x-runner-protocol';

/** The token, cost and time counts a run's `usage` may carry. */
export const RUN_USAGE_COUNTS = Object.freeze([
  'inputTokens',
  'outputTokens',
  'cacheReadInputTokens',
  'cacheCreationInputTokens',
  'costUsd',
  'durationMs',
  'numTurns',
]);
const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,99}$/;

/**
 * Tidies what a run reports about its agent: `{ model, effort, usage? }`.
 * `usage` is `{ model?, inputTokens?, outputTokens?, cacheReadInputTokens?,
 * cacheCreationInputTokens?, costUsd?, durationMs?, numTurns? }`: counts that
 * are not finite numbers of zero or more are dropped. Returns null when there
 * is no model and no effort to report.
 */
export function runAgent(input) {
  if (!input || typeof input !== 'object') return null;
  const name = (value) => (typeof value === 'string' && AGENT_NAME.test(value.trim()) ? value.trim() : undefined);
  const model = name(input.model);
  const effort = name(input.effort);
  if (!model && !effort) return null;
  let usage;
  if (input.usage && typeof input.usage === 'object' && !Array.isArray(input.usage)) {
    usage = {};
    const usedModel = name(input.usage.model);
    if (usedModel) usage.model = usedModel;
    for (const key of RUN_USAGE_COUNTS) {
      const value = input.usage[key];
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) usage[key] = value;
    }
  }
  return { ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(usage ? { usage } : {}) };
}

function withAgent(body, agent) {
  const tidy = runAgent(agent);
  return tidy ? { ...body, agent: tidy } : body;
}

/**
 * Every job a claim can hand out. `planning` drafts a milestone's tasks,
 * `task` works one task, `build` follows the one Cursor agent on a milestone,
 * and `design_check` is the Product Design Lead check (decision 0021): the
 * build of a visual milestone at Ready to Ship, compared with its Figma
 * screens. `none` is the answer when there is nothing to do.
 */
export const RUN_KINDS = Object.freeze(['planning', 'task', 'build', 'design_check', 'grilling', 'deploy_resolve']);
export const DESIGN_CHECK_KIND = 'design_check';
/**
 * A grilling turn: the runner reads a grilling session's target, the project
 * context and the questions and answers so far, then reports the next round
 * of questions or that the session is done. Only a runner that sends
 * `grilling: true` with its claim is handed one; an older runner never is.
 */
export const GRILLING_KIND = 'grilling';
/**
 * Resolve with Claude on a failed Deploy to main run: the runner reads the
 * failure and reports a diagnosis. It never deploys, retries or merges. Only a
 * runner that sends `deployResolve: true` with its claim is handed one.
 */
export const DEPLOY_RESOLVE_KIND = 'deploy_resolve';
/**
 * Milestone form AI assist (ADR-0015 decision 8). A protocol 11 claim can
 * answer with one, outside the run slots: it is not a run kind, takes no slot
 * and no checkout, and its answer goes to `/agent/report` (see assistOutcome).
 */
export const ASSIST_KIND = 'assist';

/**
 * Where a run's result goes. A protocol 11 claim names the run's queue job and
 * attempt: the result goes to the one report route with them. Without both (a
 * Portal that predates the queue) it goes to the run's old per-kind route.
 * Returns `{ runId, jobId?, attempt? }` for the client's report methods.
 */
export function jobRef(work) {
  const runId = work?.runId;
  const jobId = typeof work?.jobId === 'string' && work.jobId ? work.jobId : '';
  const attempt = work?.attempt;
  return jobId && Number.isInteger(attempt) && attempt >= 1 ? { runId, jobId, attempt } : { runId };
}

/** The outcome of an assist job for `/agent/report`: `answered` with its text, else `failed` with why. */
export function assistOutcome(result) {
  const text = typeof result?.text === 'string' ? result.text.trim() : '';
  if (text) return { status: 'answered', text };
  const error = typeof result?.error === 'string' && result.error.trim() ? result.error.trim() : 'No answer';
  return { status: 'failed', error };
}

/**
 * What a diagnosis says went wrong: `transient` (press Retry as it is),
 * `operator` (Peter has to do something by hand first, in `manualSteps`), or
 * `code_fix` (the code on `main` has to change, as `plan` says, in about the
 * `expectedFiles`).
 */
export const DEPLOY_DIAGNOSIS_CATEGORIES = Object.freeze(['transient', 'operator', 'code_fix']);
/** The most characters in a diagnosis's summary and next action. Longer text is cut. */
export const DEPLOY_DIAGNOSIS_SUMMARY_MAX = 1000;
export const DEPLOY_DIAGNOSIS_ACTION_MAX = 400;
/** The most characters in a code fix's plan. Longer text is cut. Line breaks are kept. */
export const DEPLOY_DIAGNOSIS_PLAN_MAX = 4000;
/** The most files a code fix names, and characters in each path. Further files are dropped. */
export const DEPLOY_DIAGNOSIS_FILES_MAX = 20;
export const DEPLOY_DIAGNOSIS_FILE_MAX = 200;
/** The most manual steps, and characters in each. Further steps are dropped. */
export const DEPLOY_DIAGNOSIS_STEPS_MAX = 10;
export const DEPLOY_DIAGNOSIS_STEP_MAX = 400;

const cutText = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** A repository-relative path, or '' for anything else: absolute, `..`, a URL, or not a string. */
function repoPath(value) {
  const path = oneLine(value).replace(/^\.\//, '');
  if (!path || path.length > DEPLOY_DIAGNOSIS_FILE_MAX || path.startsWith('/') || /^[a-z]+:/i.test(path)) return '';
  if (path.split('/').some((part) => part === '..' || part === '')) return '';
  return path;
}

/** Plain lines from a list of strings: trimmed, one line each, cut, empty ones dropped, at most `count`. */
function lines(value, count, max, tidy = (line) => line) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    const line = tidy(oneLine(item));
    if (line && !out.includes(line)) out.push(cutText(line, max));
    if (out.length === count) break;
  }
  return out;
}

/** A step without the number the model put in front of it: the Portal numbers them. */
const unnumbered = (line) => line.replace(/^(?:step\s*)?\d+[.):]\s*/i, '').trim();

/**
 * Checks and tidies a deploy diagnosis: `{ category, summary, nextAction }`,
 * plus `plan` and `expectedFiles` on a `code_fix` and `manualSteps` on an
 * `operator`. A code fix needs a plan and an operator diagnosis needs at least
 * one step; the other fields are dropped for the other categories. Both sides
 * use it: the runner before it sends, the Portal before it stores.
 * Returns `{ ok: true, diagnosis }` or `{ ok: false, error }`.
 */
export function deployDiagnosis(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'A diagnosis is an object' };
  if (!DEPLOY_DIAGNOSIS_CATEGORIES.includes(input.category)) {
    return { ok: false, error: `The category is one of ${DEPLOY_DIAGNOSIS_CATEGORIES.join(', ')}` };
  }
  const cut = (value, max) => cutText(oneLine(value), max);
  const summary = cut(input.summary, DEPLOY_DIAGNOSIS_SUMMARY_MAX);
  if (!summary) return { ok: false, error: 'A diagnosis says what went wrong' };
  const nextAction = cut(input.nextAction, DEPLOY_DIAGNOSIS_ACTION_MAX);
  if (!nextAction) return { ok: false, error: 'A diagnosis says what to do next' };
  const diagnosis = { category: input.category, summary, nextAction };
  if (input.category === 'code_fix') {
    const plan = typeof input.plan === 'string' ? cutText(input.plan.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), DEPLOY_DIAGNOSIS_PLAN_MAX) : '';
    if (!plan) return { ok: false, error: 'A code fix says what it will change (plan)' };
    const expectedFiles = lines(input.expectedFiles, DEPLOY_DIAGNOSIS_FILES_MAX, DEPLOY_DIAGNOSIS_FILE_MAX, repoPath);
    return { ok: true, diagnosis: { ...diagnosis, plan, expectedFiles } };
  }
  if (input.category === 'operator') {
    const manualSteps = lines(input.manualSteps, DEPLOY_DIAGNOSIS_STEPS_MAX, DEPLOY_DIAGNOSIS_STEP_MAX, unnumbered);
    if (manualSteps.length === 0) return { ok: false, error: 'A diagnosis that needs Peter lists the steps (manualSteps)' };
    return { ok: true, diagnosis: { ...diagnosis, manualSteps } };
  }
  return { ok: true, diagnosis };
}

/** Whether a claim's answer is a job this protocol knows, and not `none` or a kind from a newer Portal. */
export function isRunKind(value) {
  return typeof value === 'string' && RUN_KINDS.includes(value);
}

/**
 * The four frames a design check screenshots and compares, in the order the
 * Portal shows them. A design check claim carries them as `check.frames`.
 */
export const DESIGN_CHECK_FRAMES = Object.freeze([
  Object.freeze({ id: '1440-dark', width: 1440, theme: 'dark', label: '1440 Dark' }),
  Object.freeze({ id: '1440-light', width: 1440, theme: 'light', label: '1440 Light' }),
  Object.freeze({ id: '390-dark', width: 390, theme: 'dark', label: '390 Dark' }),
  Object.freeze({ id: '390-light', width: 390, theme: 'light', label: '390 Light' }),
]);

/**
 * How a design check that ran ends: `pass` when the build matches Figma on
 * every frame, `fail` when it has findings. A check that could not run has no
 * result: see failDesignCheck.
 */
export const DESIGN_CHECK_RESULTS = Object.freeze(['pass', 'fail']);

/** The most screens one check covers, findings it reports, and characters in one finding. */
export const DESIGN_CHECK_MAX_SCREENS = 6;
export const DESIGN_CHECK_MAX_FINDINGS = 20;
export const DESIGN_CHECK_FINDING_MAX = 200;
/** The highest task number a finding can name as the task it revises. */
export const DESIGN_CHECK_TASK_NUMBER_MAX = 999;
/** A screen's short name: lower case words joined by hyphens, as in `milestone-overview`. */
export const DESIGN_CHECK_SCREEN = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** The largest screenshot the runner sends, in bytes. */
export const DESIGN_CHECK_SCREENSHOT_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Where the runner sends one screenshot of a design check, as the raw PNG:
 * `POST /agent/design-check/screenshot?runId=…&screen=…&frame=…` with
 * `content-type: image/png`. The answer is `{ storageId }`, which the report
 * then names. A Portal that predates it answers 404, and the report goes
 * without that image.
 */
export const DESIGN_CHECK_SCREENSHOT_PATH = '/agent/design-check/screenshot';

function oneLine(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/**
 * Checks and tidies a design check report. Both sides use it: the runner
 * before it sends, the Portal before it stores.
 *
 *   { result, commit?, screens: [{ screen, path?, figma? }],
 *     findings: [{ frame, screen, text, task? }],
 *     screenshots: [{ screen, frame, storageId? }] }
 *
 * - `result` is `pass` or `fail`, and agrees with the findings: a pass has
 *   none and a fail has at least one.
 * - Every finding names one of the four frames and one of the report's
 *   screens, in one line of at most DESIGN_CHECK_FINDING_MAX characters. Each
 *   one becomes an iteration task, so the text reads as what is wrong.
 *   `task` is the number of the milestone task the finding revises, from the
 *   list the Portal sent with the check. Anything that is not a task number
 *   is dropped: the iteration task is then linked to no task.
 * - Every screen has all four frames in `screenshots`. A screenshot the Portal
 *   stored carries its `storageId`.
 * Returns `{ ok: true, report }` or `{ ok: false, error }`.
 */
export function designCheckReport(input) {
  const fail = (error) => ({ ok: false, error });
  if (!input || typeof input !== 'object') return fail('The design check report is not an object');
  if (!DESIGN_CHECK_RESULTS.includes(input.result)) return fail('The design check result is pass or fail');
  const frameIds = DESIGN_CHECK_FRAMES.map((frame) => frame.id);

  if (!Array.isArray(input.screens) || input.screens.length < 1) return fail('The design check names no screen');
  if (input.screens.length > DESIGN_CHECK_MAX_SCREENS) return fail(`A design check covers at most ${DESIGN_CHECK_MAX_SCREENS} screens`);
  const screens = [];
  for (const row of input.screens) {
    const screen = oneLine(row?.screen);
    if (!DESIGN_CHECK_SCREEN.test(screen)) return fail('A screen needs a short name like milestone-overview');
    if (screens.some((seen) => seen.screen === screen)) return fail(`The screen ${screen} is listed twice`);
    const path = oneLine(row?.path).slice(0, 500);
    const figma = oneLine(row?.figma).slice(0, 500);
    screens.push({ screen, ...(path ? { path } : {}), ...(figma ? { figma } : {}) });
  }
  const names = screens.map((row) => row.screen);

  const rawFindings = input.findings ?? [];
  if (!Array.isArray(rawFindings)) return fail('The findings are a list');
  if (rawFindings.length > DESIGN_CHECK_MAX_FINDINGS) return fail(`A design check reports at most ${DESIGN_CHECK_MAX_FINDINGS} findings`);
  const findings = [];
  for (const row of rawFindings) {
    const text = oneLine(row?.text);
    if (!text) return fail('Every finding says what is wrong');
    if (text.length > DESIGN_CHECK_FINDING_MAX) return fail(`A finding has at most ${DESIGN_CHECK_FINDING_MAX} characters`);
    if (!frameIds.includes(row?.frame)) return fail('Every finding names the frame it was found on');
    if (!names.includes(row?.screen)) return fail('Every finding names one of the screens checked');
    const task = Number.isInteger(row.task) && row.task >= 1 && row.task <= DESIGN_CHECK_TASK_NUMBER_MAX ? row.task : null;
    findings.push({ frame: row.frame, screen: row.screen, text, ...(task ? { task } : {}) });
  }
  if (input.result === 'pass' && findings.length > 0) return fail('A pass has no findings');
  if (input.result === 'fail' && findings.length === 0) return fail('A fail has at least one finding');

  if (!Array.isArray(input.screenshots)) return fail('The screenshots are a list');
  const screenshots = [];
  for (const screen of names) {
    for (const frame of frameIds) {
      const shot = input.screenshots.find((row) => row?.screen === screen && row?.frame === frame);
      if (!shot) return fail(`The screenshot of ${screen} at ${frame} is missing`);
      const storageId = oneLine(shot.storageId).slice(0, 200);
      screenshots.push({ screen, frame, ...(storageId ? { storageId } : {}) });
    }
  }

  const commit = oneLine(input.commit).toLowerCase();
  return {
    ok: true,
    report: {
      result: input.result,
      ...(/^[0-9a-f]{7,40}$/.test(commit) ? { commit } : {}),
      screens,
      findings,
      screenshots,
    },
  };
}

/** A planning run writes this many tasks. */
export const PLAN_TASKS_MIN = 3;
export const PLAN_TASKS_MAX = 10;

/** How a task run ends. */
export const COMPLETE_STATUSES = Object.freeze(['done', 'blocked', 'failed']);

/**
 * Why a task is Blocked. The runner reports the first two with the result:
 * `needs_input` when Claude left a question, `failed` for everything else that
 * went wrong. `stalled` is the Portal's own: the run gave no sign of life.
 */
export const BLOCKED_CAUSES = Object.freeze(['needs_input', 'failed', 'stalled']);
export const RUN_CAUSES = Object.freeze(['needs_input', 'failed']);

/** The most agent output a failed run sends, in UTF-8 bytes: "the last 4 KB". */
export const FAILURE_OUTPUT_BYTES = 4096;

/**
 * The end of `text` that fits in `maxBytes` of UTF-8, never starting inside a
 * character. Both sides use it: the runner before it sends, the Portal before
 * it stores.
 */
export function outputTail(text, maxBytes = FAILURE_OUTPUT_BYTES) {
  const value = typeof text === 'string' ? text : '';
  const bytes = new TextEncoder().encode(value);
  if (bytes.length <= maxBytes) return value;
  let start = bytes.length - maxBytes;
  while (start < bytes.length && (bytes[start] & 0xc0) === 0x80) start += 1;
  return new TextDecoder().decode(bytes.subarray(start));
}

/**
 * The run ids the Portal asks the runner to stop, from the answer to a claim
 * or a ping: `{ stop: ['<runId>'] }`. Staff pressed Stop run. The runner ends
 * the agent for each one it holds and reports nothing further on it; the
 * Portal has already closed the run and ignores a late result.
 */
export function stopRequests(reply) {
  const stop = reply && typeof reply === 'object' ? reply.stop : null;
  if (!Array.isArray(stop)) return [];
  return [...new Set(stop.filter((id) => typeof id === 'string' && id.length > 0))];
}

/**
 * The merged milestone branches the Portal asks the runner to remove from its
 * Mac, from the answer to a claim or a ping:
 * `{ cleanup: [{ milestoneId, repo, branch, mergedAt }] }`. The merge workflow
 * already deleted the branch on GitHub. An entry that is not a milestone
 * branch, or carries no merge time, is dropped: such a branch is never touched.
 */
export function cleanupRequests(reply) {
  const list = reply && typeof reply === 'object' ? reply.cleanup : null;
  if (!Array.isArray(list)) return [];
  const items = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const { milestoneId, repo, branch, mergedAt } = item;
    if (typeof milestoneId !== 'string' || !milestoneId) continue;
    if (typeof repo !== 'string' || !repo) continue;
    if (!MILESTONE_BRANCH.test(typeof branch === 'string' ? branch : '')) continue;
    if (typeof mergedAt !== 'number' || !Number.isFinite(mergedAt) || mergedAt <= 0) continue;
    if (items.some((seen) => seen.milestoneId === milestoneId)) continue;
    items.push({ milestoneId, repo, branch, mergedAt });
  }
  return items;
}

/**
 * Where the Mac app's self-update stands (`UpdatePhase` in
 * apps/mac/Sources/RunnerSupervisor/AppUpdate.swift). The app writes it on the
 * runner's stdin, and the runner sends it with each ping so the Portal can say
 * why a Behind runner has not updated. `ready` is downloaded and verified,
 * waiting for the runner to confirm it holds between runs.
 */
export const APP_UPDATE_PHASES = Object.freeze(['up-to-date', 'downloading', 'ready', 'installing', 'failed', 'not-writable']);
/** The phases that carry the version on its way in. */
const APP_UPDATE_VERSIONED = new Set(['downloading', 'ready', 'installing']);
export const APP_UPDATE_REASON_MAX = 200;
const APP_UPDATE_VERSION = /^\d{1,3}\.\d{1,3}(?:\.\d{1,4})?$/;

/**
 * A clean update phase, `{ phase, version?, reason? }`, or null. `version`
 * only on downloading, ready and installing; `reason` only on failed, trimmed
 * to one line of at most APP_UPDATE_REASON_MAX characters.
 */
export function appUpdatePhase(value) {
  if (!value || typeof value !== 'object') return null;
  const { phase } = value;
  if (!APP_UPDATE_PHASES.includes(phase)) return null;
  const out = { phase };
  if (APP_UPDATE_VERSIONED.has(phase)) {
    const version = typeof value.version === 'string' ? value.version.trim() : '';
    if (!APP_UPDATE_VERSION.test(version)) return null;
    out.version = version;
  }
  if (phase === 'failed') {
    const reason = typeof value.reason === 'string' ? value.reason.replace(/\s+/g, ' ').trim().slice(0, APP_UPDATE_REASON_MAX) : '';
    if (reason) out.reason = reason;
  }
  return out;
}

/** The AI tools whose plan limits a runner reports (ADR-0012). */
export const USAGE_TOOLS = Object.freeze(['claude', 'cursor']);
/** The limit windows a runner reports: Claude's 5-hour session and its weekly all-models limit. */
export const USAGE_WINDOWS = Object.freeze(['five_hour', 'seven_day']);
export const USAGE_REASON_MAX = 200;

/** Epoch ms from a finite number or an ISO time, or null. */
function usageResetsAt(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value === 'string' && value.trim()) {
    const at = Date.parse(value);
    return Number.isFinite(at) && at > 0 ? at : null;
  }
  return null;
}

/** One tool's report: `{ limits }` with at least one known window, else `{ unavailable: true, reason? }`. */
function usageTool(value) {
  const unavailable = (reason) => {
    const text = typeof reason === 'string' ? reason.replace(/\s+/g, ' ').trim().slice(0, USAGE_REASON_MAX) : '';
    return text ? { unavailable: true, reason: text } : { unavailable: true };
  };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return unavailable();
  if (value.unavailable === true || !Array.isArray(value.limits)) return unavailable(value.reason);
  const limits = [];
  for (const limit of value.limits) {
    if (!limit || typeof limit !== 'object') continue;
    if (!USAGE_WINDOWS.includes(limit.window)) continue;
    if (limits.some((kept) => kept.window === limit.window)) continue;
    const used = limit.usedPercent;
    if (typeof used !== 'number' || !Number.isFinite(used)) continue;
    limits.push({ window: limit.window, usedPercent: Math.min(100, Math.max(0, used)), resetsAt: usageResetsAt(limit.resetsAt) });
  }
  return limits.length ? { limits } : unavailable();
}

/**
 * A clean usage report from a ping (protocol 9), or null. Keeps only the
 * known tools and windows: `{ claude, cursor }`, each `{ limits: [{ window,
 * usedPercent, resetsAt }] }` or `{ unavailable: true, reason? }`.
 * `usedPercent` is clamped to 0-100. `resetsAt` is epoch ms (an ISO time from
 * the collector is converted) or null. A tool that is missing or malformed is
 * unavailable, never guessed. Null when the value names neither tool.
 */
export function usageLimitsReport(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (!USAGE_TOOLS.some((tool) => tool in value)) return null;
  return { claude: usageTool(value.claude), cursor: usageTool(value.cursor) };
}

/**
 * The setup check (protocol 10). What the runner found when it read one
 * repository's Runner setup for a claimed milestone: the Setup recipe
 * (`.warehaus/runner.json`, committed) and the Runner secrets (one file on the
 * runner Mac). It reads files only and installs or starts nothing.
 *
 * - `ready`: the setup is complete. `preview` says whether the recipe has a
 *   local preview, `designCheck` where the design check looks.
 * - `missing`: the recipe is not on the branch (`problem: 'recipe'`) or the
 *   Runner secrets lack keys the recipe names (`problem: 'secrets'`,
 *   `missing` lists the key names).
 * - `refused`: the recipe is not valid, a value names production, or the
 *   Portal guard does not hold. `error` says why.
 */
export const RUNNER_SETUP_STATUSES = Object.freeze(['ready', 'missing', 'refused']);
export const RUNNER_SETUP_PROBLEMS = Object.freeze(['recipe', 'secrets', 'refused']);
/** Where a ready setup's design check looks: the local preview, a fixed URL, the milestone's branch preview, or nowhere. */
export const RUNNER_SETUP_DESIGN_CHECKS = Object.freeze(['local', 'url', 'branch-preview', 'none']);
/** The Setup recipe, relative to the repository root. */
export const SETUP_RECIPE_PATH = '.warehaus/runner.json';
export const RUNNER_SETUP_ERROR_MAX = 300;
export const RUNNER_SETUP_PATH_MAX = 400;
export const RUNNER_SETUP_KEYS_MAX = 20;
/** A Runner secrets key name, as the recipe lists it. Never a value. */
const SECRET_KEY = /^[A-Z][A-Z0-9_]{0,63}$/;
const REPO_NAME = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

/**
 * Checks and tidies a setup check report. Both sides use it: the runner
 * before it sends, the Portal before it stores.
 *
 *   { runId, repo, status, problem?, error?, missing?, secretsPath?, preview?, designCheck? }
 *
 * `runId` is the claimed run, which names the milestone. `secretsPath` is the
 * full path of the Runner secrets file on the runner Mac, so the setup Ask can
 * name the file to fill in. Key names only ever travel, never their values.
 * Returns `{ ok: true, report }` or `{ ok: false, error }`.
 */
export function runnerSetupReport(input) {
  const fail = (error) => ({ ok: false, error });
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fail('A setup report is an object');
  const runId = oneLine(input.runId);
  if (!runId || runId.length > 100) return fail('A setup report names its run');
  const repo = oneLine(input.repo);
  if (!REPO_NAME.test(repo)) return fail('A setup report names its repository as owner/name');
  if (!RUNNER_SETUP_STATUSES.includes(input.status)) return fail(`The setup status is one of ${RUNNER_SETUP_STATUSES.join(', ')}`);
  const secretsPath = cutText(oneLine(input.secretsPath), RUNNER_SETUP_PATH_MAX);
  const base = { runId, repo: repo.toLowerCase(), status: input.status, ...(secretsPath ? { secretsPath } : {}) };
  if (input.status === 'ready') {
    const designCheck = RUNNER_SETUP_DESIGN_CHECKS.includes(input.designCheck) ? input.designCheck : 'none';
    return { ok: true, report: { ...base, preview: input.preview === true, designCheck } };
  }
  const problem = input.status === 'refused' ? 'refused' : input.problem;
  if (!RUNNER_SETUP_PROBLEMS.includes(problem) || (input.status === 'missing' && problem === 'refused')) {
    return fail('A missing setup says what is missing: recipe or secrets');
  }
  const error = cutText(oneLine(input.error), RUNNER_SETUP_ERROR_MAX);
  if (problem === 'refused' && !error) return fail('A refused setup says why');
  const missing = problem === 'secrets' ? lines(input.missing, RUNNER_SETUP_KEYS_MAX, 64, (key) => (SECRET_KEY.test(key) ? key : '')) : [];
  if (problem === 'secrets' && missing.length === 0) return fail('A setup missing secrets names the keys');
  if (problem === 'secrets' && !secretsPath) return fail('A setup missing secrets names the Runner secrets file');
  return { ok: true, report: { ...base, problem, ...(error ? { error } : {}), ...(missing.length ? { missing } : {}) } };
}

/**
 * The setup check report for what the runner's `readRunnerSetup` returned
 * (tools/runner/src/runnerSetup.mjs): `{ ok: true, setup }` or
 * `{ ok: false, problem, error, missing, secretsPath }`. Not yet checked:
 * the client checks it before it sends.
 */
export function setupCheckFrom(read, { runId, repo, secretsPath } = {}) {
  const path = read?.secretsPath ?? secretsPath ?? '';
  if (read?.ok) {
    const kind = read.setup?.designCheck?.kind;
    return { runId, repo, status: 'ready', preview: read.setup?.preview === true, designCheck: kind, ...(path ? { secretsPath: path } : {}) };
  }
  const refused = read?.problem === 'refused';
  return {
    runId,
    repo,
    status: refused ? 'refused' : 'missing',
    problem: refused ? 'refused' : read?.problem,
    error: read?.error ?? '',
    missing: read?.missing ?? [],
    ...(path ? { secretsPath: path } : {}),
  };
}

/** Only `milestone/<slug>` branches are ever created or pushed. */
export const MILESTONE_BRANCH = /^milestone\/[a-z0-9][a-z0-9-]{0,47}$/;

export function isMilestoneBranch(value) {
  return typeof value === 'string' && MILESTONE_BRANCH.test(value);
}

/**
 * The runner's HTTP client for /agent. Every call is a POST with the runner
 * token and id. A non-2xx answer throws `Error("<path>: <reason>")` with the
 * HTTP status on `error.status`.
 * Planning failure still travels as `/agent/complete` with `kind: 'planning'`
 * so a runner built from main keeps working against an older deployment. A
 * design check travels the same way, with `kind: 'design_check'`: with a
 * `result` when it ran, with only a `reason` when it could not.
 */
export function runnerClient({ url, token, runnerId, fetch: fetchImpl = globalThis.fetch, timeoutMs }) {
  const base = String(url ?? '').replace(/\/+$/, '');

  /** One POST. `body` is JSON unless `contentType` says the bytes are sent as they are. */
  async function send(path, body, contentType = 'application/json') {
    const controller = timeoutMs ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetchImpl(`${base}${path}`, {
        method: 'POST',
        ...(controller ? { signal: controller.signal } : {}),
        headers: {
          authorization: `Bearer ${token}`,
          'x-runner-id': runnerId,
          [RUNNER_PROTOCOL_HEADER]: String(RUNNER_PROTOCOL_VERSION),
          'content-type': contentType,
        },
        body: contentType === 'application/json' ? JSON.stringify(body) : body,
      });
      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      if (!response.ok) {
        const reason = data && typeof data.error === 'string' ? data.error : `HTTP ${response.status}`;
        const error = new Error(`${path.split('?')[0]}: ${reason}`);
        error.status = response.status;
        throw error;
      }
      return data ?? {};
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const post = (path, body) => send(path, body);

  /**
   * One result. With the job and attempt a protocol 11 claim named (see
   * jobRef) it goes to `/agent/report` as that job's `outcome`; otherwise to
   * the run's old route as `body` with its `runId`.
   */
  const queued = (ref) => typeof ref.jobId === 'string' && ref.jobId !== '' && Number.isInteger(ref.attempt);
  const result = ({ runId, jobId, attempt }, path, outcome, agent) =>
    queued({ jobId, attempt })
      ? post(RUNNER_PATHS.report, withAgent({ jobId, attempt, outcome }, agent))
      : post(path, withAgent({ runId, ...outcome }, agent));
  /** The same, for an old route that took a `kind` and not a status. */
  const kindResult = (ref, kind, status, fields, agent) =>
    queued(ref)
      ? result(ref, RUNNER_PATHS.complete, { status, ...fields }, agent)
      : result(ref, RUNNER_PATHS.complete, { kind, ...fields }, agent);

  return {
    post,
    // `grilling: true` says this runner can work a grilling turn. Without it the Portal never hands one out.
    // `deployResolve: true` says the same for the diagnosis of a failed deploy.
    // `assist: true` says this runner takes milestone form assist jobs. From protocol 11 they come from this claim,
    // outside the run slots, and their answer goes to report (ADR-0015 decision 8).
    claim: ({ mode, repos, paused, slots, held, grilling, deployResolve, assist }) =>
      post(RUNNER_PATHS.claim, {
        mode,
        repos,
        ...(paused != null ? { paused } : {}),
        ...(slots != null ? { slots } : {}),
        ...(held != null ? { held } : {}),
        ...(grilling === true ? { grilling: true } : {}),
        ...(deployResolve === true ? { deployResolve: true } : {}),
        ...(typeof assist === 'boolean' ? { assist } : {}),
      }),
    // The runner app sends `paused` on every call so the Portal can show Paused.
    // `held` is every run in progress: each one gets a sign of life (protocol 4).
    // The answer may name runs to stop (protocol 5): read it with stopRequests().
    // `appVersion` is the Mac app version on this Mac (WAREHAUS_APP_VERSION), for the chip.
    // `appUpdate` is where the Mac app's self-update stands (appUpdatePhase), when the app said.
    // `usage` is the plan limits used on this Mac (protocol 9), sent cleaned by usageLimitsReport.
    ping: ({ paused, held, appVersion, appUpdate, assist, usage } = {}) => {
      const update = appUpdatePhase(appUpdate);
      const limits = usageLimitsReport(usage);
      return post(RUNNER_PATHS.ping, {
        ...(paused != null ? { paused } : {}),
        ...(typeof assist === 'boolean' ? { assist } : {}),
        ...(held?.length ? { held } : {}),
        ...(appVersion ? { appVersion } : {}),
        ...(update ? { appUpdate: update } : {}),
        ...(limits ? { usage: limits } : {}),
      });
    },
    appRelease: () => post(RUNNER_APP_RELEASE_PATH, {}),
    // Protocol 8: one milestone's local preview state (starting, live, stopped, failed, none), sent only when it changes.
    // `port` goes with Live; `reason` with Stopped or Failed.
    localPreview: ({ milestoneId, state, port, reason }) =>
      post(RUNNER_PATHS.localPreview, {
        milestoneId,
        state,
        ...(Number.isInteger(port) ? { port } : {}),
        ...(typeof reason === 'string' && reason ? { reason } : {}),
      }),
    // Protocol 10: the setup check for a claimed run's repository. Throws when it is not well formed: see runnerSetupReport.
    // A Portal that predates it answers 404.
    runnerSetup: (input) => {
      const checked = runnerSetupReport(input);
      if (!checked.ok) throw new Error(checked.error);
      return post(RUNNER_PATHS.runnerSetup, checked.report);
    },
    // The runner revoking its own registration, for Remove this runner in the app.
    unpair: () => post(RUNNER_PATHS.unpair, {}),
    event: ({ runId, type, summary }) => post(RUNNER_PATHS.events, { runId, type, summary }),
    // Protocol 11: one result for any job, as `outcome` with the job's id and attempt from the claim.
    // The methods below build it for each kind; an assist answer uses this directly (see assistOutcome).
    report: ({ jobId, attempt, outcome, agent }) => post(RUNNER_PATHS.report, withAgent({ jobId, attempt, outcome }, agent)),
    // Every result method takes `...jobRef(work)`: the run id, and the job and attempt when the claim named them.
    // `agent` on every result: the model and effort the run used, and its usage (protocol 7).
    writeTasks: ({ tasks, agent, ...ref }) =>
      queued(ref) ? result(ref, RUNNER_PATHS.tasks, { status: 'planned', tasks }, agent) : result(ref, RUNNER_PATHS.tasks, { tasks }, agent),
    // `cause` says why a run that is not done stopped. `output` is the end of the
    // agent's output and leaves this machine on a failed run only.
    completeTask: ({ status, commitSha, reason, prUrl, figmaFrameUrls, figmaLinks, library, cause, output, agent, ...ref }) =>
      result(ref, RUNNER_PATHS.complete, {
        status,
        ...(commitSha ? { commitSha } : {}),
        ...(reason ? { reason } : {}),
        ...(prUrl ? { prUrl } : {}),
        ...(figmaFrameUrls?.length ? { figmaFrameUrls } : {}),
        // ADR-0018, additive: a Portal that predates them ignores both.
        ...(figmaLinks?.length ? { figmaLinks } : {}),
        ...(library ? { library } : {}),
        ...(cause && status !== 'done' ? { cause } : {}),
        ...(output && status === 'failed' ? { output: outputTail(output) } : {}),
      }, agent),
    failPlanning: ({ reason, agent, ...ref }) => kindResult(ref, 'planning', 'failed', { reason }, agent),
    // The design check could not run (protocol 6). It records no result: the check stays pending.
    failDesignCheck: ({ reason, agent, ...ref }) => kindResult(ref, DESIGN_CHECK_KIND, 'failed', { reason }, agent),
    // One screenshot of a design check, as the raw PNG. The answer carries its `storageId`.
    uploadDesignCheckScreenshot: ({ runId, screen, frame, bytes }) =>
      send(`${DESIGN_CHECK_SCREENSHOT_PATH}?${new URLSearchParams({ runId, screen, frame })}`, bytes, 'image/png'),
    // The design check ran: pass or fail, with the screens, findings and screenshots.
    // Throws when the report is not well formed: see designCheckReport.
    reportDesignCheck: ({ runId, jobId, attempt, agent, ...input }) => {
      const checked = designCheckReport(input);
      if (!checked.ok) throw new Error(checked.error);
      return kindResult({ runId, jobId, attempt }, DESIGN_CHECK_KIND, 'checked', checked.report, agent);
    },
    // A grilling turn's result: `questions` for the next round, or `done: true` with the `summary`.
    // `saves` can come with either: `{ brief }` on a milestone, `{ brief: { goal, ... }, terms, decisions }` on a project.
    reportGrillRound: ({ questions, done, summary, saves, agent, ...ref }) => {
      const round = { ...(done === true ? { done: true, summary } : { questions }), ...(saves ? { saves } : {}) };
      return queued(ref) ? result(ref, RUNNER_PATHS.grillRound, { status: 'round', ...round }, agent) : result(ref, RUNNER_PATHS.grillRound, round, agent);
    },
    // The grilling turn could not finish. The session is failed with the reason.
    failGrilling: ({ reason, agent, ...ref }) => kindResult(ref, GRILLING_KIND, 'failed', { reason }, agent),
    // The diagnosis of a failed deploy. Throws when it is not well formed: see deployDiagnosis.
    reportDeployDiagnosis: ({ runId, jobId, attempt, agent, ...input }) => {
      const checked = deployDiagnosis(input);
      if (!checked.ok) throw new Error(checked.error);
      return kindResult({ runId, jobId, attempt }, DEPLOY_RESOLVE_KIND, 'diagnosed', checked.diagnosis, agent);
    },
    // The diagnosis could not be made. Peter can ask again.
    failDeployResolve: ({ reason, agent, ...ref }) => kindResult(ref, DEPLOY_RESOLVE_KIND, 'failed', { reason }, agent),
    // The task goes back to To do (a plan or a design check back to the queue) with no Ask.
    // On the report route the job keeps its attempt. A Portal that predates /agent/release answers 404,
    // and the run stays open until the next claim hands it back.
    release: ({ reason, until, agent, ...ref }) =>
      queued(ref)
        ? result(ref, RUNNER_PATHS.release, { status: 'released', ...(reason ? { reason } : {}) }, agent)
        : result(ref, RUNNER_PATHS.release, { ...(reason ? { reason } : {}), ...(until != null ? { until } : {}) }, agent),
    // A Cursor build step: `started`, `running`, `finished` or `failed`, with agentId, agentUrl, tasks, prUrl and reason.
    reportBuild: ({ runId, jobId, attempt, ...step }) => result({ runId, jobId, attempt }, RUNNER_PATHS.build, step),
    // `cleaned`: the runner's copies of the branch are gone (`removed` when it removed any).
    // `kept`: it left them, and `reason` says why. A Portal that predates it answers 404.
    branchCleanup: ({ milestoneId, status, removed, reason }) =>
      post(RUNNER_PATHS.branchCleanup, {
        milestoneId,
        status,
        ...(removed ? { removed: true } : {}),
        ...(reason ? { reason } : {}),
      }),
  };
}

// A Cursor build blocked by this Mac's own Cursor key. The reason travels as
// the usual `/agent/build` failed reason (nothing new on the wire). The Portal
// reads the prefix to send the Ask to the staff member who paired the runner.
// It names the runner and never carries any part of the key.
export const CURSOR_KEY_MISSING = 'No Cursor key on';
export const CURSOR_KEY_REJECTED = 'Cursor rejected the key on';

export function cursorKeyBlockReason(problem, runnerId) {
  const mac = String(runnerId ?? '').trim() || 'this Mac';
  return problem === 'rejected'
    ? `${CURSOR_KEY_REJECTED} ${mac}. Replace it in the Warehaus Runner app on that Mac (Cursor key, in Set up), then press Rerun.`
    : `${CURSOR_KEY_MISSING} ${mac}. Enter it in the Warehaus Runner app on that Mac (Cursor key, in Set up), then press Rerun.`;
}

export function isCursorKeyBlock(reason) {
  return typeof reason === 'string' && (reason.startsWith(`${CURSOR_KEY_MISSING} `) || reason.startsWith(`${CURSOR_KEY_REJECTED} `));
}
