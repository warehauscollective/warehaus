import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isClientVisibleActivityType } from '@warehaus/portal-sync';
import {
  DEPLOY_KEY_MISSING,
  DEPLOY_KEY_NOT_SHARED_DEV,
  DEPLOY_KEY_PRODUCTION,
  PREVIEW_BACKEND_STATES,
  PROTECTED_PREVIEW_LINE,
  assertBackendLogUrl,
  assertPreviewAppUrl,
  assertPreviewNotionFlags,
  assertReviewConvexUrl,
  assertSharedDevDeployKey,
  authorizeReviewPreview,
  backendReportFields,
  holdsSharedDev,
  blankPreviewNotionEnv,
  builtFromLine,
  previewCleanupAtShipped,
  sharedDevHolderBranch,
  backendAfterMainRestored,
  isBackendHolderOp,
  askSharedDevHolder,
  deleteVercelDeployment,
  deleteVercelResult,
  ignoreBuildExitCode,
  isPeterEmail,
  isPreviewBackendState,
  isPreviewLinkWrite,
  isReportedBackendState,
  previewBackendSetPatch,
  previewDeleteAfterFailure,
  previewDeletedActivity,
  previewProtectionCoversPreviews,
  previewRunFields,
  previewStartedPayload,
  reviewPreviewStoreUrl,
  removalAfterDelete,
  retryActorAllowed,
  retryPreviewPatch,
  reviewDeploymentBody,
  reviewPreviewForAudience,
  reviewPreviewSetPatch,
  reviewReadyChatMessage,
  shortSha,
} from './reviewPreview';

const READY_URL = 'https://warehaus-portal-git-review-warehaus-collective.vercel.app';
const SHA = 'aacb3e7deadbeef';

describe('fail closed convex check', () => {
  it('refuses unique-turtle-383 and any other host', () => {
    assert.equal(assertReviewConvexUrl(undefined).ok, false);
    assert.equal(assertReviewConvexUrl('').ok, false);
    const production = assertReviewConvexUrl('https://unique-turtle-383.convex.cloud');
    const other = assertReviewConvexUrl('https://other-name.convex.cloud');
    const app = assertReviewConvexUrl('https://warehaus-portal.vercel.app');
    assert.equal(production.ok, false);
    assert.equal(other.ok, false);
    assert.equal(app.ok, false);
    if (!production.ok) assert.match(production.reason, /unique-turtle-383/);
    if (!other.ok) assert.match(other.reason, /graceful-mastiff-960/);
    if (!app.ok) assert.match(app.reason, /graceful-mastiff-960/);
    assert.equal(assertReviewConvexUrl('http://graceful-mastiff-960.convex.cloud').ok, false);
  });

  it('accepts only the shared dev cloud host', () => {
    const ok = assertReviewConvexUrl('https://graceful-mastiff-960.convex.cloud');
    assert.equal(ok.ok, true);
    if (ok.ok) assert.equal(ok.site, 'https://graceful-mastiff-960.convex.site');
  });

  it('refuses a production preview host and notion write flags', () => {
    const productionApp = assertPreviewAppUrl('https://warehaus-portal.vercel.app');
    const turtle = assertPreviewAppUrl('https://unique-turtle-383.convex.cloud');
    assert.equal(productionApp.ok, false);
    assert.equal(turtle.ok, false);
    if (!productionApp.ok) assert.match(productionApp.reason, /production host/);
    if (!turtle.ok) assert.match(turtle.reason, /unique-turtle-383/);
    assert.equal(assertPreviewAppUrl(READY_URL).ok, true);
    assert.equal(assertPreviewNotionFlags({ NOTION_WRITEBACK_ENABLED: 'true' }).ok, false);
    assert.equal(assertPreviewNotionFlags({ INVITE_EMAIL_ENABLED: 'true' }).ok, false);
    assert.equal(assertPreviewNotionFlags({}).ok, false);
    const blank = blankPreviewNotionEnv();
    assert.equal(assertPreviewNotionFlags(blank).ok, true);
    assert.equal(assertPreviewNotionFlags({ ...blank, NOTION_WAREHAUS_TOKEN: 'secret' }).ok, false);
    assert.equal(assertPreviewNotionFlags({ ...blank, NOTION_WEBHOOK_SECRET: 'secret' }).ok, false);
  });
});

describe('set preview', () => {
  it('stores a ready preview and skips a no-op write', () => {
    const first = reviewPreviewSetPatch({
      current: {},
      next: { state: 'ready', url: READY_URL, sha: SHA, deploymentId: 'dpl_1', prNumber: 108, iteration: 2, branch: 'feat/client-project-create' },
    });
    assert.equal(first.ok, true);
    if (!first.ok || !first.patch) return;
    assert.equal(first.patch.previewUrl, READY_URL);
    assert.equal(first.patch.previewCommit, SHA);
    assert.equal(first.patch.previewDeploymentId, 'dpl_1');
    assert.equal(first.patch.previewBuild, undefined);
    assert.match(first.chat ?? '', /PR #108 · Iteration 2 is ready\. Open preview:/);
    const again = reviewPreviewSetPatch({
      current: {
        state: 'ready',
        url: READY_URL,
        sha: SHA,
        deploymentId: 'dpl_1',
        prNumber: 108,
        iteration: 2,
        branch: 'feat/client-project-create',
      },
      next: { state: 'ready', url: READY_URL, sha: SHA, deploymentId: 'dpl_1', prNumber: 108, iteration: 2, branch: 'feat/client-project-create' },
    });
    assert.equal(again.ok && again.patch, null);
  });

  it('hides the preview from clients', () => {
    const record = { state: 'ready' as const, url: READY_URL, sha: SHA, prNumber: 108, iteration: 2 };
    assert.equal(reviewPreviewForAudience('client', record), null);
    const staff = reviewPreviewForAudience('staff', record);
    assert.equal(staff?.url, READY_URL);
    assert.equal(staff?.deploymentId, null);
  });
});

describe('the preview ends at Shipped', () => {
  const live = {
    previewUrl: READY_URL,
    previewDeploymentId: 'dpl_1',
    previewCommit: SHA,
    previewPrNumber: 108,
    previewBranch: 'milestone/x',
    previewAttachedAt: 4,
    previewBuildAt: 3,
    previewDispatchIteration: 2,
  };

  it('on production drops the link and the deployment id and asks for no delete', () => {
    const cleanup = previewCleanupAtShipped(live, { sharedDev: false });
    assert.equal(cleanup.deploymentId, null);
    assert.deepEqual(cleanup.patch, {
      previewUrl: undefined,
      previewAttachedAt: undefined,
      previewBuildAt: undefined,
      previewDispatchIteration: undefined,
      previewDeploymentId: undefined,
    });
    // The pull request, branch and commit stay as the record of what was reviewed.
    for (const kept of ['previewCommit', 'previewPrNumber', 'previewBranch']) assert.equal(kept in (cleanup.patch ?? {}), false);
  });

  it('on shared dev keeps the deployment id until the delete reports', () => {
    const cleanup = previewCleanupAtShipped({ ...live, previewDelete: 'failed', previewDeleteAttempt: 3, previewDeleteAt: 9 }, { sharedDev: true });
    assert.equal(cleanup.deploymentId, 'dpl_1');
    assert.equal(cleanup.patch?.previewDelete, 'removing');
    assert.equal('previewDeploymentId' in (cleanup.patch ?? {}), false);
    assert.equal('previewDeleteAttempt' in (cleanup.patch ?? {}), true);
    // No deployment: nothing to delete, on shared dev as anywhere.
    assert.equal(previewCleanupAtShipped({ previewUrl: READY_URL }, { sharedDev: true }).deploymentId, null);
  });

  it('writes nothing for a milestone with no preview', () => {
    assert.deepEqual(previewCleanupAtShipped({}, { sharedDev: false }), { patch: null, deploymentId: null });
    assert.deepEqual(previewCleanupAtShipped({ previewCommit: SHA, previewPrNumber: 108 } as never, { sharedDev: true }), {
      patch: null,
      deploymentId: null,
    });
  });

  it('drops the backend fields, except while shared dev still runs the branch', () => {
    const backend = { previewBackendBranch: 'milestone/x', previewBackendCommit: SHA, previewBackendAt: 5 };
    for (const state of ['failed', 'replaced'] as const) {
      const cleanup = previewCleanupAtShipped({ previewBackend: state, previewBackendBy: 'main', ...backend }, { sharedDev: false });
      assert.deepEqual(Object.keys(cleanup.patch ?? {}).sort(), [
        'previewBackend',
        'previewBackendAt',
        'previewBackendBranch',
        'previewBackendBy',
        'previewBackendCommit',
      ]);
    }
    for (const state of ['pushing', 'pushed'] as const) {
      assert.equal(previewCleanupAtShipped({ previewBackend: state, ...backend }, { sharedDev: false }).patch, null);
    }
  });
});

describe('which branch shared dev runs', () => {
  it('is the branch whose push landed or started last', () => {
    assert.equal(sharedDevHolderBranch([]), null);
    assert.equal(sharedDevHolderBranch([{ previewBackend: 'failed', previewBackendBranch: 'milestone/x', previewBackendAt: 9 }]), null);
    assert.equal(sharedDevHolderBranch([{ previewBackend: 'replaced', previewBackendBranch: 'milestone/x', previewBackendAt: 9 }]), null);
    assert.equal(sharedDevHolderBranch([{ previewBackend: 'pushed', previewBackendBranch: 'milestone/x', previewBackendAt: 1 }]), 'milestone/x');
    // A branch taking shared dev over already holds it, so the older one is not pushed back to main.
    assert.equal(
      sharedDevHolderBranch([
        { previewBackend: 'pushed', previewBackendBranch: 'milestone/x', previewBackendAt: 1 },
        { previewBackend: 'pushing', previewBackendBranch: 'milestone/y', previewBackendAt: 2 },
      ]),
      'milestone/y',
    );
    assert.equal(sharedDevHolderBranch([{ previewBackend: 'pushed', previewBackendBranch: ' ', previewBackendAt: 1 }]), null);
  });

  it('a holder question is exactly an op and a branch', () => {
    assert.equal(isBackendHolderOp({ op: 'backend-holder', branch: 'milestone/x' }), true);
    assert.equal(isBackendHolderOp({ op: 'backend-restored', branch: 'milestone/x' }), true);
    for (const body of [
      null,
      'backend-holder',
      [],
      {},
      { op: 'backend-holder' },
      { op: 'backend-holder', branch: '' },
      { op: 'backend-holder', branch: 7 },
      { op: 'backend-holder', branch: 'milestone x' },
      { op: 'backend-holder', branch: 'milestone/x\n' },
      { op: 'backend-holder', branch: 'x'.repeat(256) },
      { op: 'backend-holder', branch: 'milestone/x', milestoneId: 'm1' },
      { op: 'backend-restored', branch: 'milestone/x', state: 'ready' },
      { op: 'backend-restored', branch: 'milestone/x', backend: 'pushed' },
      { op: 'close', branch: 'milestone/x' },
      { op: 'local', branch: 'milestone/x' },
      { branch: 'milestone/x' },
    ]) {
      assert.equal(isBackendHolderOp(body), false, JSON.stringify(body));
    }
  });

  it('main going back clears a Shipped holder and marks any other replaced by main', () => {
    const held = { previewBackend: 'pushed', previewBackendBranch: 'milestone/x', previewBackendCommit: SHA, previewBackendAt: 1 };
    assert.deepEqual(backendAfterMainRestored({ ...held, status: 'Shipped' }, 9), {
      previewBackend: undefined,
      previewBackendBranch: undefined,
      previewBackendCommit: undefined,
      previewBackendAt: undefined,
    });
    assert.deepEqual(backendAfterMainRestored({ ...held, status: 'Ready to Ship' }, 9), {
      previewBackend: 'replaced',
      previewBackendBy: 'main',
      previewBackendAt: 9,
    });
    for (const state of ['failed', 'replaced', undefined]) {
      assert.equal(backendAfterMainRestored({ ...held, previewBackend: state, status: 'Shipped' }, 9), null);
    }
  });

  it('asks production and shared dev, and only a yes pushes main', async () => {
    const asked: Array<{ url: string; body: unknown }> = [];
    const answers = (production: () => Response, dev: () => Response) =>
      (async (url: unknown, init?: RequestInit) => {
        asked.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return String(url).includes('graceful-mastiff-960') ? dev() : production();
      }) as typeof fetch;
    const yes = () => Response.json({ ok: true, holder: true });
    const no = () => Response.json({ ok: true, holder: false });
    const old = () => new Response('Production stores the preview link only', { status: 403 });
    const ask = (fetchImpl: typeof fetch) => askSharedDevHolder({ branch: 'milestone/x', secret: 'test-secret', fetchImpl });

    assert.deepEqual(await ask(answers(yes, no)), { held: true, unanswered: [] });
    assert.deepEqual(
      asked.map((request) => [request.url, request.body]),
      [
        ['https://unique-turtle-383.convex.site/review-preview', { op: 'backend-holder', branch: 'milestone/x' }],
        ['https://graceful-mastiff-960.convex.site/review-preview', { op: 'backend-holder', branch: 'milestone/x' }],
      ],
    );
    assert.deepEqual(await ask(answers(no, yes)), { held: true, unanswered: [] });
    assert.deepEqual(await ask(answers(no, no)), { held: false, unanswered: [] });
    // A store that refuses, or answers something else, is a no.
    assert.deepEqual(await ask(answers(old, no)), { held: false, unanswered: ['production'] });
    assert.deepEqual(await ask(answers(old, () => Response.json({ ok: true }))), { held: false, unanswered: ['production', 'dev'] });
    assert.deepEqual(await ask(answers(old, yes)), { held: true, unanswered: ['production'] });
  });
});

describe('delete outcomes', () => {
  it('marks the preview removed only after the deployment delete succeeds', () => {
    const gone = removalAfterDelete({ outcome: 'deleted', record: { state: 'ready', url: READY_URL, deploymentId: 'dpl_1' }, removedAt: 50 });
    assert.equal(gone.patch && 'previewDelete' in gone.patch ? gone.patch.previewDelete : null, 'removed');
    assert.equal(gone.patch && 'previewDeleteAt' in gone.patch ? gone.patch.previewDeleteAt : null, 50);
    const already = removalAfterDelete({ outcome: 'already-gone', record: { state: 'ready', deploymentId: 'dpl_1' }, removedAt: 60 });
    assert.equal(already.patch && 'previewDeleteAt' in already.patch ? already.patch.previewDeleteAt : null, 60);
    const failed = removalAfterDelete({ outcome: 'failed', record: { state: 'ready', deploymentId: 'dpl_1' }, removedAt: 70 });
    assert.equal(failed.patch, null);
    const untimed = removalAfterDelete({ outcome: 'deleted', record: { state: 'ready', deploymentId: 'dpl_1' }, removedAt: Number.NaN });
    assert.equal(untimed.patch, null);
    const second = removalAfterDelete({ outcome: 'deleted', record: { state: 'removed' }, removedAt: 80 });
    assert.equal(second.patch, null);
  });

  it('retries a failed build once and skips a second retry while building', () => {
    const retry = retryPreviewPatch({ state: 'failed', prNumber: 108, iteration: 2 });
    assert.equal(retry.patch && 'previewBuild' in retry.patch ? retry.patch.previewBuild : null, 'building');
    assert.equal(retryPreviewPatch({ state: 'building' }).patch, null);
    assert.equal(retryPreviewPatch({ state: 'ready', url: READY_URL }).patch, null);
  });
});

describe('preview copy and delete', () => {
  it('uses the chat line and the card lines', () => {
    assert.equal(
      reviewReadyChatMessage({ prNumber: 108, iteration: 2, url: READY_URL }),
      `PR #108 · Iteration 2 is ready. Open preview: ${READY_URL} (test data, sign in). Reply approve, or request changes with your notes.`,
    );
    assert.equal(builtFromLine(SHA, 2), 'Built from aacb3e7 · Iteration 2');
    assert.equal(shortSha('nope'), null);
    assert.equal(PROTECTED_PREVIEW_LINE, 'Protected Vercel preview · test data · sign in');
  });

  it('treats a missing deployment as already gone and logs every delete outcome', async () => {
    assert.equal(deleteVercelResult(200), 'deleted');
    assert.equal(deleteVercelResult(404), 'already-gone');
    assert.equal(deleteVercelResult(500), 'failed');
    const calls: string[] = [];
    const missing = await deleteVercelDeployment({
      token: undefined,
      teamId: 'team_gk8AwUegrHijeRwyTvHBsWhO',
      deploymentId: 'dpl_1',
      fetchImpl: async () => {
        calls.push('fetch');
        return new Response(null, { status: 200 });
      },
    });
    assert.equal(missing.status, 'unconfigured');
    assert.deepEqual(calls, []);
    const gone = await deleteVercelDeployment({
      token: 'token-value',
      teamId: 'team_gk8AwUegrHijeRwyTvHBsWhO',
      deploymentId: 'dpl_1',
      fetchImpl: async () => new Response(null, { status: 404 }),
    });
    assert.equal(gone.status, 'already-gone');
    const logged = previewDeletedActivity({
      orgId: 'org',
      projectId: 'project',
      milestoneId: 'm',
      name: 'Launch',
      sha: SHA,
      outcome: 'already-gone',
      timestamp: 1,
    });
    assert.equal(logged.summary, 'Preview aacb3e7 already deleted');
    assert.equal(logged.type, 'milestone.preview_deleted');
  });

  it('builds a preview deployment that is not production', () => {
    const body = reviewDeploymentBody({
      projectId: 'prj_5QsXPIEeRT2NCFovhsV3wqMt3bW5',
      org: 'warehauscollective',
      repo: 'warehaus',
      ref: 'cursor/review-preview-8d3d',
      sha: SHA,
      prNumber: 120,
      milestoneId: 'm-launch',
      convexUrl: 'https://graceful-mastiff-960.convex.cloud',
      convexSite: 'https://graceful-mastiff-960.convex.site',
    });
    assert.equal(body.ok, true);
    if (!body.ok) return;
    assert.equal('target' in body.body, false);
    const env = body.body.env as Record<string, string>;
    const buildEnv = (body.body.build as { env: Record<string, string> }).env;
    assert.equal(env.NEXT_PUBLIC_CONVEX_URL, 'https://graceful-mastiff-960.convex.cloud');
    for (const key of ['NOTION_WAREHAUS_TOKEN', 'NOTION_WEBHOOK_SECRET'] as const) {
      assert.equal(env[key], '');
      assert.equal(buildEnv[key], '');
    }
    for (const key of ['NOTION_WRITEBACK_ENABLED', 'INVITE_EMAIL_ENABLED'] as const) {
      assert.equal(env[key], 'false');
      assert.equal(buildEnv[key], 'false');
    }
    assert.equal(assertPreviewNotionFlags(env).ok, true);
    const refused = reviewDeploymentBody({
      projectId: 'prj_5QsXPIEeRT2NCFovhsV3wqMt3bW5',
      org: 'warehauscollective',
      repo: 'warehaus',
      ref: 'main',
      sha: SHA,
      prNumber: 1,
      milestoneId: 'm',
      convexUrl: 'https://unique-turtle-383.convex.cloud',
      convexSite: 'https://unique-turtle-383.convex.site',
    });
    assert.equal(refused.ok, false);
  });

  it('requires Vercel Authentication and a bearer secret', () => {
    assert.equal(previewProtectionCoversPreviews({ ssoProtection: null }), false);
    assert.equal(previewProtectionCoversPreviews({ ssoProtection: { deploymentType: 'preview' } }), true);
    assert.equal(authorizeReviewPreview({ configuredSecret: undefined, authorizationHeader: 'Bearer x' }), 'unconfigured');
    assert.equal(authorizeReviewPreview({ configuredSecret: 's3cret', authorizationHeader: 'Bearer no' }), 'unauthorized');
    assert.equal(authorizeReviewPreview({ configuredSecret: 's3cret', authorizationHeader: 'Bearer s3cret' }), 'ok');
    assert.equal(ignoreBuildExitCode({}), 0);
    assert.equal(ignoreBuildExitCode({ REVIEW_PREVIEW: '1' }), 1);
    const ignoreScript = fileURLToPath(new URL('../../scripts/vercel-ignore-build.mjs', import.meta.url));
    const skipped = spawnSync(process.execPath, [ignoreScript], { encoding: 'utf8' });
    const built = spawnSync(process.execPath, [ignoreScript], {
      encoding: 'utf8',
      env: { ...process.env, REVIEW_PREVIEW: '1' },
    });
    assert.equal(skipped.status, 0);
    assert.equal(built.status, 1);
    assert.equal(isClientVisibleActivityType('milestone.preview_ready'), false);
    assert.equal(isClientVisibleActivityType('milestone.preview_deleted'), false);
  });
});

describe('peter and delete retry', () => {
  it('blocks Peter and lets other staff retry', () => {
    assert.equal(isPeterEmail(' Peter@Warehaus.studio '), true);
    assert.equal(isPeterEmail('peter@warehaus.co'), true);
    assert.equal(isPeterEmail('alex@warehaus.co'), false);
    assert.equal(isPeterEmail(null), false);
    assert.equal(retryActorAllowed('peter@warehaus.studio').ok, false);
    assert.equal(retryActorAllowed('alex@warehaus.co').ok, true);
  });

  it('retries a failed delete with backoff and stops at the attempt limit', () => {
    const first = previewDeleteAfterFailure({ attempts: 1, now: 10 });
    assert.equal(first.state, 'removing');
    assert.equal(first.delayMs, 30_000);
    const second = previewDeleteAfterFailure({ attempts: 2, now: 20 });
    assert.equal(second.state, 'removing');
    assert.equal(second.delayMs, 120_000);
    const third = previewDeleteAfterFailure({ attempts: 3, now: 30 });
    assert.equal(third.state, 'failed');
    assert.equal(third.delayMs, null);
    assert.equal(previewDeleteAfterFailure({ attempts: 1, now: 1, terminal: true }).state, 'failed');
  });

  it('omits review for a client on the roadmap query path', () => {
    const milestones = readFileSync(new URL('../milestones.ts', import.meta.url), 'utf8');
    const query = milestones.slice(milestones.indexOf('async function toRoadmap'), milestones.indexOf('async function listOnProject'));
    assert.match(query, /reviewForAudience\(audience/);
    assert.match(query, /if \(review\) view\.review = review/);
    assert.match(milestones, /if \(audience !== 'staff'\) return null/);
    assert.match(milestones, /listOnProject\(ctx, project, 'client'/);
    assert.match(milestones, /withIndex\('by_previewPrNumber'/);
    assert.doesNotMatch(milestones, /reviewPreview(State|Url|Sha|DeploymentId|Pr|Iteration|Branch|BuiltAt|Delete)/);
    const retry = milestones.slice(milestones.indexOf('export const retryReviewPreview'), milestones.indexOf('export const reviewPreviewHttp'));
    assert.match(retry, /retryActorAllowed\(ctx\.identity\.email\)/);
    assert.ok(retry.indexOf('retryActorAllowed') < retry.indexOf('ctx.db.patch'));
  });

  // The retry dispatch's shared-dev check is tested through its handler in previewLinkRoute.test.ts.
  it('keeps the review preview off the roadmap helpers', () => {
    const preview = readFileSync(new URL('./reviewPreview.ts', import.meta.url), 'utf8');
    assert.equal(preview.includes('reviewPreviewOnRoadmap'), false);
  });

  it('checks the workflow out from the default branch and skips when secrets are unset', () => {
    const workflow = readFileSync(new URL('../../../../.github/workflows/portal-review-preview.yml', import.meta.url), 'utf8');
    const pins = workflow.match(/ref: \$\{\{ github\.event\.repository\.default_branch \}\}/g) ?? [];
    assert.equal(pins.length, 3);
    // The fourth checkout is the backend job's, the only one of the pull request head.
    assert.equal((workflow.match(/uses: actions\/checkout@v4/g) ?? []).length, 4);
    assert.match(workflow, /untrusted code/);
    assert.match(workflow, /workflow_dispatch/);
    assert.equal((workflow.match(/secrets are unset/g) ?? []).length, 2);
    assert.match(workflow, /steps\.gate\.outputs\.skip != 'true'/);
  });

  it('runs branch code only in the backend job, which holds no Vercel or report secret', () => {
    const workflow = readFileSync(new URL('../../../../.github/workflows/portal-review-preview.yml', import.meta.url), 'utf8');
    const at = (job: string) => workflow.indexOf(`\n  ${job}:\n`);
    assert.ok(at('backend') > 0 && at('backend') < at('preview') && at('preview') < at('cleanup') && at('cleanup') < at('restore-main'));
    const backend = workflow.slice(at('backend'), at('preview'));
    const preview = workflow.slice(at('preview'), at('cleanup'));
    // The comment block above restore-main names the dev key, so the cleanup job ends before it.
    const cleanup = workflow.slice(at('cleanup'), workflow.lastIndexOf('\n\n', at('restore-main')));

    // The backend job: the pull request head, the dev key, and nothing else.
    assert.equal((backend.match(/uses: actions\/checkout@v4/g) ?? []).length, 1);
    assert.match(backend, /ref: \$\{\{ steps\.head\.outputs\.sha \}\}/);
    assert.match(backend, /persist-credentials: false/);
    assert.deepEqual([...new Set(backend.match(/secrets\.[A-Z_]+/g) ?? [])], ['secrets.CONVEX_DEV_DEPLOY_KEY']);
    assert.doesNotMatch(backend, /VERCEL_TOKEN: |REVIEW_PREVIEW_SECRET: |cache: npm/);
    assert.doesNotMatch(backend, /: write/);
    assert.match(backend, /npm ci --ignore-scripts/);
    assert.match(backend, /convex deploy --yes/);
    const backendCode = backend
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');
    assert.doesNotMatch(backendCode, /--prod|convex dev|unique-turtle-383/);
    assert.match(backend, /group: portal-shared-dev-backend/);
    assert.match(backend, /cancel-in-progress: false/);
    assert.equal((backend.match(/^      [a-z]+: \$\{\{ steps\./gm) ?? []).length, 1);
    assert.match(backend, /result: \$\{\{ steps\.result\.outputs\.result \}\}/);

    // The key is checked before the checkout and again in the push step.
    const guard = /'dev:graceful-mastiff-960\|'\*\) ;;/g;
    assert.equal((backend.match(guard) ?? []).length, 2);
    assert.ok(backend.search(guard) < backend.indexOf('uses: actions/checkout@v4'));
    assert.ok(backend.lastIndexOf("'dev:graceful-mastiff-960|'*) ;;") < backend.indexOf('convex deploy --yes'));

    // The jobs that hold the Vercel and report secrets never see the head or the dev key.
    for (const job of [preview, cleanup]) {
      assert.equal((job.match(/uses: actions\/checkout@v4/g) ?? []).length, 1);
      assert.match(job, /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/);
      assert.doesNotMatch(job, /CONVEX_DEV_DEPLOY_KEY|steps\.head|convex deploy/);
    }

    // A failed push never stops the Vercel build.
    assert.match(preview, /needs: backend\n    if: always\(\) && \(/);
  });

  it('puts main back from the default branch only, and never with branch code, a Vercel token or --prod', () => {
    const workflow = readFileSync(new URL('../../../../.github/workflows/portal-review-preview.yml', import.meta.url), 'utf8');
    const restore = workflow.slice(workflow.indexOf('\n  restore-main:\n'));
    const code = restore
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');
    assert.doesNotMatch(code, /--prod|convex dev|unique-turtle-383|VERCEL_TOKEN|GITHUB_TOKEN|github\.token|cache: npm|: write/);
    assert.doesNotMatch(code, /head\.sha|steps\.head|refs\/pull/);
    assert.equal((code.match(/uses: actions\/checkout@v4/g) ?? []).length, 1);
    assert.equal((code.match(/ref: \$\{\{ github\.event\.repository\.default_branch \}\}/g) ?? []).length, 1);
    // A closed pull request of this repository only, in the group the branch pushes use.
    assert.match(code, /if: github\.event_name == 'pull_request' && github\.event\.action == 'closed' && github\.event\.pull_request\.head\.repo\.full_name == github\.repository\n/);
    assert.match(code, /group: portal-shared-dev-backend\n      cancel-in-progress: false/);
    // The key is checked before the checkout and again in the push step, and the push waits for a yes.
    const guard = "'dev:graceful-mastiff-960|'*) ;;";
    assert.equal(code.split(guard).length - 1, 2);
    assert.ok(code.indexOf(guard) < code.indexOf('uses: actions/checkout@v4'));
    assert.ok(code.lastIndexOf(guard) < code.indexOf('convex deploy --yes'));
    const steps = code.split('\n      - ').slice(1);
    const push = steps.find((step) => step.includes('convex deploy --yes')) ?? '';
    const report = steps.find((step) => step.includes('review-preview.ts restored')) ?? '';
    for (const step of [push, report]) assert.match(step, /if: steps\.gate\.outputs\.skip != 'true' && steps\.holder\.outputs\.held == 'true'/);
    // Each secret reaches only the step that uses it.
    assert.doesNotMatch(push, /REVIEW_PREVIEW_SECRET/);
    for (const step of steps.filter((entry) => entry.includes('review-preview.ts'))) assert.doesNotMatch(step, /CONVEX_DEV_DEPLOY_KEY|CONVEX_DEPLOY_KEY/);
    assert.doesNotMatch(steps.find((step) => step.includes('npm ci')) ?? 'secrets.', /secrets\./);
    assert.ok(code.indexOf('convex deploy --yes') < code.indexOf('review-preview.ts restored'));
  });
});

describe('backend push to shared dev', () => {
  const TOKEN = 'test-token-value-0123456789';
  const LOG = 'https://github.com/warehauscollective/warehaus/actions/runs/19234567890';
  const BRANCH = 'milestone/x';
  const COMMIT = 'a'.repeat(40);

  it('accepts only a dev deploy key for graceful-mastiff-960', () => {
    assert.deepEqual(assertSharedDevDeployKey(`dev:graceful-mastiff-960|${TOKEN}`), { ok: true, deployment: 'graceful-mastiff-960' });
    assert.deepEqual(assertSharedDevDeployKey(` dev:graceful-mastiff-960|${TOKEN}\n`), { ok: true, deployment: 'graceful-mastiff-960' });
  });

  it('refuses prod keys, unique-turtle-383 and every other deployment, and never gives the key back', () => {
    const refused: Array<[string | null | undefined, string]> = [
      [undefined, DEPLOY_KEY_MISSING],
      [null, DEPLOY_KEY_MISSING],
      ['  ', DEPLOY_KEY_MISSING],
      [`prod:unique-turtle-383|${TOKEN}`, DEPLOY_KEY_PRODUCTION],
      [`prod:graceful-mastiff-960|${TOKEN}`, DEPLOY_KEY_PRODUCTION],
      [`dev:unique-turtle-383|${TOKEN}`, DEPLOY_KEY_PRODUCTION],
      [`dev:other-animal-1|${TOKEN}`, DEPLOY_KEY_NOT_SHARED_DEV],
      [`dev:graceful-mastiff-9600|${TOKEN}`, DEPLOY_KEY_NOT_SHARED_DEV],
      [`dev:graceful-mastiff-960.evil|${TOKEN}`, DEPLOY_KEY_NOT_SHARED_DEV],
      [`DEV:graceful-mastiff-960|${TOKEN}`, DEPLOY_KEY_NOT_SHARED_DEV],
      [`preview:warehaus:portal|${TOKEN}`, DEPLOY_KEY_NOT_SHARED_DEV],
      [`project:warehaus:portal|${TOKEN}`, DEPLOY_KEY_NOT_SHARED_DEV],
      [`graceful-mastiff-960|${TOKEN}`, DEPLOY_KEY_NOT_SHARED_DEV],
      ['dev:graceful-mastiff-960', DEPLOY_KEY_NOT_SHARED_DEV],
      ['dev:graceful-mastiff-960|', DEPLOY_KEY_NOT_SHARED_DEV],
      [`dev:graceful-mastiff-960|${TOKEN}|prod:unique-turtle-383`, DEPLOY_KEY_NOT_SHARED_DEV],
      [`dev:graceful-mastiff-960|${TOKEN} extra`, DEPLOY_KEY_NOT_SHARED_DEV],
      [TOKEN, DEPLOY_KEY_NOT_SHARED_DEV],
    ];
    for (const [key, reason] of refused) {
      const result = assertSharedDevDeployKey(key);
      assert.deepEqual(result, { ok: false, reason }, reason);
    }
    for (const key of [`dev:graceful-mastiff-960|${TOKEN}`, `prod:unique-turtle-383|${TOKEN}`, `dev:other-animal-1|${TOKEN}`]) {
      assert.equal(JSON.stringify(assertSharedDevDeployKey(key)).includes(TOKEN), false);
    }
  });

  it('the deploy key guard does not log or throw', () => {
    const source = readFileSync(new URL('./reviewPreview.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export function assertSharedDevDeployKey');
    const guard = source.slice(start, source.indexOf('\n}\n', start));
    assert.ok(start > 0 && guard.length > 0);
    assert.equal(/console\.|throw |\$\{/.test(guard.replace('`dev:${SHARED_DEV_DEPLOYMENT}`', '')), false);
  });

  it('names the four backend states, and the workflow reports three', () => {
    assert.deepEqual([...PREVIEW_BACKEND_STATES], ['pushing', 'pushed', 'failed', 'replaced']);
    for (const state of PREVIEW_BACKEND_STATES) assert.equal(isPreviewBackendState(state), true);
    assert.equal(isPreviewBackendState('ready'), false);
    assert.equal(isPreviewBackendState(''), false);
    assert.equal(isReportedBackendState('pushing'), true);
    assert.equal(isReportedBackendState('pushed'), true);
    assert.equal(isReportedBackendState('failed'), true);
    assert.equal(isReportedBackendState('replaced'), false);
  });

  it('builds the backend fields for each report from the backend job result', () => {
    const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
    const run = { serverUrl: 'https://github.com', repository: 'warehauscollective/warehaus', runId: '19234567890' };
    const on = { branch: 'milestone/x', sha: SHA, ...run };
    const pushed = { backendBranch: 'milestone/x', backendSha: SHA };

    assert.deepEqual(backendReportFields({ phase: 'building', result: 'pushed', ...on }), { backend: 'pushing', ...pushed });
    // A failed push reads failed while the Vercel build is still building, never Pushing….
    assert.deepEqual(backendReportFields({ phase: 'building', result: 'failed', ...on }), {
      backend: 'failed',
      ...pushed,
      backendLogUrl: LOG,
    });
    assert.deepEqual(backendReportFields({ phase: 'ready', result: 'pushed', ...on }), {
      backend: 'pushed',
      ...pushed,
      backendLogUrl: LOG,
    });
    // A failed push still rides on a ready report, so the preview link is kept.
    assert.deepEqual(backendReportFields({ phase: 'ready', result: 'failed', ...on }), {
      backend: 'failed',
      ...pushed,
      backendLogUrl: LOG,
    });
    assert.deepEqual(backendReportFields({ phase: 'failed', result: 'failed', ...on }), {
      backend: 'failed',
      ...pushed,
      backendLogUrl: LOG,
    });
    assert.deepEqual(backendReportFields({ phase: 'failed', result: 'pushed', ...on }), {
      backend: 'pushed',
      ...pushed,
      backendLogUrl: LOG,
    });

    // Skipped, unset or unknown: no backend fields on any report.
    for (const result of ['skipped', '', undefined, null, 'cancelled', 'replaced', 'pushing']) {
      for (const phase of ['building', 'ready', 'failed'] as const) {
        assert.deepEqual(backendReportFields({ phase, result, ...on }), {});
      }
    }

    // A run that is not this repository's: pushed goes without a link, failed says nothing.
    for (const bad of [
      { ...run, repository: 'someone/else' },
      { ...run, serverUrl: 'https://example.com' },
      { ...run, runId: '' },
      { serverUrl: undefined, repository: undefined, runId: undefined },
    ]) {
      const input = { branch: 'milestone/x', sha: SHA, ...bad };
      assert.deepEqual(backendReportFields({ phase: 'ready', result: 'pushed', ...input }), { backend: 'pushed', ...pushed });
      for (const phase of ['building', 'ready', 'failed'] as const) {
        assert.deepEqual(backendReportFields({ phase, result: 'failed', ...input }), {});
      }
    }

    // Every report it builds is one the store accepts as a link write.
    for (const result of ['pushed', 'failed', 'skipped']) {
      for (const phase of ['building', 'ready', 'failed'] as const) {
        assert.equal(isPreviewLinkWrite({ state: phase, ...backendReportFields({ phase, result, ...on }) }), true);
      }
    }
    assert.deepEqual(backendReportFields({ phase: 'ready', result: 'pushed', ...on, sha: 'not-a-sha' }), {
      backend: 'pushed',
      backendBranch: 'milestone/x',
      backendLogUrl: LOG,
    });
    assert.deepEqual(backendReportFields({ phase: 'ready', result: 'pushed', ...on, branch: ' ' }), {});
  });

  it('keeps a failed push on failed in every phase, and never counts it as holding shared dev', () => {
    const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
    const run = { serverUrl: 'https://github.com', repository: 'warehauscollective/warehaus', runId: '19234567890' };
    const on = { branch: 'milestone/x', sha: SHA, ...run };
    for (const phase of ['building', 'ready', 'failed'] as const) {
      const fields = backendReportFields({ phase, result: 'failed', ...on });
      assert.equal(fields.backend, 'failed', phase);
      assert.equal(holdsSharedDev(fields.backend), false, phase);
    }

    // Failed during building: the store saves failed with the log link, not pushing.
    const building = backendReportFields({ phase: 'building', result: 'failed', ...on });
    const first = previewBackendSetPatch({
      current: { state: null, branch: null, sha: null, logUrl: null },
      next: { state: building.backend!, branch: building.backendBranch!, sha: building.backendSha!, logUrl: building.backendLogUrl! },
    });
    assert.ok(first.ok && first.patch);
    assert.equal(first.patch.previewBackend, 'failed');
    assert.equal(first.patch.previewBackendLogUrl, building.backendLogUrl);

    // Failed after ready: the ready report repeats failed, so nothing changes and it stays failed.
    const ready = backendReportFields({ phase: 'ready', result: 'failed', ...on });
    const current = { state: 'failed' as const, branch: 'milestone/x', sha: SHA, logUrl: building.backendLogUrl! };
    const again = previewBackendSetPatch({
      current,
      next: { state: ready.backend!, branch: ready.backendBranch!, sha: ready.backendSha!, logUrl: ready.backendLogUrl! },
    });
    assert.deepEqual(again, { ok: true, patch: null });
    // A failed push is never replaced by another branch's push: it never held shared dev.
    assert.deepEqual(previewBackendSetPatch({ current, next: { state: 'replaced' } }), { ok: true, patch: null });
    assert.equal(
      sharedDevHolderBranch([{ previewBackend: ready.backend, previewBackendBranch: 'milestone/x', previewBackendAt: 9 }]),
      null,
    );
  });

  it('the preview script reports the backend result and never holds the dev key', () => {
    const script = readFileSync(new URL('../../scripts/review-preview.ts', import.meta.url), 'utf8');
    assert.equal((script.match(/\.\.\.backend\('building'\)/g) ?? []).length, 1);
    assert.equal((script.match(/\.\.\.backend\('ready'\)/g) ?? []).length, 1);
    assert.equal((script.match(/\.\.\.backend\('failed'\)/g) ?? []).length, 2);
    for (const name of ['BACKEND_RESULT', 'GITHUB_SERVER_URL', 'GITHUB_REPOSITORY', 'GITHUB_RUN_ID']) {
      assert.ok(script.includes(`process.env.${name}`), name);
    }
    assert.doesNotMatch(script, /CONVEX_DEV_DEPLOY_KEY|CONVEX_DEPLOY_KEY/);
    assert.equal((script.match(/console\.(log|error)\(/g) ?? []).length, 2);
    assert.equal((script.match(/console\.(log|error)\(redactSecrets\(/g) ?? []).length, 2);

    const workflow = readFileSync(new URL('../../../../.github/workflows/portal-review-preview.yml', import.meta.url), 'utf8');
    const preview = workflow.slice(workflow.indexOf('\n  preview:\n'), workflow.indexOf('\n  cleanup:\n'));
    assert.match(preview, /BACKEND_RESULT: \$\{\{ needs\.backend\.outputs\.result \}\}/);
    assert.doesNotMatch(preview, /CONVEX_DEV_DEPLOY_KEY: |CONVEX_DEPLOY_KEY: /);
  });

  it('takes only an Actions run of this repository as the log link', () => {
    assert.deepEqual(assertBackendLogUrl(LOG), { ok: true, href: LOG, runId: '19234567890' });
    for (const url of [
      undefined,
      null,
      '',
      'http://github.com/warehauscollective/warehaus/actions/runs/1',
      'https://github.com/warehauscollective/warehaus/actions/runs/',
      'https://github.com/warehauscollective/warehaus/actions/runs/abc',
      'https://github.com/warehauscollective/warehaus/actions/runs/0',
      'https://github.com/warehauscollective/warehaus/actions/runs/1/',
      'https://github.com/warehauscollective/warehaus/actions/runs/1/job/2',
      'https://github.com/warehauscollective/warehaus/actions/runs/1?x=1',
      'https://github.com/warehauscollective/warehaus/actions/runs/1#x',
      'https://github.com/warehauscollective/other/actions/runs/1',
      'https://github.com/someone/warehaus/actions/runs/1',
      'https://github.com/warehauscollective/warehaus/pull/1',
      'https://github.com.example.test/warehauscollective/warehaus/actions/runs/1',
      'https://user@github.com/warehauscollective/warehaus/actions/runs/1',
      'https://GITHUB.com/warehauscollective/warehaus/actions/runs/1',
      ' https://github.com/warehauscollective/warehaus/actions/runs/1',
      'https://github.com/warehauscollective/warehaus/actions/runs/1\n',
      'javascript:alert(1)',
    ]) {
      assert.equal(assertBackendLogUrl(url).ok, false, String(url));
    }
  });

  it('stores a push and skips a no-op write', () => {
    const pushing = previewBackendSetPatch({ current: {}, next: { state: 'pushing', branch: ` ${BRANCH} `, sha: COMMIT.toUpperCase() } });
    assert.deepEqual(pushing, {
      ok: true,
      patch: { previewBackend: 'pushing', previewBackendBranch: BRANCH, previewBackendCommit: COMMIT },
      clearCommit: false,
      clearLogUrl: false,
    });
    const current = { state: 'pushing' as const, branch: BRANCH, sha: COMMIT };
    assert.deepEqual(previewBackendSetPatch({ current, next: { state: 'pushing', branch: BRANCH, sha: COMMIT } }), { ok: true, patch: null });
    assert.deepEqual(previewBackendSetPatch({ current, next: { state: 'pushing' } }), { ok: true, patch: null });
    // The branch and commit carry over when the report leaves them out.
    assert.deepEqual(previewBackendSetPatch({ current, next: { state: 'pushed' } }), {
      ok: true,
      patch: { previewBackend: 'pushed', previewBackendBranch: BRANCH, previewBackendCommit: COMMIT },
      clearCommit: false,
      clearLogUrl: false,
    });
  });

  it('a failed push needs the log link, and a later push drops it', () => {
    const current = { state: 'pushing' as const, branch: BRANCH, sha: COMMIT };
    assert.deepEqual(previewBackendSetPatch({ current, next: { state: 'failed' } }), { ok: false, reason: 'Backend log link is missing' });
    assert.equal(previewBackendSetPatch({ current, next: { state: 'failed', logUrl: 'https://example.test/log' } }).ok, false);
    assert.equal(previewBackendSetPatch({ current, next: { state: 'pushed', logUrl: 'https://example.test/log' } }).ok, false);
    const failed = previewBackendSetPatch({ current, next: { state: 'failed', logUrl: LOG } });
    assert.deepEqual(failed, {
      ok: true,
      patch: { previewBackend: 'failed', previewBackendBranch: BRANCH, previewBackendCommit: COMMIT, previewBackendLogUrl: LOG },
      clearCommit: false,
      clearLogUrl: false,
    });
    const stored = { state: 'failed' as const, branch: BRANCH, sha: COMMIT, logUrl: LOG };
    assert.deepEqual(previewBackendSetPatch({ current: stored, next: { state: 'failed', logUrl: LOG } }), { ok: true, patch: null });
    assert.deepEqual(previewBackendSetPatch({ current: stored, next: { state: 'pushing' } }), {
      ok: true,
      patch: { previewBackend: 'pushing', previewBackendBranch: BRANCH, previewBackendCommit: COMMIT },
      clearCommit: false,
      clearLogUrl: true,
    });
  });

  it('a push of another branch does not keep the old commit', () => {
    const result = previewBackendSetPatch({
      current: { state: 'pushed', branch: BRANCH, sha: COMMIT },
      next: { state: 'pushing', branch: 'milestone/y' },
    });
    assert.deepEqual(result, {
      ok: true,
      patch: { previewBackend: 'pushing', previewBackendBranch: 'milestone/y' },
      clearCommit: true,
      clearLogUrl: false,
    });
  });

  it('replaced marks only a backend that was on shared dev', () => {
    const pushed = { state: 'pushed' as const, branch: BRANCH, sha: COMMIT };
    assert.deepEqual(previewBackendSetPatch({ current: pushed, next: { state: 'replaced', branch: 'milestone/y', sha: 'bbbbbbb' } }), {
      ok: true,
      patch: { previewBackend: 'replaced', previewBackendBranch: BRANCH, previewBackendCommit: COMMIT },
      clearCommit: false,
      clearLogUrl: false,
    });
    for (const current of [{}, { state: 'failed' as const, branch: BRANCH, logUrl: LOG }, { state: 'replaced' as const, branch: BRANCH, sha: COMMIT }]) {
      assert.deepEqual(previewBackendSetPatch({ current, next: { state: 'replaced' } }), { ok: true, patch: null });
    }
  });

  it('refuses an unknown state, a push with no branch and a bad sha', () => {
    assert.equal(previewBackendSetPatch({ current: {}, next: {} }).ok, false);
    assert.equal(previewBackendSetPatch({ current: {}, next: { state: 'ready' as never, branch: BRANCH } }).ok, false);
    assert.deepEqual(previewBackendSetPatch({ current: {}, next: { state: 'pushing' } }), { ok: false, reason: 'Backend branch is missing' });
    assert.deepEqual(previewBackendSetPatch({ current: {}, next: { state: 'pushed', branch: BRANCH, sha: 'not a sha' } }), {
      ok: false,
      reason: 'Backend sha is not a commit',
    });
  });
});

describe('preview workflow run reports (ADR-0014)', () => {
  const github = { serverUrl: 'https://github.com', repository: 'warehauscollective/warehaus', runId: '9123' };

  it('every build report carries the attempt and the GitHub run id when they are whole numbers', () => {
    assert.deepEqual(previewRunFields({ attempt: '3', runId: '9123' }), { attempt: 3, githubRunId: 9123 });
    // The ready-for-review label path has no attempt.
    assert.deepEqual(previewRunFields({ attempt: '', runId: '9123' }), { githubRunId: 9123 });
    assert.deepEqual(previewRunFields({ attempt: '1.5', runId: 'x' }), {});
    assert.deepEqual(previewRunFields({ attempt: undefined, runId: undefined }), {});
  });

  it('the started report names the milestone, the attempt, the GitHub run id and the run link', () => {
    assert.deepEqual(previewStartedPayload({ ...github, milestoneId: 'k17abc', attempt: '2' }), {
      op: 'started',
      milestoneId: 'k17abc',
      attempt: 2,
      githubRunId: 9123,
      workflowUrl: 'https://github.com/warehauscollective/warehaus/actions/runs/9123',
    });
    const otherRepo = previewStartedPayload({ ...github, repository: 'someone/else', milestoneId: 'k17abc', attempt: '2' });
    assert.equal(otherRepo && 'workflowUrl' in otherRepo, false);
  });

  it('no started report on a run the Portal did not start, or without a milestone or run id', () => {
    assert.equal(previewStartedPayload({ ...github, milestoneId: 'k17abc', attempt: '' }), null);
    assert.equal(previewStartedPayload({ ...github, milestoneId: ' ', attempt: '2' }), null);
    assert.equal(previewStartedPayload({ ...github, runId: '', milestoneId: 'k17abc', attempt: '2' }), null);
  });

  it('the started report goes to the store the run names', () => {
    assert.match(reviewPreviewStoreUrl('production', { op: 'started' }), /unique-turtle-383\.convex\.site\/review-preview$/);
    assert.match(reviewPreviewStoreUrl('dev', { op: 'started' }), /graceful-mastiff-960\.convex\.site\/review-preview$/);
  });

  it('the preview job has a 20 minute timeout and reports started before the build', () => {
    const workflow = readFileSync(fileURLToPath(new URL('../../../../.github/workflows/portal-review-preview.yml', import.meta.url)), 'utf8');
    const job = workflow.slice(workflow.indexOf('\n  preview:\n'), workflow.indexOf('\n  cleanup:\n'));
    assert.match(job, /^ {4}timeout-minutes: 20$/m);
    assert.ok(job.indexOf('review-preview.ts started') > 0);
    assert.ok(job.indexOf('review-preview.ts started') < job.indexOf('review-preview.ts build'));
    assert.match(job, /PREVIEW_ATTEMPT: \$\{\{ github\.event\.inputs\.attempt \}\}/);
    assert.match(workflow, /^ {6}attempt:\n(?: {8}.*\n)*? {8}required: false$/m);
  });
});
