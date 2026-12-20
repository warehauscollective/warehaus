#!/usr/bin/env node
/**
 * Peter's Mac: fetch a branch, install, and run the portal against shared
 * dev Convex only. Next.js only. This file never starts a Convex dev process
 * and never pushes functions.
 *
 *   npm run preview:pr -- <branch>
 *   npm run preview:pr -- <branch> --follow
 *
 * --follow checks origin about every 60 seconds, fast-forwards the branch,
 * reruns npm install only when package-lock.json changed, and leaves Next to
 * hot reload. The runner's automatic previews (tools/runner/src/preview.mjs)
 * use the same fastForward and lockfileChanged.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertNode22, parseEnv } from './preflight-portal-dev.mjs';

export const SHARED_DEV_SLUG = 'graceful-mastiff-960';
export const PROD_SLUG = 'unique-turtle-383';

const SHARED_DEV_CLOUD = `${SHARED_DEV_SLUG}.convex.cloud`;
const SHARED_DEV_SITE = `${SHARED_DEV_SLUG}.convex.site`;

export const CONVEX_URL_KEYS = [
  'NEXT_PUBLIC_CONVEX_URL',
  'NEXT_PUBLIC_CONVEX_SITE_URL',
  'CONVEX_CLOUD_URL',
  'CONVEX_SITE_URL',
];

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function assertBranchName(branch) {
  if (typeof branch !== 'string' || branch.length === 0 || branch.length > 200) {
    throw new Error('preview: pass one branch. Usage: npm run preview:pr -- <branch>');
  }
  if (
    branch.startsWith('-') ||
    branch.startsWith('/') ||
    branch.endsWith('/') ||
    branch.endsWith('.') ||
    branch.includes('..') ||
    branch.includes('//') ||
    branch.includes('@') ||
    branch.includes('\\') ||
    branch.includes(' ') ||
    !/^[A-Za-z0-9._/-]+$/.test(branch)
  ) {
    throw new Error('preview: branch name is not usable. Pass one branch, like feature/name.');
  }
}

export function isProductionDeployment(deployment) {
  const value = String(deployment ?? '').trim().toLowerCase();
  return value.includes(PROD_SLUG) || value.startsWith('prod:') || value.startsWith('production');
}

export function isProductionConvexHost(hostname) {
  const host = String(hostname ?? '').trim().toLowerCase().replace(/\.$/, '');
  if (!host || host === 'convex.cloud' || host === 'convex.site') return true;
  if (host.includes(PROD_SLUG)) return true;
  if (host === 'vercel.com' || host.endsWith('.vercel.app') || host.endsWith('.vercel.com')) return true;
  if (host.endsWith('.convex.cloud') || host.endsWith('.convex.site')) {
    return host !== SHARED_DEV_CLOUD && host !== SHARED_DEV_SITE;
  }
  return false;
}

function inspectConvexUrl(key, value) {
  if (String(value).includes(PROD_SLUG)) {
    throw new Error(`preview: ${key} points at production ${PROD_SLUG}. Refusing to start.`);
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`preview: ${key} is not a usable URL. Refusing to start.`);
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(`preview: ${key} is not a bare Convex origin. Refusing to start.`);
  }
  if (url.protocol !== 'https:') {
    throw new Error(`preview: ${key} is not a bare Convex origin. Refusing to start.`);
  }
  return url.hostname.toLowerCase().replace(/\.$/, '');
}

function assertConvexUrl(key, value, kind) {
  const host = inspectConvexUrl(key, value);
  if (isProductionConvexHost(host)) {
    throw new Error(`preview: ${key} is a production host. Refusing to start.`);
  }
  const allowed = kind === 'cloud'
    ? host === SHARED_DEV_CLOUD
    : host === SHARED_DEV_CLOUD || host === SHARED_DEV_SITE;
  if (!allowed) {
    throw new Error(`preview: ${key} is not shared dev ${SHARED_DEV_SLUG}. Refusing to start.`);
  }
}

export function previewEnv(fileEnv, processEnv = {}) {
  const merged = { ...fileEnv };
  const keys = ['CONVEX_DEPLOYMENT', ...CONVEX_URL_KEYS];
  for (const key of keys) {
    const override = processEnv[key];
    if (override != null && String(override).trim() !== '') merged[key] = String(override).trim();
  }
  return merged;
}

export function assertPreviewTarget(env) {
  const deployment = String(env.CONVEX_DEPLOYMENT ?? '').trim();
  if (!deployment) {
    throw new Error('preview: CONVEX_DEPLOYMENT is missing. Refusing to start.');
  }
  if (isProductionDeployment(deployment)) {
    throw new Error(
      `preview: CONVEX_DEPLOYMENT is production. Refusing to start. Production is ${PROD_SLUG}.`,
    );
  }
  if (deployment !== `dev:${SHARED_DEV_SLUG}`) {
    throw new Error(
      `preview: CONVEX_DEPLOYMENT is not shared dev ${SHARED_DEV_SLUG}. Refusing to start.`,
    );
  }

  const cloud = String(env.NEXT_PUBLIC_CONVEX_URL ?? '').trim();
  if (!cloud) {
    throw new Error('preview: NEXT_PUBLIC_CONVEX_URL is missing. Refusing to start.');
  }
  assertConvexUrl('NEXT_PUBLIC_CONVEX_URL', cloud, 'cloud');

  for (const key of CONVEX_URL_KEYS) {
    if (key === 'NEXT_PUBLIC_CONVEX_URL') continue;
    const value = String(env[key] ?? '').trim();
    if (!value) continue;
    const kind = key === 'CONVEX_CLOUD_URL' ? 'cloud' : 'site';
    assertConvexUrl(key, value, kind);
  }
}

export function readEnvFile(envPath) {
  if (!existsSync(envPath)) {
    throw new Error('preview: apps/portal/.env.local is missing. Refusing to start.');
  }
  return readFileSync(envPath, 'utf8');
}

export function previewUrl(portValue = '3100') {
  const port = String(portValue ?? '').trim() || '3100';
  if (!/^[0-9]+$/.test(port)) {
    throw new Error('preview: PORTAL_PORT is not a usable port. Refusing to start.');
  }
  const number = Number(port);
  if (!Number.isInteger(number) || number < 1 || number > 65535) {
    throw new Error('preview: PORTAL_PORT is not a usable port. Refusing to start.');
  }
  return `http://localhost:${number}`;
}

export function previewBanner(branch, url) {
  return [
    `Preview branch: ${branch}`,
    `Portal: ${url}`,
    `Convex: shared dev ${SHARED_DEV_SLUG}. Next only. No function push.`,
  ];
}

export function serverLaunch(repoRoot = root) {
  return {
    command: process.execPath,
    args: [resolve(repoRoot, 'scripts/dev-app.mjs'), 'portal'],
  };
}

/** Env for the Next process. Adds the branch name and nothing else. */
export function serverEnv(baseEnv, branch) {
  assertBranchName(branch);
  return {
    ...baseEnv,
    WAREHAUS_PREVIEW_BRANCH: branch,
  };
}

/**
 * Commands after a successful fetch. Never includes a Convex CLI.
 * localExists selects checkout of the existing branch versus creating it.
 */
export function switchAndInstallSteps({ branch, localExists }) {
  assertBranchName(branch);
  const remote = `origin/${branch}`;
  const steps = localExists
    ? [
        ['git', 'checkout', branch],
        ['git', 'merge', '--ff-only', remote],
      ]
    : [['git', 'checkout', '-b', branch, remote]];
  steps.push(['npm', 'install']);
  return steps;
}

/** How often --follow checks origin. */
export const FOLLOW_INTERVAL_MS = 60_000;

/**
 * Reads `--follow` and the one branch from the arguments after the script.
 * Returns `{ branch, follow }`, or throws the usage line.
 */
export function parsePreviewArgs(argv) {
  const usage = 'preview: pass one branch. Usage: npm run preview:pr -- <branch> [--follow]';
  const follow = argv.includes('--follow');
  const rest = argv.filter((arg) => arg !== '--follow');
  if (rest.length !== 1 || !rest[0]) throw new Error(usage);
  assertBranchName(rest[0]);
  return { branch: rest[0], follow };
}

/**
 * True when package-lock.json differs between two commits, so npm install
 * has to run again. A diff that fails counts as changed, so nothing is missed.
 * `git(cwd, args)` answers `{ ok, out }`.
 */
export function lockfileChanged(git, cwd, from, to) {
  if (!from || !to || from === to) return false;
  const diff = git(cwd, ['diff', '--name-only', from, to, '--', 'package-lock.json']);
  return !diff.ok || String(diff.out ?? '').trim() !== '';
}

/**
 * Fetches the branch from origin and fast-forwards the checkout in `cwd` to it.
 * Only `merge --ff-only`: never reset, rebase or force. Works on a branch
 * checkout and on a detached worktree alike. A checkout already at or ahead of
 * origin is left as it is.
 *
 * Returns `{ ok: true, changed, lockfileChanged, before, after }` or
 * `{ ok: false, error }`. `git(cwd, args)` answers `{ ok, out }`.
 */
export function fastForward(git, cwd, branch) {
  assertBranchName(branch);
  const remote = `refs/remotes/origin/${branch}`;
  if (!git(cwd, ['fetch', '--quiet', 'origin', `refs/heads/${branch}:${remote}`]).ok) {
    return { ok: false, error: failureMessage('fetch') };
  }
  const head = git(cwd, ['rev-parse', 'HEAD']);
  const target = git(cwd, ['rev-parse', '--verify', '--quiet', remote]);
  if (!head.ok || !target.ok) return { ok: false, error: failureMessage('missing-branch') };
  const before = String(head.out).trim();
  const after = String(target.out).trim();
  const same = { ok: true, changed: false, lockfileChanged: false, before, after: before };
  if (before === after) return same;
  // Origin is behind this checkout: nothing to take.
  if (git(cwd, ['merge-base', '--is-ancestor', after, before]).ok) return same;
  if (!git(cwd, ['merge-base', '--is-ancestor', before, after]).ok) return { ok: false, error: failureMessage('merge') };
  if (!git(cwd, ['merge', '--ff-only', '--quiet', after]).ok) return { ok: false, error: failureMessage('merge') };
  return { ok: true, changed: true, lockfileChanged: lockfileChanged(git, cwd, before, after), before, after };
}

/**
 * --follow: every `intervalMs`, fast-forward the branch and rerun npm install
 * when package-lock.json changed. Next hot reloads the rest. A failed check is
 * said and tried again next time. Ends when `stopped()` is true.
 *
 * @param {{ git: Function, cwd: string, branch: string, install: () => Promise<boolean> | boolean,
 *   sleep: (ms: number) => Promise<void>, stopped?: () => boolean, say?: (line: string) => void, intervalMs?: number }} options
 */
export async function followLoop({ git, cwd, branch, install, sleep, stopped = () => false, say = () => {}, intervalMs = FOLLOW_INTERVAL_MS }) {
  assertBranchName(branch);
  while (!stopped()) {
    await sleep(intervalMs);
    if (stopped()) return;
    const result = fastForward(git, cwd, branch);
    if (!result.ok) {
      say(`${result.error} Trying again in ${Math.round(intervalMs / 1000)} seconds.`);
      continue;
    }
    if (!result.changed) continue;
    say(`Fast-forwarded ${branch} to ${result.after.slice(0, 7)}.`);
    if (result.lockfileChanged) {
      say('package-lock.json changed. Installing dependencies.');
      const installed = await install();
      say(installed ? 'Dependencies installed.' : 'preview: npm install failed. The server keeps running.');
    }
  }
}

export function failureMessage(kind) {
  switch (kind) {
    case 'fetch':
      return 'preview: git fetch failed. Refusing to start.';
    case 'missing-branch':
      return 'preview: that branch is not on origin. Refusing to start.';
    case 'checkout':
      return 'preview: git checkout failed. Refusing to start.';
    case 'merge':
      return 'preview: the local branch is not a fast-forward of origin. Refusing to reset.';
    case 'install':
      return 'preview: npm install failed. Refusing to start.';
    case 'status':
      return 'preview: git status failed. Refusing to start.';
    default:
      return 'preview: setup failed. Refusing to start.';
  }
}

function stepKind(step) {
  if (step[0] === 'npm') return 'install';
  if (step[1] === 'checkout') return 'checkout';
  if (step[1] === 'merge') return 'merge';
  return 'setup';
}

function commandEnv() {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'Never',
  };
}

function capture(command, args) {
  return spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    env: commandEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function assertCommand(result, kind) {
  if (!result || result.error || result.status !== 0) {
    throw new Error(failureMessage(kind));
  }
}

function runQuiet(command, args, kind) {
  assertCommand(
    spawnSync(command, args, {
      cwd: root,
      env: commandEnv(),
      stdio: 'ignore',
    }),
    kind,
  );
}

function gitAt(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: commandEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  return { ok: Boolean(result && !result.error && result.status === 0), out: String(result?.stdout ?? '').trim() };
}

function main() {
  const { branch, follow } = parsePreviewArgs(process.argv.slice(2));

  const status = capture('git', ['status', '--porcelain']);
  assertCommand(status, 'status');
  if (status.stdout.trim()) {
    throw new Error('preview: working tree has uncommitted changes. Refusing to switch branches.');
  }

  console.log(`Fetching ${branch}.`);
  runQuiet('git', ['fetch', 'origin', `refs/heads/${branch}:refs/remotes/origin/${branch}`], 'fetch');
  const remoteRef = capture('git', ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]);
  if (!remoteRef || remoteRef.error || remoteRef.status !== 0) {
    throw new Error(failureMessage('missing-branch'));
  }
  const localRef = capture('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
  const localExists = Boolean(localRef && !localRef.error && localRef.status === 0);

  console.log(`Checking out ${branch}.`);
  for (const step of switchAndInstallSteps({ branch, localExists })) {
    if (step[0] === 'npm') console.log('Installing dependencies.');
    runQuiet(step[0], step.slice(1), stepKind(step));
    if (step[0] === 'npm') console.log('Dependencies installed.');
  }

  assertNode22();
  const fileEnv = parseEnv(readEnvFile(resolve(root, 'apps/portal/.env.local')));
  assertPreviewTarget(previewEnv(fileEnv, process.env));

  const url = previewUrl(process.env.PORTAL_PORT);
  for (const line of previewBanner(branch, url)) console.log(line);

  const launch = serverLaunch(root);
  const child = spawn(launch.command, launch.args, {
    cwd: root,
    stdio: 'inherit',
    env: serverEnv(process.env, branch),
  });
  let stopping = false;
  const stop = (code) => {
    if (stopping) return;
    stopping = true;
    if (child.exitCode === null && !child.killed) child.kill('SIGTERM');
    setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
      process.exit(code);
    }, 1500).unref();
  };
  child.on('error', () => stop(1));
  child.on('exit', (code, signal) => {
    if (stopping) return;
    stop(code ?? (signal ? 1 : 0));
  });
  process.on('SIGINT', () => stop(130));
  process.on('SIGTERM', () => stop(143));

  if (follow) {
    console.log(`Following origin/${branch}. Checking about every ${FOLLOW_INTERVAL_MS / 1000} seconds.`);
    followLoop({
      git: gitAt,
      cwd: root,
      branch,
      install: () => new Promise((done) => {
        const npm = spawn('npm', ['install'], { cwd: root, env: commandEnv(), stdio: 'ignore' });
        npm.on('error', () => done(false));
        npm.on('close', (code) => done(code === 0));
      }),
      sleep: (ms) => new Promise((done) => setTimeout(done, ms).unref()),
      stopped: () => stopping,
      say: (line) => console.log(line),
    }).catch(() => console.error('preview: follow stopped. The server keeps running.'));
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : failureMessage('setup'));
    process.exit(1);
  }
}
