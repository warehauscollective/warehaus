/**
 * Version skew guard for Deploy to main (the failure of 2026-12-12).
 *
 * GitHub reads portal-deploy.yml from `main`, but the Portal that starts it is
 * the one in production, built from an earlier `main`. An input check that
 * refuses what that Portal sends blocks the very deploy that would replace it.
 *
 * So this takes the inputs the previous `main` sends for a run (its own
 * `runForDispatch` and `dispatch`, or since the Workflow run module its
 * `deployDispatchInputs` plus `attempt`), and runs this checkout's plan step
 * on them. Nothing
 * here calls GitHub: `fetch` is replaced and the plan step is a shell script.
 *
 * If this fails, move the new check out of the plan job and into the job that
 * needs the input (see "Version skew" in portal-deploy.yml).
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { memoryCtx } from './memoryCtx.testkit';
import { seedContact, seedMilestoneWorld } from './seedRows.testkit';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const REPO = 'warehauscollective/warehaus';
const SHA = 'b'.repeat(40);
const WORKFLOW = readFileSync(join(ROOT, '.github/workflows/portal-deploy.yml'), 'utf8');

type Inputs = Record<string, string>;
type InputSpec = { required: boolean; fallback: string };

// --- The workflow file -------------------------------------------------------

/** The lines nested under the one line that reads `header`, without their shared indent. */
function block(source: string, header: string): string {
  const lines = source.split('\n');
  const at = lines.flatMap((line, index) => (line.trim() === header ? [index] : []));
  assert.equal(at.length, 1, `portal-deploy.yml: expected one "${header}" here, found ${at.length}. Update this test with the workflow.`);
  const indentOf = (line: string) => line.length - line.trimStart().length;
  const outer = indentOf(lines[at[0]!]!);
  const rest = lines.slice(at[0]! + 1);
  const end = rest.findIndex((line) => line.trim() !== '' && indentOf(line) <= outer);
  const body = end === -1 ? rest : rest.slice(0, end);
  const inner = Math.min(...body.filter((line) => line.trim()).map(indentOf));
  return body.map((line) => line.slice(inner)).join('\n');
}

/** `KEY: value` pairs at the top level of a block. */
function pairs(source: string): [string, string][] {
  return [...source.matchAll(/^([A-Za-z_]\w*):[ \t]*(.*)$/gm)].map((match) => [match[1]!, match[2]!]);
}

const inputsBlock = block(WORKFLOW, 'inputs:');
const declared = new Map<string, InputSpec>(
  pairs(inputsBlock).map(([name]) => {
    const spec = new Map(pairs(block(inputsBlock, `${name}:`)));
    return [name, { required: spec.get('required') === 'true', fallback: (spec.get('default') ?? '').replace(/^(["'])(.*)\1$/, '$2') }];
  }),
);
const planJob = block(WORKFLOW, 'plan:');
const planStep = block(planJob, '- name: Check the inputs against the allow-list');
const planScript = block(planStep, 'run: |');
/** The workflow's own `env` (before `jobs:`), then the plan job's. */
const planEnv = [
  ...pairs(block(WORKFLOW.slice(0, WORKFLOW.indexOf('\njobs:')), 'env:')),
  ...pairs(block(planJob, 'env:')),
];

/** Why GitHub or the plan step refuses these inputs, or null when they are accepted. */
function refusal(inputs: Inputs, script = planScript): string | null {
  // GitHub answers 422 to both of these, before any job starts.
  for (const name of Object.keys(inputs)) if (!declared.has(name)) return `the workflow declares no input "${name}"`;
  for (const [name, spec] of declared) {
    if (spec.required && !spec.fallback && !inputs[name]) return `the workflow requires the input "${name}"`;
  }
  const dir = mkdtempSync(join(tmpdir(), 'portal-deploy-plan-'));
  try {
    const output = join(dir, 'output');
    writeFileSync(output, '');
    const env: NodeJS.ProcessEnv = { NODE_ENV: 'test', PATH: process.env.PATH, GITHUB_OUTPUT: output };
    for (const [key, value] of planEnv) {
      env[key] = value
        .replace(/\$\{\{\s*inputs\.(\w+)\s*\}\}/g, (_, name: string) => inputs[name] ?? declared.get(name)?.fallback ?? '')
        .replace(/\$\{\{\s*secrets\.\w+\s*\}\}/g, 'test-secret')
        .replace(/\$\{\{.*?\}\}/g, 'test');
    }
    const run = spawnSync('bash', ['-c', script], { env, encoding: 'utf8', timeout: 10_000 });
    if (run.status === 0) return null;
    return `${run.stdout}${run.stderr}`.trim() || `the plan step exited ${run.status ?? run.signal}`;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// --- The previous main -------------------------------------------------------

const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const gitOk = (...args: string[]) => spawnSync('git', args, { cwd: ROOT, stdio: 'ignore' }).status === 0;

/**
 * On a branch, `origin/main`. On `main` itself, and in CI's shallow checkout
 * (a pull request's merge commit, or the pushed commit), the first parent.
 */
function previousMain(): string {
  if (gitOk('rev-parse', '--verify', '--quiet', 'origin/main^{commit}') && !gitOk('merge-base', '--is-ancestor', 'HEAD', 'origin/main')) {
    return git('rev-parse', 'origin/main');
  }
  assert.ok(gitOk('rev-parse', '--verify', '--quiet', 'HEAD^1^{commit}'), 'The previous main is not in this checkout. Check out with fetch-depth: 2 or more.');
  return git('rev-parse', 'HEAD^1');
}

/** The Portal's Convex code and its workspace packages at `rev`, importable, using the installed dependencies. */
function checkOutPortal(rev: string, dir: string) {
  const tar = execFileSync('git', ['archive', rev, 'package.json', 'apps/portal/package.json', 'apps/portal/convex', 'packages'], {
    cwd: ROOT,
    maxBuffer: 512 * 1024 * 1024,
  });
  execFileSync('tar', ['-xf', '-', '-C', dir], { input: tar });
  const link = (from: string, to: string) => {
    mkdirSync(to, { recursive: true });
    for (const name of readdirSync(from)) if (name !== '@warehaus' && !name.startsWith('.')) symlinkSync(join(from, name), join(to, name));
  };
  link(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
  // npm may or may not leave packages it could not hoist here.
  try {
    link(join(ROOT, 'apps/portal/node_modules'), join(dir, 'apps/portal/node_modules'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  // The old code gets the old workspace packages, not this checkout's.
  mkdirSync(join(dir, 'node_modules/@warehaus'));
  for (const name of readdirSync(join(dir, 'packages'))) symlinkSync(join(dir, 'packages', name), join(dir, 'node_modules/@warehaus', name));
}

/**
 * How a Portal turns a run into workflow inputs. Before the Workflow run module
 * (ADR-0014) its own `runForDispatch` and `dispatch` posted them; since then
 * `deployDispatchInputs` builds them and the module adds `attempt`.
 */
type DeployedPortal =
  | { kind: 'action'; runForDispatch: unknown; dispatch: unknown; tokenEnv: string }
  | { kind: 'module'; inputsOf: (run: Record<string, unknown>) => Inputs };

async function loadPortal(dir: string): Promise<DeployedPortal> {
  const load = (path: string) => import(pathToFileURL(join(dir, 'apps/portal/convex', path)).href) as Promise<Record<string, unknown>>;
  const lib = await load('_lib/deploy.ts');
  if (typeof lib.deployDispatchInputs === 'function') {
    return { kind: 'module', inputsOf: lib.deployDispatchInputs as (run: Record<string, unknown>) => Inputs };
  }
  const deploys = await load('deploys.ts');
  return { kind: 'action', runForDispatch: deploys.runForDispatch, dispatch: deploys.dispatch, tokenEnv: String(lib.DEPLOY_GITHUB_TOKEN_ENV) };
}

/** What that Portal posts to GitHub for a run. */
async function dispatchedInputs(portal: DeployedPortal, run: Record<string, unknown>): Promise<Inputs> {
  const t = memoryCtx();
  const { orgId, projectId } = seedMilestoneWorld(t, { name: 'Add filters', status: 'Shipped' }, { agentRepo: REPO });
  const runId = t.seed('deployRuns', {
    orgId,
    projectId,
    sha: SHA,
    status: 'starting',
    attempt: 1,
    milestoneIds: [],
    looseCount: 0,
    startedBy: seedContact(t, orgId),
    startedAt: 1,
    ...run,
  });
  if (portal.kind === 'module') {
    const row = t.row(runId) as Record<string, unknown>;
    return { ...portal.inputsOf(row), attempt: String(row.attempt) };
  }
  const planned = await t.call(portal.runForDispatch, { runId });
  const bodies: { ref: string; inputs: Inputs }[] = [];
  const realFetch = globalThis.fetch;
  const realToken = process.env[portal.tokenEnv];
  process.env[portal.tokenEnv] = 'test-token';
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  try {
    await t.call(portal.dispatch, { runId }, { respond: (call) => (call.name === 'deploys:runForDispatch' ? planned : undefined) });
  } finally {
    globalThis.fetch = realFetch;
    if (realToken === undefined) delete process.env[portal.tokenEnv];
    else process.env[portal.tokenEnv] = realToken;
  }
  assert.equal(bodies.length, 1, 'the previous Portal started no workflow');
  return bodies[0]!.inputs;
}

const WEB_DONE = ['convex', 'vercel'];
const RUNS: [string, Record<string, unknown>][] = [
  ['web', { targets: ['web'] }],
  ['web and the Mac app', { targets: ['web', 'mac'], macVersion: '1.5' }],
  ['the Mac app alone', { targets: ['mac'], macVersion: '1.5' }],
  ['a retry after Convex deployed', { targets: ['web'], stepsDone: ['convex'], convexDone: true, attempt: 2 }],
  ['Retry Mac release', { targets: ['web', 'mac'], stepsDone: WEB_DONE, convexDone: true, macVersion: '1.5', attempt: 2 }],
  ['a run with no Mac app version', { targets: ['web', 'mac'] }],
];

const HINT = 'Check a new input in the job that needs it, not in the plan job.';

describe('portal-deploy accepts a Portal one deploy behind', () => {
  let dir = '';
  let rev = '';
  let portal: DeployedPortal;

  before(async () => {
    rev = previousMain();
    dir = mkdtempSync(join(tmpdir(), 'portal-previous-main-'));
    checkOutPortal(rev, dir);
    portal = await loadPortal(dir);
  });
  after(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  for (const [name, run] of RUNS) {
    it(`accepts what the previous main sends for ${name}`, async () => {
      const inputs = await dispatchedInputs(portal, run);
      assert.equal(inputs.sha, SHA);
      const refused = refusal(inputs);
      assert.equal(refused, null, `The Portal at ${rev.slice(0, 7)} sends ${JSON.stringify(inputs)} and is refused: ${refused}. ${HINT}`);
    });
  }
});

describe('the plan job checks only what every Portal sends', () => {
  // Production can be more than one merge behind, so the previous main alone
  // does not prove an input is safe to demand. Only these may ever be required.
  const oldest: Inputs = { sha: SHA, run_id: 'run1' };

  it('requires no input but sha and run_id', () => {
    assert.deepEqual([...declared].filter(([, spec]) => spec.required).map(([name]) => name).sort(), ['run_id', 'sha']);
  });

  it('accepts every target with no other input', () => {
    for (const targets of [undefined, 'web', 'mac', 'web,mac']) {
      const refused = refusal({ ...oldest, ...(targets ? { targets } : {}) });
      assert.equal(refused, null, `targets ${targets ?? 'not sent'} is refused: ${refused}. ${HINT}`);
    }
  });

  it('has the started report, one check step and the failure report, so this test runs every check', () => {
    assert.deepEqual([...planJob.matchAll(/^\s*- (.*)$/gm)].map((match) => match[1]), [
      'uses: actions/checkout@v4',
      'name: Report started with the GitHub run id',
      'name: Check the inputs against the allow-list',
      'name: Report the failure',
    ]);
  });

  it('sends the started report for what every Portal sends, with or without an attempt (ADR-0014)', async () => {
    const { reportBody } = (await import(pathToFileURL(join(ROOT, 'scripts/deploy-report.mjs')).href)) as {
      reportBody: (event: string, env: Record<string, string>) => Record<string, unknown>;
    };
    const env = (inputs: Inputs) => ({ DEPLOY_RUN_ID: inputs.run_id ?? '', DEPLOY_SHA: inputs.sha ?? '', DEPLOY_ATTEMPT: inputs.attempt ?? '', GITHUB_RUN_ID: '42' });
    assert.equal('attempt' in reportBody('started', env(oldest)), false);
    assert.deepEqual(reportBody('started', env({ ...oldest, attempt: '2' })), {
      runId: 'run1',
      sha: SHA,
      event: 'started',
      attempt: 2,
      githubRunId: 42,
    });
    assert.equal(declared.get('attempt')?.required, false);
  });

  it('still refuses bad inputs, and an undeclared one', () => {
    assert.match(refusal({ ...oldest, sha: 'main' }) ?? '', /sha must be/);
    assert.match(refusal({ ...oldest, targets: 'web,ios' }) ?? '', /Unknown target: ios/);
    assert.match(refusal({ ...oldest, skip: 'everything' }) ?? '', /Unknown step to skip/);
    assert.match(refusal({ ...oldest, region: 'iad1' }) ?? '', /declares no input "region"/);
    assert.match(refusal({ sha: SHA }) ?? '', /requires the input "run_id"/);
  });

  it('catches the check that failed on 2026-12-12', () => {
    const script = `${planScript}\nif [ "$mac" = true ] && [ -z "$DEPLOY_MAC_VERSION" ]; then echo "mac_version must look like 1.4"; exit 1; fi\n`;
    assert.match(refusal({ ...oldest, targets: 'web,mac' }, script) ?? '', /mac_version must look like/);
    assert.equal(refusal({ ...oldest, targets: 'web,mac', mac_version: '1.5' }, script), null);
  });
});
