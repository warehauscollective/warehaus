/**
 * Builds or deletes one warehaus-portal review preview.
 * Never prints tokens. The build always runs against shared dev
 * graceful-mastiff-960 and never against production Convex. Production is
 * only told the finished link, through its signed /review-preview route, so
 * a real milestone's tile can show it (ADR-0009 decision 2).
 * The backend job pushes the branch's Convex code; this script only reports
 * that job's result and its log link. It never receives the dev deploy key.
 * When a pull request closes, `holder` asks whether shared dev runs its
 * branch and `restored` reports that main's backend is back (ADR-0009
 * decision 6). The push itself is a workflow step, not this script.
 * `started` is the preview job's first report on a run the Portal started:
 * the attempt and the GitHub run id (ADR-0014). Every build report carries
 * them too, from PREVIEW_ATTEMPT and GITHUB_RUN_ID.
 */
import { appendFileSync } from 'node:fs';
import {
  BACKEND_RESTORED_OP,
  SHARED_DEV_CLOUD_HOST,
  VERCEL_PROJECT_ID,
  VERCEL_TEAM_ID,
  askSharedDevHolder,
  assertReviewConvexUrl,
  backendReportFields,
  deleteVercelDeployment,
  isBackendBranchName,
  postReviewPreview,
  previewProtectionCoversPreviews,
  previewRunFields,
  previewStartedPayload,
  redactSecrets,
  reviewDeploymentBody,
  reviewPreviewCliShouldRun,
  reviewPreviewStore,
  type ReviewPreviewStore,
  type ReviewPreviewStored,
} from '../convex/_lib/reviewPreview';

const secrets = [process.env.VERCEL_TOKEN, process.env.REVIEW_PREVIEW_SECRET, process.env.GITHUB_TOKEN].filter(
  (value): value is string => Boolean(value),
);

function say(message: string): void {
  console.log(redactSecrets(message, secrets));
}

function fail(message: string): never {
  console.error(redactSecrets(message, secrets));
  process.exit(1);
}

function milestoneIdFrom(body: string | undefined, explicit: string | undefined): string | null {
  const given = explicit?.trim();
  if (given) return given;
  const match = /Milestone-Id:\s*([A-Za-z0-9]+)/.exec(body ?? '');
  return match?.[1] ?? null;
}

async function githubPull(number: string): Promise<{
  state: string;
  body: string;
  sha: string;
  ref: string;
}> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) fail('GITHUB_TOKEN is missing');
  const response = await fetch(`https://api.github.com/repos/warehauscollective/warehaus/pulls/${number}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!response.ok) fail(`GitHub pull request lookup returned ${response.status}`);
  const pull = (await response.json()) as {
    state?: string;
    body?: string;
    head?: { sha?: string; ref?: string };
  };
  const sha = process.env.HEAD_SHA?.trim() || pull.head?.sha || '';
  const ref = process.env.HEAD_REF?.trim() || pull.head?.ref || '';
  if (!sha || !ref) fail('Pull request head is missing');
  return { state: process.env.PR_STATE?.trim() || pull.state || '', body: process.env.PR_BODY ?? pull.body ?? '', sha, ref };
}

async function vercel(path: string, init?: RequestInit): Promise<Response> {
  const token = process.env.VERCEL_TOKEN;
  if (!token) fail('VERCEL_TOKEN is not set');
  return fetch(`https://api.vercel.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
}

async function postConvex(store: ReviewPreviewStore, payload: Record<string, unknown>): Promise<ReviewPreviewStored> {
  return postReviewPreview({ store, secret: process.env.REVIEW_PREVIEW_SECRET, payload });
}

async function assertProtected(): Promise<void> {
  const response = await vercel(`/v9/projects/${VERCEL_PROJECT_ID}?teamId=${encodeURIComponent(VERCEL_TEAM_ID)}`);
  if (!response.ok) fail(`Vercel project lookup returned ${response.status}`);
  const project = (await response.json()) as { ssoProtection?: { deploymentType?: string } | null };
  if (!previewProtectionCoversPreviews(project)) {
    fail('Vercel Authentication does not cover preview deployments');
  }
}

async function pollReady(id: string): Promise<string> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const response = await vercel(`/v13/deployments/${encodeURIComponent(id)}?teamId=${encodeURIComponent(VERCEL_TEAM_ID)}`);
    if (!response.ok) fail(`Vercel deployment lookup returned ${response.status}`);
    const deployment = (await response.json()) as { readyState?: string; url?: string };
    if (deployment.readyState === 'READY' && deployment.url) return `https://${deployment.url}`;
    if (deployment.readyState === 'ERROR' || deployment.readyState === 'CANCELED') {
      throw new Error(`Preview deployment ${deployment.readyState}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 15_000));
  }
  throw new Error('Preview deployment did not become ready');
}

async function build(): Promise<void> {
  const convex = assertReviewConvexUrl(`https://${SHARED_DEV_CLOUD_HOST}`);
  if (!convex.ok) fail(convex.reason);
  const target = reviewPreviewStore(process.env.PREVIEW_STORE);
  if (!target.ok) fail(target.reason);
  const store = target.store;
  const prNumber = Number(process.env.PR_NUMBER);
  if (!Number.isInteger(prNumber) || prNumber < 1) fail('Pull request number is missing');
  const pull = await githubPull(String(prNumber));
  if (pull.state === 'closed') fail('Refusing to build a preview for a closed pull request');
  const milestoneId = milestoneIdFrom(pull.body, process.env.MILESTONE_ID);
  if (!milestoneId) {
    fail('Milestone id is missing. Add a Milestone-Id line to the pull request body, or re-run the workflow with milestone_id.');
  }
  await assertProtected();
  const deployment = reviewDeploymentBody({
    projectId: VERCEL_PROJECT_ID,
    org: 'warehauscollective',
    repo: 'warehaus',
    ref: pull.ref,
    sha: pull.sha,
    prNumber,
    milestoneId,
    convexUrl: convex.cloud,
    convexSite: convex.site,
  });
  if (!deployment.ok) fail(deployment.reason);
  // What the backend job did, read from env the workflow sets. A skipped push adds no fields.
  const backend = (phase: 'building' | 'ready' | 'failed') =>
    backendReportFields({
      phase,
      result: process.env.BACKEND_RESULT,
      branch: pull.ref,
      sha: pull.sha,
      serverUrl: process.env.GITHUB_SERVER_URL,
      repository: process.env.GITHUB_REPOSITORY,
      runId: process.env.GITHUB_RUN_ID,
    });
  // The attempt and the GitHub run id ride on every build report (ADR-0014).
  const run = previewRunFields({ attempt: process.env.PREVIEW_ATTEMPT, runId: process.env.GITHUB_RUN_ID });
  const started = await postConvex(store, {
    ...run,
    milestoneId,
    state: 'building',
    sha: pull.sha,
    prNumber,
    branch: pull.ref,
    ...backend('building'),
  });
  if (started.ok === false) fail(started.reason ?? 'Could not store the preview');
  const created = await vercel(`/v13/deployments?teamId=${encodeURIComponent(VERCEL_TEAM_ID)}&forceNew=1`, {
    method: 'POST',
    body: JSON.stringify(deployment.body),
  });
  if (!created.ok) {
    await postConvex(store, { ...run, milestoneId, state: 'failed', sha: pull.sha, prNumber, branch: pull.ref, ...backend('failed') });
    fail(`Vercel create deployment returned ${created.status}`);
  }
  const createdBody = (await created.json()) as { id?: string };
  if (!createdBody.id) fail('Vercel did not return a deployment id');
  let url = '';
  try {
    url = await pollReady(createdBody.id);
  } catch (error) {
    await deleteVercelDeployment({ token: process.env.VERCEL_TOKEN, teamId: VERCEL_TEAM_ID, deploymentId: createdBody.id });
    await postConvex(store, { ...run, milestoneId, state: 'failed', sha: pull.sha, prNumber, branch: pull.ref, ...backend('failed') });
    fail(error instanceof Error ? error.message : 'Preview deployment failed');
  }
  const stored = await postConvex(store, {
    ...run,
    milestoneId,
    state: 'ready',
    url,
    sha: pull.sha,
    deploymentId: createdBody.id,
    prNumber,
    branch: pull.ref,
    builtAt: Date.now(),
    ...backend('ready'),
  });
  if (stored.ok === false) {
    await deleteVercelDeployment({ token: process.env.VERCEL_TOKEN, teamId: VERCEL_TEAM_ID, deploymentId: createdBody.id });
    fail(stored.reason ?? 'Could not store the preview');
  }
  if (stored.previousDeploymentId) {
    await deleteVercelDeployment({
      token: process.env.VERCEL_TOKEN,
      teamId: VERCEL_TEAM_ID,
      deploymentId: stored.previousDeploymentId,
    });
  }
  say(`Review preview ready for PR #${prNumber}`);
}

async function close(): Promise<void> {
  const prNumber = Number(process.env.PR_NUMBER);
  if (!Number.isInteger(prNumber) || prNumber < 1) fail('Pull request number is missing');
  const listed = await vercel(
    `/v6/deployments?projectId=${encodeURIComponent(VERCEL_PROJECT_ID)}&teamId=${encodeURIComponent(VERCEL_TEAM_ID)}&meta-prNumber=${prNumber}`,
  );
  if (!listed.ok) fail(`Vercel deployment list returned ${listed.status}`);
  const body = (await listed.json()) as { deployments?: Array<{ uid?: string }> };
  const ids = (body.deployments ?? []).map((row) => row.uid).filter((id): id is string => Boolean(id));
  let outcome: 'deleted' | 'already-gone' | 'failed' = ids.length === 0 ? 'already-gone' : 'deleted';
  for (const id of ids) {
    const result = await deleteVercelDeployment({ token: process.env.VERCEL_TOKEN, teamId: VERCEL_TEAM_ID, deploymentId: id });
    if (result.status === 'failed' || result.status === 'unconfigured') outcome = 'failed';
  }
  // Production refuses the close, so this is recorded on shared dev only.
  await postConvex('dev', { op: 'close', prNumber, outcome });
  say(`Review preview close recorded for PR #${prNumber}`);
}

/** The closed pull request's branch, from the event. Never an input a person types. */
function closedBranch(): string {
  const branch = process.env.HEAD_REF ?? '';
  if (!isBackendBranchName(branch)) fail('Pull request branch is missing');
  return branch;
}

/** Writes `held=true` or `held=false` for the workflow. Only a yes from a store pushes main. */
async function holder(): Promise<void> {
  const branch = closedBranch();
  const asked = await askSharedDevHolder({ branch, secret: process.env.REVIEW_PREVIEW_SECRET });
  for (const store of asked.unanswered) say(`Could not ask ${store} which branch shared dev runs. Counted as no.`);
  const output = process.env.GITHUB_OUTPUT;
  if (output) appendFileSync(output, `held=${asked.held ? 'true' : 'false'}\n`);
  say(asked.held ? 'Shared dev runs this branch. Main goes back on it.' : 'Shared dev does not run this branch. Nothing to push.');
}

/** Main's backend is on shared dev again: every store drops this branch as the holder. */
async function restored(): Promise<void> {
  const branch = closedBranch();
  const failed: string[] = [];
  for (const store of ['production', 'dev'] as const) {
    try {
      const stored = await postConvex(store, { op: BACKEND_RESTORED_OP, branch });
      if (stored.ok !== true) failed.push(store);
    } catch {
      failed.push(store);
    }
  }
  if (failed.length > 0) fail(`Main is on shared dev, but the report did not reach: ${failed.join(', ')}`);
  say('Shared dev is back on main. Holder cleared.');
}

/** The started report: first thing the preview job sends on a run the Portal started. */
async function reportStarted(): Promise<void> {
  const target = reviewPreviewStore(process.env.PREVIEW_STORE);
  if (!target.ok) fail(target.reason);
  const payload = previewStartedPayload({
    milestoneId: process.env.MILESTONE_ID,
    attempt: process.env.PREVIEW_ATTEMPT,
    serverUrl: process.env.GITHUB_SERVER_URL,
    repository: process.env.GITHUB_REPOSITORY,
    runId: process.env.GITHUB_RUN_ID,
  });
  if (!payload) {
    say('The Portal did not start this run with an attempt. No started report.');
    return;
  }
  const stored = await postConvex(target.store, payload);
  if (stored.ok === false) fail(stored.reason ?? 'The Portal refused the started report');
  say(`Reported started: attempt ${payload.attempt}, GitHub run ${payload.githubRunId}`);
}

const command = process.argv[2];
if (command === 'started') {
  if (!process.env.REVIEW_PREVIEW_SECRET?.trim()) {
    say('REVIEW_PREVIEW_SECRET is unset. Nothing to do.');
    process.exit(0);
  }
  reportStarted().catch((error: unknown) => fail(error instanceof Error ? error.message : 'Started report failed'));
} else if (command === 'holder' || command === 'restored') {
  if (!process.env.REVIEW_PREVIEW_SECRET?.trim()) {
    say('REVIEW_PREVIEW_SECRET is unset. Nothing to do.');
    process.exit(0);
  }
  (command === 'holder' ? holder() : restored()).catch((error: unknown) =>
    fail(error instanceof Error ? error.message : 'Shared dev holder check failed'),
  );
} else {
  if (command !== 'build' && command !== 'close') fail('Use build, close, started, holder or restored');
  if (!reviewPreviewCliShouldRun({ vercelToken: process.env.VERCEL_TOKEN, previewSecret: process.env.REVIEW_PREVIEW_SECRET })) {
    say('Review preview secrets are unset. Nothing to do.');
    process.exit(0);
  }
  if (command === 'build') {
    build().catch((error: unknown) => fail(error instanceof Error ? error.message : 'Review preview failed'));
  } else {
    close().catch((error: unknown) => fail(error instanceof Error ? error.message : 'Review preview close failed'));
  }
}
