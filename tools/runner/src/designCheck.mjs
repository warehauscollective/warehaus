// The Product Design Lead check as a runner job (protocol 6, decision 0021).
//
// The runner starts the milestone branch's build against shared dev, opens a
// headless Chrome on it, and starts Claude Code, read-only, to screenshot the
// screens the milestone touches (src/designCapture.mjs) and compare them
// with the Figma screens through the Figma connection. Claude prints the
// result; the runner checks it against the files on disk and reports it.
//
// This file is the rules, with nothing started from it except the two process
// helpers at the end. cli.mjs puts the steps in order.

import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import {
  DESIGN_CHECK_FINDING_MAX,
  DESIGN_CHECK_FRAMES,
  DESIGN_CHECK_MAX_FINDINGS,
  DESIGN_CHECK_MAX_SCREENS,
  DESIGN_CHECK_SCREENSHOT_MAX_BYTES,
  designCheckReport,
} from '../../../packages/runner-protocol/index.mjs';
import { childEnv, claudeText, cloneRepoName, DEFAULT_EFFORT, DEFAULT_MODEL, designSystemLinkBlock, DEV_DEPLOYMENT, fenceUntrusted, parseConfigFile, PLAN_OUTPUT_ARGS, PRODUCTION_DEPLOYMENT, sourcesBlock } from './lib.mjs';
import { contextSection, fill } from './promptFill.mjs';

/** Why a check could not run. The Portal shows the line after "Design check could not run ·". */
export const DESIGN_CHECK_REASONS = Object.freeze({
  noSetup: 'This runner has no Runner setup for the repository',
  branchPreview: 'The design check waits for the branch preview link',
  noTarget: 'The Runner setup names no local preview and no design check URL',
  noChrome: 'This runner has no Chrome to take the screenshots',
  install: 'The install failed, so the build did not start',
  portBusy: 'The design check port is in use on this runner',
  noBuild: 'The build did not start',
  signIn: 'The design check could not sign in to the build',
  noResult: 'The design check did not return a result',
});

/** The old setup file for one repository: <home>/design-check/<owner>/<name>.env. Read for one release when the Runner setup is missing (src/runnerSetup.mjs). */
export function designCheckSetupPath(home, repo) {
  const name = cloneRepoName(repo);
  return name ? join(home, 'design-check', `${name}.env`) : null;
}

/** Where the build is served when the setup names no URL. The Portal's auth trusts this origin. */
export const DESIGN_CHECK_DEFAULT_URL = 'http://127.0.0.1:3110';
const DEFAULT_INSTALL = 'npm install';
const DEFAULT_START = 'node scripts/dev-app.mjs portal';
const DEFAULT_SIGN_IN_PATH = '/api/auth/sign-in/email';
const DEFAULT_THEME_STORAGE = 'warehaus-theme';

/** The settings the runner reads for itself. Every other line of the setup file is the build's environment. */
const SETUP_KEYS = Object.freeze([
  'DESIGN_CHECK_URL',
  'DESIGN_CHECK_INSTALL',
  'DESIGN_CHECK_START',
  'DESIGN_CHECK_EMAIL',
  'DESIGN_CHECK_PASSWORD',
  'DESIGN_CHECK_SIGN_IN_PATH',
  'DESIGN_CHECK_THEME_STORAGE',
]);

/** The build's own address, when the setup file names it, follows the design check URL. */
const SITE_URL_KEYS = Object.freeze(['NEXT_PUBLIC_SITE_URL', 'SITE_URL', 'BETTER_AUTH_URL']);

/** A command line as a program and its arguments. No shell reads it. */
function words(value) {
  return String(value ?? '').trim().split(/\s+/).filter(Boolean);
}

/**
 * Whether a value from the setup file points at production. The build under
 * check talks to shared dev only: a Convex host that is not shared dev, the
 * production deployment's name anywhere, or a `prod:` deployment is refused.
 */
export function pointsAtProduction(key, value) {
  const text = String(value ?? '').trim().toLowerCase();
  if (!text) return false;
  if (text.includes(PRODUCTION_DEPLOYMENT)) return true;
  if (key === 'CONVEX_DEPLOYMENT') return text !== `dev:${DEV_DEPLOYMENT}`;
  for (const host of text.match(/[a-z0-9.-]+\.convex\.(?:cloud|site)/g) ?? []) {
    if (host !== `${DEV_DEPLOYMENT}.convex.cloud` && host !== `${DEV_DEPLOYMENT}.convex.site`) return true;
  }
  return false;
}

/**
 * Reads the setup file's text into what the check needs, or says why it
 * cannot be used. The message never repeats a value from the file.
 */
export function designCheckSetup(text) {
  const values = parseConfigFile(text);
  const fail = (error) => ({ ok: false, error });
  for (const [key, value] of Object.entries(values)) {
    if (pointsAtProduction(key, value)) return fail(`The design check setup points at production in ${key}. Only shared dev ${DEV_DEPLOYMENT} is used`);
  }
  let url;
  try {
    url = new URL(values.DESIGN_CHECK_URL || DESIGN_CHECK_DEFAULT_URL);
  } catch {
    return fail('DESIGN_CHECK_URL in the design check setup is not a URL');
  }
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) && /^[0-9]+$/.test(url.port);
  if (!local || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    return fail('DESIGN_CHECK_URL in the design check setup is a local address with a port, like http://127.0.0.1:3110');
  }
  const install = words(values.DESIGN_CHECK_INSTALL ?? DEFAULT_INSTALL);
  const start = words(values.DESIGN_CHECK_START || DEFAULT_START);
  const signInPath = values.DESIGN_CHECK_SIGN_IN_PATH || DEFAULT_SIGN_IN_PATH;
  if (!signInPath.startsWith('/') || signInPath.startsWith('//')) return fail('DESIGN_CHECK_SIGN_IN_PATH in the design check setup is a path on the build');
  const email = values.DESIGN_CHECK_EMAIL ?? '';
  const password = values.DESIGN_CHECK_PASSWORD ?? '';
  if (Boolean(email) !== Boolean(password)) return fail('The design check setup needs both DESIGN_CHECK_EMAIL and DESIGN_CHECK_PASSWORD, or neither');
  const env = {};
  for (const [key, value] of Object.entries(values)) {
    if (!SETUP_KEYS.includes(key) && value !== '') env[key] = value;
  }
  const origin = url.origin;
  for (const key of SITE_URL_KEYS) if (key in env) env[key] = origin;
  return {
    ok: true,
    setup: {
      url: origin,
      port: Number(url.port),
      install,
      start,
      email,
      password,
      signInPath,
      themeStorage: values.DESIGN_CHECK_THEME_STORAGE ?? DEFAULT_THEME_STORAGE,
      env,
    },
  };
}

/** The setup for a repository from this runner's home, or why there is none. */
export function loadDesignCheckSetup(home, repo, read = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null)) {
  const path = designCheckSetupPath(home, repo);
  const text = path ? read(path) : null;
  if (text == null) return { ok: false, error: DESIGN_CHECK_REASONS.noSetup };
  return designCheckSetup(text);
}

/**
 * The environment of the build's server: the few names any child gets (never
 * the runner's own secret), the setup file's lines, and the port.
 */
export function buildEnv(parent, setup) {
  return { ...childEnv(parent, {}), ...setup.env, PORT: String(setup.port), PORTAL_PORT: String(setup.port) };
}

/**
 * What the agent's process is told about the check, beside the usual names:
 * where the browser, the build and the screenshots are. No secret is here,
 * and childEnv drops any name that looks like one.
 */
export function captureEnv({ browserPort, setup, out }) {
  return {
    DESIGN_CHECK_BROWSER: String(browserPort),
    DESIGN_CHECK_BASE_URL: setup.url,
    DESIGN_CHECK_OUT: out,
    DESIGN_CHECK_THEME_STORAGE: setup.themeStorage,
  };
}

/** The URL to screenshot for a path on the build. Anything off the build is refused. */
export function captureTarget(baseUrl, path) {
  const route = String(path ?? '');
  if (!route.startsWith('/') || route.startsWith('//') || route.includes('\\')) throw new Error('--path is a path on the build, like /projects.');
  const base = new URL(String(baseUrl ?? ''));
  const url = new URL(route, base);
  if (url.origin !== base.origin) throw new Error('--path is a path on the build, like /projects.');
  return url.toString();
}

/** The four screenshot files of one screen, by frame id. */
export function capturePaths(out, screen) {
  return Object.fromEntries(DESIGN_CHECK_FRAMES.map((frame) => [frame.id, join(out, `${screen}-${frame.id}.png`)]));
}

/** Where the check keeps its files in the worktree. `.runner/` is ignored by git. */
export const DESIGN_CHECK_DIR = join('.runner', 'design-check');
/** The capture command the agent runs, from the worktree. */
export const CAPTURE_COMMAND = `node ${join(DESIGN_CHECK_DIR, 'capture.mjs')}`;

/** The built-in tools a design check gets. No Edit, Write, NotebookEdit or sub-agents. */
export const DESIGN_CHECK_TOOLS = Object.freeze(['Read', 'Grep', 'Glob', 'Bash']);
/** The Figma connection's read tools. Nothing that writes to the file. */
export const DESIGN_CHECK_FIGMA_TOOLS = Object.freeze([
  'mcp__figma__whoami',
  'mcp__figma__create_session',
  'mcp__figma__get_screenshot',
  'mcp__figma__get_metadata',
  'mcp__figma__get_design_context',
  'mcp__figma__get_variable_defs',
]);
/** What a design check may use without asking: reading, the capture command, the diff, and Figma's read tools. */
export const DESIGN_CHECK_ALLOWED_TOOLS = Object.freeze([
  'Read',
  'Grep',
  'Glob',
  `Bash(${CAPTURE_COMMAND}:*)`,
  'Bash(git diff:*)',
  'Bash(git log:*)',
  ...DESIGN_CHECK_FIGMA_TOOLS,
]);

/**
 * The arguments for the check's `claude` run. Always headless, like planning:
 * `dontAsk` refuses whatever is not allowed, with no prompt. Unlike planning
 * it keeps the Mac's MCP servers, because the comparison reads Figma.
 */
export function designCheckArgs({ model = DEFAULT_MODEL, effort = DEFAULT_EFFORT, prompt }) {
  return [
    '-p',
    '--model',
    model,
    '--effort',
    effort,
    ...PLAN_OUTPUT_ARGS,
    '--permission-mode',
    'dontAsk',
    '--tools',
    DESIGN_CHECK_TOOLS.join(','),
    '--allowedTools',
    DESIGN_CHECK_ALLOWED_TOOLS.join(','),
    '--',
    prompt,
  ];
}

/** The check's prompt. Milestone text is fenced as untrusted data, as in every prompt. */
export function designCheckPrompt(template, work, { defaultBranch = 'main', signedIn = false } = {}) {
  const goals = work.milestone.goals?.length ? work.milestone.goals.map((goal) => `- ${goal}`).join('\n') : '- (none written)';
  const links = (work.check?.figmaFrameUrls ?? []).filter((url) => typeof url === 'string' && url.trim());
  // A Portal that predates the task list sends none: findings then name no task.
  const tasks = (Array.isArray(work.check?.tasks) ? work.check.tasks : [])
    .filter((task) => Number.isInteger(task?.number) && typeof task?.title === 'string')
    .map((task) => {
      const commit = typeof task.commit === 'string' && /^[0-9a-f]{7,40}$/i.test(task.commit) ? ` · commit ${task.commit.slice(0, 12)}` : '';
      return `${String(task.number).padStart(2, '0')} · ${task.kind === 'design' ? 'Design' : 'Build'} · ${task.title.replace(/\s+/g, ' ').trim()}${commit}`;
    });
  return fill(template, {
    milestoneName: fenceUntrusted('NAME', work.milestone.name),
    objective: fenceUntrusted('OBJECTIVE', work.milestone.objective),
    goals: fenceUntrusted('GOALS', goals),
    figmaLinks: fenceUntrusted('FIGMA', links.length ? links.join('\n') : '(none stored on the milestone)'),
    // The project's source links, then the milestone's Figma link. An older Portal sends them on the milestone only.
    sources: sourcesBlock(work.check?.sources ?? work.milestone?.sources) || fenceUntrusted('SOURCES', '(none stored on the project)'),
    // The Agent context's design-system section (ADR-0016); an older Portal sends it on the milestone.
    designSystem: contextSection(work.context, 'designSystem') || designSystemLinkBlock(work.milestone),
    tasks: fenceUntrusted('TASKS', tasks.length ? tasks.join('\n') : '(none listed)'),
    iteration: String(work.check?.iteration ?? 1),
    branch: work.milestone.branch,
    defaultBranch,
    capture: CAPTURE_COMMAND,
    outDir: DESIGN_CHECK_DIR,
    session: signedIn ? 'The browser is signed in as a staff member.' : 'The browser is not signed in.',
    maxScreens: String(DESIGN_CHECK_MAX_SCREENS),
    maxFindings: String(DESIGN_CHECK_MAX_FINDINGS),
    findingMax: String(DESIGN_CHECK_FINDING_MAX),
  });
}

function oneLine(value, max = 200) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

/**
 * Reads what the check printed: one JSON object, the last thing it said (the
 * result's `result` text with `--output-format json`, else stdout as it is).
 *
 *   { "result": "pass" | "fail", "screens": [...], "findings": [...] }
 *   { "error": "why the comparison could not be made" }
 *
 * Returns `{ ok: true, result, screens, findings }`, or `{ ok: false, error }`
 * for a check that could not run. Whether the screenshots exist is checked
 * after, against the disk: see designCheckShots.
 */
export function parseDesignCheckOutput(text) {
  const raw = claudeText(text);
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return { ok: false, error: DESIGN_CHECK_REASONS.noResult };
  let parsed;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return { ok: false, error: DESIGN_CHECK_REASONS.noResult };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, error: DESIGN_CHECK_REASONS.noResult };
  const reason = oneLine(parsed.error);
  if (reason) return { ok: false, error: reason };
  if (parsed.result === undefined) return { ok: false, error: DESIGN_CHECK_REASONS.noResult };
  // The screenshots are not the agent's to claim. Stand-ins let the one shape check run; the disk decides later.
  const screens = Array.isArray(parsed.screens) ? parsed.screens : [];
  const standIns = screens.flatMap((row) => DESIGN_CHECK_FRAMES.map((frame) => ({ screen: row?.screen, frame: frame.id })));
  const checked = designCheckReport({ result: parsed.result, screens, findings: parsed.findings ?? [], screenshots: standIns });
  if (!checked.ok) return { ok: false, error: checked.error };
  return { ok: true, result: checked.report.result, screens: checked.report.screens, findings: checked.report.findings };
}

/**
 * The screenshot files of every screen the result names: four each, there,
 * not empty and not over the size the Portal takes. Returns
 * `{ ok: true, shots: [{ screen, frame, file }] }` or `{ ok: false, error }`.
 */
export function designCheckShots(out, screens, size = (file) => (existsSync(file) ? statSync(file).size : 0)) {
  const shots = [];
  for (const { screen } of screens) {
    const files = capturePaths(out, screen);
    for (const frame of DESIGN_CHECK_FRAMES) {
      const bytes = size(files[frame.id]);
      if (!bytes) return { ok: false, error: `The screenshot of ${screen} at ${frame.label} was not taken` };
      if (bytes > DESIGN_CHECK_SCREENSHOT_MAX_BYTES) return { ok: false, error: `The screenshot of ${screen} at ${frame.label} is too large` };
      shots.push({ screen, frame: frame.id, file: files[frame.id] });
    }
  }
  return { ok: true, shots };
}

/** The feed line as screenshots land: "Screenshots taken · 4 of 4". Null until a screen has all four. */
export function screenshotsLine(count) {
  const frames = DESIGN_CHECK_FRAMES.length;
  if (!Number.isInteger(count) || count < frames) return null;
  const whole = count - (count % frames);
  return `Screenshots taken · ${whole} of ${whole}`;
}

/** The result as the runner logs it. */
export function resultLine(result, findings) {
  if (result === 'pass') return 'Design check passed';
  return `Design check failed · ${findings.length} ${findings.length === 1 ? 'finding' : 'findings'}`;
}

// ── Processes ────────────────────────────────────────────────────────────

/** Whether something already listens on a local port. */
export function portInUse(port, host = '127.0.0.1') {
  return new Promise((done) => {
    const socket = createConnection({ port, host });
    const finish = (busy) => {
      socket.destroy();
      done(busy);
    };
    socket.setTimeout(1_000, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

/**
 * Starts a program in its own process group and keeps the end of its output.
 * The event loop stays free, so signs of life keep going while it runs.
 * Returns `{ exited, tail(), stop() }`; `exited` resolves with the exit code,
 * and `stop()` ends the whole group (a dev server starts children of its own).
 */
export function startProcess(command, args, { cwd, env, keep = 4_000 }) {
  const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let tail = '';
  const note = (chunk) => {
    tail = (tail + String(chunk)).slice(-keep);
  };
  child.stdout?.on('data', note);
  child.stderr?.on('data', note);
  let ended = false;
  const exited = new Promise((done) => {
    child.on('error', () => {
      ended = true;
      done(127);
    });
    child.on('close', (code) => {
      ended = true;
      done(code ?? 1);
    });
  });
  function signal(name) {
    if (ended || !child.pid) return;
    try {
      process.kill(-child.pid, name);
    } catch {
      child.kill(name);
    }
  }
  function stop() {
    signal('SIGTERM');
    const timer = setTimeout(() => signal('SIGKILL'), 5_000);
    timer.unref();
    exited.then(() => clearTimeout(timer));
  }
  return { exited, tail: () => tail, stop, ended: () => ended };
}

/**
 * Waits for the build to answer on its URL. True once any page answers below
 * 500; false when the server exits first or `timeoutMs` passes.
 */
export async function waitForBuild(url, server, { timeoutMs = 240_000, stepMs = 1_000, fetchImpl = globalThis.fetch } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server.ended()) return false;
    try {
      const answer = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
      if (answer.status < 500) return true;
    } catch {
      // Not up yet.
    }
    await new Promise((done) => setTimeout(done, stepMs));
  }
  return false;
}
