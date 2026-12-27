#!/usr/bin/env node
// Warehaus runner. Claims milestone work from the Portal, opens the official
// `claude` CLI on the milestone branch, and reports back.
//
// It never reads or forwards a Claude credential and never calls a model API.
// The only program it starts for model work is the `claude` binary.

import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findChrome, launchChrome, signIn } from './browser.mjs';
import {
  captureEnv,
  DESIGN_CHECK_DIR,
  DESIGN_CHECK_REASONS,
  designCheckArgs,
  designCheckPrompt,
  designCheckShots,
  designCheckSetupPath,
  parseDesignCheckOutput,
  portInUse,
  resultLine,
  screenshotsLine,
  startProcess,
  waitForBuild,
} from './designCheck.mjs';
import { assistLoop, runAssist } from './assist.mjs';
import { collectEvidence, DEPLOY_RESOLVE_REASONS, deployResolveArgs, deployResolvePrompt, parseDiagnosisOutput, resolveCommands } from './deployResolve.mjs';
import { cursorBuild } from './drivers/cursorBuild.mjs';
import { runInstall, runUninstall } from './install.mjs';
import { bundledNpm, installCommand, installFailureReason, serverExitReason } from './npm.mjs';
import { repoTools } from './repo.mjs';
import { hostedPreviews, previewManager, removePreviewWorktrees } from './preview.mjs';
import { collectUsageLimits } from './usageLimits.mjs';
import { BRANCH_PREVIEW, loadRunnerSetup, pickPort, readRunnerSetup, RECIPE_PATH, resolveSetup, runnerSecretsPath, setupPort } from './runnerSetup.mjs';
import {
  deleteCursorKey,
  deleteKeychainSecret,
  deploymentFor,
  readCursorKey,
  readKeychainSecret,
  readSavedConfig,
  removeSavedConfig,
  runSetup,
} from './setup.mjs';
import { DEPLOY_RESOLVE_KIND, DESIGN_CHECK_KIND, GRILLING_KIND, isRunKind, runnerClient, setupCheckFrom, stopRequests } from '../../../packages/runner-protocol/index.mjs';
import {
  agentLabel,
  pickCursorKey,
  agentSettings,
  attentionForStatus,
  branchCleanups,
  claudeArgs,
  claudeText,
  clonePath,
  failureOutput,
  grillPrompt,
  HEARTBEAT_MS,
  idleDelayMs,
  RECHECK_MS,
  CLAIM_ERROR_WAIT_MS,
  idleWait,
  parseArgs,
  parseGrillOutput,
  parsePlanOutput,
  planPrompt,
  RELEASED,
  runAgent,
  streamLine,
  usageHold,
  usageLimitFrom,
  usageLimitReason,
  childEnv,
  readEnv,
  RUNNER_HOME_DIR,
  runSlots,
  runStops,
  pauseConfirmations,
  selectDriver,
  STOPPED,
  supervisorAppUpdate,
  supervisorCommand,
  supervisorLine,
  taskOutcome,
  taskPrompt,
} from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const prompts = join(here, '..', 'prompts');

function say(message) {
  process.stdout.write(`[runner] ${message}\n`);
}

/**
 * State lines for the runner Mac app (apps/mac), which starts the runner with
 * --supervised. Without it this does nothing and the log reads as before.
 */
let supervised = false;
function report(type, fields = {}) {
  if (supervised) process.stdout.write(supervisorLine(type, fields));
}

/**
 * Pause from the app. A paused runner claims nothing and tells the Portal on
 * every heartbeat; a run in progress finishes first ("Pause after this run").
 * `wake` cuts a wait short so Pause and Resume take effect at once.
 */
/**
 * `appUpdate` is the Mac app's self-update phase from its last `update` line on
 * stdin, sent with each ping. Null until the app says, and outside the app.
 */
const control = { paused: false, wake: null, changed: 0, appUpdate: null };

/**
 * The runs in progress, sent with every ping so each gets a sign of life
 * (protocol 4). Set once the run slots exist in main().
 */
let heldRuns = () => [];

/** Stop run from the Portal: the runs in progress and how to end each one's agent. */
const stops = runStops();

/** How long a stopped agent gets to exit on its own before it is killed outright. */
const STOP_GRACE_MS = 10_000;

/** Ends an agent process: asks first, then kills it if it is still there after the grace. */
function endProcess(child) {
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), STOP_GRACE_MS);
  timer.unref();
  child.once('close', () => clearTimeout(timer));
}

/**
 * Reads the runs to stop from the Portal's answer to a claim or a ping
 * (protocol 5) and ends the agent of each one this runner holds. The run's own
 * flow then sees it was stopped and reports nothing further.
 */
function honourStops(reply) {
  for (const runId of stops.stop(stopRequests(reply))) say(`Stop run from the Portal · ending run ${runId}`);
  return reply;
}

/**
 * The Mac app version on this Mac, which the app passes as WAREHAUS_APP_VERSION.
 * Sent on every ping for the version on the runner chip. Absent when the
 * runner runs outside the app.
 */
const APP_VERSION = (process.env.WAREHAUS_APP_VERSION ?? '').trim() || undefined;

/**
 * A ping, with any stop in its answer honoured, any merged branch it names cleaned up, and its local previews followed.
 * Protocol 9: it carries the plan limits used on this Mac (ADR-0012). The collector runs at most once every
 * 5 minutes and never rejects; pings in between reuse its result.
 */
async function ping(config, body) {
  const usage = await collectUsageLimits();
  return tidy(config, followPreviews(honourStops(await client(config).ping({ ...body, appVersion: APP_VERSION, appUpdate: control.appUpdate, assist: true, usage }))));
}

/**
 * Automatic local previews (protocol 8). Set once the config exists in main().
 * Claim and ping answers list the previews this runner hosts; the manager
 * starts, stops and restarts them in the background. See preview.mjs.
 */
let previews = null;
function followPreviews(reply) {
  const list = hostedPreviews(reply);
  if (previews && list) previews.sync(list).catch((error) => say(`Local preview: ${error.message}`));
  return reply;
}

/** Every clone under ~/warehaus-runner/repos/<owner>/<name>. */
function runnerClones() {
  const root = join(runnerHome, 'repos');
  const out = [];
  if (!existsSync(root)) return out;
  for (const owner of readdirSync(root, { withFileTypes: true })) {
    if (!owner.isDirectory()) continue;
    for (const repo of readdirSync(join(root, owner.name), { withFileTypes: true })) {
      if (repo.isDirectory() && existsSync(join(root, owner.name, repo.name, '.git'))) out.push(join(root, owner.name, repo.name));
    }
  }
  return out;
}

/** A clone that has the milestone branch, for a preview the Portal lists before any claim named its repository. */
function cloneWithBranch(branch) {
  return (
    runnerClones().find(
      (dir) => git(dir, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]).ok || git(dir, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).ok,
    ) ?? null
  );
}

/**
 * The Runner setup for a preview: the Setup recipe as committed at `ref` (the
 * commit the preview runs), the Runner secrets and the old design check file
 * from this Mac. Reads files only; checked again by the preview manager's
 * guards before any server starts; never printed.
 */
function previewSetup(clone, ref) {
  const repo = `${basename(dirname(clone))}/${basename(clone)}`;
  const shown = git(clone, ['show', `${ref}:${RECIPE_PATH.split(sep).join('/')}`]);
  const secretsPath = runnerSecretsPath(runnerHome, repo);
  const legacyPath = designCheckSetupPath(runnerHome, repo);
  const read = (path) => (path && existsSync(path) ? readFileSync(path, 'utf8') : null);
  return readRunnerSetup({ repo, recipeText: shown.ok ? shown.out : null, secretsText: read(secretsPath), secretsPath, legacyText: read(legacyPath) });
}

function startPreviews(config) {
  previews = previewManager({
    git,
    startProcess,
    portInUse,
    report: (body) => client(config).localPreview(body),
    findRepo: cloneWithBranch,
    buildDirFor: (clone, branch) => tools.worktreeDir(clone, branch),
    readSetup: previewSetup,
    baseEnv: childEnv(process.env, {}),
    processEnv: process.env,
    say,
  });
  // Exit, a signal, or the app going away: every preview server ends with the runner.
  process.on('exit', () => previews?.stopAllNow());
  process.on('SIGINT', () => process.exit(130));
  process.on('SIGTERM', () => process.exit(143));
}

/** A claimed milestone's clone and name, so its preview knows where to run and what to call it. */
function rememberForPreview(milestone) {
  if (!previews || !milestone?.id) return;
  const name = typeof milestone.repo === 'string' ? milestone.repo : '';
  previews.remember({ ...milestone, repo: name ? clonePath(runnerHome, name) : null });
}

/** The repository and branch each run in progress works on, so a branch in use is never cleaned up. */
const branchesInUse = new Map();
function branchKey(repo, branch) {
  return `${String(repo ?? '').toLowerCase()}#${branch ?? ''}`;
}

/**
 * Branch cleanup after a merge. The Portal lists, on a claim or a ping, the
 * milestone branches that are merged and Shipped and that this runner still
 * has copies of. The runner removes its worktree and local branch, and the
 * Portal posts "Branch cleaned up · code is on main". See cleanupMilestoneBranch.
 */
const cleanups = new WeakMap();
async function tidy(config, reply) {
  if (!cleanups.has(config)) {
    cleanups.set(
      config,
      branchCleanups({
        clean: (item, state) => tools.cleanupMilestoneBranch(clonePath(runnerHome, item.repo), item.branch, { mergedAt: item.mergedAt, held: state.held }),
        report: async (body) => {
          try {
            await client(config).branchCleanup(body);
          } catch (error) {
            // A Portal that predates branch cleanup has no such route and lists nothing either.
            if (error.status !== 404) throw error;
          }
        },
        held: (item) => [...branchesInUse.values()].includes(branchKey(item.repo, item.branch)),
        say,
      }),
    );
  }
  await cleanups.get(config).run(reply);
  pruneLeftovers();
  return reply;
}

/**
 * Leftover refs older than 14 days go during tidy (ADR-0017), looked at no
 * more than once an hour since tidy runs on every ping.
 */
const LEFTOVER_PRUNE_EVERY_MS = 60 * 60 * 1000;
let leftoversPrunedAt = 0;
function pruneLeftovers(now = Date.now()) {
  if (now - leftoversPrunedAt < LEFTOVER_PRUNE_EVERY_MS) return;
  leftoversPrunedAt = now;
  for (const repo of runnerClones()) {
    try {
      const pruned = tools.pruneLeftoverRefs(repo, { now });
      if (pruned.length) say(`Removed ${pruned.length} leftover ref(s) older than 14 days from ${repo}.`);
    } catch (error) {
      say(`Leftover refs not pruned · ${repo} · ${error?.message ?? 'unknown error'}`);
    }
  }
}

/** Each pause the app asks for gets its own paused line (pauseConfirmations). */
const pauses = pauseConfirmations();

function listenForCommands() {
  const lines = createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    // The update phase rides on the next ping; it does not wake the runner.
    const update = supervisorAppUpdate(line);
    if (update) {
      control.appUpdate = update;
      return;
    }
    const command = supervisorCommand(line);
    if (!command) return;
    control.paused = command === 'pause';
    if (command === 'pause') pauses.asked();
    control.wake?.();
  });
  // The app went away: stop with it rather than run unsupervised.
  lines.on('close', () => process.exit(0));
}

/** One protocol client per runner config. */
const clients = new WeakMap();
function client(config) {
  if (!clients.has(config)) clients.set(config, runnerClient({ url: config.url, token: config.token, runnerId: config.id }));
  return clients.get(config);
}

const tools = repoTools({ say });
const { git, defaultBranch, stampTaskCommits, findTaskCommit, saveWipCommit, ensureClone, ensureWorktree, ensurePullRequest, markReadyForReview } = tools;

/** The runner's own folder, ~/warehaus-runner. Its clones live in repos/, its worktrees in worktrees/. */
const runnerHome = join(homedir(), RUNNER_HOME_DIR);

/**
 * The runner's clone of the project's repository. Throws with a `reason` the
 * Portal shows Peter when it cannot be cloned; the run is blocked, not retried.
 */
function checkoutFor(work) {
  return ensureClone(work.milestone?.repo, runnerHome);
}

function claudeEnv(config, runId, extra = {}) {
  return childEnv(process.env, {
    PORTAL_AGENT_URL: config.url,
    RUNNER_ID: config.id,
    AGENT_RUN_ID: runId,
    ...extra,
  });
}

/**
 * The setup check after a claim (protocol 10). Reads the repository's Runner
 * setup from the milestone's worktree (the Setup recipe on the branch, the
 * Runner secrets on this Mac), files only: nothing is installed or started.
 * The Portal opens the setup Ask on this runner's host when it is missing and
 * closes it when it passes. It never holds up the run: a Portal that predates
 * it, or any error sending, is only logged. Returns what was read.
 */
async function checkSetup(config, work, dir) {
  const repo = work.milestone?.repo;
  if (!repo || !dir) return null;
  const loaded = loadRunnerSetup(runnerHome, repo, dir);
  if (!loaded.ok) say(`Setup check · ${repo} · ${loaded.error}`);
  try {
    await client(config).runnerSetup(setupCheckFrom(loaded, { runId: work.runId, repo, secretsPath: runnerSecretsPath(runnerHome, repo) }));
  } catch (error) {
    if (error.status !== 404) say(`Setup check not sent · ${error.message}`);
  }
  return loaded;
}

/** How much of Claude's output the runner keeps, to spot a usage limit at the end. */
const OUTPUT_TAIL = 8_000;

/**
 * Starts the official `claude` CLI and waits for it to exit. Headless, Claude
 * prints stream-json: the runner prints the assistant's text from each line so
 * the log stays readable, keeps the tail of that text so it can tell a usage
 * limit from a run that did nothing, and keeps the final result line, which
 * carries the run's model, tokens, cost and time. Interactive runs keep the
 * terminal, so nothing is read from them.
 */
function runClaude(config, cwd, prompt, runId) {
  const headless = config.mode === 'headless';
  const args = claudeArgs({ kind: 'task', mode: config.mode, model: config.model, effort: config.effort, prompt });
  return new Promise((done) => {
    const child = spawn('claude', args, {
      cwd,
      stdio: headless ? ['inherit', 'pipe', 'pipe'] : 'inherit',
      env: claudeEnv(config, runId),
    });
    const unwatch = stops.watch(runId, () => endProcess(child));
    let tail = '';
    let result = '';
    let pending = '';
    const print = (out, text) => {
      if (!text) return;
      out.write(text);
      tail = (tail + text).slice(-OUTPUT_TAIL);
    };
    const readLine = (line) => {
      const read = streamLine(line);
      if (read.result) result = read.result;
      if (read.text) print(process.stdout, `${read.text}\n`);
    };
    child.stdout?.on('data', (chunk) => {
      pending += String(chunk);
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) readLine(line);
    });
    child.stderr?.on('data', (chunk) => print(process.stderr, String(chunk)));
    child.on('error', (error) => {
      unwatch();
      say(`Could not start claude: ${error.message}`);
      done({ code: 127, tail: '', result: '' });
    });
    child.on('close', (code) => {
      unwatch();
      if (pending) readLine(pending);
      done({ code: code ?? 1, tail, result });
    });
  });
}

/**
 * Planning is read-only: see claudeArgs. stdout is the task list. Nothing is written to disk.
 * A design check runs the same way, with its own arguments and a few more names in its environment.
 */
function runClaudePlan(config, cwd, prompt, runId, { args = null, env = {} } = {}) {
  return new Promise((done) => {
    const child = spawn('claude', args ?? claudeArgs({ kind: 'plan', model: config.model, effort: config.effort, prompt }), {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: claudeEnv(config, runId, env),
    });
    const unwatch = stops.watch(runId, () => endProcess(child));
    let out = '';
    const keep = (chunk) => {
      out += String(chunk);
      if (out.length > 100_000) out = out.slice(-100_000);
    };
    child.stdout?.on('data', keep);
    // A usage limit may come on either stream. stderr never reaches parsePlanOutput's JSON: it is at the end.
    let err = '';
    child.stderr?.on('data', (chunk) => {
      err = (err + String(chunk)).slice(-OUTPUT_TAIL);
    });
    child.on('error', (error) => {
      unwatch();
      say(`Could not start claude: ${error.message}`);
      done({ code: 127, out: '', err: '' });
    });
    child.on('close', (code) => {
      unwatch();
      done({ code: code ?? 1, out, err });
    });
  });
}

/**
 * The account usage limit. One run that hits it holds the whole runner: no
 * slot claims until the reset, and runs already going finish on their own.
 */
const usage = usageHold();

/** Notes a usage limit Claude ended a run on, and tells the app the runner is waiting. */
function holdForUsage(limit) {
  const moved = usage.hit(limit);
  if (!moved) return;
  const when = limit.resetsAt ? `resets ${new Date(limit.resetsAt).toLocaleString()}` : 'no reset time given';
  say(`Claude hit its usage limit (${when}). Taking no new work until ${new Date(usage.until).toLocaleString()}.`);
  report('waiting', { reason: 'usage_limit', until: usage.until, resetsAt: limit.resetsAt });
}

/**
 * Hands a run back to the Portal without blocking it. Never throws: a run the
 * Portal did not take back (one that predates /agent/release answers 404, or
 * the call failed) stays open, and the first claim after the reset hands the
 * same run back to this runner, because an open run it does not list comes back.
 */
async function releaseRun(config, runId, limit, agent) {
  try {
    await client(config).release({ runId, reason: usageLimitReason(limit), until: limit.until, agent });
    say('Handed the run back to the Portal.');
  } catch (error) {
    say(
      error.status === 404
        ? 'This Portal cannot take a run back yet. It stays open and comes back after the reset.'
        : `Could not hand the run back (${error.message}). It stays open and comes back after the reset.`,
    );
  }
}

function readIfPresent(path) {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

async function doTask(config, work) {
  const order = String(work.task.order).padStart(2, '0');
  say(`Task ${order} · ${work.task.title} · ${work.milestone.branch} · ${agentLabel(config)}`);
  const dir = ensureWorktree(checkoutFor(work), work.milestone.branch, { leftover: `${work.task.id}-${work.runId}` });
  await checkSetup(config, work, dir);
  const notes = join(dir, '.runner');
  rmSync(join(notes, 'blocked.txt'), { force: true });
  rmSync(join(notes, 'design-done.txt'), { force: true });
  const before = git(dir, ['rev-parse', 'HEAD']).out;
  if (stops.stopped(work.runId)) return STOPPED;
  const ran = await runClaude(config, dir, taskPrompt(readFileSync(join(prompts, 'task.md'), 'utf8'), work), work.runId);
  // Stopped from the Portal: nothing is pushed and nothing is reported. Commits
  // Claude made stay in the worktree; ones already on origin stay on the branch.
  if (stops.stopped(work.runId)) {
    say('Stopped. Nothing further is reported for this run.');
    return STOPPED;
  }
  // Every commit this run made names the task, so a Rerun can find work already on the branch.
  const after = stampTaskCommits(dir, before, work.task.id).head || git(dir, ['rev-parse', 'HEAD']).out;
  const agent = runAgent(config, ran.result);
  const limit = usageLimitFrom(ran.tail);
  // No new commit on a build task: an earlier run may have committed the work and stalled before reporting.
  const earlierCommit = after === before && work.task.kind !== 'design' ? findTaskCommit(dir, work.task.id) : '';
  if (earlierCommit) say(`No new commit. Found this task's earlier commit ${earlierCommit.slice(0, 7)} on the branch.`);
  const outcome = taskOutcome({
    before,
    after,
    blockedReason: readIfPresent(join(notes, 'blocked.txt')),
    usageLimit: limit,
    designDone: work.task.kind === 'design' ? readIfPresent(join(notes, 'design-done.txt')) : '',
    earlierCommit,
  });
  if (outcome.status === RELEASED) {
    // The work so far goes to GitHub as a WIP commit with the task's trailer,
    // so the next attempt on any Mac carries on from it (ADR-0017).
    const wip = saveWipCommit(dir, work.milestone.branch, work.task.id, work.task.title);
    if (wip.committed) say(`Committed the work so far as ${wip.sha.slice(0, 7)} (WIP).`);
    if (wip.error) say(`${wip.error}. The next run's prepare step pushes it or saves it to a leftover ref.`);
    else if (wip.pushed && wip.committed) say('Pushed the WIP commit to GitHub.');
    holdForUsage(limit);
    await releaseRun(config, work.runId, limit, agent);
    return RELEASED;
  }
  if (outcome.commitSha) {
    const pushed = git(dir, ['push', '-u', 'origin', work.milestone.branch]);
    if (!pushed.ok) {
      say(`Push failed: ${pushed.err}`);
      await client(config).completeTask({
        runId: work.runId,
        status: 'failed',
        cause: 'failed',
        reason: 'The push to origin failed',
        output: failureOutput(`${ran.tail}\nPush failed: ${pushed.err}`),
        agent,
      });
      return;
    }
    // The milestone's local preview takes the push: fast-forward, npm install only on a lockfile change, Next hot reloads.
    previews?.refresh(work.milestone.id).catch((error) => say(`Local preview: ${error.message}`));
  }
  const prUrl = outcome.commitSha ? ensurePullRequest(dir, work) : null;
  // The end of Claude's output goes with a failed run only, never with a blocked or done one.
  const output = outcome.status === 'failed' ? failureOutput(ran.tail) : '';
  const result = await client(config).completeTask({
    runId: work.runId,
    ...outcome,
    ...(prUrl ? { prUrl } : {}),
    ...(output ? { output } : {}),
    agent,
  });
  if (result.milestoneStatus === 'Ready to Ship') markReadyForReview(dir, work.milestone.branch);
  say(`Reported ${outcome.status}${result.milestoneStatus ? ` · milestone is ${result.milestoneStatus}` : ''}`);
  return outcome.status;
}

async function doPlanning(config, work) {
  say(`Planning · ${work.milestone.name} · ${agentLabel(config)}`);
  const dir = ensureWorktree(checkoutFor(work), work.milestone.branch, { leftover: `planning-${work.runId}` });
  await checkSetup(config, work, dir);
  const planned = await runClaudePlan(
    config,
    dir,
    planPrompt(readFileSync(join(prompts, 'plan-milestone.md'), 'utf8'), work),
    work.runId,
  );
  if (stops.stopped(work.runId)) {
    say('Stopped. Nothing further is reported for this run.');
    return STOPPED;
  }
  const agent = runAgent(config, planned.out);
  const plan = parsePlanOutput(planned.out);
  const limit = plan.ok ? null : usageLimitFrom(`${claudeText(planned.out)}\n${planned.err}`);
  if (limit) {
    holdForUsage(limit);
    await releaseRun(config, work.runId, limit, agent);
    return RELEASED;
  }
  if (!plan.ok) {
    say(`No usable plan: ${plan.error}`);
    await client(config).failPlanning({ runId: work.runId, reason: plan.error, agent });
    return 'failed';
  }
  const result = await client(config).writeTasks({ runId: work.runId, tasks: plan.tasks, agent });
  say(`Wrote ${plan.tasks.length} tasks${result.milestoneStatus ? ` · milestone is ${result.milestoneStatus}` : ''}`);
  return 'done';
}

/**
 * One grilling round. Read-only like planning: the agent reads the target, the
 * project context and the earlier rounds, and prints the next round or done.
 * It runs in the milestone's worktree when the claim names its branch, else in
 * the project's checkout. The Portal applies the saves.
 */
async function doGrilling(config, work) {
  const session = work.session ?? {};
  const label = session.milestone?.name ?? session.project?.name ?? 'project';
  say(`Grilling · round ${session.round ?? 1} · ${label} · ${agentLabel(config)}`);
  const checkout = ensureClone(session.project?.repo, runnerHome);
  const dir = session.milestone?.branch ? ensureWorktree(checkout, session.milestone.branch, { leftover: `grilling-${work.runId}` }) : checkout;
  if (stops.stopped(work.runId)) return STOPPED;
  const ran = await runClaudePlan(config, dir, grillPrompt(readFileSync(join(prompts, 'grill.md'), 'utf8'), work), work.runId);
  if (stops.stopped(work.runId)) {
    say('Stopped. Nothing further is reported for this run.');
    return STOPPED;
  }
  const agent = runAgent(config, ran.out);
  const round = parseGrillOutput(ran.out, session.target === 'milestone' ? 'milestone' : 'project');
  const limit = round.ok ? null : usageLimitFrom(`${claudeText(ran.out)}\n${ran.err}`);
  if (limit) {
    holdForUsage(limit);
    await releaseRun(config, work.runId, limit, agent);
    return RELEASED;
  }
  if (!round.ok) {
    say(`No usable grilling round: ${round.error}`);
    await client(config).failGrilling({ runId: work.runId, reason: round.error, agent });
    return 'failed';
  }
  const { ok: _ok, ...report } = round;
  try {
    await client(config).reportGrillRound({ runId: work.runId, ...report, agent });
  } catch (error) {
    // Staff cancelled the session while the round ran. The Portal has closed the run already.
    if (error.status === 409) {
      say('The grilling session was cancelled. Nothing further is reported.');
      return STOPPED;
    }
    throw error;
  }
  say(round.done ? 'Grilling done · summary sent' : `Sent round ${session.round ?? 1} · ${round.questions.length} questions`);
  return 'done';
}

/**
 * Resolve with Claude on a failed Deploy to main run. The runner collects the
 * evidence itself (the workflow log, and what changed in the deploy code since
 * the deployed commit) with the few read commands `resolveCommands` allows.
 * Claude then reads that and the code on `main`, with no shell and no MCP
 * server, and prints the diagnosis. Nothing here can start a workflow, deploy,
 * push or merge. The throwaway checkout of `main` is always removed.
 */
async function doDeployResolve(config, work) {
  const api = client(config);
  const { resolve } = work;
  say(`Deploy diagnosis · ${resolve.deploy.step} · ${resolve.deploy.sha.slice(0, 7)} · ${agentLabel(config)}`);
  const checkout = ensureClone(resolve.project.repo, runnerHome);
  const commands = resolveCommands();
  const parent = mkdtempSync(join(tmpdir(), 'warehaus-deploy-resolve-'));
  const dir = join(parent, 'main');
  let ran;
  try {
    const main = `origin/${defaultBranch(checkout)}`;
    const added = commands.run('git', ['worktree', 'add', '--detach', dir, main], checkout);
    if (!added.ok) throw Object.assign(new Error(`${DEPLOY_RESOLVE_REASONS.checkout}: ${added.err}`), { reason: DEPLOY_RESOLVE_REASONS.checkout });
    const evidence = collectEvidence(commands, dir, resolve);
    if (stops.stopped(work.runId)) return STOPPED;
    const prompt = deployResolvePrompt(readFileSync(join(prompts, 'deploy-resolve.md'), 'utf8'), work, evidence);
    ran = await runClaudePlan(config, dir, prompt, work.runId, {
      args: deployResolveArgs({ model: config.model, effort: config.effort, prompt }),
    });
  } finally {
    commands.run('git', ['worktree', 'remove', dir], checkout);
    rmSync(parent, { recursive: true, force: true });
  }
  if (stops.stopped(work.runId)) {
    say('Stopped. Nothing further is reported for this run.');
    return STOPPED;
  }
  const agent = runAgent(config, ran.out);
  const read = parseDiagnosisOutput(ran.out);
  const limit = read.ok ? null : usageLimitFrom(`${claudeText(ran.out)}\n${ran.err}`);
  if (limit) {
    holdForUsage(limit);
    await releaseRun(config, work.runId, limit, agent);
    return RELEASED;
  }
  if (!read.ok) {
    say(`No usable diagnosis: ${read.error}`);
    await api.failDeployResolve({ runId: work.runId, reason: read.error, agent });
    return 'failed';
  }
  const sent = await api.reportDeployDiagnosis({ runId: work.runId, ...read.diagnosis, agent });
  say(`Diagnosis sent · ${read.diagnosis.category} · ${read.diagnosis.nextAction}`);
  // Nothing is changed here. A code fix waits for staff to approve the plan in the Portal;
  // a diagnosis that needs Peter opened an Ask with the steps.
  if (read.diagnosis.category === 'code_fix') say(`Plan sent · ${read.diagnosis.expectedFiles.length} file(s) expected · waiting for approval in the Portal`);
  if (sent.askId) say('The Portal opened an Ask on Peter with the steps to take by hand.');
  return 'done';
}

/** The capture script the check's agent runs, through a one-line file in the worktree. */
const captureScript = join(here, 'designCapture.mjs');

/** How often the runner looks for new screenshots while the check's agent works. */
const SCREENSHOT_WATCH_MS = 5_000;

function countScreenshots(out) {
  return existsSync(out) ? readdirSync(out).filter((name) => name.endsWith('.png')).length : 0;
}

/**
 * The Product Design Lead check (protocol 6, decision 0021). The Portal hands
 * it out for a visual milestone at Ready to Ship, with the Figma screens to
 * compare with (`work.check`).
 *
 * 1. The branch's build is started against shared dev, from the setup file in
 *    this runner's home. A setup that points at production is refused.
 * 2. A headless Chrome opens on the build and signs in once.
 * 3. Claude Code, read-only, screenshots the screens the milestone touches in
 *    Dark and Light at 1440 and 390 and compares them with Figma through the
 *    Figma connection. It prints pass or fail with its findings.
 * 4. The runner checks the result against the screenshots on disk, sends the
 *    screenshots, and reports the result.
 *
 * A check that could not run ends as such, with the reason: no result is
 * recorded, and the Portal does not hand it out again during this stay at
 * Ready to Ship. The build and the browser are always stopped.
 */
async function doDesignCheck(config, work) {
  const api = client(config);
  say(`Design check · ${work.milestone.name} · iteration ${work.check?.iteration ?? 1} · ${agentLabel(config)}`);
  // `agent` once Claude ran: its model, effort and usage go with the result.
  const couldNotRun = async (reason, agent) => {
    say(`Design check could not run · ${reason}`);
    await api.failDesignCheck({ runId: work.runId, reason, ...(agent ? { agent } : {}) });
    return 'failed';
  };
  const stopped = () => {
    if (!stops.stopped(work.runId)) return false;
    say('Stopped. Nothing further is reported for this run.');
    return true;
  };

  const chromePath = findChrome();
  if (!chromePath) return couldNotRun(DESIGN_CHECK_REASONS.noChrome);

  // The prepare step puts the worktree at the branch as it is on GitHub, so the check sees what another runner pushed.
  const dir = ensureWorktree(checkoutFor(work), work.milestone.branch, { leftover: `design-check-${work.runId}` });
  const commit = git(dir, ['rev-parse', 'HEAD']).out;

  // The Runner setup: the recipe from the branch just brought up to date, the secrets from this Mac.
  // Checked again here and sent, so a setup filled in since the claim closes its Ask, and one still missing keeps it open.
  const loaded = await checkSetup(config, work, dir);
  if (!loaded?.ok) return couldNotRun(loaded?.problem === 'refused' ? loaded.error : DESIGN_CHECK_REASONS.noSetup);
  if (loaded.source === 'legacy') say('Design check · using the old design check file. Move it to the Setup recipe and Runner secrets.');
  const target = loaded.setup.designCheck;
  if (target.kind === BRANCH_PREVIEW) return couldNotRun(DESIGN_CHECK_REASONS.branchPreview);
  if (target.kind === 'none') return couldNotRun(DESIGN_CHECK_REASONS.noTarget);

  const out = join(dir, DESIGN_CHECK_DIR);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'capture.mjs'), `import ${JSON.stringify(pathToFileURL(captureScript).href)};\n`);

  // What the check needs from the setup, as one object: where the app is, how to sign in, the theme key.
  let setup;
  let server = null;
  if (target.kind === 'url') {
    setup = { url: target.url, email: target.email, password: target.password, signInPath: target.signInPath, themeStorage: target.themeStorage };
  } else {
    const fixed = setupPort(loaded.setup, null, { designCheck: true });
    const port = fixed ?? (await pickPort(portInUse));
    if (port == null || (fixed != null && (await portInUse(fixed)))) return couldNotRun(DESIGN_CHECK_REASONS.portBusy);
    const run = resolveSetup(loaded.setup, port, dir);
    setup = { ...run, email: target.email, password: target.password, signInPath: target.signInPath, themeStorage: target.themeStorage };
    const env = { ...childEnv(process.env, {}), ...run.env };
    if (run.install.length) {
      say(`Installing · ${run.install.join(' ')}`);
      // `npm …` runs as this runner's Node and the npm-cli.js beside it, never npm from PATH (npm.mjs).
      const words = installCommand(run.install, bundledNpm());
      const install = startProcess(words[0], words.slice(1), { cwd: run.cwd, env });
      const unwatch = stops.watch(work.runId, () => install.stop());
      const code = await install.exited;
      unwatch();
      if (stopped()) return STOPPED;
      if (code !== 0) return couldNotRun(installFailureReason(DESIGN_CHECK_REASONS.install, { command: words[0], code, tail: install.tail() }));
    }
    if (await portInUse(port)) return couldNotRun(DESIGN_CHECK_REASONS.portBusy);
    server = startProcess(run.start[0], run.start.slice(1), { cwd: run.cwd, env });
  }

  const profile = mkdtempSync(join(tmpdir(), 'warehaus-design-check-'));
  let chrome = null;
  let watch = null;
  let checked;
  try {
    if (server) {
      const unwatch = stops.watch(work.runId, () => server.stop());
      const up = await waitForBuild(setup.url, server);
      unwatch();
      if (stopped()) return STOPPED;
      if (!up) {
        say(failureOutput(server.tail()));
        // A server that exited says why from the end of its output.
        return await couldNotRun(server.ended() ? serverExitReason(DESIGN_CHECK_REASONS.noBuild, { tail: server.tail() }) : DESIGN_CHECK_REASONS.noBuild);
      }
    }
    say(server ? `Build started · ${commit.slice(0, 7)} · ${setup.url}` : `Design check · checking ${setup.url} · ${commit.slice(0, 7)}`);
    chrome = await launchChrome({ chromePath, profileDir: profile });
    if (setup.email) {
      const status = await signIn(chrome.port, { baseUrl: setup.url, signInPath: setup.signInPath, email: setup.email, password: setup.password });
      if (status !== 200) return await couldNotRun(DESIGN_CHECK_REASONS.signIn);
    }
    if (stopped()) return STOPPED;

    // The feed says how far the screenshots are, as the Running card shows.
    let seen = 0;
    watch = setInterval(() => {
      const count = countScreenshots(out);
      const line = count > seen ? screenshotsLine(count) : null;
      if (!line) return;
      seen = count;
      api.event({ runId: work.runId, type: 'note', summary: line }).catch(() => {});
    }, SCREENSHOT_WATCH_MS);

    const prompt = designCheckPrompt(readFileSync(join(prompts, 'design-check.md'), 'utf8'), work, {
      defaultBranch: defaultBranch(dir),
      signedIn: Boolean(setup.email),
    });
    checked = await runClaudePlan(config, dir, prompt, work.runId, {
      args: designCheckArgs({ model: config.model, effort: config.effort, prompt }),
      env: captureEnv({ browserPort: chrome.port, setup, out }),
    });
  } finally {
    if (watch) clearInterval(watch);
    chrome?.close();
    server?.stop();
    rmSync(profile, { recursive: true, force: true });
  }
  if (stopped()) return STOPPED;

  const agent = runAgent(config, checked.out);
  const result = parseDesignCheckOutput(checked.out);
  if (!result.ok) {
    const limit = usageLimitFrom(`${claudeText(checked.out)}\n${checked.err}`);
    if (limit) {
      holdForUsage(limit);
      await releaseRun(config, work.runId, limit, agent);
      return RELEASED;
    }
    return couldNotRun(result.error, agent);
  }
  const taken = designCheckShots(out, result.screens);
  if (!taken.ok) return couldNotRun(taken.error, agent);

  // Each screenshot goes up on its own. One the Portal did not take leaves the report without that image.
  const screenshots = [];
  let refused = 0;
  for (const shot of taken.shots) {
    let storageId = '';
    try {
      const stored = await api.uploadDesignCheckScreenshot({ runId: work.runId, screen: shot.screen, frame: shot.frame, bytes: readFileSync(shot.file) });
      storageId = typeof stored.storageId === 'string' ? stored.storageId : '';
    } catch (error) {
      refused += 1;
      if (refused === 1) say(error.status === 404 ? 'This Portal cannot store design check screenshots yet.' : `A screenshot was not stored (${error.message}).`);
    }
    screenshots.push({ screen: shot.screen, frame: shot.frame, ...(storageId ? { storageId } : {}) });
  }
  const reported = await api.reportDesignCheck({
    runId: work.runId,
    result: result.result,
    commit,
    screens: result.screens,
    findings: result.findings,
    screenshots,
    agent,
  });
  for (const finding of result.findings) say(`  ${finding.frame} · ${finding.screen} · ${finding.text}`);
  say(`${resultLine(result.result, result.findings)}${reported.milestoneStatus ? ` · milestone is ${reported.milestoneStatus}` : ''}`);
  return 'done';
}

/**
 * One step of a Cursor build. The key stays in this process: see drivers/cursorBuild.mjs.
 * It is read fresh each time, the Keychain's first (the Mac app's), else
 * the key in the environment from a Terminal start, so Replace and Remove in the app need no restart.
 */
function doBuild(config, work) {
  say(`Cursor · ${work.milestone.name} · ${work.milestone.branch}`);
  const checkout = checkoutFor(work);
  return cursorBuild({
    config,
    checkout,
    repoName: work.milestone.repo,
    work,
    key: pickCursorKey({ keychain: readCursorKey(), env: process.env.CURSOR_API_KEY }),
    runnerId: config.id,
    tools,
    call: (path, body) => client(config).post(path, body),
    say,
  });
}

/**
 * Keeps the Mac from idle sleep while a run is in progress, and only then.
 * Returns the release. Off macOS it does nothing.
 */
function holdAwake() {
  if (process.platform !== 'darwin') return () => {};
  const child = spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
  child.on('error', () => {});
  return () => child.kill();
}

/** A sleep that Pause or Resume from the app cuts short. */
function wakeableSleep(ms) {
  return new Promise((done) => {
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      if (control.wake === finish) control.wake = null;
      done();
    }
    control.wake = finish;
  });
}

/**
 * Waits between empty polls, pinging the Portal every heartbeat so the runner
 * health chip keeps reading Ready, and carrying Paused. See idleWait in lib.mjs.
 * Pause or Resume from the app ends the wait early.
 */
function waitIdle(config, ms) {
  const pausedAtStart = control.paused;
  const changedAtStart = control.changed;
  return idleWait({
    ms,
    sleep: wakeableSleep,
    // A run that ends frees a slot, so the wait ends too.
    stopped: () => control.paused !== pausedAtStart || control.changed !== changedAtStart,
    ping: () => ping(config, { paused: control.paused, held: heldRuns() }),
  });
}

/**
 * Every slot is in use, or the runner is paused with runs still going. Waits
 * one heartbeat, or less when a run ends or Pause changes, then pings so the
 * Portal keeps seeing the runner while it works.
 */
async function waitBusy(config, ms = HEARTBEAT_MS) {
  const changedAtStart = control.changed;
  const pausedAtStart = control.paused;
  await wakeableSleep(ms);
  if (control.changed !== changedAtStart || control.paused !== pausedAtStart) return;
  await ping(config, { held: heldRuns() }).catch((error) => say(error.message));
}

/** How long a GitHub sign-in check is trusted before `gh auth status` runs again. */
const GITHUB_CHECK_MS = 10 * 60_000;
let githubCheckedAt = 0;
let githubSignedIn = true;

/** Supervised only: builds push with gh, so a signed-out gh means builds wait. */
function githubReady() {
  if (!supervised) return true;
  const now = Date.now();
  if (now - githubCheckedAt < GITHUB_CHECK_MS) return githubSignedIn;
  githubCheckedAt = now;
  const checked = spawnSync('gh', ['auth', 'status'], { stdio: 'ignore', timeout: 15_000 });
  githubSignedIn = checked.status === 0;
  return githubSignedIn;
}

/**
 * `npm run runner -- remove`: Remove this runner in the app. Revokes the
 * registration in the Portal with the runner's own secret, removes the launchd
 * agent, then deletes the Keychain entry and the saved file. The local steps
 * run even when the Portal cannot be reached; exit code 3 says the revoke did
 * not happen, so the app can tell the person to revoke it in the Portal.
 */
async function runRemove({ production }) {
  const deployment = deploymentFor(production);
  const saved = readSavedConfig(production);
  const id = saved.RUNNER_ID || '';
  let revoked = !id;
  if (id) {
    const token = readKeychainSecret(deployment.name, id);
    const env = readEnv({ PORTAL_AGENT_URL: saved.PORTAL_AGENT_URL, RUNNER_PRODUCTION: saved.RUNNER_PRODUCTION }, { production, token });
    if (env.ok) {
      try {
        await runnerClient({ url: env.url, token: env.token, runnerId: id, timeoutMs: 15_000 }).unpair();
        revoked = true;
      } catch (error) {
        // 401: the Portal no longer knows this secret, so it is already revoked.
        if (error.status === 401) revoked = true;
        else say(`Could not revoke ${id} in the Portal: ${error.message}`);
      }
    } else {
      say(`Could not revoke ${id} in the Portal: ${env.error}`);
    }
  }
  // Preview worktrees go with the runner, never forced. The Portal stopped their previews when it revoked the runner.
  for (const clone of runnerClones()) removePreviewWorktrees(git, clone, say);
  runUninstall({ production, say });
  // The Cursor key goes with the runner: it is this Mac's, kept for this runner only.
  const keychainGone = deleteKeychainSecret(deployment.name, id) && deleteCursorKey();
  removeSavedConfig(production);
  say(`${id || 'This runner'}: ${revoked ? 'revoked in the Portal' : 'NOT revoked in the Portal'}, launchd agent removed, ${keychainGone ? 'Keychain secret deleted' : 'Keychain secret could not be deleted'}.`);
  if (!keychainGone) process.exit(4);
  if (!revoked) process.exit(3);
}

/**
 * `app-release`: the latest runner app build, for the Mac app's self-update.
 * The app never holds the runner secret, so it asks through this command,
 * which prints one app_release line. Exit 3 when the Portal refuses the
 * secret, 2 when this Mac is not paired, 1 when the Portal can't be reached.
 */
async function runAppRelease({ production }) {
  const saved = readSavedConfig(production);
  const id = saved.RUNNER_ID || '';
  if (!id) process.exit(2);
  const token = readKeychainSecret(deploymentFor(production).name, id);
  const env = readEnv({ PORTAL_AGENT_URL: saved.PORTAL_AGENT_URL, RUNNER_PRODUCTION: saved.RUNNER_PRODUCTION }, { production, token });
  if (!env.ok) {
    process.stderr.write(`${env.error}\n`);
    process.exit(2);
  }
  try {
    const result = await runnerClient({ url: env.url, token: env.token, runnerId: id, timeoutMs: 15_000 }).appRelease();
    process.stdout.write(supervisorLine('app_release', { release: result?.release ?? null }));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(error.status === 401 ? 3 : 1);
  }
}

/**
 * The assist loop: one milestone form assist job at a time, apart from the run
 * slots. See assist.mjs. Its sleep is a plain timer, so Pause and Resume, which
 * wake the claim loop, take effect here on the next poll.
 */
function startAssistLoop(config) {
  const api = client(config);
  let unsupportedSaid = false;
  assistLoop({
    claim: () => api.assistClaim({ repos: config.repos, ...(supervised ? { paused: false } : {}) }),
    run: async (job) => {
      say(`AI assist · ${job.kind ?? 'job'}`);
      const outcome = await runAssist(config, job);
      say(outcome.error ? `AI assist failed: ${outcome.error}` : 'AI assist done');
      return outcome;
    },
    report: (body) => api.assistResult(body),
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    paused: () => control.paused,
    onError: (error) => {
      // A Portal that predates assist has no such route. Said once, then asked again rarely.
      if (error.status === 404) {
        if (!unsupportedSaid) say('This Portal takes no AI assist jobs yet.');
        unsupportedSaid = true;
        return;
      }
      say(`AI assist: ${error.message}`);
    },
  }).catch((error) => say(`AI assist stopped: ${error.message}`));
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed.ok) {
    process.stderr.write(`${parsed.error}\n`);
    process.exit(2);
  }
  const { production } = parsed.options;
  if (parsed.options.command === 'setup') {
    supervised = parsed.options.supervised === true;
    await runSetup({ production, id: parsed.options.id, say, report: supervised ? report : null });
    return;
  }
  if (parsed.options.command === 'install') return runInstall({ production, say });
  if (parsed.options.command === 'uninstall') return runUninstall({ production, say });
  if (parsed.options.command === 'remove') return runRemove({ production });
  if (parsed.options.command === 'app-release') return runAppRelease({ production });
  supervised = parsed.options.supervised === true;
  control.paused = parsed.options.paused === true;
  if (supervised) listenForCommands();
  // The environment wins; otherwise the file and Keychain entry setup wrote.
  const saved = readSavedConfig(production);
  const id = parsed.options.id || saved.RUNNER_ID || '';
  if (!id && !production && readSavedConfig(true).RUNNER_ID) {
    process.stderr.write('This Mac is paired to production only. Start it with --production.\n');
    process.exit(2);
  }
  if (!id) {
    report('attention', { reason: 'not_paired' });
    process.stderr.write('No runner id. Run npm run runner -- setup, or pass --id.\n');
    process.exit(2);
  }
  const url = process.env.PORTAL_AGENT_URL || saved.PORTAL_AGENT_URL || '';
  const token = process.env.RUNNER_TOKEN || readKeychainSecret(deploymentFor(production).name, id);
  const env = readEnv({ PORTAL_AGENT_URL: url, RUNNER_PRODUCTION: saved.RUNNER_PRODUCTION }, { production, token });
  if (!env.ok) {
    if (!token) report('attention', { reason: 'not_paired' });
    process.stderr.write(`${env.error}\n`);
    process.exit(2);
  }
  // A registered runner names no repository and serves every project that has one,
  // each in its own clone. --repo narrows it to those repositories.
  const agent = agentSettings(process.env, saved);
  if (!agent.ok) {
    process.stderr.write(`${agent.error}\n`);
    process.exit(2);
  }
  const config = { ...env, id, mode: parsed.options.mode, repos: parsed.options.repos, model: agent.model, effort: agent.effort };
  const serves = config.repos.length ? config.repos.join(', ') : 'every project with a repository';
  say(`Runner ${config.id} · ${config.mode} · ${serves} · ${new URL(config.url).hostname}`);
  say(`Claude runs use ${agentLabel(config)}`);
  report('started', { runnerId: config.id, production: config.production, paused: control.paused });
  if (!parsed.options.once) startPreviews(config);
  const slots = runSlots(parsed.options.parallel);
  heldRuns = () => slots.held();
  if (slots.size > 1) say(`Works up to ${slots.size} milestones at once`);

  // Milestone form assist runs on its own loop, next to the claim loop below: it
  // keeps polling while every slot is busy and stops polling while paused. It
  // never tidies branches or touches a clone. A one-shot run takes no assist jobs.
  if (!parsed.options.once) startAssistLoop(config);

  /** One run in its own slot. It reports working and finished with its run id, then frees the slot. */
  function startRun(work) {
    const driver = selectDriver(work);
    // A grilling turn carries its milestone, if any, inside its session.
    const runMilestone = work.kind === GRILLING_KIND ? work.session?.milestone : work.milestone;
    const about = {
      runId: work.runId,
      kind: work.kind,
      milestoneId: runMilestone?.id ?? null,
      milestone: runMilestone?.name ?? work.session?.project?.name ?? work.resolve?.project?.name ?? '',
      ...(work.kind === 'task' ? { taskOrder: work.task?.order ?? null, task: work.task?.title ?? '' } : {}),
    };
    slots.start(work.runId);
    stops.begin(work.runId);
    branchesInUse.set(work.runId, branchKey(work.milestone?.repo, work.milestone?.branch));
    report('working', { ...about, running: slots.running });
    return (async () => {
      const release = holdAwake();
      let status = 'done';
      let buildStillRunning = false;
      try {
        if (driver === 'cursor') {
          buildStillRunning = (await doBuild(config, work)) === 'running';
          status = buildStillRunning ? 'running' : 'done';
        } else if (work.kind === 'task') status = (await doTask(config, work)) ?? 'failed';
        else if (work.kind === DESIGN_CHECK_KIND) status = await doDesignCheck(config, work);
        else if (work.kind === GRILLING_KIND) status = await doGrilling(config, work);
        else if (work.kind === DEPLOY_RESOLVE_KIND) status = await doDeployResolve(config, work);
        else status = await doPlanning(config, work);
      } catch (error) {
        say(error.message);
        if (stops.stopped(work.runId)) status = STOPPED;
        else {
          // A clone that failed blocks the run with its own reason, which lands in an Ask waiting on Peter.
          const blocked = typeof error.reason === 'string' && error.reason ? error.reason : null;
          const reason = blocked ?? 'The runner hit an error';
          const api = client(config);
          const failure =
            work.kind === 'build'
              ? api.reportBuild({ runId: work.runId, status: 'failed', reason })
              : work.kind === 'task'
                ? api.completeTask({ runId: work.runId, status: blocked ? 'blocked' : 'failed', cause: 'failed', reason })
                : work.kind === DESIGN_CHECK_KIND
                  ? api.failDesignCheck({ runId: work.runId, reason })
                  : work.kind === GRILLING_KIND
                    ? api.failGrilling({ runId: work.runId, reason })
                    : work.kind === DEPLOY_RESOLVE_KIND
                      ? api.failDeployResolve({ runId: work.runId, reason })
                      : api.failPlanning({ runId: work.runId, reason });
          await failure.catch((failed) => say(failed.message));
          status = blocked ? 'blocked' : 'failed';
        }
      } finally {
        release();
        stops.end(work.runId);
        branchesInUse.delete(work.runId);
      }
      // A Cursor agent still going: give the slot back, and follow it again after a minute.
      if (buildStillRunning) slots.coolDown(work.runId, RECHECK_MS);
      else slots.finish(work.runId);
      report('finished', { ...about, status, running: slots.running });
      control.changed += 1;
      control.wake?.();
    })();
  }

  let empty = 0;
  let failures = 0;
  let usageWaiting = false;
  for (;;) {
    if (control.paused) {
      // Pause after this run: runs in progress finish first, and only then is the runner Paused.
      if (slots.running > 0) {
        await waitBusy(config);
        continue;
      }
      if (pauses.take()) {
        report('paused');
        // A paused runner hosts no previews. The Portal stops them too, with "Runner paused".
        await previews?.stopAll().catch((error) => say(`Local preview: ${error.message}`));
      }
      await ping(config, { paused: true }).catch((error) => say(error.message));
      await wakeableSleep(HEARTBEAT_MS);
      continue;
    }
    if (!githubReady()) {
      report('attention', { reason: 'github' });
      await wakeableSleep(RECHECK_MS);
      continue;
    }
    // The usage limit holds every slot. Runs already going finish; nothing new is claimed.
    const held = usage.remainingMs();
    if (held > 0) {
      usageWaiting = true;
      if (parsed.options.once) break;
      await waitBusy(config, Math.min(HEARTBEAT_MS, held));
      continue;
    }
    if (usageWaiting) {
      usageWaiting = false;
      say('The usage limit has reset. Taking work again.');
    }
    if (!slots.free()) {
      await waitBusy(config, Math.min(HEARTBEAT_MS, slots.nextCoolDownMs() ?? HEARTBEAT_MS));
      continue;
    }
    let work;
    try {
      work = honourStops(
        await client(config).claim({
          mode: config.mode,
          repos: config.repos,
          slots: slots.size,
          held: slots.held(),
          grilling: true,
          deployResolve: true,
          assist: true,
          ...(supervised ? { paused: false } : {}),
        }),
      );
      // A claim on a Building milestone makes this runner its preview host, and the answer's list already names it.
      rememberForPreview(work.milestone);
      followPreviews(work);
      // The claim's own run starts first, so its branch counts as in use.
      if (work.kind !== 'task' && work.kind !== 'planning' && work.kind !== 'build' && work.kind !== GRILLING_KIND) await tidy(config, work);
      failures = 0;
    } catch (error) {
      say(error.message);
      failures += 1;
      const reason = attentionForStatus(error.status) ?? (failures >= 3 ? 'unreachable' : null);
      if (reason) report('attention', { reason });
      if (parsed.options.once) process.exit(1);
      await wakeableSleep(CLAIM_ERROR_WAIT_MS);
      continue;
    }
    // A kind this runner does not know (a newer Portal) is left alone, like nothing to do.
    if (isRunKind(work.kind)) {
      empty = 0;
      // A Portal that predates parallel runs hands back a run this runner already holds. Wait for it instead.
      if (slots.held().includes(work.runId)) {
        await waitBusy(config);
        continue;
      }
      const run = startRun(work);
      if (parsed.options.once) {
        await run;
        break;
      }
      // Fill the next free slot straight away.
      continue;
    }
    empty += 1;
    if (slots.running === 0) {
      report('idle');
      if (!parsed.options.once) say('Nothing to do. Waiting.');
    }
    if (parsed.options.once) break;
    const coolDown = slots.nextCoolDownMs();
    await waitIdle(config, coolDown == null ? idleDelayMs(empty) : Math.min(idleDelayMs(empty), Math.max(coolDown, 1_000)));
  }
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
});
