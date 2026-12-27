// Git and GitHub steps for a milestone branch: create it from the default
// branch, push it, and keep its one pull request. Every program is started
// through `exec`, so a test can run real git against a throwaway repository
// and stand in for `gh`. Nothing here talks to the Portal or to a model.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { hasPortalTask, withPortalTask, cloneFailedReason, clonePath, cloneRepoName, cloneWorktreePath, defaultBranchName, leftoverLabel, isMilestoneBranch, pullRequestBody, repoFromRemote, worktreeName } from './lib.mjs';

/** How long a leftover ref is kept before branch cleanup removes it (ADR-0017). */
export const LEFTOVER_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * @param {{ exec?: typeof spawnSync, say?: (message: string) => void }} [options]
 *   `exec` has the shape of `spawnSync(program, args, options)`.
 */
export function repoTools({ exec = spawnSync, say = () => {} } = {}) {
  function git(cwd, args, { env, input } = {}) {
    const result = exec('git', args, { cwd, encoding: 'utf8', ...(env ? { env: { ...process.env, ...env } } : {}), ...(input !== undefined ? { input } : {}) });
    return { ok: result.status === 0, out: (result.stdout ?? '').trim(), err: (result.stderr ?? '').trim() };
  }

  function gh(cwd, args) {
    const result = exec('gh', args, { cwd, encoding: 'utf8' });
    return { ok: result.status === 0, out: (result.stdout ?? '').trim(), err: (result.stderr ?? '').trim() };
  }

  /** The repository's default branch: origin/HEAD, else what GitHub says, else main. */
  function defaultBranch(repo) {
    const ref = git(repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
    let fromGh = '';
    if (!ref.ok) {
      const viewed = gh(repo, ['repo', 'view', '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name']);
      if (viewed.ok) fromGh = viewed.out;
    }
    return defaultBranchName(ref.ok ? ref.out : '', fromGh);
  }

  /**
   * The runner's own clone of `owner/name` under <home>/repos. An existing
   * clone is used only when its origin is that repository. Throws an error
   * carrying `reason` when the repository cannot be cloned or the folder holds
   * another one, so the run is blocked for Peter instead of retried.
   */
  function ensureClone(repo, home) {
    const name = cloneRepoName(repo);
    const fail = (detail) => Object.assign(new Error(detail ? `${cloneFailedReason(repo)}: ${detail}` : cloneFailedReason(repo)), { reason: cloneFailedReason(repo) });
    if (!name) throw fail('');
    const dir = clonePath(home, name);
    if (existsSync(join(dir, '.git'))) {
      const origin = repoFromRemote(git(dir, ['remote', 'get-url', 'origin']).out);
      if (origin !== name) throw Object.assign(new Error(`${dir} is ${origin ?? 'not a GitHub clone'}, not ${name}.`), { reason: `The runner's clone of ${name} points somewhere else` });
      git(dir, ['fetch', 'origin', '--quiet']);
      return dir;
    }
    mkdirSync(dirname(dir), { recursive: true });
    const cloned = git(dirname(dir), ['clone', '--quiet', `https://github.com/${name}.git`, dir]);
    if (!cloned.ok) throw fail(cloned.err.split('\n')[0] ?? '');
    return dir;
  }

  /**
   * A worktree for the milestone branch, created from the default branch when
   * the branch is new. For the runner's own clone (<home>/repos/<owner>/<name>)
   * it goes in <home>/worktrees/<owner>/<name>; for any other checkout, beside it.
   */
  /** Where a milestone branch's worktree lives for this checkout. See ensureWorktree. */
  function worktreeDir(repo, branch) {
    const owner = dirname(repo);
    return basename(dirname(owner)) === 'repos'
      ? cloneWorktreePath(dirname(dirname(owner)), `${basename(owner)}/${basename(repo)}`, branch)
      : resolve(repo, '..', 'warehaus-runner', worktreeName(branch));
  }

  /**
   * The prepare step (ADR-0017), run before every task, Cursor build, planning
   * run, design check and grilling turn: the worktree is put back to the
   * milestone branch as it is on GitHub, so no job inherits another job's
   * leftover edits and a job runs the same on any Mac.
   *
   *   1. Fetch origin. A failed fetch blocks the job: resetting to a stale
   *      origin would not be "as it is on GitHub".
   *   2. Local commits not yet on GitHub are pushed (never forced). When the
   *      push is refused they are saved to `refs/warehaus/leftover/<label>-commits`.
   *   3. Uncommitted edits, untracked files included and ignored files not,
   *      are saved as one commit on HEAD to `refs/warehaus/leftover/<label>`.
   *      The stash stack and the index are not touched.
   *   4. `reset --hard` to origin/<branch>, or to origin's default branch when
   *      the milestone branch is not on GitHub yet.
   *   5. `clean -fd`: untracked files go, ignored ones (node_modules,
   *      .env.local) stay.
   *
   * Nothing is reset before what it would drop is pushed or saved: when a save
   * fails it throws an error carrying `reason` and leaves the worktree as it
   * was. Returns `{ target, pushed, leftovers }`, `leftovers` being the refs
   * written.
   *
   * @param {string} dir  the milestone worktree
   * @param {string} branch  milestone/<slug>
   * @param {{ leftover?: string }} [options]  `<task>-<attempt>` naming the leftover refs
   */
  function prepareWorkspace(dir, branch, { leftover } = {}) {
    const blocked = (reason, detail) => Object.assign(new Error(`${dir}: ${detail || reason}`), { reason });
    const label = leftoverLabel(leftover);
    const firstLine = (text) => text.split('\n')[0] ?? '';

    const fetched = git(dir, ['fetch', 'origin', '--quiet']);
    if (!fetched.ok) throw blocked('The runner could not fetch the milestone branch from GitHub', firstLine(fetched.err));
    const remoteRef = `refs/remotes/origin/${branch}`;
    const onOrigin = git(dir, ['rev-parse', '--verify', '--quiet', remoteRef]).ok;
    const base = onOrigin ? remoteRef : `refs/remotes/origin/${defaultBranch(dir)}`;
    if (!git(dir, ['rev-parse', '--verify', '--quiet', base]).ok) throw blocked('The milestone branch has no base on GitHub', `${base} does not exist.`);

    const leftovers = [];
    const save = (ref, sha) => {
      // --create-reflog stamps when the ref was saved, which pruneLeftoverRefs ages it by.
      const written = git(dir, ['update-ref', '--create-reflog', '-m', 'runner: leftover', ref, sha]);
      if (!written.ok) throw blocked('The runner could not save leftover work before resetting', firstLine(written.err));
      leftovers.push(ref);
      say(`Saved leftover work to ${ref}.`);
    };

    // 2. Local commits not on GitHub.
    let pushed = false;
    let target = base;
    const head = git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']).out;
    const ahead = head ? git(dir, ['rev-list', '--count', `${base}..HEAD`]) : { ok: true, out: '0' };
    if (!ahead.ok) throw blocked('The runner could not compare the worktree with GitHub', firstLine(ahead.err));
    if (Number(ahead.out) > 0) {
      const push = git(dir, ['push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`]);
      if (push.ok && git(dir, ['fetch', 'origin', branch, '--quiet']).ok && git(dir, ['merge-base', '--is-ancestor', 'HEAD', remoteRef]).ok) {
        pushed = true;
        target = remoteRef;
        say(`Pushed ${ahead.out} local commit(s) on ${branch} to GitHub.`);
      } else {
        save(`refs/warehaus/leftover/${label}-commits`, head);
      }
    }

    // 3. Uncommitted edits, through a throwaway index so the real one and the stash stay as they are.
    const status = git(dir, ['status', '--porcelain', '--untracked-files=all']);
    if (!status.ok) throw blocked('The runner could not read the worktree', firstLine(status.err));
    if (status.out) {
      const indexPath = resolve(dir, git(dir, ['rev-parse', '--git-path', 'warehaus-leftover-index']).out || '.git/warehaus-leftover-index');
      const env = { GIT_INDEX_FILE: indexPath };
      try {
        rmSync(indexPath, { force: true });
        const read = head ? git(dir, ['read-tree', 'HEAD'], { env }) : { ok: true };
        const added = read.ok ? git(dir, ['add', '-A'], { env }) : read;
        const tree = added.ok ? git(dir, ['write-tree'], { env }) : added;
        if (!tree.ok || !tree.out) throw blocked('The runner could not save leftover work before resetting', firstLine(tree.err));
        const message = `Leftover edits before ${label}\n\nSaved by the runner's prepare step on ${branch}.\n`;
        const made = git(dir, ['commit-tree', tree.out, ...(head ? ['-p', head] : []), '-F', '-'], { input: message });
        if (!made.ok || !made.out) throw blocked('The runner could not save leftover work before resetting', firstLine(made.err));
        save(`refs/warehaus/leftover/${label}`, made.out);
      } finally {
        rmSync(indexPath, { force: true });
      }
    }

    // 4 and 5. GitHub's copy of the branch, ignored files kept.
    const reset = git(dir, ['reset', '--hard', '--quiet', target]);
    if (!reset.ok) throw blocked('The runner could not reset the worktree to GitHub', firstLine(reset.err));
    const cleaned = git(dir, ['clean', '-fd', '--quiet']);
    if (!cleaned.ok) throw blocked('The runner could not clean the worktree', firstLine(cleaned.err));
    return { target, pushed, leftovers };
  }

  /**
   * A worktree for the milestone branch, ready for a job. An existing one goes
   * through the prepare step; a new one is made from origin/<branch>, or from
   * the default branch when the branch is new, and is prepared too when it
   * starts from a local branch left over from an earlier worktree.
   *
   * @param {string} repo
   * @param {string} branch
   * @param {{ leftover?: string }} [options]  passed to prepareWorkspace
   */
  function ensureWorktree(repo, branch, options = {}) {
    if (!isMilestoneBranch(branch)) throw new Error(`Refusing branch ${branch}. Only milestone/<slug> is used.`);
    const dir = worktreeDir(repo, branch);
    if (existsSync(join(dir, '.git'))) {
      const current = git(dir, ['branch', '--show-current']);
      if (current.out !== branch) throw new Error(`${dir} is on ${current.out || 'no branch'}, not ${branch}.`);
      prepareWorkspace(dir, branch, options);
      return dir;
    }
    mkdirSync(dirname(dir), { recursive: true });
    git(repo, ['fetch', 'origin', '--quiet']);
    const remote = git(repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]);
    const local = git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
    const added = local.ok
      ? git(repo, ['worktree', 'add', dir, branch])
      : remote.ok
        ? git(repo, ['worktree', 'add', '-b', branch, dir, `origin/${branch}`])
        : git(repo, ['worktree', 'add', '-b', branch, dir, `origin/${defaultBranch(repo)}`]);
    if (!added.ok) throw new Error(`Could not create the worktree: ${added.err}`);
    if (local.ok) prepareWorkspace(dir, branch, options);
    return dir;
  }

  /**
   * Removes this checkout's copies of a milestone branch once its pull request
   * is merged: the worktree and the local branch. The merge workflow deleted
   * the branch on GitHub; this never deletes anything there.
   *
   * It acts only when all of these hold, and otherwise leaves everything in
   * place and returns `kept` with the reason:
   *   - the name is `milestone/<slug>`
   *   - the Portal recorded the merge (`mergedAt` is a time)
   *   - no run is held on the branch
   *   - the worktree has no uncommitted or untracked changes
   *   - origin no longer has the branch
   *   - every local commit reached origin before the merge
   *
   * Nothing is forced: `git worktree remove` and `git branch -d` both refuse
   * to drop work, and their refusal is the reason returned. The last check
   * leans on the remote-tracking ref, which is why the pruning fetch runs
   * after the branch is deleted and not before: a squash merge leaves the
   * branch outside the default branch, so its own upstream is the only proof
   * that nothing local is unpushed.
   *
   * Returns `{ status: 'cleaned', removed }` (`removed` false when there was
   * nothing left, so a second cleanup is a no-op) or `{ status: 'kept', reason }`.
   *
   * @param {string} repo  the checkout that owns the worktree
   * @param {string} branch
   * @param {{ mergedAt?: number | null, held?: boolean }} [state]
   */
  function cleanupMilestoneBranch(repo, branch, { mergedAt = null, held = false } = {}) {
    const kept = (reason) => ({ status: 'kept', reason });
    if (!isMilestoneBranch(branch)) return kept('Not a milestone branch');
    if (typeof mergedAt !== 'number' || !Number.isFinite(mergedAt) || mergedAt <= 0) return kept('The milestone has no recorded merge');
    if (held) return kept('A run is still using the branch');
    if (!existsSync(join(repo, '.git'))) return { status: 'cleaned', removed: false };

    const dir = worktreeDir(repo, branch);
    const hasWorktree = existsSync(join(dir, '.git'));
    if (hasWorktree) {
      const current = git(dir, ['branch', '--show-current']);
      if (current.out !== branch) return kept(`The worktree is on ${current.out || 'no branch'}`);
      const status = git(dir, ['status', '--porcelain']);
      if (!status.ok) return kept('The worktree could not be read');
      if (status.out) return kept('The worktree has uncommitted changes');
    }
    const local = git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).ok;
    if (!hasWorktree && !local) return { status: 'cleaned', removed: false };

    // `ls-remote --exit-code` answers 2 when origin has no such branch, 0 when it does.
    const remote = exec('git', ['ls-remote', '--exit-code', '--heads', 'origin', `refs/heads/${branch}`], { cwd: repo, encoding: 'utf8' });
    if (remote.status === 0) return kept('The branch is still on origin');
    if (remote.status !== 2) return kept('Origin could not be reached');

    // Dry run of the delete: the branch has to be merged into its upstream, or into the default branch.
    if (local && !branchFullyPushed(repo, branch)) return kept('The local branch has commits that never reached origin');

    if (hasWorktree) {
      const removed = git(repo, ['worktree', 'remove', dir]);
      if (!removed.ok) return kept(`The worktree could not be removed: ${removed.err.split('\n')[0] || 'git refused'}`);
    }
    if (local) {
      // Drops the record of a worktree folder that is already gone. It removes no files.
      git(repo, ['worktree', 'prune']);
      const deleted = git(repo, ['branch', '-d', branch]);
      if (!deleted.ok) return kept(`The local branch could not be deleted: ${deleted.err.split('\n')[0] || 'git refused'}`);
    }
    git(repo, ['fetch', '--prune', 'origin', '--quiet']);
    return { status: 'cleaned', removed: true };
  }

  /**
   * Removes the leftover refs (refs/warehaus/leftover/*, ADR-0017) older than
   * `maxAgeMs` from one clone. A ref's age is when the prepare step saved it,
   * from its reflog; a ref without one falls back to its commit's date.
   * Returns the refs it removed. Branch cleanup (tidy) calls it; there is no
   * other loop.
   *
   * @param {string} repo  a runner clone
   * @param {{ now?: number, maxAgeMs?: number }} [options]
   */
  function pruneLeftoverRefs(repo, { now = Date.now(), maxAgeMs = LEFTOVER_MAX_AGE_MS } = {}) {
    if (!existsSync(join(repo, '.git'))) return [];
    const listed = git(repo, ['for-each-ref', '--format=%(refname) %(committerdate:unix)', 'refs/warehaus/leftover/']);
    if (!listed.ok || !listed.out) return [];
    const cutoff = now - maxAgeMs;
    const pruned = [];
    for (const line of listed.out.split('\n')) {
      const [ref, committed] = line.trim().split(' ');
      if (!ref) continue;
      const logged = git(repo, ['log', '-g', '-1', '--format=%gd', '--date=unix', ref]);
      const stamp = /@\{(\d+)\}$/.exec(logged.ok ? logged.out : '');
      const savedAt = Number(stamp ? stamp[1] : committed) * 1000;
      if (!Number.isFinite(savedAt) || savedAt <= 0 || savedAt >= cutoff) continue;
      if (git(repo, ['update-ref', '-d', ref]).ok) pruned.push(ref);
    }
    return pruned;
  }

  /**
   * What `git branch -d` checks, asked before the worktree goes: the branch is
   * contained in its upstream as last fetched, or in the default branch.
   */
  function branchFullyPushed(repo, branch) {
    const upstream = git(repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]);
    if (upstream.ok && git(repo, ['merge-base', '--is-ancestor', `refs/heads/${branch}`, `refs/remotes/origin/${branch}`]).ok) return true;
    return git(repo, ['merge-base', '--is-ancestor', `refs/heads/${branch}`, `refs/remotes/origin/${defaultBranch(repo)}`]).ok;
  }

  /**
   * One pull request per milestone, from the milestone branch into the default
   * branch. Finds the open one, or opens it. Returns its URL, or null when
   * `gh` is missing or the call fails: the task still completes, and the
   * GitHub webhook stores the link when the pull request appears.
   */
  function ensurePullRequest(dir, work) {
    const branch = work.milestone.branch;
    const found = gh(dir, ['pr', 'view', branch, '--json', 'url,state']);
    if (found.ok) {
      try {
        const parsed = JSON.parse(found.out);
        if (parsed.state === 'OPEN' && typeof parsed.url === 'string') return parsed.url;
      } catch {
        // Fall through and open one.
      }
    }
    const created = gh(dir, ['pr', 'create', '--base', defaultBranch(dir), '--head', branch, '--title', work.milestone.name, '--body', pullRequestBody(work)]);
    if (!created.ok) {
      say(`No pull request yet: ${created.err.split('\n')[0] || 'gh failed'}`);
      return null;
    }
    const url = created.out.split('\n').pop() ?? '';
    return /^https:\/\/github\.com\//.test(url) ? url : null;
  }

  function markReadyForReview(dir, branch) {
    const labeled = gh(dir, ['pr', 'edit', branch, '--add-label', 'ready-for-review']);
    if (!labeled.ok) say(`Review label not added: ${labeled.err.split('\n')[0] || 'gh failed'}`);
  }

  function milestoneBranchOnOrigin(repo, branch) {
    git(repo, ['fetch', 'origin', branch, '--quiet']);
    return git(repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]).ok;
  }

  /** Creates milestone/<slug> from the default branch and pushes it, when origin does not have it yet. */
  function publishMilestoneBranch(repo, branch) {
    if (!isMilestoneBranch(branch)) return { ok: false, error: 'The milestone branch is not a milestone branch' };
    if (milestoneBranchOnOrigin(repo, branch)) return { ok: true };
    let dir;
    try {
      dir = ensureWorktree(repo, branch);
    } catch {
      return { ok: false, error: 'The milestone branch could not be created' };
    }
    const pushed = git(dir, ['push', '-u', 'origin', branch]);
    if (!pushed.ok || !milestoneBranchOnOrigin(repo, branch)) return { ok: false, error: 'The push to origin failed' };
    return { ok: true };
  }

  /**
   * Gives every commit a task run made (`before..HEAD`) the task's
   * `Portal-Task:` trailer, so a later run can find work already on the branch.
   * Commits that carry it are kept as they are; the rest are rewritten with the
   * same tree, author and committer. Runs before the push, so only unpushed
   * commits change. A range with a merge, or one that does not start at
   * `before`, is left alone. Returns the branch tip afterwards.
   */
  function stampTaskCommits(dir, before, taskId) {
    const head = git(dir, ['rev-parse', 'HEAD']).out;
    const unchanged = { head, stamped: 0 };
    if (!before || !head || head === before) return unchanged;
    const listed = git(dir, ['rev-list', '--reverse', '--parents', `${before}..HEAD`]);
    if (!listed.ok || !listed.out) return unchanged;
    const rows = listed.out.split('\n').map((line) => line.trim().split(/\s+/));
    let expected = before;
    for (const [sha, parent, ...more] of rows) {
      if (!parent || more.length || parent !== expected) return unchanged;
      expected = sha;
    }
    let parent = before;
    let stamped = 0;
    for (const [sha, oldParent] of rows) {
      const message = git(dir, ['log', '-1', '--format=%B', sha]);
      if (!message.ok) return unchanged;
      const next = withPortalTask(message.out, taskId);
      if (next === message.out.replace(/\s+$/, '') && parent === oldParent) {
        parent = sha;
        continue;
      }
      const who = git(dir, ['log', '-1', '--format=%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI', sha]);
      const [an, ae, ad, cn, ce, cd] = who.out.split('\0');
      if (!who.ok || !cd) return unchanged;
      const env = { GIT_AUTHOR_NAME: an, GIT_AUTHOR_EMAIL: ae, GIT_AUTHOR_DATE: ad, GIT_COMMITTER_NAME: cn, GIT_COMMITTER_EMAIL: ce, GIT_COMMITTER_DATE: cd };
      const made = git(dir, ['commit-tree', `${sha}^{tree}`, '-p', parent, '-F', '-'], { env, input: `${next}\n` });
      if (!made.ok || !made.out) return unchanged;
      parent = made.out;
      if (next !== message.out.replace(/\s+$/, '')) stamped += 1;
    }
    if (parent === head) return unchanged;
    const moved = git(dir, ['update-ref', '-m', 'runner: Portal-Task trailer', 'HEAD', parent, head]);
    if (!moved.ok) {
      say(`Could not add the Portal-Task trailer: ${moved.err}`);
      return unchanged;
    }
    return { head: parent, stamped };
  }

  /**
   * The newest commit on the branch since its base (the merge-base with
   * origin's default branch) whose message carries this task's `Portal-Task:`
   * trailer, or '' when there is none or the base cannot be found.
   */
  function findTaskCommit(dir, taskId) {
    if (!taskId) return '';
    const base = git(dir, ['merge-base', 'HEAD', `origin/${defaultBranch(dir)}`]);
    if (!base.ok || !base.out) return '';
    const listed = git(dir, ['log', '--format=%H%x00%B%x1e', `${base.out}..HEAD`]);
    if (!listed.ok || !listed.out) return '';
    for (const entry of listed.out.split('\x1e')) {
      const [sha, message] = entry.replace(/^\s+/, '').split('\0');
      if (sha && hasPortalTask(message, taskId)) return sha.trim();
    }
    return '';
  }

  /**
   * A usage-limit release keeps the task's work on GitHub, not in this Mac's
   * worktree (ADR-0017): uncommitted edits, untracked files git does not
   * ignore included, become one `WIP: <title>` commit with the task's
   * `Portal-Task:` trailer, and the branch is pushed with any commits the run
   * already made. The next attempt, on any Mac, starts from it, and the
   * earlier-commit lookup finds it by the trailer.
   *
   * Never throws. Returns `{ committed, sha, pushed, error }`: `sha` is the WIP
   * commit ('' when there was nothing uncommitted), `pushed` is true when
   * origin's branch holds HEAD afterwards. A failed push leaves the commit
   * local, where the next prepare step pushes it or saves it to a leftover ref.
   *
   * @param {string} dir  the milestone worktree
   * @param {string} branch  milestone/<slug>
   * @param {string} taskId
   * @param {string} title  the task's title
   */
  function saveWipCommit(dir, branch, taskId, title) {
    const firstLine = (text) => String(text ?? '').split('\n')[0] ?? '';
    const result = { committed: false, sha: '', pushed: false, error: '' };
    const status = git(dir, ['status', '--porcelain', '--untracked-files=all']);
    if (!status.ok) return { ...result, error: `Could not read the worktree: ${firstLine(status.err)}` };
    if (status.out) {
      const added = git(dir, ['add', '-A']);
      if (!added.ok) return { ...result, error: `Could not stage the work: ${firstLine(added.err)}` };
      const name = String(title ?? '').replace(/\s+/g, ' ').trim() || 'task';
      const message = withPortalTask(`WIP: ${name}`, taskId);
      // No hooks: a pre-commit check on half-done work would refuse it and leave it uncommitted.
      const made = git(dir, ['commit', '--no-verify', '--quiet', '-F', '-'], { input: `${message}\n` });
      if (!made.ok) return { ...result, error: `Could not commit the work: ${firstLine(made.err || made.out)}` };
      result.committed = true;
      result.sha = git(dir, ['rev-parse', 'HEAD']).out;
    }
    const head = git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']).out;
    if (!head) return result;
    const remoteRef = `refs/remotes/origin/${branch}`;
    if (git(dir, ['merge-base', '--is-ancestor', 'HEAD', remoteRef]).ok) return { ...result, pushed: true };
    const pushed = git(dir, ['push', '--quiet', '-u', 'origin', `HEAD:refs/heads/${branch}`]);
    if (!pushed.ok) return { ...result, error: `The push to origin failed: ${firstLine(pushed.err)}` };
    return { ...result, pushed: true };
  }

  return { git, gh, defaultBranch, stampTaskCommits, findTaskCommit, saveWipCommit, ensureClone, ensureWorktree, prepareWorkspace, worktreeDir, cleanupMilestoneBranch, pruneLeftoverRefs, ensurePullRequest, markReadyForReview, milestoneBranchOnOrigin, publishMilestoneBranch };
}
