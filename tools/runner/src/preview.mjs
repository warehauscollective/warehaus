// Automatic local previews (runner protocol 8). The runner that builds a
// milestone hosts its preview on this Mac: a Next server for the milestone
// branch, against shared dev Convex only, so staff can watch the build.
//
// Each preview runs from its own worktree of the milestone branch, beside the
// build worktree and never the runner's build folder. The Portal says which
// previews this runner hosts, on every claim and ping answer (`previews`); the
// manager starts the ones it is not running, stops the ones that left the
// list, and honours Start again. It reports a preview's state only when it
// changes: Starting, Live, Stopped or Failed. There are no timed writes.
//
// It reuses preview:pr's guards (scripts/preview-pr.mjs): shared dev
// graceful-mastiff-960 only, production refused. It never runs `convex dev`,
// never pushes Convex functions and never starts a Vercel build.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  assertBranchName,
  assertPreviewTarget,
  fastForward,
  previewEnv,
  serverEnv,
  serverLaunch,
} from '../../../scripts/preview-pr.mjs';

/** At most this many previews run at once on one runner. */
export const PREVIEW_LIMIT = 2;
/** The first port a preview takes. Each gets its own, from here up. */
export const PREVIEW_PORT_MIN = 3100;
export const PREVIEW_PORT_MAX = 3199;
/** How long a preview may take from launch until its port answers. */
export const PREVIEW_LIVE_TIMEOUT_MS = 3 * 60_000;
const PREVIEW_POLL_MS = 1_000;
/** How long a stopped server gets to exit before its worktree is removed anyway. */
const STOP_WAIT_MS = 7_000;

export const PREVIEW_REASONS = Object.freeze({
  noClone: 'This runner has no clone with the milestone branch',
  noEnv: 'This runner has no shared dev settings for the preview (apps/portal/.env.local in its clone)',
  worktree: 'The preview worktree could not be created',
  install: 'npm install failed in the preview worktree',
  noPort: `No free port from ${PREVIEW_PORT_MIN} to ${PREVIEW_PORT_MAX}`,
  noAnswer: 'The preview server did not answer in time',
  exited: 'The preview server stopped',
});

/** The reason on a preview stopped so a newer one can run. */
export function roomReason(name) {
  return `Stopped to make room for ${name}`;
}

/** The preview worktree for a milestone: beside the build worktree, never the build folder itself. */
export function previewDirFor(buildDir) {
  return `${buildDir}-preview`;
}

/**
 * Which running preview stops when another would start and the runner is full.
 * The rule lives here only: the one that started first. (Peter's open item may
 * make it the one longest without a commit: compare `lastCommitAt` instead.)
 */
export function pickEviction(running) {
  let oldest = null;
  for (const entry of running) if (!oldest || entry.startedAt < oldest.startedAt) oldest = entry;
  return oldest;
}

/** The previews the Portal lists in a claim or ping answer, or null when the answer carries none. */
export function hostedPreviews(reply) {
  if (!reply || !Array.isArray(reply.previews)) return null;
  const out = [];
  for (const item of reply.previews) {
    if (!item || typeof item.milestoneId !== 'string' || !item.milestoneId) continue;
    let branch = typeof item.branch === 'string' ? item.branch : null;
    try {
      assertBranchName(branch);
    } catch {
      branch = null;
    }
    out.push({
      milestoneId: item.milestoneId,
      branch,
      restartAt: typeof item.restartAt === 'number' && Number.isFinite(item.restartAt) ? item.restartAt : null,
    });
  }
  return out;
}

/**
 * The preview manager. Everything outside this file comes in through `deps`,
 * so a test can stand in for git, the server, the port check and the Portal.
 *
 * @param {object} deps
 * @param {(cwd: string, args: string[]) => { ok: boolean, out: string, err?: string }} deps.git
 * @param {(command: string, args: string[], options: { cwd: string, env: object }) => { exited: Promise<number>, stop: () => void, tail?: () => string }} deps.startProcess
 * @param {(port: number) => Promise<boolean>} deps.portInUse
 * @param {(body: { milestoneId: string, state: string, port?: number, reason?: string }) => Promise<unknown>} deps.report
 * @param {(branch: string) => string | null} deps.findRepo  a clone with the branch on origin, when no claim named one
 * @param {(repo: string, branch: string) => string} deps.buildDirFor  the build worktree of the branch (repo.mjs worktreeDir)
 * @param {(repo: string) => object | null} deps.readEnv  the shared dev settings for the preview server
 * @param {object} [deps.baseEnv]  the few names any child gets
 * @param {object} [deps.processEnv]  the runner's own environment, for preview:pr's overrides
 * @param {(path: string) => boolean} [deps.exists]
 * @param {(ms: number) => Promise<void>} [deps.sleep]
 * @param {() => number} [deps.clock]
 * @param {(message: string) => void} [deps.say]
 * @param {number} [deps.limit]
 */
export function previewManager({
  git,
  startProcess,
  portInUse,
  report,
  findRepo = () => null,
  buildDirFor,
  readEnv,
  baseEnv = {},
  processEnv = {},
  exists = existsSync,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
  clock = () => Date.now(),
  say = () => {},
  limit = PREVIEW_LIMIT,
  liveTimeoutMs = PREVIEW_LIVE_TIMEOUT_MS,
}) {
  /** milestoneId → the preview this runner runs. */
  const entries = new Map();
  /** milestoneId → when this runner stopped it for room or saw it fail; it starts again only on a newer Start again. */
  const ended = new Map();
  /** milestoneId → the last state reported, so only a change is sent. */
  const reported = new Map();
  /** milestoneId → what claims said about the milestone: its repository and name. */
  const known = new Map();
  /** Starts and stops run one after another, so two never race for a port or a worktree. */
  let queue = Promise.resolve();
  const serial = (job) => {
    const next = queue.then(job, job);
    queue = next.catch(() => {});
    return next;
  };

  async function send(milestoneId, state, { port, reason } = {}) {
    const key = `${state}|${port ?? ''}|${reason ?? ''}`;
    if (reported.get(milestoneId) === key) return;
    reported.set(milestoneId, key);
    try {
      await report({ milestoneId, state, ...(Number.isInteger(port) ? { port } : {}), ...(reason ? { reason } : {}) });
    } catch (error) {
      // Sent again on the next change. A Portal that predates previews has no such route.
      reported.delete(milestoneId);
      if (error?.status !== 404) say(`Local preview report failed: ${error?.message ?? error}`);
    }
  }

  /** What a claim said about its milestone, so its preview knows its clone and name. */
  function remember(milestone) {
    if (!milestone || typeof milestone.id !== 'string') return;
    known.set(milestone.id, { repo: milestone.repo ?? null, name: milestone.name ?? null, branch: milestone.branch ?? null });
  }

  function nameOf(milestoneId, branch) {
    return known.get(milestoneId)?.name || branch || 'another milestone';
  }

  function repoFor(milestoneId, branch) {
    const repo = known.get(milestoneId)?.repo;
    return repo ?? findRepo(branch);
  }

  async function choosePort(entry) {
    for (let port = PREVIEW_PORT_MIN; port <= PREVIEW_PORT_MAX; port += 1) {
      if ([...entries.values()].some((other) => other !== entry && other.port === port)) continue;
      // Held before the check, so a second start at the same time takes the next one.
      entry.port = port;
      if (!(await portInUse(port))) return port;
    }
    entry.port = null;
    return null;
  }

  function removeWorktree(entry) {
    if (!entry.dir || !entry.repo || !exists(join(entry.dir, '.git'))) return;
    // Never forced: a worktree with changes stays, and the refusal is said.
    const removed = git(entry.repo, ['worktree', 'remove', entry.dir]);
    if (!removed.ok) say(`Preview worktree kept at ${entry.dir}: ${(removed.err ?? '').split('\n')[0] || 'git refused'}`);
  }

  function ensureWorktree(entry) {
    if (exists(join(entry.dir, '.git'))) return true;
    git(entry.repo, ['fetch', '--quiet', 'origin']);
    // Detached at origin's branch: the build worktree holds the branch itself.
    // A branch not on origin yet starts from the default branch and fast-forwards after the first push.
    const onOrigin = git(entry.repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${entry.branch}`]).ok;
    const base = onOrigin ? `origin/${entry.branch}` : 'origin/HEAD';
    git(entry.repo, ['worktree', 'prune']);
    return git(entry.repo, ['worktree', 'add', '--detach', entry.dir, base]).ok;
  }

  /** npm install in the preview worktree. True when it worked. */
  async function install(entry) {
    const run = startProcess('npm', ['install'], { cwd: entry.dir, env: { ...baseEnv } });
    entry.child = run;
    const code = await run.exited;
    if (entry.child === run) entry.child = null;
    return code === 0;
  }

  async function fail(entry, reason) {
    if (entry.cancelled) return;
    entry.cancelled = true;
    entries.delete(entry.milestoneId);
    ended.set(entry.milestoneId, clock());
    say(`Local preview failed · ${entry.branch} · ${reason}`);
    await send(entry.milestoneId, 'failed', { reason });
    await endProcesses(entry);
    removeWorktree(entry);
  }

  /** Ends the server and any install, and waits a little for them to go. */
  async function endProcesses(entry) {
    const running = [entry.server, entry.child].filter(Boolean);
    for (const proc of running) proc.stop();
    if (running.length) await Promise.race([Promise.all(running.map((proc) => proc.exited)), sleep(STOP_WAIT_MS)]);
  }

  /** From an empty folder to a server whose port answers. Every step checks for a stop. */
  async function launch(entry) {
    let env;
    const fileEnv = readEnv(entry.repo);
    if (!fileEnv) return fail(entry, PREVIEW_REASONS.noEnv);
    try {
      env = previewEnv(fileEnv, processEnv);
      // The preview:pr guard: shared dev only, production refused. Its message never repeats a URL.
      assertPreviewTarget(env);
    } catch (error) {
      return fail(entry, error instanceof Error ? error.message : 'preview: refusing to start.');
    }
    if (!ensureWorktree(entry)) return fail(entry, PREVIEW_REASONS.worktree);
    if (entry.cancelled) return;
    entry.head = git(entry.dir, ['rev-parse', 'HEAD']).out;
    say(`Local preview · installing · ${entry.branch}`);
    if (!(await install(entry))) return fail(entry, PREVIEW_REASONS.install);
    if (entry.cancelled) return;
    const port = await choosePort(entry);
    if (entry.cancelled) return;
    if (port == null) return fail(entry, PREVIEW_REASONS.noPort);
    const launchWith = serverLaunch(entry.dir);
    const server = startProcess(launchWith.command, launchWith.args, {
      cwd: entry.dir,
      env: serverEnv({ ...baseEnv, ...env, PORT: String(port), PORTAL_PORT: String(port) }, entry.branch),
    });
    entry.server = server;
    let exitCode = null;
    server.exited.then((code) => {
      exitCode = code;
      if (!entry.cancelled) fail(entry, `${PREVIEW_REASONS.exited} (exit ${code})`);
    });
    const deadline = clock() + liveTimeoutMs;
    while (!entry.cancelled && exitCode == null) {
      if (await portInUse(port)) break;
      if (clock() >= deadline) return fail(entry, PREVIEW_REASONS.noAnswer);
      await sleep(PREVIEW_POLL_MS);
    }
    if (entry.cancelled || exitCode != null) return;
    entry.state = 'live';
    say(`Local preview live · ${entry.branch} · http://localhost:${port}/`);
    await send(entry.milestoneId, 'live', { port });
  }

  /**
   * Stops one preview: its server or install ends, and its worktree goes
   * (unless it restarts in place). Reports Stopped only when `reason` is
   * given: a preview that left the Portal's list is already stopped there,
   * with the Portal's own reason, which a report would overwrite.
   */
  async function stopEntry(entry, { reason = null, keepWorktree = false } = {}) {
    entry.cancelled = true;
    entries.delete(entry.milestoneId);
    await endProcesses(entry);
    await entry.launched?.catch(() => {});
    if (!keepWorktree) removeWorktree(entry);
    if (reason) {
      ended.set(entry.milestoneId, clock());
      await send(entry.milestoneId, 'stopped', { reason });
    } else {
      reported.delete(entry.milestoneId);
    }
    say(`Local preview stopped · ${entry.branch}${reason ? ` · ${reason}` : ''}`);
  }

  async function start(item, { keepDir = null } = {}) {
    const branch = item.branch ?? known.get(item.milestoneId)?.branch ?? null;
    if (!branch) return;
    const repo = repoFor(item.milestoneId, branch);
    const entry = {
      milestoneId: item.milestoneId,
      branch,
      repo,
      dir: keepDir ?? (repo ? previewDirFor(buildDirFor(repo, branch)) : null),
      port: null,
      state: 'starting',
      startedAt: clock(),
      server: null,
      child: null,
      cancelled: false,
    };
    // Full: the one the rule picks stops first, and says why.
    while (entries.size >= limit) {
      const victim = pickEviction([...entries.values()]);
      if (!victim) break;
      await stopEntry(victim, { reason: roomReason(nameOf(item.milestoneId, branch)) });
    }
    entries.set(item.milestoneId, entry);
    ended.delete(item.milestoneId);
    say(`Local preview starting · ${branch}`);
    await send(item.milestoneId, 'starting');
    if (!repo) return fail(entry, PREVIEW_REASONS.noClone);
    entry.launched = launch(entry).catch((error) => fail(entry, error?.message ?? 'The preview could not start'));
  }

  /**
   * The Portal's list from a claim or ping answer. Starts what is listed and
   * not running, stops what runs and is no longer listed, and restarts one
   * staff asked to Start again. Returns once starts are under way, not live.
   */
  function sync(list) {
    if (!Array.isArray(list)) return Promise.resolve();
    return serial(async () => {
      const wanted = new Map(list.map((item) => [item.milestoneId, item]));
      for (const entry of [...entries.values()]) {
        if (!wanted.has(entry.milestoneId)) await stopEntry(entry);
      }
      for (const item of list) {
        const entry = entries.get(item.milestoneId);
        if (entry) {
          if (item.restartAt != null && item.restartAt > entry.startedAt) {
            const dir = entry.dir;
            await stopEntry(entry, { keepWorktree: true });
            await start(item, { keepDir: dir });
          }
          continue;
        }
        // Stopped for room or failed here: it waits for Start again rather than pushing another out.
        const endedAt = ended.get(item.milestoneId);
        if (endedAt != null && !(item.restartAt != null && item.restartAt > endedAt)) continue;
        await start(item);
      }
    });
  }

  /**
   * After a push on the milestone branch: fast-forward its preview worktree
   * and rerun npm install only when package-lock.json changed. Next hot
   * reloads the rest. Does nothing when this runner runs no preview of it.
   */
  function refresh(milestoneId) {
    const entry = entries.get(milestoneId);
    if (!entry || !entry.dir || entry.cancelled || !exists(join(entry.dir, '.git'))) return Promise.resolve(null);
    return serial(async () => {
      const result = fastForward(git, entry.dir, entry.branch);
      if (!result.ok) {
        say(`Local preview not updated · ${entry.branch} · ${result.error}`);
        return result;
      }
      if (result.changed) {
        entry.head = result.after;
        say(`Local preview updated · ${entry.branch} · ${result.after.slice(0, 7)}`);
      }
      if (result.lockfileChanged && !entry.cancelled) {
        say(`Local preview · package-lock.json changed · installing · ${entry.branch}`);
        if (!(await install(entry))) say(`Local preview · ${PREVIEW_REASONS.install}`);
      }
      return result;
    });
  }

  /** Pause, unpair or exit: every preview stops and its worktree goes. Nothing is reported: the Portal stops them itself. */
  function stopAll() {
    return serial(async () => {
      for (const entry of [...entries.values()]) await stopEntry(entry);
    });
  }

  /**
   * The runner is exiting now: end every server and install at once, and
   * remove the worktrees without forcing. Synchronous, for the exit hook.
   */
  function stopAllNow() {
    for (const entry of [...entries.values()]) {
      entry.cancelled = true;
      entry.server?.stop();
      entry.child?.stop();
      entries.delete(entry.milestoneId);
      removeWorktree(entry);
    }
  }

  return {
    remember,
    sync,
    refresh,
    stopAll,
    stopAllNow,
    running: () => [...entries.values()].map(({ milestoneId, branch, port, state, startedAt, dir }) => ({ milestoneId, branch, port, state, startedAt, dir })),
  };
}

/**
 * Remove this runner's leftover preview worktrees from one clone, without
 * forcing. For Remove this runner, which runs apart from the runner process.
 */
export function removePreviewWorktrees(git, repo, say = () => {}) {
  const listed = git(repo, ['worktree', 'list', '--porcelain']);
  if (!listed.ok) return 0;
  let removed = 0;
  for (const line of listed.out.split('\n')) {
    if (!line.startsWith('worktree ')) continue;
    const dir = line.slice('worktree '.length).trim();
    if (!dir.endsWith('-preview')) continue;
    const result = git(repo, ['worktree', 'remove', dir]);
    if (result.ok) removed += 1;
    else say(`Preview worktree kept at ${dir}: ${(result.err ?? '').split('\n')[0] || 'git refused'}`);
  }
  return removed;
}
