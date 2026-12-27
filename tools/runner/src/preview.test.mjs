import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { join } from 'node:path';
import {
  PREVIEW_NONE,
  PREVIEW_PORT_MIN,
  PREVIEW_REASONS,
  SETUP_RECHECK_MS,
  hostedPreviews,
  pickEviction,
  previewDirFor,
  previewManager,
  removePreviewWorktrees,
  roomReason,
} from './preview.mjs';
import { readRunnerSetup } from './runnerSetup.mjs';

const SHARED = {
  CONVEX_DEPLOYMENT: 'dev:graceful-mastiff-960',
  NEXT_PUBLIC_CONVEX_URL: 'https://graceful-mastiff-960.convex.cloud',
};
const PROD = {
  CONVEX_DEPLOYMENT: 'prod:unique-turtle-383',
  NEXT_PUBLIC_CONVEX_URL: 'https://unique-turtle-383.convex.cloud',
};
const PORTAL = 'warehauscollective/warehaus';

/** A Setup recipe's text: the Portal's shape unless a field is given. */
const recipe = (fields = {}) =>
  JSON.stringify({ install: 'npm install', start: 'node scripts/dev-app.mjs portal', url: 'http://127.0.0.1:{port}/', env: SHARED, ...fields });

/** The Runner setup as the runner reads it, from a recipe's text (null: none committed) and the secrets file's. */
const setupOf = (recipeText = recipe(), { repo = PORTAL, secretsText = null } = {}) =>
  readRunnerSetup({ repo, recipeText, secretsText, secretsPath: `/home/setup/${repo}.env` });

/** Lets every queued promise and launch run to its end. */
async function settle() {
  for (let i = 0; i < 50; i += 1) await new Promise((done) => setImmediate(done));
}

/**
 * A runner Mac in miniature: worktrees are a set of folders, processes are
 * promises, a server answers on its port once started, and the Portal is a
 * list of reports.
 */
function harness({ setup = setupOf(), busy = [], lockfileChanged = false, origin = 'c2', processEnv = {}, npm = null, installEnds = { code: 0, tail: '' }, serverTail = '' } = {}) {
  const folders = new Set();
  const listening = new Set();
  const external = new Set(busy);
  const reports = [];
  const processes = [];
  const gitCalls = [];
  const setupReads = [];
  const state = { head: 'c1', origin, setup };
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
    const isInstall = args.includes('install');
    const port = isInstall ? null : Number(childEnv.PORT);
    const proc = {
      command,
      args,
      cwd,
      env: childEnv,
      port,
      stopped: false,
      exited,
      tail: () => (isInstall ? installEnds.tail : serverTail),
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
    // An install ends at once; a server starts answering on its port.
    if (isInstall) queueMicrotask(() => finish(installEnds.code));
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
    readSetup: (repo, ref) => {
      setupReads.push({ repo, ref });
      return state.setup;
    },
    processEnv,
    exists: (path) => folders.has(path.replace(/\/\.git$/, '')),
    sleep: async () => {},
    clock: () => (now += 1),
    npm,
  });

  return {
    manager,
    reports,
    processes,
    gitCalls,
    setupReads,
    folders,
    state,
    servers: () => processes.filter((proc) => !proc.args.includes('install')),
    installs: () => processes.filter((proc) => proc.args.includes('install')),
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

  it("runs an npm install as the runner's own Node and npm-cli.js, never npm from PATH", async () => {
    const npm = { node: '/App/Resources/runner/bin/node', cli: '/App/Resources/runner/lib/node_modules/npm/bin/npm-cli.js' };
    const h = harness({ npm });
    h.manager.remember({ id: 'a', repo: 'owner/app', name: 'Alpha', branch: 'milestone/a' });
    await h.manager.sync([item('a')]);
    await settle();
    const [install] = h.installs();
    assert.deepEqual([install.command, ...install.args], [npm.node, npm.cli, 'install']);
    // The start command runs as the recipe wrote it.
    assert.deepEqual([h.servers()[0].command, ...h.servers()[0].args], ['node', 'scripts/dev-app.mjs', 'portal']);
  });

  it("names the cause of a failed install from its output, not only the generic line", async () => {
    const h = harness({ installEnds: { code: 127, tail: '' } });
    h.manager.remember({ id: 'a', repo: 'owner/app', name: 'Alpha', branch: 'milestone/a' });
    await h.manager.sync([item('a')]);
    await settle();
    const failed = h.reports.find((body) => body.state === 'failed');
    assert.equal(failed.reason, `${PREVIEW_REASONS.install}: npm was not found`);

    const conflict = harness({ installEnds: { code: 1, tail: 'npm error code ERESOLVE\nnpm error ERESOLVE unable to resolve dependency tree\n' } });
    conflict.manager.remember({ id: 'a', repo: 'owner/app', name: 'Alpha', branch: 'milestone/a' });
    await conflict.manager.sync([item('a')]);
    await settle();
    assert.equal(conflict.reports.find((body) => body.state === 'failed').reason, `${PREVIEW_REASONS.install}: npm could not resolve the dependencies (ERESOLVE)`);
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
    // The recipe's start command, never a Convex CLI. The setup was read at the commit the preview runs.
    assert.deepEqual([h.servers()[0].command, ...h.servers()[0].args], ['node', 'scripts/dev-app.mjs', 'portal']);
    assert.equal(h.processes.some((proc) => [proc.command, ...proc.args].join(' ').includes('convex')), false);
    assert.deepEqual(h.setupReads, [{ repo: 'owner/app', ref: 'origin/milestone/a' }]);
  });

  it("starts any repository from its setup's folder, start command and port", async () => {
    const h = harness({
      setup: setupOf(
        JSON.stringify({ folder: 'apps/web', install: 'bun install', start: 'bun run dev --port {port}', url: 'http://localhost:{port}/', env: { NEXT_PUBLIC_SITE_URL: 'http://localhost:{port}' }, secrets: ['API_KEY'] }),
        { repo: 'thevisitapp/visit-social', secretsText: 'API_KEY=secret-value\n' },
      ),
    });
    const dir = previewDirFor('/home/worktrees/owner/app/milestone-a');
    h.folders.add(join(dir, 'apps', 'web'));
    await h.manager.sync([item('a')]);
    await settle();
    const [install, server] = h.processes;
    assert.deepEqual([install.command, ...install.args], ['bun', 'install']);
    assert.equal(install.cwd, join(dir, 'apps', 'web'));
    assert.deepEqual([server.command, ...server.args], ['bun', 'run', 'dev', '--port', String(PREVIEW_PORT_MIN)]);
    assert.equal(server.cwd, join(dir, 'apps', 'web'));
    assert.equal(server.env.PORT, String(PREVIEW_PORT_MIN));
    assert.equal(server.env.NEXT_PUBLIC_SITE_URL, `http://localhost:${PREVIEW_PORT_MIN}`);
    assert.equal(server.env.API_KEY, 'secret-value');
    // No shared dev guard outside the Portal: no Convex here.
    assert.equal(server.env.CONVEX_DEPLOYMENT, undefined);
    assert.deepEqual(h.reports.at(-1), { milestoneId: 'a', state: 'live', port: PREVIEW_PORT_MIN });
  });

  it("fails when the setup's folder is not on the branch", async () => {
    const h = harness({ setup: setupOf(JSON.stringify({ folder: 'apps/web', start: 'bun run dev', url: 'http://localhost:{port}/' }), { repo: 'owner/app' }) });
    await h.manager.sync([item('a')]);
    await settle();
    assert.equal(h.processes.length, 0);
    assert.deepEqual(h.reports.at(-1), { milestoneId: 'a', state: 'failed', reason: PREVIEW_REASONS.noFolder });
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

  it("keeps the Portal's guard: a production override from the runner's environment is refused as Failed", async () => {
    const h = harness({ processEnv: PROD });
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

  it('reports None, not Failed, for a recipe that names production', async () => {
    const h = harness({ setup: setupOf(recipe({ env: PROD }), { repo: 'owner/app' }) });
    await h.manager.sync([item('a')]);
    await settle();
    assert.equal(h.processes.length, 0);
    assert.equal(h.reports.length, 1);
    assert.equal(h.reports[0].state, PREVIEW_NONE);
    assert.match(h.reports[0].reason, /production/);
    assert.equal(h.reports[0].reason.includes('https://'), false);
  });

  it('reports None when the recipe says noPreview, and starts nothing', async () => {
    const h = harness({ setup: setupOf(JSON.stringify({ noPreview: true }), { repo: 'owner/app' }) });
    await h.manager.sync([item('a')]);
    await settle();
    assert.deepEqual(h.reports, [{ milestoneId: 'a', state: PREVIEW_NONE, reason: PREVIEW_REASONS.noPreview }]);
    assert.equal(h.processes.length, 0);
    assert.equal(h.folders.size, 0);
  });

  it('reports None with what is missing, and starts once the setup is filled in', async () => {
    const h = harness({ setup: setupOf(null) });
    await h.manager.sync([item('a')]);
    await settle();
    assert.equal(h.reports.length, 1);
    assert.equal(h.reports[0].state, PREVIEW_NONE);
    assert.match(h.reports[0].reason, /Setup recipe/);

    // Each ping lists it again: no new read or report within the minute.
    await h.manager.sync([item('a')]);
    await settle();
    assert.equal(h.setupReads.length, 1);
    assert.equal(h.reports.length, 1);

    // The secrets are still missing a key: checked again after the minute, the new reason is said.
    h.state.setup = setupOf(recipe({ secrets: ['BETTER_AUTH_SECRET'] }));
    h.later(SETUP_RECHECK_MS);
    await h.manager.sync([item('a')]);
    await settle();
    assert.equal(h.setupReads.length, 2);
    assert.equal(h.reports.at(-1).state, PREVIEW_NONE);
    assert.match(h.reports.at(-1).reason, /BETTER_AUTH_SECRET/);

    // A claim checks at once. Filled in: the preview starts with no rerun.
    h.state.setup = setupOf(recipe({ secrets: ['BETTER_AUTH_SECRET'] }), { secretsText: 'BETTER_AUTH_SECRET=x\n' });
    h.manager.remember({ id: 'a', repo: '/home/repos/owner/app', name: 'Alpha', branch: 'milestone/a' });
    await h.manager.sync([item('a')]);
    await settle();
    assert.deepEqual(h.reports.slice(-2).map((body) => body.state), ['starting', 'live']);
    assert.equal(h.servers().length, 1);
  });

  it('a preview waiting on its setup pushes nobody out', async () => {
    const h = harness();
    await h.manager.sync([item('a'), item('b')]);
    await settle();
    h.state.setup = setupOf(null);
    await h.manager.sync([item('a'), item('b'), item('c')]);
    await settle();
    assert.deepEqual(h.manager.running().map((entry) => entry.milestoneId).sort(), ['a', 'b']);
    assert.equal(h.reports.some((body) => body.state === 'stopped'), false);
    assert.equal(h.reports.at(-1).state, PREVIEW_NONE);
  });

  it('says a refused None report once, for a Portal that predates the state', async () => {
    const said = [];
    const reports = [];
    const manager = previewManager({
      git: () => ({ ok: true, out: '' }),
      startProcess: () => {
        throw new Error('nothing starts');
      },
      portInUse: async () => false,
      report: async (body) => {
        reports.push(body);
        throw Object.assign(new Error('bad report'), { status: 400 });
      },
      findRepo: () => '/r',
      buildDirFor: () => '/w',
      readSetup: () => setupOf(null),
      sleep: async () => {},
      clock: (() => {
        let now = 0;
        return () => (now += SETUP_RECHECK_MS);
      })(),
      say: (line) => said.push(line),
    });
    await manager.sync([item('a')]);
    await manager.sync([item('a')]);
    await manager.sync([item('a')]);
    assert.equal(reports.length, 1);
    assert.equal(said.filter((line) => line.startsWith('Local preview report failed')).length, 1);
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

  it('names the last lines of output when the server stops during start', async () => {
    const swc = [
      'Loaded env from .env.local',
      'Error: dlopen(next-swc.darwin-arm64.node): mapping process and mapped file (non-platform) have different Team IDs',
      'Failed to load SWC binary for darwin/arm64',
    ].join('\n');
    const h = harness({ serverTail: `\u001b[31m${swc}\u001b[0m\n` });
    await h.manager.sync([item('a')]);
    await settle();
    h.servers()[0].exit(0);
    await settle();
    const { reason } = h.reports.at(-1);
    assert.ok(reason.startsWith(`${PREVIEW_REASONS.exited} (exit 0): `), reason);
    assert.match(reason, /different Team IDs \/ Failed to load SWC binary for darwin\/arm64$/);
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

  it("after a push, fast-forwards and runs the setup's install only when package-lock.json changed", async () => {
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
