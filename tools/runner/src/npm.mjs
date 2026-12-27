// npm for the Runner setup's install command, without looking npm up on PATH.
//
// The Mac app starts the runner with PATH = its bundled runner/bin, then
// ~/.local/bin, /opt/homebrew/bin, /usr/local/bin and the system folders. On a
// Mac where /usr/local/bin/npm is a broken link (a keg-only Homebrew Node, for
// example), spawn('npm') exits 127 and every install fails. So an install that
// starts with npm runs as the runner's own Node with the npm-cli.js beside it:
// scripts/bundle-runtime.sh bundles npm with the pinned Node in the app, and a
// Node installed from nodejs.org or Homebrew has the same layout. When there is
// no npm beside this Node, the command runs as written.
//
// A failed install's reason names the cause from the end of its output, for
// example "npm was not found", not only the generic line.

import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cleanOutput } from './lib.mjs';

/** Where npm sits beside a Node binary: <prefix>/bin/node and <prefix>/lib/node_modules/npm. */
export function npmCliFor(nodePath) {
  return join(dirname(nodePath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
}

/**
 * The Node and npm-cli.js this runner runs installs with, or null when there
 * is no npm beside its Node.
 *
 * @returns {{ node: string, cli: string } | null}
 */
export function bundledNpm(nodePath = process.execPath, exists = existsSync) {
  const cli = npmCliFor(nodePath);
  return exists(cli) ? { node: nodePath, cli } : null;
}

/**
 * An install command as it runs: `npm …` becomes `<node> <npm-cli.js> …` when
 * `npm` is known; anything else (bun, yarn, pnpm) runs as written.
 *
 * @param {string[]} words
 * @param {{ node: string, cli: string } | null} npm
 * @returns {string[]}
 */
export function installCommand(words, npm) {
  if (!words.length || words[0] !== 'npm' || !npm) return [...words];
  return [npm.node, npm.cli, ...words.slice(1)];
}

// Causes read from the end of a failed install's output, first match wins.
const CAUSES = [
  [/ERESOLVE/, 'npm could not resolve the dependencies (ERESOLVE)'],
  [/npm ci` can only install|EUSAGE.*package-lock|package-lock\.json.*(out of sync|not in sync)/i, 'package-lock.json is out of date with package.json'],
  [/ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|network request.*failed/i, 'the package registry could not be reached'],
  [/E401|E403|Unable to authenticate|authentication token/i, 'the package registry refused the credentials'],
  [/E404|404 Not Found/i, 'a package was not found in the registry'],
  [/ENOSPC|no space left on device/i, 'the disk is full'],
  [/EACCES|EPERM|permission denied/i, 'permission denied'],
];

const NOT_FOUND = /command not found|ENOENT|No such file or directory|not found/i;
const LONGEST_LINE = 160;

/**
 * Why an install failed, for the feed and the preview tile: the generic line,
 * then the cause when the output names one.
 *
 * @param {string} base  the generic reason, e.g. PREVIEW_REASONS.install
 * @param {{ command: string, code: number, tail?: string }} failed
 */
export function installFailureReason(base, { command, code, tail = '' }) {
  const cause = installFailureCause({ command, code, tail });
  return cause ? `${base}: ${cause}` : base;
}

export function installFailureCause({ command, code, tail = '' }) {
  const text = cleanOutput(tail);
  const program = String(command ?? '').split('/').pop() || 'The install command';
  const shown = program === 'node' || program.endsWith('.js') ? 'npm' : program;
  // 127: the program could not be started (spawn's error) or the shell found no such command.
  if (code === 127 && (!text || NOT_FOUND.test(text))) return `${shown} was not found`;
  for (const [pattern, cause] of CAUSES) if (pattern.test(text)) return cause;
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  const named = lines.filter((line) => /^(npm )?(ERR!|error)\b/i.test(line) && !/A complete log|log of this run/i.test(line));
  const line = (named.find((each) => / code /i.test(each) === false) ?? named[0] ?? lines.at(-1) ?? '').replace(/^npm (ERR!|error)\s*/i, '');
  if (!line) return '';
  return line.length > LONGEST_LINE ? `${line.slice(0, LONGEST_LINE - 1)}…` : line;
}

const LAST_LINES = 3;
const LONGEST_REASON = 400;

/**
 * Why a server stopped during start, for the feed and the preview tile: the
 * generic line and exit code, then the last lines of its output, so a cause
 * like "Failed to load SWC binary for darwin/arm64" shows without the log.
 *
 * @param {string} base  the generic reason, e.g. PREVIEW_REASONS.exited
 * @param {{ code?: number | null, tail?: string }} stopped
 */
export function serverExitReason(base, { code = null, tail = '' } = {}) {
  const head = code == null ? base : `${base} (exit ${code})`;
  const lines = cleanOutput(tail)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-LAST_LINES);
  if (!lines.length) return head;
  const shown = lines.join(' / ');
  return `${head}: ${shown.length > LONGEST_REASON ? `…${shown.slice(-(LONGEST_REASON - 1))}` : shown}`;
}
