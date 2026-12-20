import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, mock } from 'node:test';
import {
  ASSIST_EFFORT,
  ASSIST_MODEL,
  ASSIST_POLL_MS,
  ASSIST_TIMEOUT_MS,
  assistArgs,
  assistLoop,
  assistOutcome,
  runAssist,
} from './assist.mjs';

const JOB = { jobId: 'j1', kind: 'improve_brief', prompt: { system: 'Rewrite the brief.', user: 'Brief: ship it' } };

/** A fake `claude` process: records how it was started and what it was sent. */
function fakeSpawn({ stdout = '', stderr = '', code = 0, hang = false } = {}) {
  const calls = [];
  const spawn = (command, args, options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.killed = [];
    child.kill = (signal) => child.killed.push(signal);
    let input = '';
    child.stdin = Object.assign(new EventEmitter(), {
      end: (text) => {
        input = text;
        call.stdin = text;
        if (hang) return;
        setImmediate(() => {
          if (stdout) child.stdout.emit('data', stdout);
          if (stderr) child.stderr.emit('data', stderr);
          child.emit('close', code);
        });
      },
    });
    const call = { command, args, options, child, get input() { return input; } };
    calls.push(call);
    return child;
  };
  return { spawn, calls };
}

function tempDirs() {
  const made = [];
  const removed = [];
  return {
    made,
    removed,
    mkdtemp: () => {
      const dir = mkdtempSync(join(tmpdir(), 'assist-test-'));
      made.push(dir);
      return dir;
    },
    rm: (dir) => {
      removed.push(dir);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const result = (text, extra = {}) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: text, ...extra });

describe('assistArgs', () => {
  it('runs claude -p with no tools, the small model at low effort, JSON output and no saved session', () => {
    const args = assistArgs({}, { system: 'Be brief.' });
    assert.equal(args[0], '-p');
    assert.equal(args[args.indexOf('--tools') + 1], '');
    assert.equal(args[args.indexOf('--model') + 1], ASSIST_MODEL);
    assert.equal(ASSIST_MODEL, 'haiku');
    assert.equal(args[args.indexOf('--effort') + 1], ASSIST_EFFORT);
    assert.equal(ASSIST_EFFORT, 'low');
    assert.equal(args[args.indexOf('--output-format') + 1], 'json');
    assert.ok(args.includes('--no-session-persistence'));
    assert.ok(args.includes('--strict-mcp-config'));
    assert.equal(args[args.indexOf('--system-prompt') + 1], 'Be brief.');
    assert.ok(!args.includes('--allowedTools'));
    assert.ok(!args.includes('--add-dir'));
  });

  it('names no repository path and ignores the build model and effort', () => {
    const config = { model: 'claude-opus-5-5', effort: 'high', repos: ['warehauscollective/warehaus'] };
    const args = assistArgs(config);
    assert.ok(!args.includes('claude-opus-5-5'));
    assert.ok(!args.includes('high'));
    assert.ok(!args.some((arg) => arg.includes('warehaus') || arg.includes('/repos/') || arg.includes('worktrees')));
  });

  it('never carries the user prompt: it goes on stdin', () => {
    assert.ok(!assistArgs({}, { system: 'S' }).includes('Brief: ship it'));
  });
});

describe('runAssist', () => {
  it('runs claude in a fresh empty temp folder, sends the prompt on stdin and removes the folder', async () => {
    const fake = fakeSpawn({ stdout: result('Better brief.') });
    const dirs = tempDirs();
    let seenEmpty = null;
    const spawn = (command, args, options) => {
      seenEmpty = existsSync(options.cwd);
      return fake.spawn(command, args, options);
    };
    const outcome = await runAssist({}, JOB, { spawn, mkdtemp: dirs.mkdtemp, rm: dirs.rm, env: {} });
    assert.deepEqual(outcome, { text: 'Better brief.' });
    assert.equal(fake.calls.length, 1);
    const [call] = fake.calls;
    assert.equal(call.command, 'claude');
    assert.equal(call.options.cwd, dirs.made[0]);
    assert.ok(call.options.cwd.startsWith(tmpdir()));
    assert.equal(seenEmpty, true);
    assert.equal(call.input, 'Brief: ship it');
    assert.equal(call.args[call.args.indexOf('--system-prompt') + 1], 'Rewrite the brief.');
    assert.deepEqual(dirs.removed, dirs.made);
    assert.equal(existsSync(dirs.made[0]), false);
  });

  it('returns an error when Claude reports one or prints no result', async () => {
    const dirs = tempDirs();
    const failed = await runAssist({}, JOB, { spawn: fakeSpawn({ stdout: result('Usage limit reached', { is_error: true }), code: 1 }).spawn, ...dirs, env: {} });
    assert.deepEqual(failed, { error: 'Usage limit reached' });
    const empty = await runAssist({}, JOB, { spawn: fakeSpawn({ stderr: 'not signed in', code: 1 }).spawn, ...dirs, env: {} });
    assert.deepEqual(empty, { error: 'not signed in' });
  });

  it('refuses a job with no prompt without starting claude', async () => {
    const fake = fakeSpawn();
    assert.deepEqual(await runAssist({}, { jobId: 'j', prompt: {} }, { spawn: fake.spawn, ...tempDirs(), env: {} }), { error: 'The assist job had no prompt' });
    assert.equal(fake.calls.length, 0);
  });

  it('kills claude after 110 seconds and the loop posts an error', async (t) => {
    assert.equal(ASSIST_TIMEOUT_MS, 110_000);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const fake = fakeSpawn({ hang: true });
    const dirs = tempDirs();
    const pending = runAssist({}, JOB, { spawn: fake.spawn, ...dirs, env: {} });
    t.mock.timers.tick(ASSIST_TIMEOUT_MS - 1);
    assert.deepEqual(fake.calls[0].child.killed, []);
    t.mock.timers.tick(1);
    const outcome = await pending;
    assert.deepEqual(fake.calls[0].child.killed, ['SIGKILL']);
    assert.match(outcome.error, /within 110 seconds/);
    assert.deepEqual(dirs.removed, dirs.made);
    t.mock.timers.reset();

    // The loop posts that error back for the job.
    const reports = [];
    let claims = 0;
    await assistLoop({
      claim: async () => ({ job: claims++ === 0 ? JOB : null }),
      run: async () => outcome,
      report: async (body) => reports.push(body),
      sleep: async () => {},
      stopped: () => claims >= 2,
    });
    assert.deepEqual(reports, [{ jobId: 'j1', error: outcome.error }]);
  });
});

describe('assistOutcome', () => {
  it('reads the text from the JSON result', () => {
    assert.deepEqual(assistOutcome({ code: 0, out: result('  Done when: x  '), err: '' }), { text: 'Done when: x' });
  });
});

describe('assistLoop', () => {
  it('polls every 4 seconds when there is nothing to do', async () => {
    assert.equal(ASSIST_POLL_MS, 4_000);
    const sleeps = [];
    let claims = 0;
    await assistLoop({
      claim: async () => {
        claims += 1;
        return { job: null };
      },
      run: async () => assert.fail('nothing to run'),
      report: async () => assert.fail('nothing to report'),
      sleep: async (ms) => sleeps.push(ms),
      stopped: () => claims >= 3,
    });
    assert.deepEqual(sleeps, [4_000, 4_000, 4_000]);
  });

  it('keeps polling and running assist jobs while every run slot is busy', async () => {
    // The run slots are full: a build holds the only one. The assist loop knows nothing of them.
    const slots = { size: 1, running: 1, free: () => false };
    const reports = [];
    let claims = 0;
    await assistLoop({
      claim: async () => {
        claims += 1;
        return { job: claims % 2 === 1 ? { ...JOB, jobId: `j${claims}` } : null };
      },
      run: async () => ({ text: 'Done when lines' }),
      report: async (body) => reports.push(body),
      sleep: async () => {},
      stopped: () => claims >= 6,
    });
    assert.equal(slots.free(), false);
    assert.equal(claims, 6);
    assert.deepEqual(reports.map((body) => body.jobId), ['j1', 'j3', 'j5']);
  });

  it('runs one job at a time', async () => {
    let running = 0;
    let most = 0;
    let claims = 0;
    await assistLoop({
      claim: async () => ({ job: { ...JOB, jobId: `j${++claims}` } }),
      run: async () => {
        running += 1;
        most = Math.max(most, running);
        await new Promise((done) => setImmediate(done));
        running -= 1;
        return { text: 'ok' };
      },
      report: async () => {},
      sleep: async () => {},
      stopped: () => claims >= 4,
    });
    assert.equal(most, 1);
  });

  it('does not poll while the runner is paused', async () => {
    let paused = true;
    let claims = 0;
    let sleeps = 0;
    let claimsWhilePaused = null;
    await assistLoop({
      claim: async () => {
        claims += 1;
        return { job: null };
      },
      run: async () => ({ text: '' }),
      report: async () => {},
      sleep: async () => {
        sleeps += 1;
        if (sleeps === 5) {
          claimsWhilePaused = claims;
          paused = false;
        }
      },
      paused: () => paused,
      stopped: () => claims >= 1,
    });
    assert.equal(claimsWhilePaused, 0);
    assert.equal(claims, 1);
  });

  it('posts an error when the run throws, and keeps going after a failed claim or report', async () => {
    const errors = [];
    const reports = [];
    let claims = 0;
    await assistLoop({
      claim: async () => {
        claims += 1;
        if (claims === 1) throw Object.assign(new Error('offline'), { status: 503 });
        return { job: claims === 2 ? JOB : null };
      },
      run: async () => {
        throw new Error('boom');
      },
      report: async (body) => {
        reports.push(body);
        throw new Error('report failed');
      },
      sleep: async () => {},
      onError: (error) => errors.push(error.message),
      stopped: () => claims >= 3,
    });
    assert.deepEqual(reports, [{ jobId: 'j1', error: 'boom' }]);
    assert.deepEqual(errors, ['offline', 'report failed']);
  });
});

mock.reset();
