import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { join } from 'node:path';
import {
  PREVIEW_PORT_MIN,
  PREVIEW_REASONS,
  hostedPreviews,
  pickEviction,
  previewDirFor,
  previewManager,
  removePreviewWorktrees,
  roomReason,
} from './preview.mjs';

const SHARED = {
  CONVEX_DEPLOYMENT: 'dev:graceful-mastiff-960',
  NEXT_PUBLIC_CONVEX_URL: 'https://graceful-mastiff-960.convex.cloud',
};
const PROD = {
  CONVEX_DEPLOYMENT: 'prod:unique-turtle-383',
  NEXT_PUBLIC_CONVEX_URL: 'https://unique-turtle-383.convex.cloud',
};

/** Lets every queued promise and launch run to its end. */
async function settle() {
  for (let i = 0; i < 50; i += 1) await new Promise((done) => setImmediate(done));
}

/**
 * A runner Mac in miniature: worktrees are a set of folders, processes are
 * promises, a server answers on its port once started, and the Portal is a
 * list of reports.
 */
function harness({ env = SHARED, busy = [], lockfileChanged = false, origin = 'c2' } = {}) {
  const folders = new Set();
  const listening = new Set();
  const external = new Set(busy);
  const reports = [];
  const processes = [];
  const gitCalls = [];
  const state = { head: 'c1', origin };
  let now = 1_000;

  const git = (cwd, args) => {
    gitCalls.push({ cwd, args });
    const [command, sub] = args;
    if (command === 'worktree' && sub === 'add') {
      folders.add(args.at(-2));
      return { ok: true, out: '' };
    }
    if (command === 'worktree' && sub === 'remove') {
      folders.delete(args[2]);
      return { ok: true, out: '' };
    }
    if (command === 'rev-parse') {
      if (args.includes('HEAD')) return { ok: true, out: state.head };
      return { ok: true, out: state.origin };
    }
    if (command === 'merge-base') return { ok: args[2] === state.head && args[3] === state.origin, out: '' };
    if (command === 'merge') {
      state.head = args.at(-1);
      return { ok: true, out: '' };
    }
    if (command === 'diff') return { ok: true, out: lockfileChanged ? 'package-lock.json' : '' };
    return { ok: true, out: '' };
  };

  const startProcess = (command, args, { cwd, env: childEnv }) => {
    let finish;
    const exited = new Promise((done) => {
      finish = done;
    });
    const port = command === 'npm' ? null : Number(childEnv.PORT);
    const proc = {
      command,
      args,
      cwd,
      env: childEnv,
      port,
      stopped: false,
      exited,
      stop() {
        if (proc.stopped) return;
        proc.stopped = true;
        if (port) listening.delete(port);
        finish(0);
      },
      exit(code) {
        if (port) listening.delete(port);
        finish(code);
      },
    };
    processes.push(proc);
    // npm install ends at once; a server starts answering on its port.
    if (command === 'npm') queueMicrotask(() => finish(0));
    else listening.add(port);
    return proc;
  };

  const manager = previewManager({
    git,
    startProcess,
    portInUse: async (port) => external.has(port) || listening.has(port),
    report: async (body) => {
      reports.push(body);
      return { ok: true };
    },
    findRepo: () => '/home/repos/owner/app',
    buildDirFor: (repo, branch) => `/home/worktrees/owner/app/${branch.replace('/', '-')}`,
    readEnv: () => env,
    exists: (path) => folders.has(path.replace(/\/\.git$/, '')),
    sleep: async () => {},
    clock: () => (now += 1),
  });

  return {
    manager,
    reports,
    processes,
    gitCalls,
    folders,
    state,
    servers: () => processes.filter((proc) => proc.command !== 'npm'),
    installs: () => processes.filter((proc) => proc.command === 'npm'),
    later: (ms) => (now += ms),
    time: () => now,
  };
}

const item = (id, extra = {}) => ({ milestoneId: id, branch: `milestone/${id}`, restartAt: null, ...extra });

describe('local preview manager', () => {
  it('reads the Portal list, and knows when an answer carries none', () => {
    assert.equal(hostedPreviews({}), null);
    assert.deepEqual(hostedPreviews({ previews: [] }), []);
    assert.deepEqual(
      hostedPreviews({ previews: [{ milestoneId: 'm1', branch: 'milestone/one', state: 'starting', port: null, restartAt: 5 }, { branch: 'x' }, { milestoneId: 'm2', branch: '--bad' }] }),
      [
        { milestoneId: 'm1', branch: 'milestone/one', restartAt: 5 },
        { milestoneId: 'm2', branch: null, restartAt: null },
      ],
    );
  });

  it('runs each preview from its own worktree beside the build folder', async () => {
    const h = harness();
    h.manager.remember({ id: 'a', repo: 'owner/app', name: 'Alpha', branch: 'milestone/a' });
    await h.manager.sync([item('a')]);
    await settle();
    const dir = previewDirFor('/home/worktrees/owner/app/milestone-a');
    assert.ok(h.folders.has(dir));
    const add = h.gitCalls.find((call) => call.args[0] === 'worktree' && call.args[1] === 'add');
    assert.deepEqual(add.args, ['worktree', 'add', '--detach', dir, 'origin/milestone/a']);
    assert.equal(h.servers()[0].cwd, dir);
    assert.equal(h.servers()[0].env.WAREHAUS_PREVIEW_BRANCH, 'milestone/a');
    // preview:pr's launch: Next through dev-app.mjs, never a Convex CLI.
    assert.equal(h.servers()[0].args.at(-1), 'portal');
    assert.ok(h.servers()[0].args[0].endsWith(join('scripts', 'dev-app.mjs')));
    assert.equal(h.processes.some((proc) => [proc.command, ...proc.args].join(' ').includes('convex')), false);
  });

  it('takes the lowest free port from 3100 up', async () => {
    const h = harness({ busy: [PREVIEW_PORT_MIN] });
    await h.manager.sync([item('a'), item('b')]);
    await settle();
    assert.deepEqual(
      h.manager.running().map((entry) => entry.port).sort(),
      [PREVIEW_PORT_MIN + 1, PREVIEW_PORT_MIN + 2],
    );
    assert.deepEqual(
      h.reports.filter((body) => body.state === 'live').map((body) => body.port).sort(),
      [PREVIEW_PORT_MIN + 1, PREVIEW_PORT_MIN + 2],
    );
  });

  it('reports Starting then Live, and only on a change', async () => {
    const h = harness();
    await h.manager.sync([item('a')]);
    await settle();
    await h.manager.sync([item('a')]);
    await settle();
    await h.manager.sync([item('a')]);
    await settle();
    assert.deepEqual(h.reports, [
      { milestoneId: 'a', state: 'starting' },
      { milestoneId: 'a', state: 'live', port: PREVIEW_PORT_MIN },
    ]);
    assert.equal(h.servers().length, 1);
  });

  it('stops the oldest when a third would start, and says why', async () => {
    const h = harness();
    h.manager.remember({ id: 'c', repo: 'owner/app', name: 'Gamma', branch: 'milestone/c' });
    await h.manager.sync([item('a')]);
    await settle();
    await h.manager.sync([item('a'), item('b')]);
    await settle();
    await h.manager.sync([item('a'), item('b'), item('c')]);
    await settle();
    assert.deepEqual(h.manager.running().map((entry) => entry.milestoneId).sort(), ['b', 'c']);
    assert.ok(h.reports.some((body) => body.milestoneId === 'a' && body.state === 'stopped' && body.reason === roomReason('Gamma')));
    assert.equal(h.folders.has(previewDirFor('/home/worktrees/owner/app/milestone-a')), false);
    // c took the port a gave up.
    assert.equal(h.manager.running().find((entry) => entry.milestoneId === 'c').port, PREVIEW_PORT_MIN);
    // A still listed before the Portal hears: it waits for Start again, and pushes nobody out.
    const before = h.reports.length;
    await h.manager.sync([item('a'), item('b'), item('c')]);
    await settle();
    assert.equal(h.reports.length, before);
  });

  it('picks the one that started first', () => {
    assert.equal(pickEviction([{ id: 'b', startedAt: 20 }, { id: 'a', startedAt: 10 }, { id: 'c', startedAt: 30 }]).id, 'a');
    assert.equal(pickEviction([]), null);
  });

  it('stops a preview that left the list, without a report, and removes its worktree without forcing', async () => {
    const h = harness();
    await h.manager.sync([item('a')]);
    await settle();
    const reports = h.reports.length;
    await h.manager.sync([]);
    await settle();
    assert.equal(h.servers()[0].stopped, true);
    assert.equal(h.manager.running().length, 0);
    assert.equal(h.reports.length, reports);
    const remove = h.gitCalls.find((call) => call.args[0] === 'worktree' && call.args[1] === 'remove');
    assert.deepEqual(remove.args, ['worktree', 'remove', previewDirFor('/home/worktrees/owner/app/milestone-a')]);
    assert.equal(h.gitCalls.some((call) => call.args.includes('--force') || call.args.includes('-f')), false);
  });

  it('starts again when the milestone returns to the list', async () => {
    const h = harness();
    await h.manager.sync([item('a')]);
    await settle();
    await h.manager.sync([]);
    await settle();
    await h.manager.sync([item('a')]);
    await settle();
    assert.equal(h.servers().length, 2);
    assert.equal(h.reports.filter((body) => body.state === 'live').length, 2);
  });

  it('stops every preview on pause, unpair or exit', async () => {
    const h = harness();
    await h.manager.sync([item('a'), item('b')]);
    await settle();
    const reports = h.reports.length;
    await h.manager.stopAll();
    assert.equal(h.manager.running().length, 0);
    assert.ok(h.servers().every((server) => server.stopped));
    assert.equal(h.folders.size, 0);
    assert.equal(h.reports.length, reports);

    const now = harness();
    await now.manager.sync([item('a')]);
    await settle();
    now.manager.stopAllNow();
    assert.equal(now.servers()[0].stopped, true);
    assert.equal(now.folders.size, 0);
  });

  it('refuses a production Convex URL and reports Failed with the reason', async () => {
    const h = harness({ env: PROD });
    await h.manager.sync([item('a')]);
    await settle();
    assert.equal(h.processes.length, 0);
    const failed = h.reports.find((body) => body.state === 'failed');
    assert.match(failed.reason, /production/);
    assert.equal(failed.reason.includes('https://'), false);
    // Not started again until staff press Start again.
    await h.manager.sync([item('a')]);
    await settle();
    assert.equal(h.processes.length, 0);
    assert.equal(h.reports.filter((body) => body.state === 'failed').length, 1);
    // Start again tries once more, and is refused the same way.
    await h.manager.sync([item('a', { restartAt: h.time() + 10 })]);
    await settle();
    assert.deepEqual(h.reports.map((body) => body.state), ['starting', 'failed', 'starting', 'failed']);
    assert.equal(h.processes.length, 0);
  });

  it('fails when there are no shared dev settings', async () => {
    const h = harness({ env: null });
    await h.manager.sync([item('a')]);
    await settle();
    assert.deepEqual(h.reports.at(-1), { milestoneId: 'a', state: 'failed', reason: PREVIEW_REASONS.noEnv });
  });

  it('reports Failed when the server stops by itself', async () => {
    const h = harness();
    await h.manager.sync([item('a')]);
    await settle();
    h.servers()[0].exit(1);
    await settle();
    assert.deepEqual(h.reports.at(-1), { milestoneId: 'a', state: 'failed', reason: `${PREVIEW_REASONS.exited} (exit 1)` });
    assert.equal(h.manager.running().length, 0);
  });

  it('restarts on Start again', async () => {
    const h = harness();
    await h.manager.sync([item('a')]);
    await settle();
    await h.manager.sync([item('a', { restartAt: h.time() + 5 })]);
    await settle();
    assert.equal(h.servers().length, 2);
    assert.equal(h.servers()[0].stopped, true);
    assert.equal(h.manager.running()[0].state, 'live');
  });

  it('after a push, fast-forwards and runs npm install only when package-lock.json changed', async () => {
    const plain = harness({ lockfileChanged: false });
    await plain.manager.sync([item('a')]);
    await settle();
    assert.equal(plain.installs().length, 1);
    const result = await plain.manager.refresh('a');
    assert.equal(result.changed, true);
    assert.equal(plain.state.head, 'c2');
    assert.equal(plain.installs().length, 1);

    const locked = harness({ lockfileChanged: true });
    await locked.manager.sync([item('a')]);
    await settle();
    await locked.manager.refresh('a');
    await settle();
    assert.equal(locked.installs().length, 2);
    // Next hot reloads: the server keeps running.
    assert.equal(locked.servers().length, 1);
    assert.equal(locked.servers()[0].stopped, false);

    assert.equal(await plain.manager.refresh('none'), null);
  });

  it('removes leftover preview worktrees for Remove this runner', () => {
    const calls = [];
    const git = (cwd, args) => {
      calls.push(args.join(' '));
      if (args[0] === 'worktree' && args[1] === 'list') {
        return { ok: true, out: 'worktree /r\nHEAD 1\n\nworktree /w/milestone-a\nHEAD 2\n\nworktree /w/milestone-a-preview\nHEAD 3\ndetached\n' };
      }
      return { ok: true, out: '' };
    };
    assert.equal(removePreviewWorktrees(git, '/r'), 1);
    assert.deepEqual(calls.slice(1), ['worktree remove /w/milestone-a-preview']);
  });
});
