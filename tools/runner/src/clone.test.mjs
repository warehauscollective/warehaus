// The runner's own clones: one per repository under ~/warehaus-runner/repos,
// used only when its origin is that repository. Real git runs against a
// throwaway folder; the network clone is stood in for.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

describe('an existing milestone worktree before a run', () => {
  const branch = 'milestone/mogbot-edits';
  const repo = join(home, 'repos/owner/synced');
  const dir = cloneWorktreePath(home, 'owner/synced', branch);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '.git'), 'gitdir: elsewhere\n');

  /** A fake git: `behind` and `ahead` count commits against origin, `dirty` is the status output. */
  function fakeGit({ behind = 0, ahead = 0, dirty = '', remote = true } = {}) {
    const calls = [];
    const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
    const exec = (program, args, options) => {
      calls.push(args.join(' '));
      assert.equal(options.cwd, dir);
      const [cmd] = args;
      if (cmd === 'branch') return ok(`${branch}\n`);
      if (cmd === 'fetch') return ok();
      if (cmd === 'rev-parse') return remote ? ok('abc\n') : { status: 1, stdout: '', stderr: '' };
      if (cmd === 'rev-list') return ok(`${args[2].startsWith('HEAD..') ? behind : ahead}\n`);
      if (cmd === 'status') return ok(dirty);
      if (cmd === 'merge') return ok();
      return { status: 1, stdout: '', stderr: `unexpected git ${args.join(' ')}` };
    };
    return { calls, tools: repoTools({ exec }) };
  }
  const blocked = (error) => error.reason === 'The milestone branch moved on origin and cannot fast-forward';
  const neverRewrites = (calls) => {
    for (const call of calls) assert.doesNotMatch(call, /^(reset|rebase|push)|--force|-f\b/, call);
  };

  it('fetches the branch and changes nothing when it is up to date', () => {
    const { calls, tools } = fakeGit();
    assert.equal(tools.ensureWorktree(repo, branch), dir);
    assert.ok(calls.includes(`fetch origin ${branch} --quiet`));
    assert.equal(calls.some((call) => call.startsWith('merge')), false);
    // No remote branch yet: nothing to sync either.
    const fresh = fakeGit({ remote: false });
    assert.equal(fresh.tools.ensureWorktree(repo, branch), dir);
    assert.equal(fresh.calls.some((call) => call.startsWith('merge')), false);
  });

  it('fast-forwards to origin when Mogbot pushed commits', () => {
    const { calls, tools } = fakeGit({ behind: 2 });
    assert.equal(tools.ensureWorktree(repo, branch), dir);
    assert.ok(calls.includes(`merge --ff-only --quiet origin/${branch}`), calls.join('\n'));
    neverRewrites(calls);
  });

  it('blocks the run when the branch and origin have diverged', () => {
    const { calls, tools } = fakeGit({ behind: 1, ahead: 1 });
    assert.throws(() => tools.ensureWorktree(repo, branch), blocked);
    assert.equal(calls.some((call) => call.startsWith('merge')), false);
    neverRewrites(calls);
  });

  it('blocks the run when origin moved and the worktree has uncommitted changes', () => {
    const { calls, tools } = fakeGit({ behind: 1, dirty: ' M feature.txt\n' });
    assert.throws(() => tools.ensureWorktree(repo, branch), blocked);
    assert.equal(calls.some((call) => call.startsWith('merge')), false);
    neverRewrites(calls);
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
