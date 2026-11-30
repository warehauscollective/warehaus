/**
 * A dry run of .github/workflows/portal-merge.yml (ADR-0009 decisions 9 and
 * 10, amendment A2, A3 and A5). No agent may start the real workflow, so this
 * runs its own step scripts, read from the workflow file, the way GitHub runs
 * them (`bash -eo pipefail`), against:
 *
 * - a throwaway git repository, for the step that merges main into the branch;
 * - a stand-in `gh` that answers from a table and records every call, so a
 *   test can prove what was written to GitHub and what never was;
 * - a local HTTP server in place of the Portal's /merge-run route, which the
 *   real scripts/merge-report.mjs posts to.
 *
 * Nothing here reaches GitHub or Convex. `uses:` steps (checkout, setup-node)
 * are skipped, and the check job's install, type check, lint and tests are not
 * run again: they are Portal CI's, and this file is one of them.
 */

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const workflow = yaml.load(readFileSync(join(ROOT, '.github/workflows/portal-merge.yml'), 'utf8'));

const REPO = 'warehauscollective/warehaus';
const API = `repos/${REPO}`;
const BRANCH = 'milestone/ship-gate';
const PR = '231';
const TITLE = 'Ship gate (Portal milestone: Ship gate) (#231)';
const HEAD = 'a'.repeat(40);
const MAIN = 'b'.repeat(40);
const TREE = 'c'.repeat(40);
const MERGED_HEAD = 'e'.repeat(40);
const SQUASH = 'd'.repeat(40);
const LOG = `https://github.com/${REPO}/actions/runs/77`;

const sandbox = mkdtempSync(join(tmpdir(), 'portal-merge-dry-run-'));
after(() => rmSync(sandbox, { recursive: true, force: true }));

/** Stand-ins on PATH: `gh` answers from a table, and `sleep` does not wait. */
const bin = join(sandbox, 'bin');
mkdirSync(bin);
writeFileSync(
  join(bin, 'gh.mjs'),
  `import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const args = process.argv.slice(2);
let method = null, path = null, jq = null;
const fields = {};
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === 'api' || arg === '--silent') continue;
  if (arg === '-X') method = args[++i];
  else if (arg === '-f') { const pair = args[++i]; const at = pair.indexOf('='); fields[pair.slice(0, at)] = pair.slice(at + 1); }
  else if (arg === '--jq') jq = args[++i];
  else if (path == null) path = arg;
  else { console.error('gh stand-in: unknown argument ' + arg); process.exit(2); }
}
method ??= Object.keys(fields).length > 0 ? 'POST' : 'GET';
const state = JSON.parse(readFileSync(process.env.FAKE_GH_STATE, 'utf8'));
const key = method + ' ' + path;
const answers = state.routes[key];
const answer = !answers ? { fail: true } : answers.length > 1 ? answers.shift() : answers[0];
state.calls.push({ key, fields, ...(answers ? {} : { unrouted: true }) });
writeFileSync(process.env.FAKE_GH_STATE, JSON.stringify(state));
if (answer.fail) { console.error('gh stand-in: ' + key + ' failed'); process.exit(1); }
const body = JSON.stringify(answer.body ?? {});
if (!jq) { process.stdout.write(body + '\\n'); process.exit(0); }
const out = spawnSync('jq', ['-r', jq], { input: body, encoding: 'utf8' });
process.stdout.write(out.stdout ?? '');
process.exit(out.status ?? 1);
`,
);
writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec "${process.execPath}" "${join(bin, 'gh.mjs')}" "$@"\n`);
writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nexit 0\n');
chmodSync(join(bin, 'gh'), 0o755);
chmodSync(join(bin, 'sleep'), 0o755);

/** In place of the Portal's /merge-run route. `answer` is the status it gives the next reports. */
const portal = { reports: [], answer: 200, url: '' };
const server = createServer((request, response) => {
  let text = '';
  request.on('data', (chunk) => (text += chunk));
  request.on('end', () => {
    portal.reports.push({ signed: request.headers.authorization === 'Bearer dry-run-secret', ...JSON.parse(text) });
    response.writeHead(portal.answer).end('{}');
  });
});
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  portal.url = `http://127.0.0.1:${server.address().port}/merge-run`;
});
after(() => server.close());

function run(command, args, options) {
  return new Promise((resolve) => {
    execFile(command, args, { encoding: 'utf8', ...options }, (error, stdout, stderr) => {
      resolve({ status: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout, stderr });
    });
  });
}

/** `NAME=value` lines, as a step writes them to GITHUB_OUTPUT and GITHUB_ENV. */
function pairs(file) {
  const found = {};
  if (!existsSync(file)) return found;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const at = line.indexOf('=');
    if (at > 0) found[line.slice(0, at)] = line.slice(at + 1);
  }
  return found;
}

let scratch = 0;
/** One step's `run` script, as GitHub runs it. Returns its exit code and what it wrote to GITHUB_OUTPUT and GITHUB_ENV. */
async function runScript(script, { env = {}, cwd = ROOT, routes = {} } = {}) {
  const dir = join(sandbox, `step-${(scratch += 1)}`);
  mkdirSync(dir);
  const file = join(dir, 'step.sh');
  const state = join(dir, 'gh.json');
  writeFileSync(file, script);
  writeFileSync(state, JSON.stringify({ routes, calls: [] }));
  const result = await run('bash', ['--noprofile', '--norc', '-eo', 'pipefail', file], {
    cwd,
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: dir,
      GITHUB_REPOSITORY: REPO,
      GITHUB_OUTPUT: join(dir, 'output'),
      GITHUB_ENV: join(dir, 'env'),
      RUNNER_TEMP: dir,
      FAKE_GH_STATE: state,
      MERGE_PR_NUMBER: PR,
      MERGE_MILESTONE_ID: 'k17abc',
      MERGE_ATTEMPT: '1',
      MERGE_TITLE: TITLE,
      MERGE_REPORT_URL: portal.url,
      WORKFLOW_URL: LOG,
      ...env,
    },
  });
  const after = JSON.parse(readFileSync(state, 'utf8'));
  return { ...result, outputs: pairs(join(dir, 'output')), env: pairs(join(dir, 'env')), calls: after.calls, routes: after.routes };
}

function steps(job) {
  const found = workflow.jobs[job]?.steps;
  assert.ok(Array.isArray(found), `job ${job}`);
  return found;
}

function step(job, name) {
  const found = steps(job).find((entry) => entry.name === name);
  assert.ok(found?.run, `step "${name}" in job ${job}`);
  return found;
}

/** The three shapes of `${{ }}` a step's own `env` uses in this workflow. */
function resolve(value, outputs) {
  return String(value).replace(/\$\{\{\s*([^}]+?)\s*\}\}/g, (_, expression) => {
    if (expression === 'github.token') return 'dry-run-token';
    if (expression === 'secrets.DEPLOY_REPORT_SECRET') return 'dry-run-secret';
    const output = /^steps\.([a-z]+)\.outputs\.([a-z_]+)$/.exec(expression);
    if (output) return outputs[output[1]]?.[output[2]] ?? '';
    throw new Error(`The dry run does not know \${{ ${expression} }}. Teach it, or the workflow changed.`);
  });
}

/** Whether GitHub would run a step, for the `if` shapes this workflow uses. A new shape fails the dry run. */
function wouldRun(condition, { failed, outputs, env }) {
  if (condition == null) return !failed;
  if (condition === "steps.plan.outputs.do == 'merge'") return !failed && outputs.plan?.do === 'merge';
  if (condition === "(failure() || cancelled()) && env.MERGE_COMMIT_SHA == ''") return failed && !env.MERGE_COMMIT_SHA;
  throw new Error(`The dry run does not know the step condition: ${condition}`);
}

/**
 * Runs a job's `run` steps in order, as GitHub would: a step's `if` decides
 * whether it runs, GITHUB_ENV carries to later steps, and a failed step fails
 * the job. Returns which steps ran, every `gh` call, and the job's outputs.
 */
async function runJob(job, { env = {}, routes = {} } = {}) {
  const jobEnv = { ...env };
  const outputs = {};
  const ran = [];
  const calls = [];
  let live = routes;
  let failed = false;
  for (const entry of steps(job)) {
    if (!entry.run) continue;
    if (!wouldRun(entry.if, { failed, outputs, env: jobEnv })) continue;
    const stepEnv = {};
    for (const [name, value] of Object.entries(entry.env ?? {})) stepEnv[name] = resolve(value, outputs);
    const result = await runScript(entry.run, { env: { ...jobEnv, ...stepEnv }, routes: live });
    ran.push(entry.name);
    calls.push(...result.calls);
    live = result.routes;
    Object.assign(jobEnv, result.env);
    if (entry.id) outputs[entry.id] = result.outputs;
    if (result.status !== 0) failed = true;
  }
  return { ran, calls, outputs, env: jobEnv, failed };
}

/** Calls that change something on GitHub. */
const writes = (calls) => calls.map((call) => call.key).filter((key) => !key.startsWith('GET '));

describe('start job: the inputs', () => {
  const script = () => step('start', 'Check the inputs').run;
  const secret = { DEPLOY_REPORT_SECRET: 'dry-run-secret' };

  test('takes what the Portal sends', async () => {
    assert.equal((await runScript(script(), { env: secret })).status, 0);
  });

  for (const [what, env] of [
    ['a pull request number that is not a whole number', { MERGE_PR_NUMBER: '231; echo hi' }],
    ['pull request zero', { MERGE_PR_NUMBER: '0' }],
    ['an attempt that is not a whole number', { MERGE_ATTEMPT: 'two' }],
    ['a milestone id that is not a Portal id', { MERGE_MILESTONE_ID: 'k17 abc' }],
    ['no title', { MERGE_TITLE: '' }],
    ['a title over 256 characters', { MERGE_TITLE: 'x'.repeat(257) }],
    ['a title of two lines', { MERGE_TITLE: 'Ship gate\nSecond line' }],
    ['no report secret', { DEPLOY_REPORT_SECRET: '' }],
  ]) {
    test(`refuses ${what}`, async () => {
      assert.equal((await runScript(script(), { env: { ...secret, ...env } })).status, 1);
    });
  }
});

describe('start job: the pull request', () => {
  const pull = (fields = {}) => ({
    state: 'open',
    merged: false,
    merge_commit_sha: null,
    base: { ref: 'main' },
    head: { ref: BRANCH, repo: { full_name: REPO } },
    ...fields,
  });
  const read = (body) =>
    runScript(step('start', 'Read the pull request').run, {
      env: { GH_TOKEN: 'dry-run-token' },
      routes: body ? { [`GET ${API}/pulls/${PR}`]: [{ body }] } : {},
    });

  test('an open pull request from a milestone branch into main goes on to the checks', async () => {
    const result = await read(pull());
    assert.equal(result.status, 0);
    assert.deepEqual(result.outputs, { head_ref: BRANCH });
    assert.deepEqual(writes(result.calls), []);
  });

  test('a pull request already merged is reported again, with nothing to check', async () => {
    const result = await read(pull({ state: 'closed', merged: true, merge_commit_sha: SQUASH }));
    assert.equal(result.status, 0);
    assert.deepEqual(result.outputs, { head_ref: BRANCH, merged_sha: SQUASH });
  });

  for (const [what, body, reason] of [
    ['a branch that is not milestone/<slug>', pull({ head: { ref: 'fix/typo', repo: { full_name: REPO } } }), /not from a milestone branch/],
    ['main as the head', pull({ head: { ref: 'main', repo: { full_name: REPO } } }), /not from a milestone branch/],
    ['a milestone branch name with a path in it', pull({ head: { ref: 'milestone/a/../main', repo: { full_name: REPO } } }), /not from a milestone branch/],
    ['a fork', pull({ head: { ref: BRANCH, repo: { full_name: 'someone/warehaus' } } }), /from another repository/],
    ['a base that is not main', pull({ base: { ref: 'release' } }), /does not target main/],
    ['a closed pull request', pull({ state: 'closed' }), /is closed/],
    ['a merged pull request with no merge commit', pull({ state: 'closed', merged: true }), /no merge commit/],
    ['a pull request it cannot read', null, /could not be read/],
  ]) {
    test(`refuses ${what}, and says why`, async () => {
      const result = await read(body);
      assert.equal(result.status, 1);
      assert.match(result.outputs.reason ?? '', reason);
      assert.equal(result.outputs.merged_sha, undefined);
    });
  }

  test('the whole job reports started to the Portal, signed, before it reads the pull request', async () => {
    portal.reports.length = 0;
    const result = await runJob('start', { routes: { [`GET ${API}/pulls/${PR}`]: [{ body: pull() }] } });
    assert.equal(result.failed, false);
    assert.deepEqual(result.ran, ['Check the inputs', 'Report started', 'Read the pull request']);
    assert.deepEqual(portal.reports, [{ signed: true, milestoneId: 'k17abc', attempt: 1, event: 'started', prNumber: 231, url: LOG }]);
    assert.deepEqual(writes(result.calls), []);
  });
});

describe('check job: main merged into the branch, in a throwaway repository', () => {
  const git = (cwd, ...args) =>
    run('git', ['-c', 'user.name=Dry Run', '-c', 'user.email=dry-run@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd });
  const sha = async (cwd, ref) => (await git(cwd, 'rev-parse', ref)).stdout.trim();

  /** An origin with `main` and the milestone branch, and a checkout of the branch as actions/checkout leaves it. */
  async function repository(shape) {
    const dir = mkdtempSync(join(sandbox, 'repo-'));
    const origin = join(dir, 'origin.git');
    const work = join(dir, 'work');
    const checkout = join(dir, 'checkout');
    await git(dir, 'init', '--bare', '--initial-branch=main', origin);
    await git(dir, 'clone', origin, work);
    const commit = async (file, text, message) => {
      writeFileSync(join(work, file), text);
      await git(work, 'add', file);
      await git(work, 'commit', '-m', message);
    };
    await git(work, 'checkout', '-b', 'main');
    await commit('shared.txt', 'one\n', 'Start');
    await git(work, 'push', 'origin', 'main');
    await git(work, 'checkout', '-b', BRANCH);
    await commit(shape === 'conflict' ? 'shared.txt' : 'feature.txt', 'from the milestone\n', 'Milestone work');
    await git(work, 'push', 'origin', BRANCH);
    if (shape !== 'current') {
      await git(work, 'checkout', 'main');
      await commit(shape === 'conflict' ? 'shared.txt' : 'other.txt', 'from main\n', 'Main moved');
      await git(work, 'push', 'origin', 'main');
    }
    await git(dir, 'clone', '--branch', BRANCH, origin, checkout);
    const refs = async () => ({ main: await sha(origin, 'main'), branch: await sha(origin, BRANCH) });
    return { origin, checkout, refs };
  }

  const merge = (cwd) => runScript(step('check', 'Merge main into the branch').run, { cwd, env: { HEAD_REF: BRANCH } });

  test('a branch that already holds main needs no merge', async () => {
    const repo = await repository('current');
    const before = await repo.refs();
    const result = await merge(repo.checkout);
    assert.equal(result.status, 0);
    assert.deepEqual(result.outputs, {
      head: before.branch,
      main: before.main,
      needs_merge: 'false',
      tree: await sha(repo.checkout, `${before.branch}^{tree}`),
    });
    assert.deepEqual(await repo.refs(), before);
  });

  test('a branch behind main is merged with it in the checkout only, and the tree it checked is recorded', async () => {
    const repo = await repository('behind');
    const before = await repo.refs();
    const result = await merge(repo.checkout);
    assert.equal(result.status, 0);
    assert.equal(result.outputs.head, before.branch);
    assert.equal(result.outputs.main, before.main);
    assert.equal(result.outputs.needs_merge, 'true');
    assert.equal(result.outputs.conflict, undefined);
    // The checked code holds both sides.
    assert.equal(result.outputs.tree, await sha(repo.checkout, 'HEAD^{tree}'));
    assert.notEqual(result.outputs.tree, await sha(repo.checkout, `${before.branch}^{tree}`));
    assert.ok(existsSync(join(repo.checkout, 'feature.txt')) && existsSync(join(repo.checkout, 'other.txt')));
    // Nothing was pushed: this job holds no token that could.
    assert.deepEqual(await repo.refs(), before);
    assert.deepEqual(result.calls, []);
  });

  test('a conflict stops the job, names itself and leaves main and the branch as they were', async () => {
    const repo = await repository('conflict');
    const before = await repo.refs();
    const result = await merge(repo.checkout);
    assert.equal(result.status, 1);
    assert.equal(result.outputs.conflict, 'true');
    assert.equal(result.outputs.needs_merge, 'true');
    assert.equal(result.outputs.tree, undefined);
    assert.match(result.stdout, /shared\.txt/);
    assert.deepEqual(await repo.refs(), before);
    assert.deepEqual(result.calls, []);
  });

  test('refuses a head that is not a milestone branch before it checks anything out', async () => {
    const guard = step('check', 'Refuse a head that is not a milestone branch').run;
    assert.equal((await runScript(guard, { env: { HEAD_REF: BRANCH } })).status, 0);
    for (const head of ['main', 'fix/typo', 'milestone/', 'milestone/Ship', '']) {
      assert.equal((await runScript(guard, { env: { HEAD_REF: head } })).status, 1, head);
    }
    assert.equal(steps('check')[0].name, 'Refuse a head that is not a milestone branch');
  });

  test('the checks are Portal CI\'s, command for command', () => {
    const ci = yaml.load(readFileSync(join(ROOT, '.github/workflows/portal-ci.yml'), 'utf8')).jobs['portal-ci'].steps;
    for (const name of ['Install dependencies', 'Typecheck', 'Lint', 'Test']) {
      const theirs = ci.find((entry) => entry.name === name)?.run;
      assert.ok(theirs, `Portal CI step ${name}`);
      assert.equal(step('check', name).run, theirs, `${name} differs between portal-merge.yml and portal-ci.yml`);
    }
    // The steps run in that order, after the merge of main.
    const order = steps('check').map((entry) => entry.name).filter(Boolean);
    assert.deepEqual(
      ['Merge main into the branch', 'Install dependencies', 'Typecheck', 'Lint', 'Test'].map((name) => order.indexOf(name)),
      [...order.keys()].filter((index) => ['Merge main into the branch', 'Install dependencies', 'Typecheck', 'Lint', 'Test'].includes(order[index])),
    );
  });
});

describe('merge job', () => {
  /** What the start and check jobs hand over when the branch passed. */
  const passed = (fields = {}) => ({
    DEPLOY_REPORT_SECRET: 'dry-run-secret',
    START_RESULT: 'success',
    START_REASON: '',
    HEAD_REF: BRANCH,
    MERGED_SHA: '',
    CHECK_RESULT: 'success',
    CHECK_KIND: '',
    CHECK_REASON: '',
    CHECK_HEAD: HEAD,
    CHECK_MAIN: MAIN,
    CHECK_TREE: TREE,
    CHECK_NEEDS_MERGE: 'false',
    ...fields,
  });
  const ref = (sha) => ({ body: { object: { sha } } });
  const BRANCH_REF = `GET ${API}/git/ref/heads/${BRANCH}`;
  const MAIN_REF = `GET ${API}/git/ref/heads/main`;
  const PUSH_MERGE = `POST ${API}/merges`;
  const SQUASH_MERGE = `PUT ${API}/pulls/${PR}/merge`;
  const COMMENT = `POST ${API}/issues/${PR}/comments`;
  const DELETE_BRANCH = `DELETE ${API}/git/refs/heads/${BRANCH}`;
  /** GitHub when nothing moved and every call works. */
  const github = (routes = {}) => ({
    [BRANCH_REF]: [ref(HEAD)],
    [MAIN_REF]: [ref(MAIN)],
    [`GET ${API}/git/commits/${HEAD}`]: [{ body: { tree: { sha: TREE } } }],
    [`GET ${API}/git/commits/${MERGED_HEAD}`]: [{ body: { tree: { sha: TREE } } }],
    [PUSH_MERGE]: [{ body: { sha: MERGED_HEAD } }],
    [SQUASH_MERGE]: [{ body: { sha: SQUASH, merged: true } }],
    [`GET ${API}/pulls/${PR}`]: [{ body: { merged: false, merge_commit_sha: null } }],
    [COMMENT]: [{ body: {} }],
    [DELETE_BRANCH]: [{ body: {} }],
    ...routes,
  });
  const dryRun = async (env, routes, answer = 200) => {
    portal.reports.length = 0;
    portal.answer = answer;
    const result = await runJob('merge', { env, routes });
    portal.answer = 200;
    return { ...result, reports: portal.reports.map(({ signed, milestoneId, attempt, prNumber, url, ...rest }) => rest), all: [...portal.reports] };
  };

  test('checked and current: squash-merge with the Portal\'s title, report merged, comment, delete the branch', async () => {
    const result = await dryRun(passed(), github());
    assert.equal(result.failed, false);
    assert.deepEqual(result.ran, [
      'Decide what this run does',
      'Push the merge of main',
      'Squash-merge the pull request',
      'Report merged',
      'Leave the deploy instruction on the pull request',
      'Delete the milestone branch',
    ]);
    assert.deepEqual(writes(result.calls), [SQUASH_MERGE, COMMENT, DELETE_BRANCH]);
    const squash = result.calls.find((call) => call.key === SQUASH_MERGE);
    // Held to the commit that was checked: GitHub refuses the merge if the branch moved after.
    assert.deepEqual(squash.fields, { merge_method: 'squash', commit_title: TITLE, sha: HEAD });
    assert.deepEqual(result.all, [{ signed: true, milestoneId: 'k17abc', attempt: 1, event: 'merged', prNumber: 231, sha: SQUASH, url: LOG }]);
    assert.deepEqual(result.calls.find((call) => call.key === COMMENT).fields, {
      body: 'Pull request #231 merged · ddddddd · On main · Not deployed · Peter presses Deploy to main on the project page',
    });
  });

  test('checked and behind main: the checked main commit is merged into the branch first, then the squash', async () => {
    const result = await dryRun(passed({ CHECK_NEEDS_MERGE: 'true' }), github({ [BRANCH_REF]: [ref(HEAD), ref(MERGED_HEAD)] }));
    assert.equal(result.failed, false);
    assert.deepEqual(writes(result.calls), [PUSH_MERGE, SQUASH_MERGE, COMMENT, DELETE_BRANCH]);
    // main goes into the milestone branch, never the other way, and as the commit that was checked.
    assert.deepEqual(result.calls.find((call) => call.key === PUSH_MERGE).fields, {
      base: BRANCH,
      head: MAIN,
      commit_message: `Merge main into ${BRANCH}`,
    });
    assert.equal(result.calls.find((call) => call.key === SQUASH_MERGE).fields.sha, MERGED_HEAD);
    assert.deepEqual(result.reports, [{ event: 'merged', sha: SQUASH }]);
  });

  for (const [what, env, report] of [
    ['a conflict', { CHECK_RESULT: 'failure', CHECK_KIND: 'conflict', CHECK_REASON: 'The branch conflicts with main.' }, { kind: 'conflict', reason: 'The branch conflicts with main.' }],
    [
      'a failed check',
      { CHECK_RESULT: 'failure', CHECK_KIND: 'checks', CHECK_REASON: 'Tests failed on the branch merged with main.' },
      { kind: 'checks', reason: 'Tests failed on the branch merged with main.' },
    ],
    ['checks that were cancelled', { CHECK_RESULT: 'cancelled' }, { kind: 'workflow', reason: 'The checks did not finish. Nothing merged.' }],
    ['checks that failed without saying how', { CHECK_RESULT: 'failure' }, { kind: 'workflow', reason: 'The checks did not finish. Nothing merged.' }],
    ['a check job that did not say what it checked', { CHECK_TREE: '' }, { kind: 'workflow', reason: 'The check job did not say what it checked. Nothing merged.' }],
    [
      'a start job that refused the pull request',
      { START_RESULT: 'failure', START_REASON: 'The pull request is closed. Nothing merged.', HEAD_REF: '', CHECK_RESULT: 'skipped' },
      { kind: 'workflow', reason: 'The pull request is closed. Nothing merged.' },
    ],
    [
      'a start job that failed without a reason',
      { START_RESULT: 'failure', HEAD_REF: '', CHECK_RESULT: 'skipped' },
      { kind: 'workflow', reason: 'The merge workflow could not start. Nothing merged.' },
    ],
    ['a head that is not a milestone branch', { HEAD_REF: 'main' }, { kind: 'workflow', reason: 'The head is not a milestone branch. Nothing merged.' }],
  ]) {
    test(`${what}: nothing is asked of GitHub, and the Portal is told why`, async () => {
      const result = await dryRun(passed(env), github());
      assert.equal(result.failed, true);
      assert.deepEqual(result.ran, ['Decide what this run does', 'Report the failure']);
      // Not one call, read or write: main, the branch and the pull request are untouched.
      assert.deepEqual(result.calls, []);
      assert.deepEqual(result.reports, [{ event: 'failed', ...report }]);
    });
  }

  test('only a conflict or a failed check is ever blamed on the branch', async () => {
    const blamed = new Set();
    for (const kind of ['conflict', 'checks', 'workflow', 'dispatch', 'no_report', 'something-new', '']) {
      const result = await dryRun(passed({ CHECK_RESULT: 'failure', CHECK_KIND: kind }), github());
      blamed.add(`${kind}>${result.reports[0].kind}`);
    }
    assert.deepEqual([...blamed], [
      'conflict>conflict',
      'checks>checks',
      'workflow>workflow',
      'dispatch>workflow',
      'no_report>workflow',
      'something-new>workflow',
      '>workflow',
    ]);
  });

  for (const [what, routes, reason, env] of [
    ['the branch moved while the checks ran', { [BRANCH_REF]: [ref(MERGED_HEAD)] }, 'The branch changed while the checks ran. Nothing merged.'],
    ['main moved while the checks ran', { [MAIN_REF]: [ref(SQUASH)] }, 'main changed while the checks ran. Nothing merged.'],
    ['the branch cannot be read', { [BRANCH_REF]: [{ fail: true }] }, 'The milestone branch could not be read. Nothing merged.'],
    ['main cannot be read', { [MAIN_REF]: [{ fail: true }] }, 'main could not be read. Nothing merged.'],
    ['the branch is not the code that was checked', { [`GET ${API}/git/commits/${HEAD}`]: [{ body: { tree: { sha: SQUASH } } }] }, 'The branch is not the code that was checked. Nothing merged.'],
  ]) {
    test(`${what}: no write to GitHub, and it is not the branch's fault`, async () => {
      const result = await dryRun(passed(env), github(routes));
      assert.equal(result.failed, true);
      assert.deepEqual(result.ran, ['Decide what this run does', 'Push the merge of main', 'Report the failure']);
      assert.deepEqual(writes(result.calls), []);
      assert.deepEqual(result.reports, [{ event: 'failed', kind: 'workflow', reason }]);
    });
  }

  test('main cannot be merged into the branch: the pull request is never merged', async () => {
    const result = await dryRun(passed({ CHECK_NEEDS_MERGE: 'true' }), github({ [PUSH_MERGE]: [{ fail: true }] }));
    assert.deepEqual(writes(result.calls), [PUSH_MERGE]);
    assert.deepEqual(result.reports, [{ event: 'failed', kind: 'workflow', reason: 'main could not be merged into the branch. Nothing merged.' }]);
  });

  test('the merge of main gave other code than was checked: the pull request is never merged', async () => {
    const result = await dryRun(
      passed({ CHECK_NEEDS_MERGE: 'true' }),
      github({ [BRANCH_REF]: [ref(HEAD), ref(MERGED_HEAD)], [`GET ${API}/git/commits/${MERGED_HEAD}`]: [{ body: { tree: { sha: SQUASH } } }] }),
    );
    // main went into the milestone branch. Nothing went into main.
    assert.deepEqual(writes(result.calls), [PUSH_MERGE]);
    assert.deepEqual(result.reports, [{ event: 'failed', kind: 'workflow', reason: 'The branch is not the code that was checked. Nothing merged.' }]);
  });

  test('GitHub refuses the squash merge six times: failed as the workflow\'s, branch kept, no merged report', async () => {
    const result = await dryRun(passed(), github({ [SQUASH_MERGE]: [{ fail: true }] }));
    assert.equal(result.failed, true);
    assert.deepEqual(writes(result.calls), Array(6).fill(SQUASH_MERGE));
    assert.equal(result.env.MERGE_COMMIT_SHA, undefined);
    assert.deepEqual(result.reports, [{ event: 'failed', kind: 'workflow', reason: 'GitHub refused the squash merge. Nothing merged.' }]);
  });

  test('a refusal, then the merge: one merged report', async () => {
    const result = await dryRun(passed(), github({ [SQUASH_MERGE]: [{ fail: true }, { body: { sha: SQUASH } }] }));
    assert.equal(result.failed, false);
    assert.deepEqual(writes(result.calls), [SQUASH_MERGE, SQUASH_MERGE, COMMENT, DELETE_BRANCH]);
    assert.deepEqual(result.reports, [{ event: 'merged', sha: SQUASH }]);
  });

  test('a merge whose answer was lost still merged: it is reported merged, not failed', async () => {
    const result = await dryRun(
      passed(),
      github({ [SQUASH_MERGE]: [{ fail: true }], [`GET ${API}/pulls/${PR}`]: [{ body: { merged: true, merge_commit_sha: SQUASH } }] }),
    );
    assert.equal(result.failed, false);
    assert.deepEqual(writes(result.calls), [SQUASH_MERGE, COMMENT, DELETE_BRANCH]);
    assert.deepEqual(result.reports, [{ event: 'merged', sha: SQUASH }]);
  });

  test('once the code is on main no failure is reported, even when the Portal refuses the merged report', async () => {
    const result = await dryRun(passed(), github(), 404);
    assert.equal(result.failed, true);
    assert.deepEqual(result.ran, ['Decide what this run does', 'Push the merge of main', 'Squash-merge the pull request', 'Report merged']);
    assert.deepEqual(result.reports, [{ event: 'merged', sha: SQUASH }]);
  });

  test('a comment or a branch delete that fails does not fail the run', async () => {
    const result = await dryRun(passed(), github({ [COMMENT]: [{ fail: true }], [DELETE_BRANCH]: [{ fail: true }] }));
    assert.equal(result.failed, false);
    assert.deepEqual(result.reports, [{ event: 'merged', sha: SQUASH }]);
  });

  test('a pull request already merged: reported again, no merge, no second comment', async () => {
    const result = await dryRun(passed({ MERGED_SHA: SQUASH, CHECK_RESULT: 'skipped', CHECK_HEAD: '', CHECK_MAIN: '', CHECK_TREE: '' }), github());
    assert.equal(result.failed, false);
    assert.deepEqual(result.ran, ['Decide what this run does', 'Report merged', 'Delete the milestone branch']);
    assert.deepEqual(writes(result.calls), [DELETE_BRANCH]);
    assert.deepEqual(result.reports, [{ event: 'merged', sha: SQUASH }]);
  });

  test('nothing but the milestone branch is ever deleted, and main is never written', async () => {
    const seen = new Set();
    for (const env of [passed(), passed({ CHECK_NEEDS_MERGE: 'true' }), passed({ MERGED_SHA: SQUASH })]) {
      const result = await dryRun(env, github({ [BRANCH_REF]: [ref(HEAD), ref(MERGED_HEAD)] }));
      for (const call of result.calls) {
        if (call.key.startsWith('GET ')) continue;
        seen.add(call.key);
        assert.notEqual(call.fields.base, 'main');
      }
    }
    assert.deepEqual([...seen].sort(), [DELETE_BRANCH, COMMENT, PUSH_MERGE, SQUASH_MERGE].sort());
  });
});

describe('the workflow file', () => {
  test('every job is in the dry run, and each waits for the one before', () => {
    assert.deepEqual(Object.keys(workflow.jobs), ['start', 'check', 'merge']);
    assert.equal(workflow.jobs.check.needs, 'start');
    assert.deepEqual(workflow.jobs.merge.needs, ['start', 'check']);
    // The checks are skipped for a pull request that is already merged.
    assert.equal(workflow.jobs.check.if, "needs.start.outputs.merged_sha == ''");
  });

  test('the merge job reads the check job through outputs the check job declares', () => {
    const declared = Object.keys(workflow.jobs.check.outputs);
    const read = Object.values(workflow.jobs.merge.env)
      .map((value) => /needs\.check\.outputs\.([a-z_]+)/.exec(String(value))?.[1])
      .filter(Boolean);
    assert.deepEqual([...read].sort(), [...declared].sort());
  });

  test('one run per pull request, and a second run waits', () => {
    assert.deepEqual(workflow.concurrency, { group: 'portal-merge-${{ inputs.pr_number }}', 'cancel-in-progress': false });
  });

  test('the secret jobs run only from main', () => {
    for (const job of ['start', 'merge']) {
      assert.match(workflow.jobs[job].if, /github\.ref == 'refs\/heads\/main'/);
      assert.equal(workflow.jobs[job].environment, 'production');
    }
    assert.equal(workflow.jobs.check.environment, undefined);
    assert.deepEqual(workflow.jobs.check.permissions, { contents: 'read' });
  });
});
