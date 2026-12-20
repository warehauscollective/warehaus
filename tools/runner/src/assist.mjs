/**
 * Milestone form AI assist (Improve brief, Generate from Brief). The Portal
 * queues a job; the runner claims it on its own loop, apart from the run
 * slots, so assist never waits behind a build. Claude Code runs under the
 * runner's own sign-in in a fresh empty folder: no clone, no worktree, no
 * tools, the smallest fast model at low effort. The text goes back to the
 * Portal and nothing is written to disk.
 */
import { spawn as nodeSpawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { childEnv, claudeResult } from './lib.mjs';

/** The smallest fast model and the lowest effort: assist writes a few lines of text. */
export const ASSIST_MODEL = 'haiku';
export const ASSIST_EFFORT = 'low';
/** The Portal expires a job after 2 minutes. The runner gives up first so its error lands. */
export const ASSIST_TIMEOUT_MS = 110_000;
/** How often an idle runner asks for an assist job. */
export const ASSIST_POLL_MS = 4_000;
/** A Portal that predates assist answers 404. Ask again far less often. */
export const ASSIST_UNSUPPORTED_WAIT_MS = 5 * 60_000;
/** After any other failed claim (Portal unreachable, signed out). */
export const ASSIST_ERROR_WAIT_MS = 30_000;
/** The most of Claude's stdout kept: the one JSON result object. */
const OUTPUT_MAX = 200_000;

const SYSTEM_FALLBACK = 'You write short, plain planning text for a software milestone. Reply with the text only.';

/**
 * `claude -p` arguments for an assist job: no tools, no MCP servers, no
 * settings, skills or saved session, and one JSON result at the end. The
 * job's system prompt replaces Claude Code's own, which keeps tokens low. The
 * user prompt goes on stdin, so it never shows in the process list. No
 * repository path is passed: the job runs in an empty temp folder.
 */
export function assistArgs(config = {}, { system } = {}) {
  return [
    '-p',
    '--model',
    config.assistModel || ASSIST_MODEL,
    '--effort',
    config.assistEffort || ASSIST_EFFORT,
    '--output-format',
    'json',
    '--no-session-persistence',
    '--tools',
    '',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--setting-sources',
    '',
    '--system-prompt',
    typeof system === 'string' && system.trim() ? system : SYSTEM_FALLBACK,
  ];
}

/** The job's prompt as `{ system, user }`. The Portal sends both; a bare string is the user prompt. */
export function assistPromptParts(prompt) {
  if (typeof prompt === 'string') return { system: '', user: prompt };
  if (prompt && typeof prompt === 'object') {
    return { system: typeof prompt.system === 'string' ? prompt.system : '', user: typeof prompt.user === 'string' ? prompt.user : '' };
  }
  return { system: '', user: '' };
}

/** `{ text }` from Claude's JSON result, or `{ error }`. */
export function assistOutcome({ code, out, err, timedOut }) {
  if (timedOut) return { error: `Claude did not answer within ${Math.round(ASSIST_TIMEOUT_MS / 1000)} seconds` };
  const result = claudeResult(out);
  if (result && result.is_error !== true && typeof result.result === 'string' && result.result.trim()) return { text: result.result.trim() };
  if (result && typeof result.result === 'string' && result.result.trim()) return { error: result.result.trim().slice(0, 500) };
  const why = String(err ?? '').trim().slice(-500);
  return { error: why || `Claude exited with code ${code} and no answer` };
}

/**
 * Runs one assist job. Claude starts in a fresh empty temp folder, which is
 * removed afterwards, gets the user prompt on stdin and is killed after
 * ASSIST_TIMEOUT_MS. Returns `{ text }` or `{ error }`; never throws.
 */
export function runAssist(config, job, deps = {}) {
  const spawn = deps.spawn ?? nodeSpawn;
  const makeDir = deps.mkdtemp ?? (() => mkdtempSync(join(tmpdir(), 'warehaus-assist-')));
  const removeDir = deps.rm ?? ((dir) => rmSync(dir, { recursive: true, force: true }));
  const timeoutMs = deps.timeoutMs ?? ASSIST_TIMEOUT_MS;
  const env = deps.env ?? childEnv(process.env, {});
  const { system, user } = assistPromptParts(job?.prompt);
  if (!user.trim()) return Promise.resolve({ error: 'The assist job had no prompt' });

  let cwd;
  try {
    cwd = makeDir();
  } catch (error) {
    return Promise.resolve({ error: `Could not make a temp folder: ${error.message}` });
  }
  return new Promise((done) => {
    let settled = false;
    let timedOut = false;
    let out = '';
    let err = '';
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        removeDir(cwd);
      } catch {
        // A temp folder left behind is harmless; the OS clears it.
      }
      done(outcome);
    };
    let child;
    try {
      child = spawn('claude', assistArgs(config, { system }), { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      finish({ error: `Could not start claude: ${error.message}` });
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
      // The process may never close after a kill; the error is reported either way.
      finish(assistOutcome({ timedOut: true }));
    }, timeoutMs);
    child.stdout?.on('data', (chunk) => {
      out = (out + String(chunk)).slice(-OUTPUT_MAX);
    });
    child.stderr?.on('data', (chunk) => {
      err = (err + String(chunk)).slice(-OUTPUT_MAX);
    });
    child.on('error', (error) => finish({ error: `Could not start claude: ${error.message}` }));
    child.on('close', (code) => finish(assistOutcome({ code: code ?? 1, out, err, timedOut })));
    child.stdin?.on('error', () => {});
    child.stdin?.end(user);
  });
}

/**
 * The assist loop. Polls for a job every ASSIST_POLL_MS, runs at most one at
 * a time and posts its result. It is independent of the run slots, so it keeps
 * polling while every slot is busy, and it does not poll while `paused()`.
 * `stopped()` ends it (for tests). Errors are passed to `onError` and never
 * end the loop.
 *
 *   claim()  -> the Portal's answer, `{ job }` or `{ job: null }`
 *   run(job) -> `{ text }` or `{ error }`
 *   report({ jobId, text } | { jobId, error })
 */
export async function assistLoop({ claim, run, report, sleep, paused = () => false, stopped = () => false, onError = () => {}, pollMs = ASSIST_POLL_MS }) {
  while (!stopped()) {
    if (paused()) {
      await sleep(pollMs);
      continue;
    }
    let job = null;
    try {
      job = (await claim())?.job ?? null;
    } catch (error) {
      onError(error);
      await sleep(error?.status === 404 ? ASSIST_UNSUPPORTED_WAIT_MS : ASSIST_ERROR_WAIT_MS);
      continue;
    }
    if (!job || typeof job.jobId !== 'string') {
      await sleep(pollMs);
      continue;
    }
    let outcome;
    try {
      outcome = await run(job);
    } catch (error) {
      outcome = { error: error?.message || 'The runner hit an error' };
    }
    const body = typeof outcome?.text === 'string' && outcome.text.trim() ? { jobId: job.jobId, text: outcome.text } : { jobId: job.jobId, error: outcome?.error || 'No answer' };
    try {
      await report(body);
    } catch (error) {
      onError(error);
    }
    // Another job may be queued: ask again at once.
  }
}
