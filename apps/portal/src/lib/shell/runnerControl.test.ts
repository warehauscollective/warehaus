import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  RUNNER_CONTROL_IDLE,
  RUNNER_RESTART,
  RUNNER_TRY_AGAIN,
  RUNNER_UPDATE_NOW,
  runnerActionResultFrom,
  runnerControlAnswered,
  runnerControlButtons,
  runnerControlGaveUp,
  runnerControlProgress,
  runnerControlReach,
  runnerControlStarted,
} from './runnerControl';
import { MAC_SHELL_WAITING, WEB_SHELL, type ShellState } from './shellState';

const mac = (runnerId: string | null, runnerControl = true): ShellState => ({
  ...MAC_SHELL_WAITING,
  appVersion: '1.2.0',
  runnerId,
  can: { badge: true, notify: false, openExternal: true, runnerControl },
});

describe('who can control the runner', () => {
  it('controls only from the Mac app whose runner is shown', () => {
    assert.deepEqual(runnerControlReach(mac('peter-mac'), 'peter-mac', 'p1'), { kind: 'here' });
  });

  it('elsewhere names the Mac to open and links to the project in the app', () => {
    for (const shell of [WEB_SHELL, mac('studio-mini'), mac('peter-mac', false), mac(null)]) {
      const reach = runnerControlReach(shell, 'peter-mac', 'p1');
      assert.equal(reach?.kind, 'elsewhere');
      if (reach?.kind !== 'elsewhere') continue;
      assert.match(reach.line, /on the Mac that runs peter-mac/);
      assert.equal(reach.link, 'warehaus://project/p1');
    }
  });

  it('has nothing to say with no runner', () => {
    assert.equal(runnerControlReach(mac('peter-mac'), null, 'p1'), null);
    assert.equal(runnerControlReach(mac('peter-mac'), '—', 'p1'), null);
  });
});

describe('runner action answers', () => {
  it('reads a runnerActionResult and nothing else', () => {
    assert.deepEqual(runnerActionResultFrom({ type: 'runnerActionResult', action: 'updateNow', outcome: 'updating', version: '1.2' }), {
      type: 'runnerActionResult',
      action: 'updateNow',
      outcome: 'updating',
      version: '1.2',
    });
    assert.equal(runnerActionResultFrom({ type: 'navigate', url: 'warehaus://project/p1' }), null);
    assert.equal(runnerActionResultFrom({ type: 'runnerActionResult', action: 'updateNow', outcome: 'restarted' }), null);
  });

  it('runs one action at a time and clears it on its answer', () => {
    const started = runnerControlStarted(RUNNER_CONTROL_IDLE, 'updateNow');
    assert.equal(started.pending, 'updateNow');
    assert.equal(runnerControlStarted(started, 'restartRunner'), started);
    const answered = runnerControlAnswered(started, { type: 'runnerActionResult', action: 'updateNow', outcome: 'upToDate' });
    assert.deepEqual(answered, { pending: null, last: { type: 'runnerActionResult', action: 'updateNow', outcome: 'upToDate' } });
  });

  it('gives up on the waiting action only', () => {
    const started = runnerControlStarted(RUNNER_CONTROL_IDLE, 'restartRunner');
    assert.equal(runnerControlGaveUp(started, 'updateNow', 'x'), started);
    const gaveUp = runnerControlGaveUp(started, 'restartRunner', 'No answer.');
    assert.equal(gaveUp.pending, null);
    assert.deepEqual(gaveUp.last, { type: 'runnerActionResult', action: 'restartRunner', outcome: 'failed', reason: 'No answer.' });
  });
});

describe('runner control buttons', () => {
  const labels = (buttons: ReturnType<typeof runnerControlButtons>) => buttons.map((b) => `${b.label}${b.primary ? '*' : ''}${b.disabled ? '!' : ''}`);

  it('Behind: Update now and Restart runner', () => {
    assert.deepEqual(labels(runnerControlButtons({ mode: 'behind', update: null, state: RUNNER_CONTROL_IDLE })), [
      `${RUNNER_UPDATE_NOW}*`,
      RUNNER_RESTART,
    ]);
  });

  it('Try again after a failed update, from the phase or the answer', () => {
    const fromPhase = runnerControlButtons({ mode: 'behind', update: { phase: 'failed', reason: 'x' }, state: RUNNER_CONTROL_IDLE });
    assert.equal(fromPhase[0]?.label, RUNNER_TRY_AGAIN);
    const fromAnswer = runnerControlButtons({
      mode: 'behind',
      update: null,
      state: { pending: null, last: { type: 'runnerActionResult', action: 'updateNow', outcome: 'failed', reason: 'x' } },
    });
    assert.equal(fromAnswer[0]?.label, RUNNER_TRY_AGAIN);
    const onItsWay = runnerControlButtons({
      mode: 'behind',
      update: { phase: 'failed' },
      state: { pending: null, last: { type: 'runnerActionResult', action: 'updateNow', outcome: 'updating', version: '1.2' } },
    });
    assert.equal(onItsWay[0]?.label, RUNNER_UPDATE_NOW);
  });

  it('Offline: Restart runner, with Try again only after a failed update', () => {
    assert.deepEqual(labels(runnerControlButtons({ mode: 'offline', update: null, state: RUNNER_CONTROL_IDLE })), [`${RUNNER_RESTART}*`]);
    assert.deepEqual(labels(runnerControlButtons({ mode: 'offline', update: { phase: 'failed' }, state: RUNNER_CONTROL_IDLE })), [
      RUNNER_TRY_AGAIN,
      `${RUNNER_RESTART}*`,
    ]);
  });

  it('holds the buttons while an action waits, an update moves, or one installs', () => {
    const waiting = runnerControlButtons({ mode: 'behind', update: null, state: { pending: 'updateNow', last: null } });
    assert.deepEqual(labels(waiting), [`${RUNNER_UPDATE_NOW}*!`, `${RUNNER_RESTART}!`]);
    const downloading = runnerControlButtons({ mode: 'behind', update: { phase: 'downloading', version: '1.2' }, state: RUNNER_CONTROL_IDLE });
    assert.deepEqual(labels(downloading), [`${RUNNER_UPDATE_NOW}*!`, RUNNER_RESTART]);
    const installing = runnerControlButtons({ mode: 'behind', update: { phase: 'installing', version: '1.2' }, state: RUNNER_CONTROL_IDLE });
    assert.deepEqual(labels(installing), [`${RUNNER_UPDATE_NOW}*!`, `${RUNNER_RESTART}!`]);
  });
});

describe('runner update progress', () => {
  it('says nothing with nothing to report', () => {
    assert.equal(runnerControlProgress(null, RUNNER_CONTROL_IDLE), null);
    assert.equal(runnerControlProgress({ phase: 'up-to-date' }, RUNNER_CONTROL_IDLE), null);
  });

  it('reads the reported phase', () => {
    assert.equal(runnerControlProgress({ phase: 'downloading', version: '1.2' }, RUNNER_CONTROL_IDLE)?.text, 'Downloading 1.2…');
    assert.match(runnerControlProgress({ phase: 'ready', version: '1.2' }, RUNNER_CONTROL_IDLE)?.text ?? '', /^1\.2 is downloaded\. It installs as soon as the runner is between runs\./);
    assert.match(runnerControlProgress({ phase: 'installing', version: '1.2' }, RUNNER_CONTROL_IDLE)?.text ?? '', /^Installing 1\.2/);
    assert.deepEqual(runnerControlProgress({ phase: 'failed', reason: 'macOS refused it' }, RUNNER_CONTROL_IDLE), {
      text: "The update didn't finish: macOS refused it",
      tone: 'danger',
      busy: false,
    });
    assert.equal(runnerControlProgress({ phase: 'not-writable' }, RUNNER_CONTROL_IDLE)?.tone, 'warning');
  });

  it('puts a waiting action, then a refusal, ahead of the phase', () => {
    const ready = { phase: 'ready', version: '1.2' } as const;
    assert.equal(runnerControlProgress(ready, { pending: 'updateNow', last: null })?.text, 'Checking for an update…');
    assert.equal(runnerControlProgress(ready, { pending: 'restartRunner', last: null })?.text, 'Restarting the runner…');
    const refused = { type: 'runnerActionResult', action: 'restartRunner', outcome: 'refused', reason: 'Only staff can control the runner from the Portal.' } as const;
    assert.deepEqual(runnerControlProgress(ready, { pending: null, last: refused }), { text: refused.reason, tone: 'danger', busy: false });
  });

  it('shows the answer when the phase has nothing newer', () => {
    const updating = { type: 'runnerActionResult', action: 'updateNow', outcome: 'updating', version: '1.2' } as const;
    assert.match(runnerControlProgress(null, { pending: null, last: updating })?.text ?? '', /^Updating to 1\.2\./);
    assert.match(runnerControlProgress({ phase: 'failed' }, { pending: null, last: updating })?.text ?? '', /^Updating to 1\.2\./);
    const restarted = { type: 'runnerActionResult', action: 'restartRunner', outcome: 'restarted' } as const;
    assert.match(runnerControlProgress(null, { pending: null, last: restarted })?.text ?? '', /^Runner restarted/);
  });
});
