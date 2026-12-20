import { decodeShellMessage, type RunnerAction, type RunnerActionResult } from '@warehaus/native-bridge';
import type { RunnerAppUpdate } from '@convex/_lib/runnerHealth';
import type { ShellState } from './shellState';

/**
 * Update now, Try again and Restart runner in the Runner status modal
 * (milestone "Fix the runner from the Portal"). Pure, so it is tested
 * without a browser. The page asks the Mac app with `updateNow` or
 * `restartRunner`; the app answers with `runnerActionResult`. Only the Mac
 * app whose runner the modal shows can do it: anywhere else the modal says
 * which Mac to open and gives a warehaus:// link.
 */

/** How long the page waits for the app's answer before it stops waiting. */
export const RUNNER_ACTION_TIMEOUT_MS = 60_000;

export const RUNNER_UPDATE_NOW = 'Update now';
export const RUNNER_TRY_AGAIN = 'Try again';
export const RUNNER_RESTART = 'Restart runner';
export const RUNNER_OPEN_APP = 'Open in the Mac app';
export const RUNNER_NO_ANSWER = "The Mac app didn't answer. Try again, or use the menu bar.";
export const RUNNER_NOT_SENT = "The Mac app didn't take it. Reload the page and try again.";

export type RunnerControlReach = { kind: 'here' } | { kind: 'elsewhere'; line: string; link: string };

/**
 * Whether this page can control `runnerId`: only inside the Mac app that
 * supervises it and takes runner actions. Elsewhere, the Mac to open and a
 * link that opens this project in the app. Null with no runner to name.
 */
export function runnerControlReach(shell: ShellState, runnerId: string | null | undefined, projectId: string): RunnerControlReach | null {
  const id = runnerId?.trim();
  if (!id || id === '—') return null;
  if (shell.isMacApp && shell.can.runnerControl && shell.runnerId === id) return { kind: 'here' };
  return {
    kind: 'elsewhere',
    line: `To update or restart ${id}, open this page in the Warehaus Portal app on the Mac that runs ${id}.`,
    link: `warehaus://project/${encodeURIComponent(projectId)}`,
  };
}

/** The app's answer to a runner action, or null for any other shell message. */
export function runnerActionResultFrom(value: unknown): RunnerActionResult | null {
  const decoded = decodeShellMessage(value);
  return decoded.ok && decoded.message.type === 'runnerActionResult' ? decoded.message : null;
}

/** The action waiting for its answer, and the last answer. */
export type RunnerControlState = { pending: RunnerAction | null; last: RunnerActionResult | null };
export const RUNNER_CONTROL_IDLE: RunnerControlState = Object.freeze({ pending: null, last: null });

/** One action at a time: a second press while one waits changes nothing. */
export function runnerControlStarted(state: RunnerControlState, action: RunnerAction): RunnerControlState {
  return state.pending ? state : { pending: action, last: state.last };
}

/** An answer clears the action it answers; an answer to another action is still shown. */
export function runnerControlAnswered(state: RunnerControlState, result: RunnerActionResult): RunnerControlState {
  return { pending: state.pending === result.action ? null : state.pending, last: result };
}

/** The page stops waiting for `action` and says why (no answer, or the message never left). */
export function runnerControlGaveUp(state: RunnerControlState, action: RunnerAction, reason: string): RunnerControlState {
  if (state.pending !== action) return state;
  return { pending: null, last: { type: 'runnerActionResult', action, outcome: 'failed', reason } };
}

export type RunnerControlMode = 'behind' | 'offline';
export type RunnerControlButton = { action: RunnerAction; label: string; primary: boolean; disabled: boolean };

const failed = (result: RunnerActionResult | null, action: RunnerAction) =>
  result?.action === action && (result.outcome === 'failed' || result.outcome === 'refused');

/** True when the last update did not go through: the update button reads Try again. */
export function runnerUpdateFailed(update: RunnerAppUpdate | null | undefined, last: RunnerActionResult | null): boolean {
  if (failed(last, 'updateNow')) return true;
  // A newer answer that the update is on its way wins over a stale failed phase.
  if (last?.action === 'updateNow' && last.outcome === 'updating') return false;
  return update?.phase === 'failed';
}

/**
 * The buttons for a Behind or Offline runner. Behind: Update now (Try again
 * after a failed update) and Restart runner. Offline: Restart runner, and Try
 * again when an update failed. Nothing starts while an action waits, nothing
 * updates while one downloads or installs, and nothing restarts mid-install.
 */
export function runnerControlButtons({
  mode,
  update,
  state,
}: {
  mode: RunnerControlMode;
  update: RunnerAppUpdate | null | undefined;
  state: RunnerControlState;
}): RunnerControlButton[] {
  const busy = state.pending != null;
  const moving = update?.phase === 'downloading' || update?.phase === 'installing';
  const retry = runnerUpdateFailed(update, state.last);
  const updateButton: RunnerControlButton = {
    action: 'updateNow',
    label: retry ? RUNNER_TRY_AGAIN : RUNNER_UPDATE_NOW,
    primary: true,
    disabled: busy || moving,
  };
  const restart = { action: 'restartRunner' as const, label: RUNNER_RESTART, disabled: busy || update?.phase === 'installing' };
  if (mode === 'behind') return [updateButton, { ...restart, primary: false }];
  return retry ? [{ ...updateButton, primary: false }, { ...restart, primary: true }] : [{ ...restart, primary: true }];
}

export type RunnerProgressTone = 'muted' | 'warning' | 'danger';
export type RunnerProgress = { text: string; tone: RunnerProgressTone; busy: boolean };

function phaseLine(update: RunnerAppUpdate | null | undefined): RunnerProgress | null {
  switch (update?.phase) {
    case 'downloading':
      return { text: `Downloading ${update.version}…`, tone: 'muted', busy: true };
    case 'ready':
      return { text: `${update.version} is downloaded. It installs as soon as the runner is between runs.`, tone: 'muted', busy: true };
    case 'installing':
      return { text: `Installing ${update.version}. The runner restarts on its own.`, tone: 'muted', busy: true };
    case 'failed':
      return { text: update.reason ? `The update didn't finish: ${update.reason}` : "The update didn't finish.", tone: 'danger', busy: false };
    case 'not-writable':
      return {
        text: "The Mac app can't update itself where it is. Move Warehaus Portal to Applications, or download it again.",
        tone: 'warning',
        busy: false,
      };
    default:
      return null;
  }
}

function resultLine(result: RunnerActionResult): RunnerProgress {
  switch (result.outcome) {
    case 'upToDate':
      return { text: 'The Mac app found no newer version.', tone: 'muted', busy: false };
    case 'updating':
      return {
        text: `${result.version ? `Updating to ${result.version}` : 'Updating'}. It installs as soon as the runner is between runs.`,
        tone: 'muted',
        busy: true,
      };
    case 'restarted':
      return { text: 'Runner restarted. It shows here again once it checks in.', tone: 'muted', busy: false };
    default:
      return { text: result.reason, tone: 'danger', busy: false };
  }
}

/**
 * The progress line under the buttons. An action waiting for its answer
 * first; then a failed or refused answer; then the update phase the runner
 * reported; then the last answer.
 */
export function runnerControlProgress(update: RunnerAppUpdate | null | undefined, state: RunnerControlState): RunnerProgress | null {
  if (state.pending === 'updateNow') return { text: 'Checking for an update…', tone: 'muted', busy: true };
  if (state.pending === 'restartRunner') return { text: 'Restarting the runner…', tone: 'muted', busy: true };
  const last = state.last;
  if (last && (last.outcome === 'failed' || last.outcome === 'refused')) return resultLine(last);
  // A failed phase from before the answer that the update is on its way is stale.
  const stale = update?.phase === 'failed' && last?.action === 'updateNow' && last.outcome === 'updating';
  const phase = stale ? null : phaseLine(update);
  if (phase) return phase;
  return last ? resultLine(last) : null;
}
