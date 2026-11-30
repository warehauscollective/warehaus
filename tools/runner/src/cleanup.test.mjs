// Branch cleanup after a merge, with real git against throwaway repositories:
// a bare origin, the runner's clone under <home>/repos, and its worktree under
// <home>/worktrees. Nothing here reaches the network or GitHub.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { clonePath, cloneWorktreePath } from './lib.mjs';
import { repoTools } from './repo.mjs';

const root = mkdtempSync(join(tmpdir(), 'runner-cleanup-'));
after(() => rmSync(root, { recursive: true, force: true }));

// The person's own git settings (signing, hooks, pruning) stay out of the test.
const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Runner Test',
  GIT_AUTHOR_EMAIL: 'runner@example.test',
  GIT_COMMITTER_NAME: 'Runner Test',
  GIT_COMMITTER_EMAIL: 'runner@example.test',
};
const exec = (program, args, options) => {
  // No `gh` in a test: the default branch comes from origin/HEAD.
  if (program !== 'git') return { status: 1, stdout: '', stderr: 'gh is not used here' };
  return spawnSync(program, args, { ...options, env });
};
const tools = repoTools({ exec });

function run(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

const MERGED_AT = Date.UTC(2026, 10, 29);
let count = 0;

/**
 * A fresh world: origin with one commit on main, the runner's clone of it, and
 * a second clone that plays GitHub (it merges and deletes branches on origin).
 */
function world() {
  count += 1;
  const home = join(root, `home-${count}`);
  const origin = join(root, `origin-${count}.git`);
  const github = join(root, `github-${count}`);
  run(root, 'init', '--quiet', '--bare', '-b', 'main', origin);
  run(root, 'clone', '--quiet', origin, github);
  writeFileSync(join(github, 'README.md'), 'hello\n');
  run(github, 'add', '.');
  run(github, 'commit', '--quiet', '-m', 'Start');
  run(github, 'push', '--quiet', '-u', 'origin', 'HEAD:main');
  const repo = clonePath(home, 'owner/name');
  mkdirSync(join(home, 'repos/owner'), { recursive: true });
  run(root, 'clone', '--quiet', origin, repo);

  /** The runner works a milestone: a worktree, one commit, pushed. */
  function work(branch, { push = true } = {}) {
    const dir = tools.ensureWorktree(repo, branch);
    assert.equal(dir, cloneWorktreePath(home, 'owner/name', branch));
    writeFileSync(join(dir, 'feature.txt'), `${branch}\n`);
    run(dir, 'add', '.');
    run(dir, 'commit', '--quiet', '-m', 'Build it');
    if (push) run(dir, 'push', '--quiet', '-u', 'origin', branch);
    return dir;
  }

  /** What the merge workflow does: a squash commit on main, then the branch is deleted on origin. */
  function mergeOnGithub(branch) {
    run(github, 'fetch', '--quiet', 'origin');
    run(github, 'checkout', '--quiet', 'main');
    run(github, 'merge', '--quiet', '--squash', `origin/${branch}`);
    run(github, 'commit', '--quiet', '-m', `Squash ${branch}`);
    run(github, 'push', '--quiet', 'origin', 'main');
    run(github, 'push', '--quiet', 'origin', '--delete', branch);
  }

  const hasLocal = (branch) => spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: repo, env }).status === 0;
  const onOrigin = (branch) => run(origin, 'branch', '--list', branch) !== '';
  return { home, repo, work, mergeOnGithub, hasLocal, onOrigin };
}

describe('branch cleanup after a merge', () => {
  it('removes the worktree and the local branch of a clean, merged milestone branch', () => {
    const w = world();
    const branch = 'milestone/shipped-status-trigger';
    const dir = w.work(branch);
    w.mergeOnGithub(branch);
    assert.deepEqual(tools.cleanupMilestoneBranch(w.repo, branch, { mergedAt: MERGED_AT }), { status: 'cleaned', removed: true });
    assert.equal(existsSync(dir), false);
    assert.equal(w.hasLocal(branch), false);
    // The pruning fetch dropped the remote-tracking ref and brought main up to the squash commit.
    assert.equal(run(w.repo, 'branch', '-r', '--list', `origin/${branch}`), '');
    assert.match(run(w.repo, 'log', '-1', '--format=%s', 'origin/main'), /^Squash /);
    assert.equal(w.hasLocal('main'), true);
  });

  it('does nothing the second time', () => {
    const w = world();
    const branch = 'milestone/twice';
    w.work(branch);
    w.mergeOnGithub(branch);
    assert.equal(tools.cleanupMilestoneBranch(w.repo, branch, { mergedAt: MERGED_AT }).removed, true);
    const calls = [];
    const watching = repoTools({ exec: (program, args, options) => (calls.push(args.join(' ')), exec(program, args, options)) });
    assert.deepEqual(watching.cleanupMilestoneBranch(w.repo, branch, { mergedAt: MERGED_AT }), { status: 'cleaned', removed: false });
    // It looked, and changed nothing: no remove, no delete, no fetch.
    assert.equal(calls.some((call) => /^(worktree remove|branch -d|fetch|ls-remote)/.test(call)), false, calls.join('\n'));
    // A Mac that never had the repository has nothing to clean either.
    assert.deepEqual(tools.cleanupMilestoneBranch(join(w.home, 'repos/owner/never-cloned'), branch, { mergedAt: MERGED_AT }), {
      status: 'cleaned',
      removed: false,
    });
  });

  it('keeps a worktree with uncommitted or untracked changes', () => {
    const w = world();
    const branch = 'milestone/dirty';
    const dir = w.work(branch);
    w.mergeOnGithub(branch);
    writeFileSync(join(dir, 'feature.txt'), 'edited, not committed\n');
    assert.deepEqual(tools.cleanupMilestoneBranch(w.repo, branch, { mergedAt: MERGED_AT }), {
      status: 'kept',
      reason: 'The worktree has uncommitted changes',
    });
    run(dir, 'checkout', '--quiet', '--', 'feature.txt');
    writeFileSync(join(dir, 'notes.txt'), 'never added\n');
    assert.equal(tools.cleanupMilestoneBranch(w.repo, branch, { mergedAt: MERGED_AT }).status, 'kept');
    assert.equal(existsSync(join(dir, 'notes.txt')), true);
    assert.equal(w.hasLocal(branch), true);
    // Once the worktree is clean again the same call removes it.
    rmSync(join(dir, 'notes.txt'));
    assert.deepEqual(tools.cleanupMilestoneBranch(w.repo, branch, { mergedAt: MERGED_AT }), { status: 'cleaned', removed: true });
  });

  it('keeps a branch that is not merged', () => {
    const w = world();
    const branch = 'milestone/unmerged';
    const dir = w.work(branch);
    // No merge recorded on the milestone: nothing is even looked at.
    for (const mergedAt of [undefined, null, 0, Number.NaN, '2026-11-29']) {
      assert.deepEqual(tools.cleanupMilestoneBranch(w.repo, branch, { mergedAt }), { status: 'kept', reason: 'The milestone has no recorded merge' });
    }
    // A merge recorded, but origin still has the branch.
    assert.deepEqual(tools.cleanupMilestoneBranch(w.repo, branch, { mergedAt: MERGED_AT }), { status: 'kept', reason: 'The branch is still on origin' });
    assert.equal(existsSync(join(dir, 'feature.txt')), true);
    assert.equal(w.hasLocal(branch), true);
    assert.equal(w.onOrigin(branch), true);
  });

  it('keeps a branch with a commit that never reached origin', () => {
    const w = world();
    const branch = 'milestone/unpushed';
    const dir = w.work(branch);
    w.mergeOnGithub(branch);
    writeFileSync(join(dir, 'late.txt'), 'committed after the push\n');
    run(dir, 'add', '.');
    run(dir, 'commit', '--quiet', '-m', 'Late work');
    assert.deepEqual(tools.cleanupMilestoneBranch(w.repo, branch, { mergedAt: MERGED_AT }), {
      status: 'kept',
      reason: 'The local branch has commits that never reached origin',
    });
    assert.equal(existsSync(join(dir, 'late.txt')), true);
    assert.equal(w.hasLocal(branch), true);
  });

  it('keeps a branch a run is still using, and one whose origin cannot be reached', () => {
    const w = world();
    const branch = 'milestone/in-use';
    const dir = w.work(branch);
    w.mergeOnGithub(branch);
    assert.deepEqual(tools.cleanupMilestoneBranch(w.repo, branch, { mergedAt: MERGED_AT, held: true }), {
      status: 'kept',
      reason: 'A run is still using the branch',
    });
    run(w.repo, 'remote', 'set-url', 'origin', join(root, 'gone.git'));
    assert.deepEqual(tools.cleanupMilestoneBranch(w.repo, branch, { mergedAt: MERGED_AT }), { status: 'kept', reason: 'Origin could not be reached' });
    assert.equal(existsSync(dir), true);
    assert.equal(w.hasLocal(branch), true);
  });

  it('refuses a branch that is not milestone/<slug>, and never forces', () => {
    const w = world();
    for (const branch of ['main', 'feature/x', 'milestone/', 'milestone/Has Space', '../milestone/x', '', null]) {
      assert.deepEqual(tools.cleanupMilestoneBranch(w.repo, branch, { mergedAt: MERGED_AT }), { status: 'kept', reason: 'Not a milestone branch' }, String(branch));
    }
    assert.equal(w.hasLocal('main'), true);
    const calls = [];
    const watching = repoTools({ exec: (program, args, options) => (calls.push(args), exec(program, args, options)) });
    const branch = 'milestone/no-force';
    w.work(branch);
    w.mergeOnGithub(branch);
    assert.equal(watching.cleanupMilestoneBranch(w.repo, branch, { mergedAt: MERGED_AT }).removed, true);
    const flags = calls.flat();
    for (const forced of ['-D', '-f', '--force', '--delete']) assert.equal(flags.includes(forced), false, forced);
    // Nothing is ever pushed: the branch on GitHub is the workflow's to delete.
    assert.equal(calls.some((args) => args[0] === 'push'), false);
  });
});
