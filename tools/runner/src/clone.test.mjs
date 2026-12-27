// The runner's own clones: one per repository under ~/warehaus-runner/repos,
// used only when its origin is that repository. Real git runs against a
// throwaway folder; the network clone is stood in for.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { cloneFailedReason, clonePath, cloneRepoName, cloneWorktreePath } from './lib.mjs';
import { repoTools } from './repo.mjs';

const home = mkdtempSync(join(tmpdir(), 'runner-home-'));
after(() => rmSync(home, { recursive: true, force: true }));

function gitInit(dir, origin) {
  mkdirSync(dir, { recursive: true });
  spawnSync('git', ['init', '--quiet'], { cwd: dir });
  if (origin) spawnSync('git', ['remote', 'add', 'origin', origin], { cwd: dir });
}

describe('runner clones', () => {
  it('puts each repository and its worktrees in the runner folder', () => {
    assert.equal(cloneRepoName('WarehausCollective/Warehaus'), 'warehauscollective/warehaus');
    for (const bad of ['', null, 'a', 'a/b/c', '../x', 'a/..', '/etc/passwd']) assert.equal(cloneRepoName(bad), null, String(bad));
    assert.equal(clonePath('/h', 'A/B'), '/h/repos/a/b');
    assert.equal(cloneWorktreePath('/h', 'a/b', 'milestone/runner-on-production'), '/h/worktrees/a/b/milestone-runner-on-production');
    assert.throws(() => clonePath('/h', '../x'));
    assert.equal(cloneFailedReason('A/B'), 'The runner could not clone a/b');
    assert.equal(cloneFailedReason(null), 'The project has no repository the runner can clone');
  });

  it('clones a repository it does not have yet from GitHub', () => {
    const calls = [];
    const exec = (program, args, options) => {
      calls.push([program, ...args]);
      if (args[0] === 'clone') {
        gitInit(args[3], `https://github.com/${'owner/new'}.git`);
        return { status: 0, stdout: '', stderr: '' };
      }
      return spawnSync(program, args, options);
    };
    const dir = repoTools({ exec }).ensureClone('Owner/New', home);
    assert.equal(dir, join(home, 'repos/owner/new'));
    assert.deepEqual(calls[0], ['git', 'clone', '--quiet', 'https://github.com/owner/new.git', dir]);
  });

  it('reuses a clone whose origin matches, and refuses one that points elsewhere', () => {
    const tools = repoTools();
    gitInit(join(home, 'repos/owner/same'), 'git@github.com:Owner/Same.git');
    assert.equal(tools.ensureClone('owner/same', home), join(home, 'repos/owner/same'));
    gitInit(join(home, 'repos/owner/other'), 'https://github.com/someone/else.git');
    assert.throws(() => tools.ensureClone('owner/other', home), (error) => error.reason === "The runner's clone of owner/other points somewhere else");
  });

  it('blocks with a reason Peter can act on when the clone fails or there is no repository', () => {
    const exec = (program, args) =>
      args[0] === 'clone' ? { status: 128, stdout: '', stderr: 'fatal: repository not found\nmore' } : { status: 1, stdout: '', stderr: '' };
    const tools = repoTools({ exec });
    assert.throws(() => tools.ensureClone('owner/missing', home), (error) => error.reason === 'The runner could not clone owner/missing' && /repository not found/.test(error.message));
    assert.throws(() => tools.ensureClone(undefined, home), (error) => error.reason === 'The project has no repository the runner can clone');
  });

  it('makes milestone worktrees for its own clone under worktrees/', () => {
    const calls = [];
    const exec = (program, args, options) => {
      calls.push(args);
      return args[0] === 'worktree' ? { status: 0, stdout: '', stderr: '' } : { status: 1, stdout: '', stderr: '' };
    };
    const dir = repoTools({ exec }).ensureWorktree(join(home, 'repos/owner/same'), 'milestone/some-work');
    assert.equal(dir, join(home, 'worktrees/owner/same/milestone-some-work'));
  });
});

describe('the prepare step before a job', () => {
  // Real git against a bare origin; the person's own git settings stay out.
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Runner Test',
    GIT_AUTHOR_EMAIL: 'runner@example.test',
    GIT_COMMITTER_NAME: 'Runner Test',
    GIT_COMMITTER_EMAIL: 'runner@example.test',
  };
  const exec = (program, args, options) =>
    program === 'git' ? spawnSync(program, args, { ...options, env }) : { status: 1, stdout: '', stderr: 'gh is not used here' };
  const tools = repoTools({ exec });
  const run = (cwd, ...args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', env });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const branch = 'milestone/prepare';
  let count = 0;

  /** Origin with main and the milestone branch, the runner's clone and its worktree, and a second clone playing another Mac. */
  function world({ pushBranch = true } = {}) {
    count += 1;
    const base = join(home, `prepare-${count}`);
    const origin = join(base, 'origin.git');
    const other = join(base, 'other');
    mkdirSync(base, { recursive: true });
    run(base, 'init', '--quiet', '--bare', '-b', 'main', origin);
    run(base, 'clone', '--quiet', origin, other);
    writeFileSync(join(other, 'README.md'), 'hello\n');
    writeFileSync(join(other, '.gitignore'), 'node_modules/\n.env.local\n');
    run(other, 'add', '.');
    run(other, 'commit', '--quiet', '-m', 'Start');
    run(other, 'push', '--quiet', '-u', 'origin', 'HEAD:main');
    if (pushBranch) run(other, 'push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`);
    const repo = join(base, 'repos/owner/name');
    mkdirSync(join(base, 'repos/owner'), { recursive: true });
    run(base, 'clone', '--quiet', origin, repo);
    const dir = tools.ensureWorktree(repo, branch);
    return { repo, dir, other };
  }
  const head = (dir, ref = 'HEAD') => run(dir, 'rev-parse', ref);
  const leftover = (dir, name) => spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/warehaus/leftover/${name}`], { cwd: dir, encoding: 'utf8', env }).stdout.trim();

  it('saves uncommitted edits to a leftover ref and starts the next job clean, keeping ignored files', () => {
    const { repo, dir } = world();
    writeFileSync(join(dir, 'README.md'), 'half done\n');
    writeFileSync(join(dir, 'scratch.txt'), 'untracked\n');
    mkdirSync(join(dir, 'node_modules'), { recursive: true });
    writeFileSync(join(dir, 'node_modules/kept.js'), 'x\n');
    writeFileSync(join(dir, '.env.local'), 'KEY=1\n');

    assert.equal(tools.ensureWorktree(repo, branch, { leftover: 'task1-run1' }), dir);
    assert.equal(run(dir, 'status', '--porcelain'), '');
    assert.equal(readFileSync(join(dir, 'README.md'), 'utf8'), 'hello\n');
    assert.equal(existsSync(join(dir, 'scratch.txt')), false);
    assert.equal(existsSync(join(dir, 'node_modules/kept.js')), true);
    assert.equal(existsSync(join(dir, '.env.local')), true);
    const saved = leftover(dir, 'task1-run1');
    assert.ok(saved);
    assert.equal(run(dir, 'show', `${saved}:README.md`), 'half done');
    assert.equal(run(dir, 'show', `${saved}:scratch.txt`), 'untracked');
    assert.notEqual(spawnSync('git', ['cat-file', '-e', `${saved}:.env.local`], { cwd: dir, env }).status, 0);
    assert.equal(run(dir, 'stash', 'list'), '');
  });

  it('takes commits another Mac pushed, even when the worktree is dirty', () => {
    const { repo, dir, other } = world();
    writeFileSync(join(other, 'pushed.txt'), 'from elsewhere\n');
    run(other, 'add', '.');
    run(other, 'commit', '--quiet', '-m', 'Elsewhere');
    run(other, 'push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`);
    writeFileSync(join(dir, 'README.md'), 'dirty\n');

    tools.ensureWorktree(repo, branch, { leftover: 'task2-run1' });
    assert.equal(head(dir), head(other));
    assert.ok(leftover(dir, 'task2-run1'));
  });

  it('pushes local commits GitHub does not have yet', () => {
    const { repo, dir, other } = world();
    writeFileSync(join(dir, 'local.txt'), 'mine\n');
    run(dir, 'add', '.');
    run(dir, 'commit', '--quiet', '-m', 'Local');
    const mine = head(dir);

    const result = tools.prepareWorkspace(dir, branch, { leftover: 'task3-run1' });
    assert.equal(result.pushed, true);
    assert.deepEqual(result.leftovers, []);
    assert.equal(head(dir), mine);
    run(other, 'fetch', '--quiet', 'origin');
    assert.equal(head(other, `origin/${branch}`), mine);
  });

  it('saves local commits to a leftover ref when the push is refused, then resets to GitHub', () => {
    const { repo, dir, other } = world();
    writeFileSync(join(other, 'theirs.txt'), 'theirs\n');
    run(other, 'add', '.');
    run(other, 'commit', '--quiet', '-m', 'Theirs');
    run(other, 'push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`);
    writeFileSync(join(dir, 'mine.txt'), 'mine\n');
    run(dir, 'add', '.');
    run(dir, 'commit', '--quiet', '-m', 'Mine');
    const mine = head(dir);

    const result = tools.prepareWorkspace(dir, branch, { leftover: 'task4-run1' });
    assert.equal(result.pushed, false);
    assert.equal(leftover(dir, 'task4-run1-commits'), mine);
    assert.equal(head(dir), head(other));
  });

  it('starts from main when the milestone branch is not on GitHub', () => {
    const { repo, dir } = world({ pushBranch: false });
    writeFileSync(join(dir, 'stray.txt'), 'stray\n');
    const result = tools.prepareWorkspace(dir, branch, { leftover: 'plan-run1' });
    assert.equal(result.target, 'refs/remotes/origin/main');
    assert.equal(head(dir), head(dir, 'origin/main'));
    assert.equal(existsSync(join(dir, 'stray.txt')), false);
    assert.ok(leftover(dir, 'plan-run1'));
  });

  it('prunes leftover refs older than 14 days by when they were saved, keeping newer ones', () => {
    const { repo, dir } = world();
    // An old local commit saved today: its commit date is old, but it was saved now.
    writeFileSync(join(dir, 'old.txt'), 'old\n');
    run(dir, 'add', 'old.txt');
    spawnSync('git', ['commit', '--quiet', '-m', 'Old work'], { cwd: dir, encoding: 'utf8', env: { ...env, GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z', GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z' } });
    run(dir, 'remote', 'set-url', '--push', 'origin', join(home, 'nowhere.git'));
    tools.prepareWorkspace(dir, branch, { leftover: 'old-run1' });
    writeFileSync(join(dir, 'README.md'), 'half done\n');
    tools.prepareWorkspace(dir, branch, { leftover: 'new-run1' });
    assert.ok(leftover(dir, 'old-run1-commits'));
    assert.ok(leftover(dir, 'new-run1'));

    const day = 24 * 60 * 60 * 1000;
    assert.deepEqual(tools.pruneLeftoverRefs(repo, { now: Date.now() + 13 * day }), []);
    const pruned = tools.pruneLeftoverRefs(repo, { now: Date.now() + 15 * day });
    assert.deepEqual(pruned.sort(), ['refs/warehaus/leftover/new-run1', 'refs/warehaus/leftover/old-run1-commits']);
    assert.equal(leftover(dir, 'old-run1-commits'), '');
    assert.equal(leftover(dir, 'new-run1'), '');
    assert.deepEqual(tools.pruneLeftoverRefs(join(home, 'no-such-clone')), []);
  });

  it('blocks the job and touches nothing when GitHub cannot be reached', () => {
    const { repo, dir } = world();
    writeFileSync(join(dir, 'README.md'), 'keep me\n');
    run(dir, 'remote', 'set-url', 'origin', join(home, 'nowhere.git'));
    assert.throws(() => tools.ensureWorktree(repo, branch), (error) => error.reason === 'The runner could not fetch the milestone branch from GitHub');
    assert.equal(readFileSync(join(dir, 'README.md'), 'utf8'), 'keep me\n');
  });

  it('commits a usage-limit release as WIP with the trailer, pushes it, and the next attempt elsewhere starts from it', () => {
    const { repo, dir, other } = world();
    writeFileSync(join(dir, 'README.md'), 'half done\n');
    writeFileSync(join(dir, 'scratch.txt'), 'untracked\n');
    mkdirSync(join(dir, 'node_modules'), { recursive: true });
    writeFileSync(join(dir, 'node_modules/kept.js'), 'x\n');

    const wip = tools.saveWipCommit(dir, branch, 'tasks:9', 'Build  the\noverview');
    assert.equal(wip.committed, true);
    assert.equal(wip.pushed, true);
    assert.equal(wip.error, '');
    assert.equal(head(dir), wip.sha);
    assert.equal(run(dir, 'log', '-1', '--format=%B').trim(), 'WIP: Build the overview\n\nPortal-Task: tasks:9');
    assert.equal(run(dir, 'status', '--porcelain'), '');
    assert.equal(run(dir, 'ls-files', 'node_modules'), '');
    assert.equal(run(repo, 'ls-remote', 'origin', `refs/heads/${branch}`).split(/\s+/)[0], wip.sha);
    assert.equal(tools.findTaskCommit(dir, 'tasks:9'), wip.sha);

    // Another Mac's next attempt starts from the WIP commit, not from a clean branch.
    run(other, 'fetch', '--quiet', 'origin');
    assert.equal(run(other, 'show', `origin/${branch}:scratch.txt`), 'untracked');
    // The prepare step that follows has nothing left to save.
    const prepared = tools.prepareWorkspace(dir, branch, { leftover: 'tasks9-run2' });
    assert.deepEqual(prepared.leftovers, []);
    assert.equal(head(dir), wip.sha);
  });

  it('pushes commits the run made when nothing is left uncommitted, and reports a refused push', () => {
    const { dir } = world();
    writeFileSync(join(dir, 'one.txt'), 'one\n');
    run(dir, 'add', 'one.txt');
    run(dir, 'commit', '--quiet', '-m', 'Step one\n\nPortal-Task: tasks:9');
    const mine = head(dir);
    assert.deepEqual(tools.saveWipCommit(dir, branch, 'tasks:9', 'Build'), { committed: false, sha: '', pushed: true, error: '' });
    assert.equal(head(dir, `refs/remotes/origin/${branch}`), mine);

    writeFileSync(join(dir, 'two.txt'), 'two\n');
    run(dir, 'remote', 'set-url', 'origin', join(home, 'nowhere.git'));
    const refused = tools.saveWipCommit(dir, branch, 'tasks:9', 'Build');
    assert.equal(refused.committed, true);
    assert.equal(refused.pushed, false);
    assert.match(refused.error, /^The push to origin failed/);
    assert.equal(head(dir), refused.sha);
  });
});

describe('task commit trailer', () => {
  const sh = (dir, args, env = {}) => spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env } }).stdout.trim();
  const who = { GIT_AUTHOR_NAME: 'Agent', GIT_AUTHOR_EMAIL: 'agent@example.com', GIT_COMMITTER_NAME: 'Agent', GIT_COMMITTER_EMAIL: 'agent@example.com' };
  const commit = (dir, file, message) => {
    writeFileSync(join(dir, file), file);
    sh(dir, ['add', file]);
    sh(dir, ['commit', '--quiet', '-m', message], who);
  };

  it('stamps every commit the run made with Portal-Task and keeps trees and authors', () => {
    const dir = join(home, 'stamp');
    gitInit(dir);
    commit(dir, 'base.txt', 'Base');
    const before = sh(dir, ['rev-parse', 'HEAD']);
    commit(dir, 'one.txt', 'First change');
    commit(dir, 'two.txt', 'Second change\n\nPortal-Task: tasks:9');
    const tree = sh(dir, ['rev-parse', 'HEAD^{tree}']);
    const result = repoTools().stampTaskCommits(dir, before, 'tasks:9');
    assert.equal(result.stamped, 1);
    assert.equal(sh(dir, ['rev-parse', 'HEAD']), result.head);
    assert.equal(sh(dir, ['rev-parse', 'HEAD^{tree}']), tree);
    assert.equal(sh(dir, ['rev-parse', 'HEAD~2']), before);
    const messages = sh(dir, ['log', '--format=%B%x1e', `${before}..HEAD`]).split('\x1e').map((m) => m.trim()).filter(Boolean);
    assert.deepEqual(messages, ['Second change\n\nPortal-Task: tasks:9', 'First change\n\nPortal-Task: tasks:9']);
    assert.equal(sh(dir, ['log', '-1', '--format=%an <%ae>', 'HEAD~1']), 'Agent <agent@example.com>');
    assert.equal(sh(dir, ['status', '--porcelain']), '');
    // A second pass finds nothing to change.
    assert.deepEqual(repoTools().stampTaskCommits(dir, before, 'tasks:9'), { head: result.head, stamped: 0 });
  });

  it("finds the task's earlier commit on the branch since its base", () => {
    const dir = join(home, 'find');
    gitInit(dir);
    commit(dir, 'base.txt', 'Base');
    const base = sh(dir, ['rev-parse', 'HEAD']);
    sh(dir, ['update-ref', 'refs/remotes/origin/main', base]);
    sh(dir, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
    const tools = repoTools();
    assert.equal(tools.findTaskCommit(dir, 'tasks:9'), '');
    commit(dir, 'one.txt', 'Task one\n\nPortal-Task: tasks:1');
    commit(dir, 'two.txt', 'Task nine\n\nPortal-Task: tasks:9');
    const nine = sh(dir, ['rev-parse', 'HEAD']);
    commit(dir, 'three.txt', 'Task ten\n\nPortal-Task: tasks:10');
    assert.equal(tools.findTaskCommit(dir, 'tasks:9'), nine);
    assert.equal(tools.findTaskCommit(dir, 'tasks:2'), '');
    assert.equal(tools.findTaskCommit(dir, ''), '');
  });

  it('does not look past the base', () => {
    const dir = join(home, 'find-base');
    gitInit(dir);
    commit(dir, 'base.txt', 'Old\n\nPortal-Task: tasks:9');
    const base = sh(dir, ['rev-parse', 'HEAD']);
    sh(dir, ['update-ref', 'refs/remotes/origin/main', base]);
    sh(dir, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
    commit(dir, 'one.txt', 'Other\n\nPortal-Task: tasks:1');
    assert.equal(repoTools().findTaskCommit(dir, 'tasks:9'), '');
  });

  it('leaves a run with no new commit alone', () => {
    const dir = join(home, 'stamp-none');
    gitInit(dir);
    commit(dir, 'base.txt', 'Base');
    const before = sh(dir, ['rev-parse', 'HEAD']);
    assert.deepEqual(repoTools().stampTaskCommits(dir, before, 'tasks:9'), { head: before, stamped: 0 });
  });
});
