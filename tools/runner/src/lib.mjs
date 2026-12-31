// Pure helpers for the runner. No network, no child processes, no file writes.
// RUNNER_ID_PATTERN and the deployment names must match apps/portal/convex/_lib/agentRun.ts.
import { PROJECT_SECTION_KEYS, contextSection, contextSectionsBlock, fenceUntrusted, fill, fillPrompt } from './promptFill.mjs';
import { COMPLETE_STATUSES, PLAN_TASKS_MAX, PLAN_TASKS_MIN, RUN_CAUSES, appUpdatePhase, cleanupRequests, isMilestoneBranch, outputTail } from '../../../packages/runner-protocol/index.mjs';

export const RUNNER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,39}$/;
export const PRODUCTION_DEPLOYMENT = 'unique-turtle-383';
export const REPO_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

export const DEV_DEPLOYMENT = 'graceful-mastiff-960';
/** Where `setup` pairs and `start` claims, per deployment. */
export const DEPLOYMENTS = Object.freeze({
  dev: Object.freeze({
    name: DEV_DEPLOYMENT,
    agentUrl: `https://${DEV_DEPLOYMENT}.convex.site`,
    portalUrl: 'http://localhost:3100/projects',
    configFile: 'runner.env',
  }),
  production: Object.freeze({
    name: PRODUCTION_DEPLOYMENT,
    agentUrl: `https://${PRODUCTION_DEPLOYMENT}.convex.site`,
    portalUrl: 'https://warehaus-portal.vercel.app/projects',
    configFile: 'runner.prod.env',
  }),
});
/** The macOS Keychain service the runner secret is stored under. */
export const KEYCHAIN_SERVICE = 'warehaus-runner';

/**
 * The Keychain account of this Mac's Cursor API key, under KEYCHAIN_SERVICE.
 * One key per Mac. The Mac app writes it with the Security framework; the
 * runner reads it at the start of each Cursor build, so Replace and Remove
 * need no restart. apps/mac CursorKey.account names the same entry.
 */
export const CURSOR_KEY_ACCOUNT = 'cursor-api-key';

/** The Cursor key to use: the Keychain's, else CURSOR_API_KEY from a Terminal start. '' when neither is set. */
export function pickCursorKey({ keychain, env }) {
  const saved = String(keychain ?? '').trim();
  return saved || String(env ?? '').trim();
}

export const USAGE = `Usage:
  npm run runner -- setup [--production] [--id <runner-id>] [--supervised]
  npm run runner -- install [--production]
  npm run runner -- uninstall [--production]
  npm run runner -- remove [--production]
  npm run runner -- app-release [--production]
  npm run runner -- start [--production] [--repo <owner/name>] [--id <runner-id>] [--mode interactive|headless] [--once] [--supervised] [--paused]

setup       Pairs this Mac with the Portal. It prints an 8-character code and
            opens the Portal: staff enter the code in the Runner status modal
            on any project page. The secret goes to this Mac's Keychain only.
  --id      Runner id to propose. Defaults to this Mac's name, with -prod on
            production. Staff can change it when they confirm.
  --supervised  Under the runner Mac app: print pairing, paired and
            pair_expired lines and leave opening the Portal to the app.

install     Writes a launchd agent that starts the runner at login and
            restarts it if it stops, one per deployment, then loads it. It
            runs headless. Run setup first. uninstall removes it.

remove      Revokes this runner in the Portal, removes its launchd agent,
            and deletes its secret from the Keychain and its saved file.
            The runner Mac app runs this for Remove this runner.

app-release Prints the latest runner Mac app build as one app_release line.
            The app runs this to update itself between runs.

start       Takes work from the Portal.
            A registered runner serves every project that names a repository,
            in its own clone under ~/warehaus-runner/repos/<owner>/<name>.
  --repo    Only take work for this repository, as owner/name. Repeat it or
            separate with commas for more than one.
  --id      Runner id. Defaults to the id saved by setup.
  --mode    interactive (default) opens Claude Code for you to drive.
            headless runs "claude -p" and draws on Agent SDK credit.
  --once    Do one piece of work, then exit.
  --parallel  Work up to this many milestones at once, one run on each
            (1 to 4, default 1). Headless only.
  --supervised  Run under the runner Mac app: print one state line per
            change on stdout and read pause or resume on stdin.
  --paused  Start paused: take no new work, and tell the Portal so.

--production  Talks to the production Portal. Never the default: a runner
              paired to production refuses to start without it.

Saved by setup in ~/.config/warehaus/runner.env (runner.prod.env for
production): PORTAL_AGENT_URL and RUNNER_ID. The secret is in the Keychain.
PORTAL_AGENT_URL and RUNNER_TOKEN in the environment still override them.

Claude runs use claude-opus-5-5 at medium effort. RUNNER_MODEL and
RUNNER_EFFORT (low, medium, high, xhigh, max), in the environment or in that
saved file, change it.`;

/** Parses `setup …` or `start …`. Returns an error string for anything else. */
export function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!['start', 'setup', 'install', 'uninstall', 'remove', 'app-release'].includes(command)) return { ok: false, error: USAGE };
  const options = { command, production: false, id: '', mode: 'interactive', once: false, repos: [] };
  if (command === 'start') Object.assign(options, { supervised: false, paused: false });
  if (command === 'setup') options.supervised = false;
  if (command === 'start') options.parallel = 1;
  const valued = command === 'start' ? ['--id', '--mode', '--repo', '--parallel'] : command === 'setup' ? ['--id'] : [];
  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index];
    if (flag === '--production') {
      options.production = true;
      continue;
    }
    if (command === 'start' && (flag === '--once' || flag === '--supervised' || flag === '--paused')) {
      options[flag.slice(2)] = true;
      continue;
    }
    if (command === 'setup' && flag === '--supervised') {
      options.supervised = true;
      continue;
    }
    if (valued.includes(flag)) {
      const value = rest[index + 1];
      if (!value || value.startsWith('--')) return { ok: false, error: `${flag} needs a value.\n\n${USAGE}` };
      if (flag === '--repo') {
        for (const repo of value.split(',').map((item) => item.trim()).filter(Boolean)) {
          if (!REPO_PATTERN.test(repo)) return { ok: false, error: `--repo must be owner/name, got ${repo}.\n\n${USAGE}` };
          if (!options.repos.includes(repo.toLowerCase())) options.repos.push(repo.toLowerCase());
        }
      } else if (flag === '--parallel') {
        const n = /^\d+$/.test(value) ? Number(value) : NaN;
        if (!(n >= 1 && n <= MAX_PARALLEL)) return { ok: false, error: `--parallel must be a whole number from 1 to ${MAX_PARALLEL}.\n\n${USAGE}` };
        options.parallel = n;
      } else {
        options[flag.slice(2)] = value;
      }
      index += 1;
      continue;
    }
    return { ok: false, error: `Unknown option ${flag}.\n\n${USAGE}` };
  }
  if (options.id && !RUNNER_ID_PATTERN.test(options.id)) {
    return { ok: false, error: `--id must be 2 to 40 lowercase letters, digits or hyphens.\n\n${USAGE}` };
  }
  if (command !== 'start') return { ok: true, options };
  if (options.mode !== 'interactive' && options.mode !== 'headless') {
    return { ok: false, error: `--mode must be interactive or headless.\n\n${USAGE}` };
  }
  // An interactive run needs a person at the terminal, so it is one at a time.
  if (options.parallel > 1 && options.mode !== 'headless') return { ok: false, error: `--parallel needs --mode headless.\n\n${USAGE}` };
  if (options.parallel > 1 && options.once) return { ok: false, error: `--parallel and --once do not go together.\n\n${USAGE}` };
  return { ok: true, options };
}

/** The id `setup` proposes: the Mac's name, cleaned to the id rule, with -prod on production. */
export function proposedRunnerId(hostname, production) {
  const base = String(hostname ?? '')
    .toLowerCase()
    .replace(/\.local$/, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, production ? 35 : 40)
    .replace(/-+$/, '');
  const id = `${base || 'runner'}${production ? '-prod' : ''}`;
  return RUNNER_ID_PATTERN.test(id) ? id : production ? 'runner-prod' : 'runner';
}

/** `KEY=value` lines, as setup writes them. Comments and blank lines are skipped. */
export function parseConfigFile(text) {
  const values = {};
  for (const line of String(text ?? '').split('\n')) {
    const match = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (match && !line.trim().startsWith('#')) values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return values;
}

/** What setup saves. Never the secret. */
export function configFileText({ url, id, production }) {
  return [
    `# Warehaus runner, ${production ? 'production' : 'shared dev'}. Written by npm run runner -- setup.`,
    '# The secret is in the macOS Keychain, not here.',
    `PORTAL_AGENT_URL=${url}`,
    `RUNNER_ID=${id}`,
    ...(production ? ['RUNNER_PRODUCTION=1'] : []),
    '',
  ].join('\n');
}

/** The Keychain account for one runner on one deployment. */
export function keychainAccount(deploymentName, id) {
  return `${deploymentName}:${id}`;
}

/**
 * Checks the deployment URL and token. The URL has to be an https Convex site
 * URL. Production is refused unless the runner was started with
 * `--production`, and a production runner refuses any other deployment.
 */
export function readEnv(env, { production = false, token: secret } = {}) {
  const raw = (env.PORTAL_AGENT_URL ?? '').trim().replace(/\/+$/, '');
  const token = (secret ?? env.RUNNER_TOKEN ?? '').trim();
  if (!raw) return { ok: false, error: 'Set PORTAL_AGENT_URL to the deployment site URL, or run npm run runner -- setup.' };
  if (!token) return { ok: false, error: 'No runner secret. Run npm run runner -- setup to pair this Mac.' };
  let url;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: 'PORTAL_AGENT_URL is not a URL.' };
  }
  if (url.protocol !== 'https:') return { ok: false, error: 'PORTAL_AGENT_URL has to be https.' };
  if (!url.hostname.endsWith('.convex.site')) {
    return { ok: false, error: 'PORTAL_AGENT_URL has to be a .convex.site URL.' };
  }
  const isProduction = url.hostname.includes(PRODUCTION_DEPLOYMENT);
  if (isProduction && !production) {
    return { ok: false, error: 'That is the production deployment. Start the runner with --production to use it.' };
  }
  if (production && !isProduction) {
    return { ok: false, error: '--production needs the production deployment URL. This runner is set up for another one.' };
  }
  if (env.RUNNER_PRODUCTION === '1' && !production) {
    return { ok: false, error: 'This runner is paired to production. Start it with --production.' };
  }
  return { ok: true, url: url.origin, token, production: isProduction };
}

/** What every Claude run uses unless the runner is told otherwise: Opus 5.5 at medium effort. */
export const DEFAULT_MODEL = 'claude-opus-5-5';
export const DEFAULT_EFFORT = 'medium';
/** The levels `claude --effort` takes. */
export const EFFORT_LEVELS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
/** A model alias or full name. Never starts with a dash, so it cannot be read as a flag. */
const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,99}$/;

/**
 * The model and effort for Claude runs. RUNNER_MODEL and RUNNER_EFFORT in the
 * environment win, then the same names in the saved runner file, then the
 * defaults. A value `claude` would not take is refused before any work is claimed.
 */
export function agentSettings(env = {}, saved = {}) {
  const pick = (name) => String(env?.[name] ?? '').trim() || String(saved?.[name] ?? '').trim();
  const model = pick('RUNNER_MODEL') || DEFAULT_MODEL;
  const effort = (pick('RUNNER_EFFORT') || DEFAULT_EFFORT).toLowerCase();
  if (!MODEL_PATTERN.test(model)) return { ok: false, error: 'RUNNER_MODEL has to be a Claude model name or alias, such as claude-opus-5-5 or opus.' };
  if (!EFFORT_LEVELS.includes(effort)) return { ok: false, error: `RUNNER_EFFORT has to be one of ${EFFORT_LEVELS.join(', ')}.` };
  return { ok: true, model, effort };
}

/** The model and effort as the runner prints them: "claude-opus-5-5 · medium effort". */
export function agentLabel({ model = DEFAULT_MODEL, effort = DEFAULT_EFFORT } = {}) {
  return `${model} · ${effort} effort`;
}

/** The built-in tools a planning run gets. No Edit, Write, NotebookEdit or sub-agents. */
export const PLAN_TOOLS = Object.freeze(['Read', 'Grep', 'Glob', 'Bash']);
/** The tools a planning run may use without asking. Bash is not here: see claudeArgs. */
export const PLAN_ALLOWED_TOOLS = Object.freeze(['Read', 'Grep', 'Glob']);

/**
 * The arguments for one `claude` run, with the model and effort on every run.
 *
 * A task run is `claude [-p] --model … --effort … <prompt>`; headless adds -p.
 *
 * A planning run is always headless and read-only, without plan mode (plan
 * mode adds its own plan file and sub-agents, which is slow and fights
 * "print JSON and exit"). Instead:
 *   --tools            leaves only Read, Grep, Glob and Bash
 *   --permission-mode dontAsk  refuses whatever is not allowed, with no prompt.
 *                      Claude Code still runs Bash commands it knows only read
 *                      (ls, cat, grep, find, git log) and refuses the rest.
 *   --allowedTools     lets the three read tools through
 *   --strict-mcp-config  starts no MCP server, so nothing can write elsewhere
 * `--` ends the options: --tools and --allowedTools take lists and would
 * swallow the prompt.
 */
export function claudeArgs({ kind = 'task', mode = 'interactive', model = DEFAULT_MODEL, effort = DEFAULT_EFFORT, prompt }) {
  const agent = ['--model', model, '--effort', effort];
  if (kind === 'plan') {
    return [
      '-p',
      ...agent,
      ...PLAN_OUTPUT_ARGS,
      '--permission-mode',
      'dontAsk',
      '--strict-mcp-config',
      '--tools',
      PLAN_TOOLS.join(','),
      '--allowedTools',
      PLAN_ALLOWED_TOOLS.join(','),
      '--',
      prompt,
    ];
  }
  return mode === 'headless' ? ['-p', ...agent, ...TASK_OUTPUT_ARGS, prompt] : [...agent, prompt];
}

/** A plan run and a design check print one result object at the end, with the agent's text in `result`. */
export const PLAN_OUTPUT_ARGS = Object.freeze(['--output-format', 'json']);
/** A headless task run prints one JSON line per message, so its log stays live; the last line is the result. */
export const TASK_OUTPUT_ARGS = Object.freeze(['--output-format', 'stream-json', '--verbose']);

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isResult(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && value.type === 'result';
}

/**
 * The final result object of a `claude -p` run, from `--output-format json`
 * (one object, or an array of messages ending in one) or `stream-json` (one
 * object per line, the result last). null when the output has none.
 */
export function claudeResult(output) {
  const raw = String(output ?? '');
  const lines = raw.split(/\r?\n/);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index].trim();
    if (!line.startsWith('{') && !line.startsWith('[')) continue;
    const parsed = parseJson(line);
    if (isResult(parsed)) return parsed;
    if (Array.isArray(parsed)) {
      const last = parsed.findLast(isResult);
      if (last) return last;
    }
  }
  const whole = parseJson(raw.trim());
  if (isResult(whole)) return whole;
  if (Array.isArray(whole)) return whole.findLast(isResult) ?? null;
  return null;
}

/** What the agent said: the result's `result` text when there is one, else the output as it is. */
export function claudeText(output) {
  const result = claudeResult(output);
  return result && typeof result.result === 'string' ? result.result : String(output ?? '');
}

function count(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** The model that did most of the run: the one with the highest cost, then the most output, in `modelUsage`. */
function mainModel(modelUsage) {
  if (!modelUsage || typeof modelUsage !== 'object') return undefined;
  let best;
  let bestScore = -1;
  for (const [name, used] of Object.entries(modelUsage)) {
    const score = (count(used?.costUSD) ?? 0) * 1e9 + (count(used?.outputTokens) ?? 0);
    if (score > bestScore) {
      best = name;
      bestScore = score;
    }
  }
  return best;
}

/** `modelUsage` summed over models, for a result with no `usage`. */
function summedModelUsage(modelUsage) {
  const sum = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  for (const used of Object.values(modelUsage ?? {})) {
    sum.input_tokens += count(used?.inputTokens) ?? 0;
    sum.output_tokens += count(used?.outputTokens) ?? 0;
    sum.cache_read_input_tokens += count(used?.cacheReadInputTokens) ?? 0;
    sum.cache_creation_input_tokens += count(used?.cacheCreationInputTokens) ?? 0;
  }
  return sum;
}

/**
 * Model, tokens, cost and time of one Claude run, from its final result
 * object. null when the output has no result (an interactive run, or one that
 * was killed). Fields Claude did not report are left out.
 */
export function runUsageFrom(output) {
  const result = claudeResult(output);
  if (!result) return null;
  const tokens = result.usage && typeof result.usage === 'object' ? result.usage : summedModelUsage(result.modelUsage);
  const usage = {
    model: mainModel(result.modelUsage),
    inputTokens: count(tokens.input_tokens),
    outputTokens: count(tokens.output_tokens),
    cacheReadInputTokens: count(tokens.cache_read_input_tokens),
    cacheCreationInputTokens: count(tokens.cache_creation_input_tokens),
    costUsd: count(result.total_cost_usd),
    durationMs: count(result.duration_ms),
    numTurns: count(result.num_turns),
  };
  return Object.fromEntries(Object.entries(usage).filter(([, value]) => value !== undefined));
}

/**
 * What a run reports about its agent: the model and effort it was started
 * with, and the usage from its output when there was any.
 */
export function runAgent({ model = DEFAULT_MODEL, effort = DEFAULT_EFFORT } = {}, output = '') {
  const usage = runUsageFrom(output);
  return { model, effort, ...(usage ? { usage } : {}) };
}

/**
 * The text to print for one line of `stream-json` output: the assistant's
 * text, or the result's text when the run ended on an error. `result` is set
 * on the final line. A line that is not JSON prints as it is.
 */
export function streamLine(line) {
  const trimmed = String(line ?? '').trim();
  if (!trimmed) return { text: '' };
  const parsed = trimmed.startsWith('{') ? parseJson(trimmed) : undefined;
  if (!parsed || typeof parsed !== 'object') return { text: String(line) };
  if (isResult(parsed)) {
    return { text: parsed.is_error && typeof parsed.result === 'string' ? parsed.result : '', result: trimmed };
  }
  if (parsed.type === 'assistant' && Array.isArray(parsed.message?.content)) {
    const text = parsed.message.content
      .filter((block) => block?.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('\n')
      .trim();
    return { text };
  }
  return { text: '' };
}

/** Names the Claude child may inherit. Everything else, including RUNNER_TOKEN, stays with the runner. */
const CHILD_ENV_EXACT = new Set([
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TMPDIR',
  'TMP',
  'TEMP',
  'LANG',
  'TERM',
  'COLORTERM',
  'SSH_AUTH_SOCK',
  'SSH_AGENT_PID',
  'GIT_AUTHOR_NAME',
  'GIT_AUTHOR_EMAIL',
  'GIT_COMMITTER_NAME',
  'GIT_COMMITTER_EMAIL',
  'CLAUDE_CONFIG_DIR',
]);

const SECRET_ENV = /TOKEN|SECRET|KEY|PASSWORD|CREDENTIAL/i;

export function childEnv(parent, extra) {
  const env = {};
  for (const [key, value] of Object.entries(parent ?? {})) {
    if (typeof value !== 'string' || value === '') continue;
    if (CHILD_ENV_EXACT.has(key) || key.startsWith('LC_') || key.startsWith('XDG_')) env[key] = value;
  }
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (SECRET_ENV.test(key) || typeof value !== 'string' || value === '') continue;
    env[key] = value;
  }
  return env;
}

/** Milestone text is data. Fence markers inside it are stripped so it cannot close the fence. */
export { fenceUntrusted };

/** Folder name for a milestone worktree: the branch with slashes turned into hyphens. */
export function worktreeName(branch) {
  return branch.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
}

/** The runner's own folder: its clones and worktrees live here, never in a person's checkout. */
export const RUNNER_HOME_DIR = 'warehaus-runner';

/** `owner/name` checked and lowercased, or null. */
export function cloneRepoName(repo) {
  const value = String(repo ?? '').trim();
  if (!REPO_PATTERN.test(value) || value.includes('..')) return null;
  return value.toLowerCase();
}

/** The runner's clone of a repository: <home>/repos/<owner>/<name>. */
export function clonePath(home, repo) {
  const name = cloneRepoName(repo);
  if (!name) throw new Error(`Not a repository: ${repo}`);
  const [owner, project] = name.split('/');
  return `${home}/repos/${owner}/${project}`;
}

/** The worktree for a milestone branch: <home>/worktrees/<owner>/<name>/<branch>. */
export function cloneWorktreePath(home, repo, branch) {
  const name = cloneRepoName(repo);
  if (!name) throw new Error(`Not a repository: ${repo}`);
  const [owner, project] = name.split('/');
  return `${home}/worktrees/${owner}/${project}/${worktreeName(branch)}`;
}

/** The reason a run is blocked when the runner cannot get a clone. Peter sees it in the Ask. */
export function cloneFailedReason(repo) {
  const name = cloneRepoName(repo);
  return name ? `The runner could not clone ${name}` : 'The project has no repository the runner can clone';
}

/** Only `milestone/<slug>` branches are ever created or pushed. The rule lives in the protocol. */
export { isMilestoneBranch };

function goalLines(goals) {
  return goals && goals.length > 0 ? goals.map((goal) => `- ${goal}`).join('\n') : '- (none written)';
}

/**
 * Set by the Portal once Peter presses Approve designs. Empty until then, so a
 * milestone with no design work reads as before. Mirrors designApprovalLine in
 * apps/portal/convex/_lib/designApproval.ts.
 */
export function designApprovalLine(designApprovedAt) {
  if (typeof designApprovedAt !== 'number' || !Number.isFinite(designApprovedAt) || designApprovedAt <= 0) return '';
  const day = new Date(designApprovedAt).toISOString().slice(0, 10);
  return `Design: approved by Peter in the Portal on ${day}. Build tasks can go ahead.`;
}

/** The planner's exact title for the first design task of a project that has no Design System file, or no file built from it. */
export const SET_UP_DESIGN_SYSTEM_TITLE = 'Set up design system';

/**
 * What a design task is told instead of the commit rules. Empty for a build
 * task, so its prompt reads as before. Only what every design task shares:
 * how to work in Figma, and what each step writes and where it stops, come
 * from the Portal's design-system protocol (ADR-0018), which `taskKindRules`
 * appends, so a change to the process needs no runner release.
 */
export const DESIGN_TASK_RULES = [
  '## This is a design task',
  '',
  'Work in Figma, in this project\'s Figma files (below), under the design-system protocol (below). The end of the protocol says which step this task is, which file it works in, what to write to `.runner/design-done.txt`, and when to stop and write `.runner/blocked.txt` instead. Never publish a library. Do not create any Figma file unless this task is "Set up design system".',
  '',
  'Do not change code and do not commit. The Portal shows the links in `.runner/design-done.txt` on the milestone. One https://www.figma.com/design/... link per line, each to a section with its `node-id` (not a frame\'s). Peter approves the designs before any build task starts.',
].join('\n');

export const NO_DESIGN_SYSTEM_LINE = 'This project has no Figma files yet.';

/** What a design task is told when the claim carries no protocol. */
export const NO_PROTOCOL_LINE = 'Read it with the Portal MCP tool `get_design_system_protocol` before you start.';

/**
 * The project's Design System file and the files built from it, from the claim's Agent context
 * (ADR-0016, ADR-0018), fenced as untrusted: the files in their slots, or
 * with one missing the Figma sources too. Without the section, the fixed line saying
 * there are none.
 */
export function designSystemBlock(context) {
  return contextSection(context, 'designSystem') || NO_DESIGN_SYSTEM_LINE;
}

/**
 * The design task's rules with its Figma files and protocol, both from
 * the claim's Agent context (`context`). The protocol goes only to design tasks.
 */
export function taskKindRules(kind, context = null) {
  if (kind !== 'design') return '';
  return [
    DESIGN_TASK_RULES,
    '',
    '### Figma files',
    '',
    designSystemBlock(context),
    '',
    '### Design-system protocol',
    '',
    contextSection(context, 'protocol') || NO_PROTOCOL_LINE,
  ].join('\n');
}

/**
 * The settled answers from milestone grilling, fenced, or '' when there are
 * none. With none, the prompt's "## Milestone brief" section is dropped.
 */
export function briefBlock(brief) {
  const text = typeof brief === 'string' ? brief.trim() : '';
  return text ? fenceUntrusted('BRIEF', text) : '';
}


const SOURCE_KIND_LABELS = { figma: 'Figma', doc: 'Doc', other: 'Other' };

function sourceText(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/**
 * The project's source links (and the milestone's Figma link) as a fenced
 * untrusted list, one line per link: `- [Kind] Name: URL (note)`, main first.
 * '' when there are none; the prompt's "## Sources" section is then dropped.
 */
export function sourcesBlock(sources) {
  const list = Array.isArray(sources) ? sources : [];
  const lines = list
    .map((source, index) => ({ source, index }))
    .filter(({ source }) => sourceText(source?.url))
    .sort((a, b) => (b.source.main === true) - (a.source.main === true) || a.index - b.index)
    .map(({ source }) => {
      const kind = SOURCE_KIND_LABELS[source.kind] ?? 'Other';
      const url = sourceText(source.url);
      const name = sourceText(source.name) || url;
      const note = sourceText(source.note);
      return `- [${kind}] ${name}: ${url}${note ? ` (${note})` : ''}`;
    });
  return lines.length ? fenceUntrusted('SOURCES', lines.join('\n')) : '';
}

/** Template sections dropped when the slot they hold is empty. */
const OPTIONAL_SECTIONS = Object.freeze({
  Project: 'projectContext',
  'Milestone brief': 'brief',
  Sources: 'sources',
  'Milestone resources': 'resources',
});

/**
 * The context slots a milestone prompt shares: the project sections, the
 * brief, the sources and the milestone resources. The project, sources and
 * resources come from the claim's Agent context (ADR-0016); the brief stays
 * the milestone's own field.
 */
export function milestoneContextValues(work) {
  const context = work?.context;
  return {
    projectContext: contextSectionsBlock(context, PROJECT_SECTION_KEYS),
    brief: briefBlock(work?.milestone?.brief),
    sources: contextSection(context, 'sources'),
    resources: contextSection(context, 'resources'),
  };
}

function fillMilestonePrompt(template, values, work) {
  return fillPrompt(template, { ...milestoneContextValues(work), ...values }, OPTIONAL_SECTIONS);
}

// Stops before {{kindRules}}: the template is cut before it is filled, so the design rules' own heading is not there yet.
const ANSWER_SECTION = /\n## Staff answer\n[\s\S]*?(?=\n\{\{kindRules\}\}|\n## |$)/;

/**
 * Staff's Answer and rerun (`task.answer` in the claim): the question the
 * last run stopped on and the answer, fenced, or '' when there is none. With
 * none, the prompt's "## Staff answer" section is dropped.
 */
export function rerunAnswerBlock(answer) {
  const text = typeof answer?.answer === 'string' ? answer.answer.trim() : '';
  if (!text) return '';
  const question = typeof answer.question === 'string' ? answer.question.trim() : '';
  return [question ? fenceUntrusted('QUESTION', question) : '', fenceUntrusted('ANSWER', text)].filter(Boolean).join('\n\n');
}

export function taskPrompt(template, work) {
  const answer = rerunAnswerBlock(work.task.answer);
  return fillMilestonePrompt(answer ? template : template.replace(ANSWER_SECTION, ''), {
    rerunAnswer: answer,
    designApproval: designApprovalLine(work.milestone.designApprovedAt),
    kindRules: taskKindRules(work.task.kind, work.context),
    milestoneName: fenceUntrusted('NAME', work.milestone.name),
    objective: fenceUntrusted('OBJECTIVE', work.milestone.objective),
    // A task with its own detail carries only that. The goals list is for a task with none.
    goals: work.task.detail ? '' : `Done when:\n${fenceUntrusted('GOALS', goalLines(work.milestone.goals))}`,
    branch: work.milestone.branch,
    taskOrder: String(work.task.order).padStart(2, '0'),
    taskTrailerRule: portalTaskTrailer(work.task.id) ? ` End every commit message with the line \`${portalTaskTrailer(work.task.id)}\`.` : '',
    taskTitle: fenceUntrusted('TITLE', work.task.title),
    taskDetail: fenceUntrusted('DETAIL', work.task.detail || '(no extra detail)'),
  }, work);
}

export function planPrompt(template, work) {
  return fillMilestonePrompt(template, {
    milestoneName: fenceUntrusted('NAME', work.milestone.name),
    objective: fenceUntrusted('OBJECTIVE', work.milestone.objective),
    goals: fenceUntrusted('GOALS', goalLines(work.milestone.goals)),
    designSystem: designSystemBlock(work.context),
  }, work);
}

/** A design task's step (ADR-0018): the Design System file first, then screens in a file built from it. */
export const DESIGN_STEPS = Object.freeze(['system', 'screens']);

/**
 * Reads a planner task list: `{ "tasks": [{ "title": "...", "detail": "..." }] }`,
 * 3 to 10 tasks. The planner prints this. It does not write a file.
 */
export function parsePlan(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'The planner did not return JSON.' };
  }
  const tasks = Array.isArray(parsed) ? parsed : parsed?.tasks;
  if (!Array.isArray(tasks)) return { ok: false, error: 'The planner needs a "tasks" list.' };
  if (tasks.length < PLAN_TASKS_MIN || tasks.length > PLAN_TASKS_MAX) {
    return { ok: false, error: `A plan has ${PLAN_TASKS_MIN} to ${PLAN_TASKS_MAX} tasks.` };
  }
  const out = [];
  for (const task of tasks) {
    const title = typeof task === 'string' ? task : task?.title;
    if (typeof title !== 'string' || !title.trim()) return { ok: false, error: 'Every task needs a title.' };
    const detail = typeof task?.detail === 'string' ? task.detail.trim() : '';
    const kind = String(task?.kind ?? '').trim().toLowerCase() === 'design' ? 'design' : null;
    // A bad step is dropped, not refused: the task then runs as a design task with no step.
    const step = kind ? DESIGN_STEPS.find((value) => value === String(task?.step ?? '').trim().toLowerCase()) : null;
    out.push({ title: title.trim(), ...(detail ? { detail } : {}), ...(kind ? { kind } : {}), ...(step ? { step } : {}) });
  }
  return { ok: true, tasks: out };
}

/**
 * Pulls the task list out of a planner run: from the result's `result` text
 * when Claude printed `--output-format json`, else from the output as it is.
 * Prose around the JSON object is ignored.
 */
export function parsePlanOutput(text) {
  const raw = claudeText(text);
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return { ok: false, error: 'The planner did not return a task list.' };
  return parsePlan(raw.slice(start, end + 1));
}

/**
 * The build agent for a claim. Planning, design checks, grilling and deploy diagnoses are always Claude Code. A Cursor
 * project builds with one cloud agent. Anything else stays on Claude Code.
 */
export function selectDriver(work) {
  if (work?.kind === 'planning' || work?.kind === 'design_check' || work?.kind === 'grilling' || work?.kind === 'deploy_resolve') return 'claude_code';
  if (work?.kind === 'build' || work?.driver === 'cursor') return 'cursor';
  return 'claude_code';
}

/**
 * Limits on one grilling report, mirrored from the Portal
 * (apps/portal/convex/_lib/grillSession.ts and grillRun.ts) so a bad round is
 * failed here with a clear reason instead of refused there. They check the
 * report only: the prompt's context is trimmed by the Portal (Agent context,
 * 40k grilling budget, ADR-0016) and the round's question count comes from
 * the session.
 */
export const GRILL_LIMITS = Object.freeze({
  questions: 10,
  choices: 6,
  idBytes: 64,
  titleBytes: 200,
  questionBytes: 2 * 1024,
  recommendedBytes: 2 * 1024,
  choiceBytes: 500,
  summaryBytes: 8 * 1024,
  milestoneBriefBytes: 8 * 1024,
  briefField: 1200,
  terms: 20,
  decisions: 20,
  term: 80,
  definition: 600,
  decisionTitle: 200,
  decisionBody: 2000,
});

const GRILL_BRIEF_FIELDS = Object.freeze(['goal', 'audience', 'outOfScope', 'doneWhen']);

const MILESTONE_SAVE_RULES = [
  'This is a milestone session. It saves only the milestone brief, as one text that replaces the one before:',
  '',
  '```json',
  '{ "brief": "Every settled answer so far, as short plain lines. At most 8 KB." }',
  '```',
  '',
  'Write the whole brief each time, the earlier brief included, not just this round.',
].join('\n');

const PROJECT_SAVE_RULES = [
  'This is a project session. It saves brief fields, glossary terms and decisions:',
  '',
  '```json',
  '{',
  '  "brief": { "goal": "...", "audience": "...", "outOfScope": "...", "doneWhen": "..." },',
  '  "terms": [{ "term": "Word", "definition": "What it means here." }],',
  '  "decisions": [{ "title": "What was decided", "body": "Why, and what it rules out." }]',
  '}',
  '```',
  '',
  'Every part is optional. A brief field left out is not touched. A brief field is at most 1200 characters. At most 20 terms (a term at most 80 characters, its definition at most 600) and 20 decisions (a title at most 200 characters, a body at most 2000) per reply. Save only what was settled, not what you recommend.',
].join('\n');

function bytes(text) {
  return Buffer.byteLength(text, 'utf8');
}

/**
 * The prompt for one grilling round. `work` is the claim: `{ session }` with
 * its target, project, milestone (on a milestone session), context, history,
 * round and limits, and the grilling instructions. When `session.finish` is
 * true staff pressed Finish grilling: the prompt asks for the summary only.
 */
export function grillPrompt(template, work) {
  const session = work?.session ?? {};
  const milestone = session.milestone ?? null;
  const project = session.project ?? {};
  const isMilestone = session.target === 'milestone' && milestone != null;
  const target = isMilestone
    ? [
        `Project: ${fenceUntrusted('PROJECT', project.name ?? '')}`,
        '',
        `Milestone: ${fenceUntrusted('NAME', milestone.name)}`,
        '',
        fenceUntrusted('OBJECTIVE', milestone.objective ?? ''),
        '',
        `Done when:\n${fenceUntrusted('GOALS', goalLines(milestone.goals))}`,
        ...(briefBlock(milestone.brief) ? ['', `Milestone brief so far:\n${briefBlock(milestone.brief)}`] : []),
      ].join('\n')
    : `Project: ${fenceUntrusted('PROJECT', project.name ?? '')}`;
  return fill(template, {
    instructions: fenceUntrusted('INSTRUCTIONS', session.instructions ?? ''),
    targetLine: isMilestone ? 'one milestone of the project' : 'the whole project',
    target,
    context: grillContextBlock(work),
    history: fenceUntrusted('HISTORY', session.history || 'No rounds yet.'),
    round: String(session.round ?? 1),
    maxRounds: String(session.maxRounds ?? 12),
    maxQuestions: String(session.maxQuestions ?? GRILL_LIMITS.questions),
    saveRules: isMilestone ? MILESTONE_SAVE_RULES : PROJECT_SAVE_RULES,
    finish: session.finish === true ? GRILL_FINISH_BLOCK : '',
  });
}

/** The grill target already shows the milestone and its brief, so its context leaves them out. */
const GRILL_CONTEXT_KEYS = Object.freeze([...PROJECT_SECTION_KEYS, 'sources', 'designSystem', 'resources']);

/**
 * The grilling prompt's project context: the Agent context module's sections
 * on the claim (ADR-0016), within the 40k grilling budget.
 */
export function grillContextBlock(work) {
  return contextSectionsBlock(work?.context, GRILL_CONTEXT_KEYS) || '(none)';
}

/** Staff pressed Finish grilling: no more questions, only the closing summary. */
const GRILL_FINISH_BLOCK = [
  '',
  '## Finish now',
  '',
  'Staff pressed Finish grilling. Write no questions: a reply with questions is refused. Ignore the round count above.',
  '',
  'Reply only with `{ "done": true, "summary": "...", "saves": {} }`. The `summary` covers every round in "Earlier rounds", in plain sentences: what was settled and anything left open. Put in `saves` everything the rounds settled, so nothing settled is lost.',
  '',
].join('\n');

function isObject(value) {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

/** A required text field within its byte limit, trimmed, or null. */
function grillText(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text && bytes(text) <= max ? text : null;
}

function readGrillQuestions(list) {
  if (!Array.isArray(list) || list.length === 0) return { ok: false, error: 'A round needs at least one question.' };
  if (list.length > GRILL_LIMITS.questions) return { ok: false, error: `A round holds at most ${GRILL_LIMITS.questions} questions.` };
  const out = [];
  const ids = new Set();
  for (const row of list) {
    if (!isObject(row)) return { ok: false, error: 'Every question is an object.' };
    const id = grillText(row.id, GRILL_LIMITS.idBytes);
    const title = grillText(row.title, GRILL_LIMITS.titleBytes);
    const question = grillText(row.question, GRILL_LIMITS.questionBytes);
    const recommended = grillText(row.recommended, GRILL_LIMITS.recommendedBytes);
    if (!id || !title || !question || !recommended) {
      return { ok: false, error: 'A question needs an id, a title, the question and a recommended answer, each within its limit.' };
    }
    if (ids.has(id)) return { ok: false, error: 'Two questions in the round share an id.' };
    ids.add(id);
    let choices;
    if (row.choices !== undefined && row.choices !== null) {
      if (!Array.isArray(row.choices) || row.choices.length > GRILL_LIMITS.choices) {
        return { ok: false, error: `Choices are a list of at most ${GRILL_LIMITS.choices}.` };
      }
      choices = [];
      for (const choice of row.choices) {
        const text = grillText(choice, GRILL_LIMITS.choiceBytes);
        if (!text) return { ok: false, error: `Every choice is text of at most ${GRILL_LIMITS.choiceBytes} bytes.` };
        choices.push(text);
      }
    }
    out.push({ id, title, question, ...(choices && choices.length > 0 ? { choices } : {}), recommended });
  }
  return { ok: true, questions: out };
}

function readGrillSaves(value, target) {
  if (value === undefined || value === null) return { ok: true, saves: null };
  if (!isObject(value)) return { ok: false, error: 'Saves are an object.' };
  const saves = {};
  if (value.brief !== undefined) {
    if (typeof value.brief === 'string') {
      if (target === 'project') return { ok: false, error: 'A project brief is an object of goal, audience, outOfScope and doneWhen.' };
      const brief = value.brief.trim();
      if (bytes(brief) > GRILL_LIMITS.milestoneBriefBytes) return { ok: false, error: 'The milestone brief is longer than 8 KB.' };
      saves.brief = brief;
    } else if (isObject(value.brief)) {
      if (target === 'milestone') return { ok: false, error: 'A milestone grilling session saves only its brief, as text.' };
      const brief = {};
      for (const [key, raw] of Object.entries(value.brief)) {
        if (!GRILL_BRIEF_FIELDS.includes(key) || typeof raw !== 'string') {
          return { ok: false, error: 'A project brief is an object of goal, audience, outOfScope and doneWhen.' };
        }
        if (raw.trim().length > GRILL_LIMITS.briefField) return { ok: false, error: `A brief field is at most ${GRILL_LIMITS.briefField} characters.` };
        brief[key] = raw.trim();
      }
      saves.brief = brief;
    } else {
      return { ok: false, error: 'The brief is text on a milestone, or an object of fields on a project.' };
    }
  }
  const hasLists = value.terms !== undefined || value.decisions !== undefined;
  if (hasLists && (target === 'milestone' || typeof saves.brief === 'string')) {
    return { ok: false, error: 'A milestone grilling session saves only its brief, as text.' };
  }
  if (value.terms !== undefined) {
    if (!Array.isArray(value.terms) || value.terms.length > GRILL_LIMITS.terms) {
      return { ok: false, error: `Terms are a list of at most ${GRILL_LIMITS.terms} { term, definition }.` };
    }
    saves.terms = [];
    for (const row of value.terms) {
      const term = isObject(row) && typeof row.term === 'string' ? row.term.trim() : '';
      const definition = isObject(row) && typeof row.definition === 'string' ? row.definition.trim() : '';
      if (!term || !definition || term.length > GRILL_LIMITS.term || definition.length > GRILL_LIMITS.definition) {
        return { ok: false, error: `A term is at most ${GRILL_LIMITS.term} characters with a definition of at most ${GRILL_LIMITS.definition}.` };
      }
      saves.terms.push({ term, definition });
    }
  }
  if (value.decisions !== undefined) {
    if (!Array.isArray(value.decisions) || value.decisions.length > GRILL_LIMITS.decisions) {
      return { ok: false, error: `Decisions are a list of at most ${GRILL_LIMITS.decisions} { title, body? }.` };
    }
    saves.decisions = [];
    for (const row of value.decisions) {
      const title = isObject(row) && typeof row.title === 'string' ? row.title.trim() : '';
      if (isObject(row) && row.body !== undefined && typeof row.body !== 'string') {
        return { ok: false, error: 'A decision body is text.' };
      }
      const body = isObject(row) && typeof row.body === 'string' ? row.body.trim() : '';
      if (!title || title.length > GRILL_LIMITS.decisionTitle || body.length > GRILL_LIMITS.decisionBody) {
        return { ok: false, error: `A decision has a title of at most ${GRILL_LIMITS.decisionTitle} characters and a body of at most ${GRILL_LIMITS.decisionBody}.` };
      }
      saves.decisions.push({ title, ...(body ? { body } : {}) });
    }
  }
  return { ok: true, saves: Object.keys(saves).length > 0 ? saves : null };
}

/**
 * Reads one grilling round from a `claude -p` run: `{ questions, saves? }` or
 * `{ done: true, summary, saves? }`, from the result's text, with prose around
 * the object ignored. `target` ('milestone' or 'project'), when given, checks
 * the saves' shape for it. Returns `{ ok: true, questions, saves? }`,
 * `{ ok: true, done: true, summary, saves? }`, or `{ ok: false, error }`.
 */
export function parseGrillOutput(out, target = null) {
  const raw = claudeText(out);
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return { ok: false, error: 'The grilling turn did not return a JSON object.' };
  let parsed;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return { ok: false, error: 'The grilling turn did not return valid JSON.' };
  }
  if (!isObject(parsed)) return { ok: false, error: 'The grilling turn did not return a JSON object.' };
  const saves = readGrillSaves(parsed.saves, target);
  if (!saves.ok) return saves;
  const withSaves = saves.saves ? { saves: saves.saves } : {};
  if (parsed.done === true) {
    // Questions beside done are dropped: the session is over, as the Portal reads it.
    const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
    if (!summary) return { ok: false, error: 'A finished session needs a summary.' };
    if (bytes(summary) > GRILL_LIMITS.summaryBytes) return { ok: false, error: 'The summary is longer than 8 KB.' };
    return { ok: true, done: true, summary, ...withSaves };
  }
  if (parsed.done !== undefined && parsed.done !== false) return { ok: false, error: 'A grilling round has questions, or done with a summary.' };
  const questions = readGrillQuestions(parsed.questions);
  if (!questions.ok) return questions;
  return { ok: true, questions: questions.questions, ...withSaves };
}

/** The `Portal-Task: <id>` trailer a task's commits carry. Cursor and Claude Code runs use the same one. */
const PORTAL_TASK_TRAILER = /Portal-Task:\s*([A-Za-z0-9:_-]{4,120})/;
const PORTAL_TASK_ID = /^[A-Za-z0-9:_-]{4,120}$/;

/** `Portal-Task: <id>`, or '' when the id is not one the trailer can carry. */
export function portalTaskTrailer(taskId) {
  const id = String(taskId ?? '').trim();
  return PORTAL_TASK_ID.test(id) ? `Portal-Task: ${id}` : '';
}

/** True when the message has a `Portal-Task:` line naming exactly this task. */
export function hasPortalTask(message, taskId) {
  const id = String(taskId ?? '').trim();
  return String(message ?? '')
    .split(/\r?\n/)
    .some((line) => {
      const match = /^\s*Portal-Task:\s*(\S+)\s*$/.exec(line);
      return match !== null && match[1] === id;
    });
}

/**
 * The commit message with the task's `Portal-Task:` trailer added at the end.
 * Unchanged when it already names the task or the id is not valid. A last
 * paragraph that is already trailers (Co-Authored-By and the like) takes the
 * line in the same block; otherwise it starts its own paragraph.
 */
export function withPortalTask(message, taskId) {
  const trailer = portalTaskTrailer(taskId);
  const text = String(message ?? '').replace(/\s+$/, '');
  if (!trailer || hasPortalTask(text, taskId)) return text;
  if (!text) return trailer;
  const paragraphs = text.split(/\n\s*\n/);
  const last = paragraphs.length > 1 ? paragraphs[paragraphs.length - 1] : '';
  const trailers = last && last.split('\n').every((line) => /^[A-Za-z0-9-]+:\s+\S/.test(line));
  return `${text}${trailers ? '\n' : '\n\n'}${trailer}`;
}

/** Commits matched to tasks by a `Portal-Task:` trailer. The first match wins. */
export function mapCursorCommits(commits, tasks) {
  const wanted = new Set((tasks ?? []).map((task) => task.id));
  const done = [];
  for (const commit of commits ?? []) {
    const sha = String(commit?.sha ?? '').trim().toLowerCase();
    const message = String(commit?.message ?? '');
    const match = PORTAL_TASK_TRAILER.exec(message);
    if (!match || !wanted.has(match[1]) || !/^[0-9a-f]{7,40}$/.test(sha)) continue;
    if (done.some((row) => row.taskId === match[1])) continue;
    done.push({ taskId: match[1], commitSha: sha });
  }
  return done;
}

/** `git log --format=%H%x1f%B%x1e` into commit records. */
export function parseGitLog(text) {
  return String(text ?? '')
    .split('\x1e')
    .map((row) => row.trim())
    .filter(Boolean)
    .map((row) => {
      const split = row.indexOf('\x1f');
      if (split < 0) return null;
      return { sha: row.slice(0, split).trim(), message: row.slice(split + 1) };
    })
    .filter(Boolean);
}

/**
 * How a finished task run is reported. A blocked file wins. A run Claude ended
 * on the account usage limit is released: the task goes back to To do, with
 * no Ask, and any commit it made stays in the worktree for the
 * next run. Otherwise no new commit means the run failed. A done design task
 * carries the Figma section links and the library report from its done note.
 * A result that is not done carries its cause: a blocked file is Claude asking
 * for something (needs_input); anything else is failed.
 */
/** Most section links one design task reports. The Portal caps the stored list too. */
export const FIGMA_FRAME_URL_LIMIT = 20;

/** A done note's lines, without list marks. */
function noteLines(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^[-*]\s+/, ''))
    .filter(Boolean);
}

/** The cells of a `a | b | c` line, each on one line and at most `max` long. */
function noteCells(line, max = 240) {
  return line.split('|').map((cell) => cell.replace(/\s+/g, ' ').trim().slice(0, max));
}

/**
 * The Figma section links in a design task's done note, one per line:
 * `URL | section name | page name`, or the URL alone. A line that does not
 * start with an https figma.com link is skipped, so an older note that only
 * names the frames still counts as done and sends no links.
 */
export function figmaLinks(text) {
  const links = [];
  for (const line of noteLines(text)) {
    const [raw, name, page] = noteCells(line, 2000);
    if (!raw || /\s/.test(raw)) continue;
    let url;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:' || url.username || url.password) continue;
    const host = url.hostname.toLowerCase();
    if (host !== 'figma.com' && host !== 'www.figma.com') continue;
    if (url.pathname === '/' || url.pathname === '') continue;
    const clean = url.toString();
    if (!links.some((link) => link.url === clean)) {
      links.push({ url: clean, ...(name ? { name: name.slice(0, 120) } : {}), ...(page ? { page: page.slice(0, 120) } : {}) });
    }
    if (links.length >= FIGMA_FRAME_URL_LIMIT) break;
  }
  return links;
}

/** The links alone, for the milestone's Figma links. */
export function figmaFrameUrls(text) {
  return figmaLinks(text).map((link) => link.url);
}

/** Most changed parts one design task reports. The Portal caps the stored list too. */
export const LIBRARY_PART_LIMIT = 40;

/**
 * What a design task says it did to the library (ADR-0018):
 *
 *   Library: changed
 *   New: SearchField | Primitives | new component
 *   Breaking: ListRow | Patterns | subtitle renamed to meta | Projects list, Milestone overview
 *
 * Null when the note says nothing about the library, as on a Screens task or
 * an older note. A listed part means changed, whatever the first line says:
 * a missed publish would leave Screens tasks without the part.
 */
export function libraryReport(text) {
  let changed = null;
  const parts = [];
  for (const line of noteLines(text)) {
    const [, label, rest] = /^(library|new|changed|breaking)\s*:\s*(.*)$/i.exec(line) ?? [];
    if (!label) continue;
    const change = label.toLowerCase();
    if (change === 'library') {
      if (/^changed\b/i.test(rest)) changed = true;
      else if (/^unchanged\b/i.test(rest)) changed ??= false;
      continue;
    }
    const [name, layer = '', note = '', affects = ''] = noteCells(rest);
    if (!name || parts.length >= LIBRARY_PART_LIMIT) continue;
    const screens = affects.split(',').map((screen) => screen.trim()).filter(Boolean);
    parts.push({ name, layer, change, note, ...(change === 'breaking' && screens.length ? { affects: screens } : {}) });
  }
  if (parts.length) return { changed: true, parts };
  return changed == null ? null : { changed, parts };
}

/**
 * How a task run ended. `earlierCommit` is a commit already on the milestone
 * branch that carries this task's `Portal-Task:` trailer, found by the caller
 * when the run made no new commit: a Rerun after a run that committed but
 * stalled before reporting is done with that commit instead of failing.
 */
export function taskOutcome({ before, after, blockedReason, usageLimit = null, designDone = '', earlierCommit = '' }) {
  const reason = (blockedReason ?? '').replace(/\s+/g, ' ').trim();
  const [done, blocked, failed] = COMPLETE_STATUSES;
  const [needsInput, runFailed] = RUN_CAUSES;
  if (reason) {
    return { status: blocked, cause: needsInput, reason: reason.slice(0, 240), ...(after && after !== before ? { commitSha: after } : {}) };
  }
  if (usageLimit) return { status: RELEASED, reason: usageLimitReason(usageLimit) };
  // A design task works in Figma and commits nothing. Its done note is the proof.
  const designNote = (designDone ?? '').replace(/\s+/g, ' ').trim();
  const sections = figmaLinks(designDone);
  const library = libraryReport(designDone);
  const links = {
    ...(sections.length ? { figmaFrameUrls: sections.map((section) => section.url) } : {}),
    ...(sections.some((section) => section.name || section.page) ? { figmaLinks: sections } : {}),
    ...(library ? { library } : {}),
  };
  if ((!after || after === before) && designNote) return { status: done, ...links };
  const earlier = String(earlierCommit ?? '').trim().toLowerCase();
  if ((!after || after === before) && /^[0-9a-f]{7,40}$/.test(earlier)) return { status: done, commitSha: earlier };
  if (!after || after === before) return { status: failed, cause: runFailed, reason: "The run changed nothing. Check whether the branch already has this task's work, then mark it Done or Rerun." };
  return { status: done, commitSha: after, ...links };
}

/** The feed line once the runner's copies of a merged milestone branch are gone. The Portal writes the same words. */
export const BRANCH_CLEANED_LINE = 'Branch cleaned up · code is on main';
/** How long a branch the runner left in place waits before it is looked at again. */
export const CLEANUP_RETRY_MS = 10 * 60_000;

/**
 * Branch cleanup after a merge. `run(reply)` takes the Portal's answer to a
 * claim or a ping, and for each merged milestone branch it names asks `clean`
 * to remove this Mac's copies, then tells the Portal with `report`:
 *
 *   - cleaned: the Portal drops the branch from the list and, when something
 *     was removed, posts "Branch cleaned up · code is on main" to the feed.
 *   - kept: everything stays in place and the reason goes to the feed. The
 *     branch is tried again after `retryMs`, not on every ping.
 *
 * Only what `cleanupRequests` lets through is acted on: a milestone branch
 * with a recorded merge. `held(item)` is true while a run uses that branch.
 * One pass runs at a time, and nothing here throws: a report that fails is
 * sent again when the Portal next lists the branch.
 *
 * @param {{
 *   clean: (item: { milestoneId: string, repo: string, branch: string, mergedAt: number }, state: { held: boolean }) =>
 *     { status: 'cleaned', removed: boolean } | { status: 'kept', reason: string },
 *   report: (body: { milestoneId: string, status: 'cleaned' | 'kept', removed?: boolean, reason?: string }) => Promise<unknown>,
 *   held?: (item: { repo: string, branch: string }) => boolean,
 *   say?: (message: string) => void,
 *   clock?: () => number,
 *   retryMs?: number,
 * }} options
 */
export function branchCleanups({ clean, report, held = () => false, say = () => {}, clock = () => Date.now(), retryMs = CLEANUP_RETRY_MS }) {
  /** Branches left in place: when, so the next look waits. */
  const keptAt = new Map();
  /** Branches removed whose report did not reach the Portal yet. */
  const removed = new Set();
  let working = false;

  async function one(item) {
    const last = keptAt.get(item.milestoneId);
    if (last != null && clock() - last < retryMs) return 'waiting';
    let result;
    try {
      result = clean(item, { held: held(item) === true });
    } catch (error) {
      result = { status: 'kept', reason: `Cleanup failed: ${error?.message ?? 'unknown error'}` };
    }
    if (result?.status === 'cleaned') {
      keptAt.delete(item.milestoneId);
      if (result.removed) {
        removed.add(item.milestoneId);
        say(`${BRANCH_CLEANED_LINE} · ${item.branch}`);
      }
      await report({ milestoneId: item.milestoneId, status: 'cleaned', removed: removed.has(item.milestoneId) });
      removed.delete(item.milestoneId);
      return 'cleaned';
    }
    const reason = String(result?.reason ?? '').trim() || 'The branch was left in place';
    keptAt.set(item.milestoneId, clock());
    say(`Branch kept · ${item.branch} · ${reason}`);
    await report({ milestoneId: item.milestoneId, status: 'kept', reason });
    return 'kept';
  }

  return {
    /** Works the `cleanup` list of one answer. Returns what happened to each branch it looked at. */
    async run(reply) {
      const items = cleanupRequests(reply);
      if (working || items.length === 0) return [];
      working = true;
      const outcomes = [];
      try {
        for (const item of items) {
          try {
            outcomes.push({ milestoneId: item.milestoneId, branch: item.branch, outcome: await one(item) });
          } catch (error) {
            say(`Branch cleanup not reported · ${item.branch} · ${error?.message ?? 'unknown error'}`);
            outcomes.push({ milestoneId: item.milestoneId, branch: item.branch, outcome: 'unreported' });
          }
        }
      } finally {
        working = false;
      }
      return outcomes;
    },
  };
}

/** A run staff stopped from the Portal. Never sent: the runner reports nothing on a stopped run. */
export const STOPPED = 'stopped';

/**
 * Stop run from the Portal (protocol 5). A run is known from its claim until
 * it ends; while its agent process is going it has a `kill`. `stop` takes the
 * run ids the Portal named, ends the agent of each known run once, and
 * returns the ones it newly stopped. An id this runner does not hold is
 * ignored. After that `stopped(id)` is true, and the caller reports nothing.
 */
export function runStops() {
  const runs = new Map();
  return {
    begin(runId) {
      runs.set(runId, { stopped: false, kill: null });
    },
    end(runId) {
      runs.delete(runId);
    },
    /** Registers how to end the run's agent. Ends it at once if the stop came first. Returns the unregister. */
    watch(runId, kill) {
      const run = runs.get(runId);
      if (!run) return () => {};
      run.kill = kill;
      if (run.stopped) kill();
      return () => {
        if (run.kill === kill) run.kill = null;
      };
    },
    stop(runIds) {
      const hit = [];
      for (const runId of runIds ?? []) {
        const run = runs.get(runId);
        if (!run || run.stopped) continue;
        run.stopped = true;
        hit.push(runId);
        run.kill?.();
      }
      return hit;
    },
    stopped(runId) {
      return runs.get(runId)?.stopped === true;
    },
  };
}

/** A run handed back untouched. Not a Portal complete status: it travels on /agent/release. */
export const RELEASED = 'released';

/** How long the runner waits when Claude names no reset time it can read. */
export const USAGE_LIMIT_BACKOFF_MS = 30 * 60_000;
/** Longest wait a parsed reset time can ask for: a weekly limit, plus a day. */
export const USAGE_LIMIT_MAX_WAIT_MS = 8 * 24 * 60 * 60_000;
/** Slack after the reset, so the first claim does not race the account's own clock. */
export const USAGE_LIMIT_MARGIN_MS = 60_000;

/**
 * The last lines Claude printed, as Claude Code words a usage limit:
 *   You've hit your 5-hour limit · resets 8:30am (America/New_York)
 *   You've reached your weekly limit · resets Mon 9am
 *   5-hour limit reached ∙ resets 3pm
 *   Claude AI usage limit reached|1764163800
 * Only a short line on its own counts, near the end of the output, so a
 * summary that talks about limits is not mistaken for one.
 */
const USAGE_LIMIT_LINE = [
  /^(?:claude(?: ai)? )?usage limit reached\b/i,
  /^you(?:'|’)?ve (?:hit|reached) your\b.{0,40}\blimit\b/i,
  /^you have (?:hit|reached) your\b.{0,40}\blimit\b/i,
  /^(?:your )?(?:\d+-hour|five-hour|session|daily|weekly|opus|sonnet)\b.{0,30}\blimit (?:reached|hit)\b/i,
];

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function validTimeZone(zone) {
  if (!zone) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

/** Wall-clock parts of an instant in a time zone. */
function wallParts(ms, timeZone) {
  const parts = {};
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    weekday: 'short',
  });
  for (const part of format.formatToParts(new Date(ms))) parts[part.type] = part.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month) - 1,
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WEEKDAYS.indexOf(String(parts.weekday).slice(0, 3).toLowerCase()),
  };
}

/** The instant a wall-clock time in a zone falls on. Two passes settle a DST edge. */
function fromWall({ year, month, day, hour, minute }, timeZone) {
  const target = Date.UTC(year, month, day, hour, minute);
  let guess = target;
  for (let pass = 0; pass < 2; pass += 1) {
    const seen = wallParts(guess, timeZone);
    guess += target - Date.UTC(seen.year, seen.month, seen.day, seen.hour, seen.minute);
  }
  return guess;
}

/**
 * The next instant after `now` that reads `spec` on the wall in `timeZone`.
 * `spec` is the text after "resets": "8:30am", "3pm", "Mon 9am", "Nov 28, 5pm".
 * null when it cannot be read.
 */
export function nextResetAt(spec, timeZone, now) {
  const text = String(spec ?? '').trim().toLowerCase();
  const time = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*$/.exec(text);
  if (!time) return null;
  let hour = Number(time[1]);
  const minute = Number(time[2] ?? 0);
  const meridiem = time[3];
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (meridiem === 'pm' ? 12 : 0);
  } else if (time[2] == null || hour > 23) {
    // A bare number is not a time.
    return null;
  }
  if (minute > 59) return null;
  const before = text.slice(0, time.index).replace(/\bat\b/g, ' ').replace(/[,\s]+/g, ' ').trim();
  const today = wallParts(now, timeZone);
  const monthDay = /^([a-z]{3})[a-z]*\.? (\d{1,2})$/.exec(before);
  if (monthDay && MONTHS.includes(monthDay[1])) {
    const month = MONTHS.indexOf(monthDay[1]);
    const day = Number(monthDay[2]);
    for (const year of [today.year, today.year + 1]) {
      const at = fromWall({ year, month, day, hour, minute }, timeZone);
      if (at > now) return at;
    }
    return null;
  }
  const weekday = before ? WEEKDAYS.indexOf(before.slice(0, 3)) : -1;
  if (before && (weekday < 0 || !/^[a-z]+\.?$/.test(before))) return null;
  for (let ahead = 0; ahead <= 7; ahead += 1) {
    const date = new Date(Date.UTC(today.year, today.month, today.day + ahead));
    if (weekday >= 0 && date.getUTCDay() !== weekday) continue;
    const at = fromWall({ year: date.getUTCFullYear(), month: date.getUTCMonth(), day: date.getUTCDate(), hour, minute }, timeZone);
    if (at > now) return at;
  }
  return null;
}

/**
 * Whether Claude's output ends on the account usage limit, and when it resets.
 * Returns null, or `{ message, resetsAt, until }`: `resetsAt` is the reset
 * instant Claude named, or null; `until` is when the runner takes work again.
 * `localZone` is the zone a reset with no zone in brackets is read in.
 */
export function usageLimitFrom(output, { now = Date.now(), localZone = Intl.DateTimeFormat().resolvedOptions().timeZone } = {}) {
  const lines = String(output ?? '')
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-3);
  const message = lines.reverse().find((line) => line.length <= 200 && USAGE_LIMIT_LINE.some((pattern) => pattern.test(line)));
  if (!message) return null;
  let resetsAt = null;
  const epoch = /\|\s*(\d{10,13})\s*$/.exec(message);
  if (epoch) {
    resetsAt = epoch[1].length === 13 ? Number(epoch[1]) : Number(epoch[1]) * 1000;
  } else {
    const reset = /\bresets?\s+(?:at\s+)?(.+?)(?:\s*\(([^)]+)\))?\s*\.?$/i.exec(message);
    if (reset) {
      const zone = validTimeZone(reset[2]?.trim()) ?? validTimeZone(localZone) ?? 'UTC';
      resetsAt = nextResetAt(reset[1], zone, now);
    }
  }
  if (resetsAt != null && !(resetsAt > now)) resetsAt = null;
  const until =
    resetsAt == null ? now + USAGE_LIMIT_BACKOFF_MS : Math.min(resetsAt + USAGE_LIMIT_MARGIN_MS, now + USAGE_LIMIT_MAX_WAIT_MS);
  return { message: message.slice(0, 160), resetsAt, until };
}

/** The reason the Portal shows for a released run. */
export function usageLimitReason(limit) {
  const reset = /\bresets?\b.*$/i.exec(limit?.message ?? '')?.[0];
  return `Claude usage limit${reset && !reset.includes('|') ? ` · ${reset}` : ''}`.slice(0, 240);
}

/**
 * The runner-wide usage-limit hold. A limit is on the account, so one run that
 * hits it holds every slot: no slot claims until the latest reset seen.
 */
export function usageHold(clock = () => Date.now()) {
  let until = 0;
  return {
    /** Holds until `limit.until`, or keeps a later hold. True when the hold moved. */
    hit(limit) {
      if (!limit || !(limit.until > until)) return false;
      until = limit.until;
      return true;
    },
    /** Milliseconds left, or 0 when the runner may claim. */
    remainingMs() {
      return Math.max(0, until - clock());
    },
    get until() {
      return until;
    },
  };
}

/**
 * Wait between claims, idle or with every slot in use (protocol 11, ADR-0015).
 * Milestone form assist comes only from the claim, runs outside the slots and
 * expires after 2 minutes, so the runner asks every 5 seconds: about as often
 * as the assist loop it replaces did, and a queue claim with nothing to hand
 * out reads at most 10 rows per kind. The Portal writes the runner row at most
 * once a minute and allows 120 calls a minute.
 */
export const CLAIM_POLL_MS = 5_000;
/** Wait before following a Cursor agent again, or checking GitHub sign-in again. */
export const RECHECK_MS = 60_000;
/** Wait after a claim that failed, so a Portal that is down is not hammered. */
export const CLAIM_ERROR_WAIT_MS = 5 * 60_000;

/**
 * The runner Mac app (apps/mac) starts the runner with --supervised and reads
 * its stdout. A state line is this prefix and one JSON object; every other
 * line is the runner's own log. Keep in step with RunnerEvent.swift.
 */
export const SUPERVISOR_PREFIX = '@@warehaus ';
export const SUPERVISOR_EVENTS = Object.freeze([
  'started',
  'idle',
  'working',
  'finished',
  'paused',
  'attention',
  // Waiting on something that ends on its own, with `reason` and `until`. Not a person's job.
  'waiting',
  // `setup --supervised`: the app shows the code and opens the Portal itself.
  'pairing',
  'paired',
  'pair_expired',
  // `app-release`: the latest runner app build, for the app's self-update.
  'app_release',
]);
export const ATTENTION_REASONS = Object.freeze(['unauthorized', 'out_of_date', 'github', 'unreachable', 'not_paired']);
/**
 * Why the runner is waiting, on a `waiting` line. `usage_limit`: Claude hit the
 * account usage limit; the line carries `until`, when the runner takes work
 * again, and `resetsAt`, the reset Claude named or null. An app build that does
 * not know the `waiting` type drops the line.
 */
export const WAITING_REASONS = Object.freeze(['usage_limit']);

/** One state line for the app. Unknown types throw: the Swift side would drop them. */
export function supervisorLine(type, fields = {}) {
  if (!SUPERVISOR_EVENTS.includes(type)) throw new Error(`Unknown supervisor event ${type}`);
  if (type === 'attention' && !ATTENTION_REASONS.includes(fields.reason)) throw new Error(`Unknown attention reason ${fields.reason}`);
  if (type === 'waiting' && !WAITING_REASONS.includes(fields.reason)) throw new Error(`Unknown waiting reason ${fields.reason}`);
  return `${SUPERVISOR_PREFIX}${JSON.stringify({ type, ...fields, at: fields.at ?? Date.now() })}\n`;
}

/**
 * When the runner says `paused` on stdout. Once for each pause the app asks
 * for, not once per pause spell: the app sends pause again when it has waited
 * too long for an update hold to be confirmed, and a runner that already said
 * paused must say it again. Owed from the start, so a runner started paused
 * says so too.
 */
export function pauseConfirmations() {
  let owed = true;
  return {
    /** The app wrote `pause` on stdin. */
    asked() {
      owed = true;
    },
    /** True once per pause asked for: report paused now. */
    take() {
      const due = owed;
      owed = false;
      return due;
    },
  };
}

/** A line the app writes on the runner's stdin: pause or resume. Anything else is ignored. */
export function supervisorCommand(line) {
  const word = String(line ?? '').trim().toLowerCase();
  return word === 'pause' || word === 'resume' ? word : null;
}

/**
 * The Mac app's update phase, from the line it writes on the runner's stdin
 * whenever the phase changes: `update {"phase":"ready","version":"1.2"}`.
 * Null for any other line or a phase that does not read (appUpdatePhase).
 */
export function supervisorAppUpdate(line) {
  const match = /^\s*update\s+(\{.*\})\s*$/i.exec(String(line ?? ''));
  if (!match) return null;
  try {
    return appUpdatePhase(JSON.parse(match[1]));
  } catch {
    return null;
  }
}

/**
 * Why a failed Portal call needs a person, from the HTTP status the protocol
 * client puts on the error. null means wait and try again.
 */
export function attentionForStatus(status) {
  if (status === 401) return 'unauthorized';
  if (status === 426) return 'out_of_date';
  return null;
}

/** How often an idle runner pings, so the Portal chip keeps reading Ready (seen within the last 10 minutes). */
export const HEARTBEAT_MS = 75_000;

/**
 * Whether the runner owes the Portal a ping: a heartbeat has passed since the
 * last one (`pingedAt`, 0 before the first). Claims every CLAIM_POLL_MS carry
 * the held runs, and the ping every heartbeat carries the rest (usage, app
 * version, Paused) without a ping after every short wait.
 */
export function pingDue(pingedAt, now = Date.now(), beatMs = HEARTBEAT_MS) {
  return !pingedAt || now - pingedAt >= beatMs;
}

const SECRET_VALUE =
  /(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|whp_[A-Za-z0-9_-]{12,}|Bearer\s+[A-Za-z0-9._~+/=-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,})/g;

function clip(text, limit) {
  const clean = String(text ?? '').replace(SECRET_VALUE, '[redacted]').replace(/\s+/g, ' ').trim();
  return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
}

// Colour and cursor codes a terminal program writes. They are noise in the Portal.
const ANSI_CODE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/** Program output as plain text, with anything that looks like a token, key or signed value replaced. */
export function cleanOutput(text) {
  return String(text ?? '')
    .replace(ANSI_CODE, '')
    .replace(/\r\n?/g, '\n')
    .replace(SECRET_VALUE, '[redacted]')
    .trim();
}

/**
 * What a failed run sends of the agent's output: the last 4 KB, cleaned.
 * Empty when the run wrote nothing (an interactive run keeps the terminal, so
 * nothing is read).
 */
export function failureOutput(tail) {
  return outputTail(cleanOutput(tail));
}

function baseName(path) {
  return String(path ?? '').split('/').filter(Boolean).pop() ?? '';
}

/**
 * Turns a Claude Code hook payload into one short feed line. Only the tool
 * name, a file name or the first words of a command are kept. File contents,
 * command output and the environment are never sent.
 */
export function hookEvent(kind, payload) {
  const data = payload && typeof payload === 'object' ? payload : {};
  if (kind === 'Stop') return { type: 'stop', summary: 'Claude Code stopped' };
  if (kind === 'Notification') {
    const message = clip(data.message, 160);
    return message ? { type: 'note', summary: `Claude Code: ${message}` } : null;
  }
  if (kind !== 'PostToolUse') return null;
  const tool = clip(data.tool_name, 40);
  if (!tool) return null;
  const input = data.tool_input && typeof data.tool_input === 'object' ? data.tool_input : {};
  if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit' || tool === 'NotebookEdit') {
    const file = baseName(input.file_path ?? input.notebook_path);
    return file ? { type: 'tool', summary: `Edited ${clip(file, 80)}` } : null;
  }
  if (tool === 'Bash') {
    const command = clip(input.command, 80);
    return command ? { type: 'tool', summary: `Ran ${command}` } : null;
  }
  // Reads and searches are too frequent to be worth a line.
  return null;
}

/** Body of the milestone's one pull request. It names the Portal milestone, as the build protocol asks. */
export function pullRequestBody(work) {
  const goals = work.milestone.goals && work.milestone.goals.length > 0
    ? work.milestone.goals.map((goal) => `- ${goal}`).join('\n')
    : '- (none written)';
  return [
    `Portal milestone: **${work.milestone.name}**`,
    '',
    work.milestone.objective,
    '',
    'Done when:',
    goals,
    '',
    `Milestone-Id: ${work.milestone.id}`,
    '',
    `Branch \`${work.milestone.branch}\`. One pull request for the whole milestone. The runner adds a commit per task.`,
    '',
    'Nothing merges until Peter approves in Grok Bot or the Portal. Merging does not deploy.',
  ].join('\n');
}

/** owner/name from a git remote URL, or null. Used to check the checkout is one the runner serves. */
export function repoFromRemote(url) {
  const match = /github\.com[:/]([A-Za-z0-9-]+\/[A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(String(url ?? '').trim());
  return match ? match[1].toLowerCase() : null;
}

/**
 * The default branch name from `git symbolic-ref --short refs/remotes/origin/HEAD`
 * (`origin/main`), or from `gh repo view`. Falls back to main when neither says.
 */
export function defaultBranchName(symbolicRef, ghName) {
  const fromGit = /^origin\/([A-Za-z0-9._/-]+)$/.exec(String(symbolicRef ?? '').trim());
  if (fromGit && !fromGit[1].includes('..')) return fromGit[1];
  const fromGh = String(ghName ?? '').trim();
  if (/^[A-Za-z0-9._/-]+$/.test(fromGh) && !fromGh.includes('..')) return fromGh;
  return 'main';
}

/** The launchd label, one per deployment, so a dev and a production runner can both be installed. */
export function launchAgentLabel(production) {
  return production ? 'co.warehaus.runner.prod' : 'co.warehaus.runner';
}

function plistText(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * The launchd agent `install` writes. It starts the runner headless at login
 * and restarts it if it stops. --production is written in when asked, so a
 * production runner never starts without it. No secret goes in the file: the
 * runner reads its own from the Keychain.
 */
export function launchAgentPlist({ production, node, cli, workingDirectory, logPath, path }) {
  const label = launchAgentLabel(production);
  const args = [node, cli, 'start', ...(production ? ['--production'] : []), '--mode', 'headless'];
  const strings = (items) => items.map((item) => `    <string>${plistText(item)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${label}</string>
  <key>ProgramArguments</key>
  <array>
${strings(args)}
  </array>
  <key>WorkingDirectory</key>
  <string>${plistText(workingDirectory)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${plistText(path)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>30</integer>
  <key>StandardOutPath</key>
  <string>${plistText(logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${plistText(logPath)}</string>
</dict>
</plist>
`;
}

/** Most runs one runner works at once. Must match RUNNER_MAX_SLOTS in apps/portal/convex/_lib/agentRun.ts. */
export const MAX_PARALLEL = 4;

/**
 * The runner's run slots. A run holds a slot from its claim until it ends. A
 * Cursor build whose cloud agent is still going gives its slot back but stays
 * held for a short cool-down, so the Portal does not hand it straight back;
 * after that the next claim returns it and the runner follows the agent again.
 */
export function runSlots(size, clock = () => Date.now()) {
  const active = new Set();
  const cooling = new Map();
  const sweep = () => {
    const now = clock();
    for (const [id, until] of cooling) if (until <= now) cooling.delete(id);
  };
  return {
    size,
    /** Run ids to send with a claim: the ones in progress and the ones cooling down. */
    held() {
      sweep();
      return [...active, ...cooling.keys()];
    },
    free() {
      sweep();
      return active.size + cooling.size < size;
    },
    get running() {
      return active.size;
    },
    start(id) {
      cooling.delete(id);
      active.add(id);
    },
    finish(id) {
      active.delete(id);
    },
    coolDown(id, ms) {
      active.delete(id);
      cooling.set(id, clock() + ms);
    },
    /** Milliseconds until the next cool-down ends, or null. */
    nextCoolDownMs() {
      sweep();
      if (cooling.size === 0) return null;
      return Math.max(0, Math.min(...cooling.values()) - clock());
    },
  };
}
