import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { portOverrideCommand } from './dev-app.mjs';
import {
  FOLLOW_INTERVAL_MS,
  PROD_SLUG,
  SHARED_DEV_SLUG,
  assertBranchName,
  assertPreviewTarget,
  failureMessage,
  fastForward,
  followLoop,
  isProductionConvexHost,
  isProductionDeployment,
  lockfileChanged,
  parsePreviewArgs,
  previewBanner,
  previewEnv,
  previewUrl,
  serverEnv,
  serverLaunch,
  switchAndInstallSteps,
} from './preview-pr.mjs';

const SECRET = 'super-secret-token-value';

const sharedEnv = {
  CONVEX_DEPLOYMENT: `dev:${SHARED_DEV_SLUG}`,
  NEXT_PUBLIC_CONVEX_URL: `https://${SHARED_DEV_SLUG}.convex.cloud`,
  NEXT_PUBLIC_CONVEX_SITE_URL: `https://${SHARED_DEV_SLUG}.convex.site`,
  CONVEX_CLOUD_URL: `https://${SHARED_DEV_SLUG}.convex.cloud`,
  CONVEX_SITE_URL: `https://${SHARED_DEV_SLUG}.convex.site`,
  NOTION_WAREHAUS_TOKEN: SECRET,
};

function assertHidden(error, pattern) {
  assert.equal(error instanceof Error, true);
  assert.equal(error.message.includes(SECRET), false);
  assert.equal(error.message.includes('https://'), false);
  assert.match(error.message, pattern);
}

describe('preview target', () => {
  it('accepts shared dev graceful-mastiff-960 only', () => {
    assert.doesNotThrow(() => assertPreviewTarget(sharedEnv));
  });

  it('refuses production unique-turtle-383 without printing the URL', () => {
    assert.throws(
      () =>
        assertPreviewTarget({
          ...sharedEnv,
          CONVEX_DEPLOYMENT: `prod:${PROD_SLUG}`,
          NEXT_PUBLIC_CONVEX_URL: `https://user:${SECRET}@${PROD_SLUG}.convex.cloud/?token=${SECRET}`,
        }),
      (error) => {
        assertHidden(error, /production/);
        assert.match(error.message, new RegExp(PROD_SLUG));
        return true;
      },
    );
    assert.throws(
      () =>
        assertPreviewTarget({
          ...sharedEnv,
          NEXT_PUBLIC_CONVEX_URL: `https://${PROD_SLUG}.convex.cloud`,
        }),
      (error) => {
        assertHidden(error, /production/);
        return true;
      },
    );
  });

  it('refuses any other production host', () => {
    assert.equal(isProductionConvexHost(`${PROD_SLUG}.convex.cloud`), true);
    assert.equal(isProductionConvexHost(`${PROD_SLUG}.convex.site`), true);
    assert.equal(isProductionConvexHost('warehaus-portal.vercel.app'), true);
    assert.equal(isProductionConvexHost('other-prod.convex.cloud'), true);
    assert.equal(isProductionConvexHost(`${SHARED_DEV_SLUG}.convex.cloud`), false);
    assert.equal(isProductionDeployment(`prod:other-app`), true);
    assert.equal(isProductionDeployment(`dev:${SHARED_DEV_SLUG}`), false);

    for (const host of ['other-prod.convex.cloud', 'preview-app.vercel.app', 'another.convex.site']) {
      assert.throws(
        () =>
          assertPreviewTarget({
            ...sharedEnv,
            NEXT_PUBLIC_CONVEX_URL: `https://${host}`,
          }),
        (error) => {
          assertHidden(error, /production host/);
          assert.equal(error.message.includes(host), false);
          return true;
        },
      );
    }
  });

  it('refuses a non-shared dev deployment and a credentialed URL', () => {
    assert.throws(
      () =>
        assertPreviewTarget({
          ...sharedEnv,
          CONVEX_DEPLOYMENT: 'dev:some-other-name',
        }),
      /not shared dev graceful-mastiff-960/,
    );
    assert.throws(
      () =>
        assertPreviewTarget({
          ...sharedEnv,
          NEXT_PUBLIC_CONVEX_URL: `https://user:${SECRET}@${SHARED_DEV_SLUG}.convex.cloud`,
        }),
      (error) => {
        assertHidden(error, /bare Convex origin/);
        return true;
      },
    );
  });

  it('lets a production process env override the file and still refuses', () => {
    const merged = previewEnv(sharedEnv, {
      NEXT_PUBLIC_CONVEX_URL: `https://${PROD_SLUG}.convex.cloud`,
      NOTION_WAREHAUS_TOKEN: SECRET,
    });
    assert.throws(
      () => assertPreviewTarget(merged),
      (error) => {
        assertHidden(error, /production/);
        return true;
      },
    );
  });
});

describe('preview command', () => {
  it('checks out a new or existing branch, then installs, and never calls Convex', () => {
    const fresh = switchAndInstallSteps({ branch: 'feature/preview', localExists: false });
    assert.deepEqual(fresh, [
      ['git', 'checkout', '-b', 'feature/preview', 'origin/feature/preview'],
      ['npm', 'install'],
    ]);
    const existing = switchAndInstallSteps({ branch: 'feature/preview', localExists: true });
    assert.deepEqual(existing, [
      ['git', 'checkout', 'feature/preview'],
      ['git', 'merge', '--ff-only', 'origin/feature/preview'],
      ['npm', 'install'],
    ]);
    const flat = JSON.stringify([...fresh, ...existing]);
    assert.equal(flat.includes('convex'), false);
    assert.equal(flat.includes('--prod'), false);
  });

  it('rejects unsafe branch names', () => {
    assert.throws(() => assertBranchName('--prod'), /not usable/);
    assert.throws(() => assertBranchName('feature/../../.env'), /not usable/);
    assert.throws(() => assertBranchName('feature name'), /not usable/);
    assert.doesNotThrow(() => assertBranchName('cursor/milestone-build-protocol-7303'));
  });

  it('prints only the localhost URL and the deployment name', () => {
    assert.equal(previewUrl(), 'http://localhost:3100');
    assert.equal(previewUrl('3101'), 'http://localhost:3101');
    const lines = previewBanner('feature/preview', previewUrl()).join('\n');
    assert.match(lines, /http:\/\/localhost:3100/);
    assert.match(lines, new RegExp(SHARED_DEV_SLUG));
    assert.equal(lines.includes(SECRET), false);
    assert.equal(lines.includes('convex.cloud'), false);
    const launch = serverLaunch('/repo');
    assert.equal(launch.command, process.execPath);
    assert.deepEqual(launch.args, ['/repo/scripts/dev-app.mjs', 'portal']);
    assert.equal(JSON.stringify(launch).includes('convex'), false);
  });

  it('keeps git and npm failures free of command output', () => {
    const leaked = `fatal: https://x-access-token:${SECRET}@github.com/org/repo`;
    for (const kind of ['fetch', 'checkout', 'merge', 'install', 'status', 'missing-branch']) {
      const message = failureMessage(kind);
      assert.equal(message.includes(SECRET), false);
      assert.equal(message.includes(leaked), false);
      assert.match(message, /^preview: /);
    }
  });

  it('tells a busy preview port to rerun preview:pr, and keeps dev:portal otherwise', async () => {
    assert.equal(
      portOverrideCommand('portal', { WAREHAUS_PREVIEW_BRANCH: 'feature/preview' }),
      'PORTAL_PORT=<free> npm run preview:pr -- feature/preview',
    );
    assert.equal(
      portOverrideCommand('portal', {}),
      'PORTAL_PORT=<free-port> npm run dev:portal',
    );
    assert.equal(
      portOverrideCommand('web', { WAREHAUS_PREVIEW_BRANCH: 'feature/preview' }),
      'WEB_PORT=<free-port> npm run dev:web',
    );
    const rejected = portOverrideCommand('portal', { WAREHAUS_PREVIEW_BRANCH: `bad ${SECRET}` });
    assert.equal(rejected, 'PORTAL_PORT=<free-port> npm run dev:portal');
    assert.equal(rejected.includes(SECRET), false);

    const childEnv = serverEnv({ PATH: '/usr/bin' }, 'feature/preview');
    assert.equal(childEnv.WAREHAUS_PREVIEW_BRANCH, 'feature/preview');
    assert.equal(childEnv.PATH, '/usr/bin');
    assert.equal('NOTION_WAREHAUS_TOKEN' in childEnv, false);

    const held = createServer();
    const port = await new Promise((resolve, reject) => {
      held.once('error', reject);
      held.listen(0, '0.0.0.0', () => resolve(held.address().port));
    });
    try {
      const preview = spawnSync(process.execPath, ['scripts/dev-app.mjs', 'portal'], {
        cwd: fileURLToPath(new URL('..', import.meta.url)),
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          PORTAL_PORT: String(port),
          WAREHAUS_PREVIEW_BRANCH: 'feature/preview',
        },
      });
      assert.notEqual(preview.status, 0);
      assert.match(preview.stderr, /PORTAL_PORT=<free> npm run preview:pr -- feature\/preview/);
      assert.doesNotMatch(preview.stderr, /npm run dev:portal/);
      assert.equal(preview.stderr.includes(SECRET), false);

      const plain = spawnSync(process.execPath, ['scripts/dev-app.mjs', 'portal'], {
        cwd: fileURLToPath(new URL('..', import.meta.url)),
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          PORTAL_PORT: String(port),
          WAREHAUS_PREVIEW_BRANCH: `bad ${SECRET}`,
        },
      });
      assert.notEqual(plain.status, 0);
      assert.match(plain.stderr, /PORTAL_PORT=<free-port> npm run dev:portal/);
      assert.equal(plain.stderr.includes(SECRET), false);
    } finally {
      await new Promise((resolve) => held.close(resolve));
    }
  });

  it('wires npm run preview:pr to this script and not to convex dev', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert.equal(pkg.scripts['preview:pr'], 'node scripts/preview-pr.mjs');
    assert.equal(pkg.scripts['test:preview-pr'], 'node --test scripts/preview-pr.test.mjs');
    assert.doesNotMatch(pkg.scripts['preview:pr'], /convex/);
    const source = readFileSync(new URL('./preview-pr.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /convex\s+dev/);
    assert.doesNotMatch(source, /convex\s+deploy/);
    assert.doesNotMatch(source, /--prod/);
    assert.match(source, /dev-app\.mjs/);
    const ci = readFileSync(new URL('../.github/workflows/portal-ci.yml', import.meta.url), 'utf8');
    assert.equal(ci.split('scripts/**').length - 1, 2);
    assert.match(ci, /npm run test:preview-pr/);
  });
});

describe('protocol text', () => {
  const files = [
    new URL('../AGENTS.md', import.meta.url),
    new URL('../CLAUDE.md', import.meta.url),
    new URL('../.cursor/rules/milestone-build-protocol.mdc', import.meta.url),
  ];

  it('keeps the required rules in each agent instruction file', () => {
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      assert.match(text, /Portal milestone/);
      assert.match(text, /Dark and Light at 1440 and 390/);
      assert.match(text, /Figma/);
      assert.match(text, /graceful-mastiff-960/);
      assert.match(text, /unique-turtle-383/);
      assert.match(text, /Grok Bot/);
      assert.match(text, /iteration tasks/);
      assert.match(text, /indexed reads/);
      assert.match(text, /bounded pagination/);
      assert.match(text, /whole-table scans/);
      assert.match(text, /no-op writes/);
      assert.match(text, /convex dev/);
      assert.match(text, /production Notion token/);
      assert.match(text, /real Warehaus Notion/);
      assert.match(text, /test Notion spec is coming/);
      assert.match(text, /Peter never approves in Notion/);
    }
  });

  it('keeps the Eurostile brand block in CLAUDE.md', () => {
    const text = readFileSync(new URL('../CLAUDE.md', import.meta.url), 'utf8');
    assert.match(text, /<!-- BRAND-GUIDELINES-START -->[\s\S]*Eurostile[\s\S]*<!-- BRAND-GUIDELINES-END -->/);
  });
});

/**
 * A fake git for one checkout: `head` is where the checkout is, `origin` is
 * where origin's branch is, and `history` is the commit order. Commits listed
 * in `lockAt` changed package-lock.json.
 */
function fakeGit({ head, origin, history, lockAt = [], fetchFails = false }) {
  const state = { head, origin, calls: [] };
  const index = (sha) => history.indexOf(sha);
  const git = (cwd, args) => {
    state.calls.push(args.join(' '));
    const [command] = args;
    if (command === 'fetch') return { ok: !fetchFails, out: '' };
    if (command === 'rev-parse') return args.includes('HEAD') ? { ok: true, out: state.head } : { ok: true, out: state.origin };
    if (command === 'merge-base') return { ok: index(args[2]) <= index(args[3]), out: '' };
    if (command === 'merge') {
      state.head = args.at(-1);
      return { ok: true, out: '' };
    }
    if (command === 'diff') {
      const [from, to] = [index(args[2]), index(args[3])];
      const touched = lockAt.filter((sha) => index(sha) > from && index(sha) <= to);
      return { ok: true, out: touched.length ? 'package-lock.json' : '' };
    }
    return { ok: false, out: '' };
  };
  return { state, git };
}

describe('preview follow', () => {
  it('reads --follow and one branch', () => {
    assert.deepEqual(parsePreviewArgs(['milestone/x', '--follow']), { branch: 'milestone/x', follow: true });
    assert.deepEqual(parsePreviewArgs(['milestone/x']), { branch: 'milestone/x', follow: false });
    assert.throws(() => parsePreviewArgs(['--follow']), /pass one branch/);
    assert.throws(() => parsePreviewArgs(['a', 'b']), /pass one branch/);
  });

  it('fast-forwards only, and says when package-lock.json changed', () => {
    const { state, git } = fakeGit({ head: 'a', origin: 'c', history: ['a', 'b', 'c'], lockAt: ['b'] });
    const result = fastForward(git, '/repo', 'milestone/x');
    assert.deepEqual(result, { ok: true, changed: true, lockfileChanged: true, before: 'a', after: 'c' });
    assert.equal(state.head, 'c');
    assert.ok(state.calls.some((call) => call === 'merge --ff-only --quiet c'));
    assert.equal(state.calls.some((call) => /reset|rebase|--force/.test(call)), false);
  });

  it('leaves a checkout at or ahead of origin alone, and refuses a diverged one', () => {
    const level = fakeGit({ head: 'b', origin: 'b', history: ['a', 'b'] });
    assert.equal(fastForward(level.git, '/repo', 'milestone/x').changed, false);
    const ahead = fakeGit({ head: 'b', origin: 'a', history: ['a', 'b'] });
    assert.equal(fastForward(ahead.git, '/repo', 'milestone/x').changed, false);
    assert.equal(ahead.state.calls.some((call) => call.startsWith('merge ')), false);
    const diverged = fakeGit({ head: 'x', origin: 'b', history: ['a', 'b'] });
    diverged.git = ((inner) => (cwd, args) => (args[0] === 'merge-base' ? { ok: false, out: '' } : inner(cwd, args)))(diverged.git);
    assert.deepEqual(fastForward(diverged.git, '/repo', 'milestone/x'), { ok: false, error: failureMessage('merge') });
  });

  it('lockfileChanged is false for the same commit', () => {
    assert.equal(lockfileChanged(() => ({ ok: true, out: 'package-lock.json' }), '/repo', 'a', 'a'), false);
  });

  it('checks every interval, installs only when the lockfile changed, and stops', async () => {
    const { state, git } = fakeGit({ head: 'a', origin: 'a', history: ['a', 'b', 'c', 'd'], lockAt: ['c'] });
    // Fake clock: each sleep is one tick, and origin moves on between some ticks.
    const moves = { 1: 'b', 2: 'c', 4: 'd' };
    let ticks = 0;
    const slept = [];
    let installs = 0;
    const lines = [];
    await followLoop({
      git,
      cwd: '/repo',
      branch: 'milestone/x',
      install: async () => {
        installs += 1;
        return true;
      },
      sleep: async (ms) => {
        slept.push(ms);
        ticks += 1;
        if (moves[ticks]) state.origin = moves[ticks];
      },
      stopped: () => ticks >= 5,
      say: (line) => lines.push(line),
    });
    assert.deepEqual(slept, [FOLLOW_INTERVAL_MS, FOLLOW_INTERVAL_MS, FOLLOW_INTERVAL_MS, FOLLOW_INTERVAL_MS, FOLLOW_INTERVAL_MS]);
    assert.equal(state.head, 'd');
    // b (no lockfile), c (lockfile), nothing, d (no lockfile).
    assert.equal(installs, 1);
    assert.equal(lines.filter((line) => line.startsWith('Fast-forwarded')).length, 3);
  });

  it('says a failed fetch and keeps following', async () => {
    const { git } = fakeGit({ head: 'a', origin: 'a', history: ['a'], fetchFails: true });
    let ticks = 0;
    const lines = [];
    await followLoop({
      git,
      cwd: '/repo',
      branch: 'milestone/x',
      install: () => true,
      sleep: async () => {
        ticks += 1;
      },
      stopped: () => ticks >= 2,
      say: (line) => lines.push(line),
    });
    assert.equal(lines.length, 1);
    assert.match(lines[0], /git fetch failed/);
  });
});
