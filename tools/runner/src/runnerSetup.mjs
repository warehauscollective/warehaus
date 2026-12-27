// Runner setup: everything a runner needs to preview and design-check one
// repository (milestone Runner setup per project). It has two halves:
//
// - the Setup recipe, `.warehaus/runner.json` at the repository root, read
//   from the milestone branch so a milestone can add or fix it. It holds what
//   is not secret: the app folder, the install and start commands, the URL,
//   public env values, the names of the secret keys it needs, the design
//   check target, and a "no preview" switch.
// - the Runner secrets, `~/warehaus-runner/setup/<owner>/<repo>.env` on one
//   runner Mac, with that repository's secret values. Nothing secret is
//   committed or stored in Convex.
//
// For one release the old design check file,
// `~/warehaus-runner/design-check/<owner>/<repo>.env`, is still read when the
// new setup is missing. Then that fallback goes.
//
// This file reads files only. It never installs or starts anything, and no
// message it returns repeats a value from either file.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertPreviewTarget } from '../../../scripts/preview-pr.mjs';
import { designCheckSetup, designCheckSetupPath, pointsAtProduction } from './designCheck.mjs';
import { cloneRepoName, parseConfigFile, PRODUCTION_DEPLOYMENT } from './lib.mjs';

/** The Setup recipe, relative to the repository root. */
export const RECIPE_PATH = join('.warehaus', 'runner.json');
/** Where the runner's chosen port goes in `start`, `url` and env values. */
export const PORT_PLACEHOLDER = '{port}';
/** The repository whose setup keeps the shared dev only guard, whatever its recipe says. */
export const PORTAL_REPO = 'warehauscollective/warehaus';
/** The design check target that means "the link the Portal stores on the milestone". */
export const BRANCH_PREVIEW = 'branch-preview';
/** The design check's sign-in, read from the Runner secrets. Both or neither. */
export const SIGN_IN_KEYS = Object.freeze(['DESIGN_CHECK_EMAIL', 'DESIGN_CHECK_PASSWORD']);

const DEFAULT_SIGN_IN_PATH = '/api/auth/sign-in/email';
/** The build's own address, when the env names it, follows the URL the runner serves it on. */
const SITE_URL_KEYS = Object.freeze(['NEXT_PUBLIC_SITE_URL', 'SITE_URL', 'BETTER_AUTH_URL']);
const KEY_PATTERN = /^[A-Z_][A-Z0-9_]*$/;
const RECIPE_FIELDS = Object.freeze(['folder', 'install', 'start', 'url', 'env', 'secrets', 'designCheck', 'noPreview']);
const DESIGN_CHECK_FIELDS = Object.freeze(['url', 'port', 'signInPath', 'themeStorage']);

/** The Runner secrets file for one repository: <home>/setup/<owner>/<name>.env. */
export function runnerSecretsPath(home, repo) {
  const name = cloneRepoName(repo);
  return name ? join(home, 'setup', `${name}.env`) : null;
}

/** A command line as a program and its arguments. No shell reads it. */
function words(value) {
  return String(value ?? '').trim().split(/\s+/).filter(Boolean);
}

function withPort(value, port) {
  return String(value).split(PORT_PLACEHOLDER).join(String(port));
}

/** Whether a URL, with the port filled in, is a local address the runner serves: http, localhost or 127.0.0.1, a port, the root path. */
function localRoot(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) && /^[0-9]+$/.test(url.port);
  return local && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password;
}

function isPath(value) {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\');
}

/** A folder inside the repository: relative, no `..`, no absolute path. `.` is the root. */
function insideRepo(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  const text = value.trim();
  if (text.startsWith('/') || text.includes('\\')) return false;
  return !text.split('/').some((part) => part === '..');
}

/**
 * Reads the Setup recipe's text. Returns `{ ok: true, recipe }` or
 * `{ ok: false, error }`. Unknown fields are refused, so a typo is not read
 * as "not set". Production is refused here for every repository.
 */
export function parseRecipe(text) {
  const fail = (error) => ({ ok: false, error: `${RECIPE_PATH}: ${error}` });
  let raw;
  try {
    raw = JSON.parse(String(text ?? ''));
  } catch {
    return fail('is not valid JSON');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('is not a JSON object');
  for (const key of Object.keys(raw)) if (!RECIPE_FIELDS.includes(key)) return fail(`has a field the runner does not know: ${JSON.stringify(key).slice(0, 60)}`);
  if (JSON.stringify(raw).toLowerCase().includes(PRODUCTION_DEPLOYMENT)) return fail(`names production ${PRODUCTION_DEPLOYMENT}. A runner never previews or checks against production`);

  if (raw.noPreview !== undefined && typeof raw.noPreview !== 'boolean') return fail('noPreview is true or false');
  const noPreview = raw.noPreview === true;

  const folder = raw.folder === undefined ? '.' : raw.folder;
  if (!insideRepo(folder)) return fail('folder is a folder inside the repository, like apps/web');

  for (const field of ['install', 'start', 'url']) {
    if (raw[field] !== undefined && typeof raw[field] !== 'string') return fail(`${field} is a string`);
  }
  const install = words(raw.install);
  const start = words(raw.start);
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  if (!noPreview) {
    if (!start.length) return fail('start is missing. It is the command that serves the app, or set noPreview to true');
    if (!url) return fail(`url is missing. It is where the app answers, like http://127.0.0.1:${PORT_PLACEHOLDER}/`);
    if (!url.includes(PORT_PLACEHOLDER)) return fail(`url has no ${PORT_PLACEHOLDER}. The runner picks the port for each preview`);
    if (!localRoot(withPort(url, 3100))) return fail(`url is a local address with the port placeholder, like http://127.0.0.1:${PORT_PLACEHOLDER}/`);
  }

  const env = {};
  if (raw.env !== undefined) {
    if (!raw.env || typeof raw.env !== 'object' || Array.isArray(raw.env)) return fail('env is an object of names and values');
    for (const [key, value] of Object.entries(raw.env)) {
      if (!KEY_PATTERN.test(key)) return fail('env has a name that is not an environment variable name');
      if (typeof value !== 'string') return fail(`env ${key} is a string`);
      env[key] = value;
    }
  }

  const secrets = [];
  if (raw.secrets !== undefined) {
    if (!Array.isArray(raw.secrets)) return fail('secrets is a list of key names');
    for (const key of raw.secrets) {
      if (typeof key !== 'string' || !KEY_PATTERN.test(key)) return fail('secrets has an entry that is not an environment variable name');
      if (key in env) return fail(`${key} is in both env and secrets. A secret value goes in the Runner secrets file only`);
      if (!secrets.includes(key)) secrets.push(key);
    }
  }

  let designCheck = { url: null, port: null, signInPath: DEFAULT_SIGN_IN_PATH, themeStorage: '' };
  if (raw.designCheck !== undefined) {
    const check = raw.designCheck;
    if (!check || typeof check !== 'object' || Array.isArray(check)) return fail('designCheck is an object');
    for (const key of Object.keys(check)) if (!DESIGN_CHECK_FIELDS.includes(key)) return fail(`designCheck has a field the runner does not know: ${JSON.stringify(key).slice(0, 60)}`);
    if (check.url !== undefined) {
      if (typeof check.url !== 'string') return fail('designCheck.url is a string');
      if (check.url !== BRANCH_PREVIEW) {
        let parsed;
        try {
          parsed = new URL(check.url);
        } catch {
          return fail(`designCheck.url is an http or https address, or "${BRANCH_PREVIEW}"`);
        }
        if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return fail(`designCheck.url is an http or https address, or "${BRANCH_PREVIEW}"`);
      }
    }
    if (check.port !== undefined && !(Number.isInteger(check.port) && check.port >= 1024 && check.port <= 65535)) return fail('designCheck.port is a port number from 1024 to 65535');
    if (check.signInPath !== undefined && !isPath(check.signInPath)) return fail('designCheck.signInPath is a path on the app, like /api/auth/sign-in/email');
    if (check.themeStorage !== undefined && typeof check.themeStorage !== 'string') return fail('designCheck.themeStorage is a string');
    designCheck = {
      url: check.url ?? null,
      port: check.port ?? null,
      signInPath: check.signInPath ?? DEFAULT_SIGN_IN_PATH,
      themeStorage: check.themeStorage ?? '',
    };
  }

  return { ok: true, recipe: { folder: folder.trim().replace(/\/+$/, '') || '.', install, start, url, env, secrets, designCheck, noPreview } };
}

/**
 * Where the design check looks: `local` starts the app as the preview does,
 * `url` checks a fixed address, `branch-preview` the link the Portal stores
 * on the milestone, and `none` means the setup names nothing to check.
 */
function designCheckTarget(recipe) {
  if (!recipe.noPreview) return { kind: 'local', port: recipe.designCheck.port };
  if (recipe.designCheck.url === BRANCH_PREVIEW) return { kind: BRANCH_PREVIEW };
  if (recipe.designCheck.url) return { kind: 'url', url: new URL(recipe.designCheck.url).origin };
  return { kind: 'none' };
}

/**
 * The Portal guard, held in code so no recipe loosens it: shared dev
 * graceful-mastiff-960 only. Every value is checked as the old design check
 * file was, and a preview needs preview:pr's own guard to pass.
 */
function portalGuard(recipe, env) {
  for (const [key, value] of Object.entries(env)) {
    if (pointsAtProduction(key, value)) return `The Warehaus Portal setup points away from shared dev in ${key}. Only shared dev graceful-mastiff-960 is used`;
  }
  if (recipe.designCheck.url && recipe.designCheck.url !== BRANCH_PREVIEW) {
    return `The Warehaus Portal design check uses its local preview or "${BRANCH_PREVIEW}", never a fixed address`;
  }
  if (!recipe.noPreview) {
    try {
      assertPreviewTarget(env);
    } catch (error) {
      return error instanceof Error ? error.message : 'preview: refusing to start.';
    }
  }
  return null;
}

/**
 * The Runner setup for one repository, from the texts of its files. `null`
 * for a file that is not there. Returns one of:
 *
 *   { ok: true, source: 'recipe' | 'legacy', setup }
 *   { ok: false, problem: 'recipe' | 'secrets' | 'refused', error, missing: [key names], secretsPath }
 *
 * `missing` names the Runner secrets keys to fill in; it is empty unless
 * `problem` is `secrets`. When the recipe is not there or keys are missing
 * and the old design check file is, that file is used instead, for one
 * release. A recipe that is there and refused does not fall back.
 */
export function readRunnerSetup({ repo, recipeText = null, secretsText = null, secretsPath = null, legacyText = null }) {
  const name = cloneRepoName(repo);
  const refused = (error) => ({ ok: false, problem: 'refused', error, missing: [], secretsPath });
  if (!name) return refused('Not a repository name');

  const fromLegacy = (otherwise) => {
    if (legacyText == null) return otherwise;
    const read = designCheckSetup(legacyText);
    if (!read.ok) return refused(read.error);
    return { ok: true, source: 'legacy', setup: legacySetup(name, read.setup) };
  };

  if (recipeText == null) {
    return fromLegacy({
      ok: false,
      problem: 'recipe',
      error: `The repository has no Setup recipe (${RECIPE_PATH} on the milestone branch)`,
      missing: [],
      secretsPath,
    });
  }
  const parsed = parseRecipe(recipeText);
  if (!parsed.ok) return refused(parsed.error);
  const { recipe } = parsed;

  const values = secretsText == null ? {} : parseConfigFile(secretsText);
  for (const [key, value] of Object.entries(values)) {
    if (String(value).toLowerCase().includes(PRODUCTION_DEPLOYMENT)) return refused(`The Runner secrets name production ${PRODUCTION_DEPLOYMENT} in ${key}. A runner never previews or checks against production`);
  }
  const missing = recipe.secrets.filter((key) => !values[key]);
  if (missing.length) {
    return fromLegacy({
      ok: false,
      problem: 'secrets',
      error: `The Runner secrets are missing ${missing.join(', ')}`,
      missing,
      secretsPath,
    });
  }
  let email = values.DESIGN_CHECK_EMAIL ?? '';
  let password = values.DESIGN_CHECK_PASSWORD ?? '';
  if (Boolean(email) !== Boolean(password)) return refused('The Runner secrets need both DESIGN_CHECK_EMAIL and DESIGN_CHECK_PASSWORD, or neither');
  if (!email && legacyText != null) {
    // For one release: a recipe that needs no secrets still signs the design
    // check in with the old file's staff user, until the host moves those two
    // lines to the Runner secrets.
    const old = designCheckSetup(legacyText);
    if (old.ok && old.setup.email) ({ email, password } = old.setup);
  }

  const env = { ...recipe.env };
  for (const key of recipe.secrets) if (!SIGN_IN_KEYS.includes(key)) env[key] = values[key];

  if (name === PORTAL_REPO) {
    // Checked with a stand-in port: the guard reads hosts and deployments, not ports.
    const filled = Object.fromEntries(Object.entries(env).map(([key, value]) => [key, withPort(value, 3100)]));
    const problem = portalGuard(recipe, filled);
    if (problem) return refused(problem);
  }

  return {
    ok: true,
    source: 'recipe',
    setup: {
      repo: name,
      preview: !recipe.noPreview,
      folder: recipe.folder,
      install: recipe.install,
      start: recipe.start,
      url: recipe.url,
      port: null,
      env,
      designCheck: {
        ...designCheckTarget(recipe),
        signInPath: recipe.designCheck.signInPath,
        themeStorage: recipe.designCheck.themeStorage,
        email,
        password,
      },
    },
  };
}

/** The old design check file as a Runner setup: the repository root, its fixed URL and port. */
function legacySetup(repo, old) {
  return {
    repo,
    preview: true,
    folder: '.',
    install: old.install,
    start: old.start,
    url: `${old.url}/`,
    port: old.port,
    env: old.env,
    designCheck: { kind: 'local', port: old.port, signInPath: old.signInPath, themeStorage: old.themeStorage, email: old.email, password: old.password },
  };
}

/**
 * Reads a repository's Runner setup from disk: the recipe from `worktree`
 * (a checkout of the milestone branch), the Runner secrets and the old
 * design check file from the runner's home. Missing files read as null.
 */
export function loadRunnerSetup(home, repo, worktree, read = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null)) {
  const secretsPath = runnerSecretsPath(home, repo);
  const legacyPath = designCheckSetupPath(home, repo);
  return readRunnerSetup({
    repo,
    recipeText: worktree ? read(join(worktree, RECIPE_PATH)) : null,
    secretsText: secretsPath ? read(secretsPath) : null,
    secretsPath,
    legacyText: legacyPath ? read(legacyPath) : null,
  });
}

/** The port a run of the app uses: the setup's fixed one (old file, or designCheck.port), else the one the runner picked. */
export function setupPort(setup, picked, { designCheck = false } = {}) {
  if (designCheck && Number.isInteger(setup.designCheck?.port)) return setup.designCheck.port;
  return Number.isInteger(setup.port) ? setup.port : picked;
}

/**
 * The setup with the port filled in, ready to run in `worktree`: the folder
 * to run in, the commands, the URL's origin and the app's own env (with
 * PORT, PORTAL_PORT and any site URL following the port).
 */
export function resolveSetup(setup, port, worktree) {
  const url = new URL(withPort(setup.url, port)).origin;
  const env = {};
  for (const [key, value] of Object.entries(setup.env)) if (value !== '') env[key] = withPort(value, port);
  for (const key of SITE_URL_KEYS) if (key in env) env[key] = url;
  env.PORT = String(port);
  env.PORTAL_PORT = String(port);
  return {
    cwd: setup.folder === '.' ? worktree : join(worktree, setup.folder),
    install: setup.install.map((word) => withPort(word, port)),
    start: setup.start.map((word) => withPort(word, port)),
    url,
    port,
    env,
  };
}

/** The ports a design check picks from when its setup fixes none. The local previews take 3100 to 3199. */
export const DESIGN_CHECK_PORT_MIN = 3200;
export const DESIGN_CHECK_PORT_MAX = 3299;

/** The first port in the range nothing listens on, or null. */
export async function pickPort(portInUse, min = DESIGN_CHECK_PORT_MIN, max = DESIGN_CHECK_PORT_MAX) {
  for (let port = min; port <= max; port += 1) if (!(await portInUse(port))) return port;
  return null;
}
