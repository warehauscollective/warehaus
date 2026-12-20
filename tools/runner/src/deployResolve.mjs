// Troubleshoot & fix: diagnosing a failed Deploy to main run, read only. The
// rules that keep it a diagnosis live here. The runner may start only the read
// commands `allowedCommand` names, and the agent gets no shell at all, so
// neither can start a workflow, call the GitHub API, deploy Convex or Vercel,
// make a branch or commit, push or merge. It returns a plan and the files it
// expects to change (code fix), or the steps Peter takes by hand (operator);
// the fix itself waits for a staff approval in the Portal.

import { spawnSync } from 'node:child_process';
import { deployDiagnosis } from '../../../packages/runner-protocol/index.mjs';
import { cleanOutput, claudeText, DEFAULT_EFFORT, DEFAULT_MODEL, fenceUntrusted, PLAN_OUTPUT_ARGS, REPO_PATTERN } from './lib.mjs';

export const DEPLOY_RESOLVE_REASONS = Object.freeze({
  checkout: 'The runner could not check out main to read it',
  noResult: 'The diagnosis did not return a result',
});

/** What is compared between the deployed commit and `main`: the workflow and the code that starts it and reports back. */
export const DEPLOY_CODE_PATHS = Object.freeze([
  '.github/workflows/portal-deploy.yml',
  'apps/portal/convex/deploys.ts',
  'scripts/deploy-report.mjs',
]);

/** The most of each piece of evidence the prompt carries, in characters. */
export const EVIDENCE_LIMITS = Object.freeze({ record: 8_000, log: 40_000, overview: 6_000, commits: 6_000, diff: 60_000 });

const SHA = /^[0-9a-f]{40}$/;
const COMMAND_TIMEOUT_MS = 2 * 60_000;
const COMMAND_MAX_BUFFER = 64 * 1024 * 1024;

const startsWith = (args, words) => words.every((word, index) => args[index] === word);

/**
 * Whether a diagnosis may start this command. A short list of exact shapes,
 * not a list of what is banned: `gh run view`, `git diff`, `git log`, and
 * adding and removing its own detached worktree. Everything else is refused,
 * which covers `gh workflow run`, `gh run rerun`, `gh pr merge`, `gh api`,
 * `npx convex deploy`, `vercel`, `git push` and `git merge`.
 */
export function allowedCommand(program, args) {
  if (!Array.isArray(args) || !args.every((arg) => typeof arg === 'string')) return false;
  if (program === 'gh') {
    return (
      args.length === 6 &&
      startsWith(args, ['run', 'view']) &&
      /^\d+$/.test(args[2]) &&
      args[3] === '--repo' &&
      REPO_PATTERN.test(args[4]) &&
      (args[5] === '--log-failed' || args[5] === '--verbose')
    );
  }
  if (program !== 'git') return false;
  // `--output` would make a diff or a log write a file.
  if (args[0] === 'diff' || args[0] === 'log') return !args.some((arg) => arg.startsWith('--output') || arg === '--ext-diff');
  return startsWith(args, ['worktree', 'add', '--detach']) || (args.length === 3 && startsWith(args, ['worktree', 'remove']) && !args[2].startsWith('-'));
}

/** The only way a diagnosis starts a program. Throws, and starts nothing, on a command that is not allowed. */
export function resolveCommands({ exec = spawnSync } = {}) {
  return {
    run(program, args, cwd) {
      if (!allowedCommand(program, args)) throw new Error(`A deploy diagnosis may not run: ${[program, ...(args ?? [])].join(' ')}`);
      const result = exec(program, args, { cwd, encoding: 'utf8', timeout: COMMAND_TIMEOUT_MS, maxBuffer: COMMAND_MAX_BUFFER });
      return {
        ok: result.status === 0,
        out: cleanOutput(result.stdout),
        err: cleanOutput(result.stderr || result.error?.message),
      };
    },
  };
}

/** The Actions run id from a workflow link, only when the link is a run of this repository. Else null. */
export function workflowRunId(url, repo) {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)(?:[/?#]|$)/.exec(String(url ?? ''));
  return match && match[1].toLowerCase() === String(repo ?? '').toLowerCase() ? match[2] : null;
}

const CUT = '[… cut …]';
/** A log ends with the error, so its end is kept. A diff is kept from the start. */
const keepEnd = (text, max) => (text.length > max ? `${CUT}\n${text.slice(-max)}` : text);
const keepStart = (text, max) => (text.length > max ? `${text.slice(0, max)}\n${CUT}` : text);

/**
 * The failure record the Portal stored for the run, as the workflow reported
 * it: the failed step, whether Convex already deployed, the workflow's reason,
 * and about the last 4 KB of the failed step's log. Masked again here. Pure.
 */
export function failureRecord(deploy) {
  const log = cleanOutput(deploy?.failureLog);
  return [
    `Failed step: ${deploy?.step ?? 'dispatch'}`,
    `Convex already deployed this commit: ${deploy?.convexDone === true ? 'yes (Partly deployed: production Convex is ahead of the web)' : 'no'}`,
    `Reason: ${cleanOutput(deploy?.failureReason) || '(none stored)'}`,
    `Workflow run: ${deploy?.workflowUrl ?? '(none recorded)'}`,
    'Log tail of the failed step:',
    log ? keepEnd(log, EVIDENCE_LIMITS.record) : '(no log was stored)',
  ].join('\n');
}

/**
 * Reads what the diagnosis works from, in `dir`, a checkout of `main`: the
 * stored failure record, then the full workflow log from GitHub. A piece that
 * could not be read says so in its place: the diagnosis goes on and knows
 * what it is missing.
 */
export function collectEvidence(commands, dir, resolve) {
  const read = (program, args, empty, keep) => {
    const result = commands.run(program, args, dir);
    if (!result.ok) return `(could not be read: ${result.err.split('\n')[0] || `${program} failed`})`;
    return result.out ? keep(result.out) : empty;
  };
  const repo = resolve.project.repo;
  const id = workflowRunId(resolve.deploy.workflowUrl, repo);
  const noRun = '(no workflow run is recorded: the workflow did not start, or never reported back)';
  const view = (flag, empty, keep) => (id ? read('gh', ['run', 'view', id, '--repo', repo, flag], empty, keep) : noRun);
  const range = SHA.test(resolve.deployedSha) ? `${resolve.deployedSha}..HEAD` : null;
  const compare = (args, empty, keep) => (range ? read('git', [...args, range, '--', ...DEPLOY_CODE_PATHS], empty, keep) : '(the deployed commit is not known)');
  return {
    record: failureRecord(resolve.deploy),
    overview: view('--verbose', '(empty)', (text) => keepStart(text, EVIDENCE_LIMITS.overview)),
    log: view('--log-failed', '(no failed step wrote a log)', (text) => keepEnd(text, EVIDENCE_LIMITS.log)),
    commits: compare(['log', '--no-color', '--oneline'], '(none)', (text) => keepStart(text, EVIDENCE_LIMITS.commits)),
    diff: compare(['diff', '--no-color', '--no-ext-diff'], '(no change)', (text) => keepStart(text, EVIDENCE_LIMITS.diff)),
  };
}

/** The agent reads files, and that is all it can do. No Bash, unlike planning. */
export const DEPLOY_RESOLVE_TOOLS = Object.freeze(['Read', 'Grep', 'Glob']);

/** The arguments for the diagnosis's `claude` run: headless, read tools only, no MCP server. */
export function deployResolveArgs({ model = DEFAULT_MODEL, effort = DEFAULT_EFFORT, prompt }) {
  const tools = DEPLOY_RESOLVE_TOOLS.join(',');
  return [
    '-p',
    '--model',
    model,
    '--effort',
    effort,
    ...PLAN_OUTPUT_ARGS,
    '--permission-mode',
    'dontAsk',
    '--strict-mcp-config',
    '--tools',
    tools,
    '--allowedTools',
    tools,
    '--',
    prompt,
  ];
}

/** The diagnosis prompt. The log, the diff and the reason are fenced as untrusted data. */
export function deployResolvePrompt(template, work, evidence) {
  const { deploy, deployedSha, workflow } = work.resolve;
  const run = [
    `Step that failed: ${deploy.step}`,
    `What the Portal says: ${deploy.failure}`,
    `Reason from the workflow: ${deploy.reason ?? '(none sent)'}`,
    `Commit being deployed: ${deploy.sha}`,
    `Targets: ${deploy.targets.join(', ')}`,
    `Steps that succeeded on this commit: ${deploy.stepsDone.join(', ') || 'none'}`,
    `Mac app version sent: ${deploy.macVersion ?? '(none)'}`,
    `Attempt: ${deploy.attempt}`,
    `Commit the production web runs: ${deployedSha}`,
  ].join('\n');
  const values = {
    workflow: String(workflow ?? 'portal-deploy.yml'),
    paths: DEPLOY_CODE_PATHS.map((path) => `\`${path}\``).join(', '),
    run: fenceUntrusted('RUN', run),
    record: fenceUntrusted('RECORD', evidence.record ?? failureRecord(deploy)),
    overview: fenceUntrusted('OVERVIEW', evidence.overview),
    log: fenceUntrusted('LOG', evidence.log),
    commits: fenceUntrusted('COMMITS', evidence.commits),
    diff: fenceUntrusted('DIFF', evidence.diff),
  };
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key] ?? '');
}

/**
 * Reads the diagnosis from the `claude -p` result: one JSON object, with prose
 * around it ignored. `deployDiagnosis` checks it: a code fix needs a `plan` and
 * keeps only repository paths in `expectedFiles`; a diagnosis that needs Peter
 * needs at least one of `manualSteps`.
 */
export function parseDiagnosisOutput(out) {
  const raw = claudeText(out);
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return { ok: false, error: DEPLOY_RESOLVE_REASONS.noResult };
  try {
    return deployDiagnosis(JSON.parse(raw.slice(start, end + 1)));
  } catch {
    return { ok: false, error: DEPLOY_RESOLVE_REASONS.noResult };
  }
}
