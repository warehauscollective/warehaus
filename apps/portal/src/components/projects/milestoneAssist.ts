/**
 * Pure state for the milestone form's AI assist controls: the ai icon in the
 * Brief field (Improve brief) and Generate from Brief in the Done when label
 * row. Shared by New milestone and Edit all details through `FormFields`.
 *
 * Each press queues a runner assist job (`api.milestoneAssist.request`); a
 * ready runner runs Claude Code and posts the text back, which the form reads
 * through `api.milestoneAssist.job`. No API key is involved.
 *
 * One assist state per field. A job locks only its own field. Success
 * replaces the text in place and keeps the previous text for a one-step Undo,
 * which clears on the next edit of that field. Failure leaves the text alone
 * and shows a short error under the field. Cancel, or closing the form, drops
 * the job and any late result. Nothing here saves anything.
 */

export const IMPROVE_BRIEF_LABEL = 'Improve brief with AI';
export const GENERATE_DONE_WHEN_LABEL = 'Generate from Brief';
export const UNDO_LABEL = 'Undo';
export const IMPROVE_BRIEF_WORKING = 'Improving brief…';
export const GENERATE_DONE_WHEN_WORKING = 'Writing Done when…';
export const IMPROVE_BRIEF_FALLBACK_ERROR = 'Could not improve the brief. Try again.';
export const GENERATE_DONE_WHEN_FALLBACK_ERROR = 'Could not write Done when. Try again.';
export const CANCEL_ASSIST_LABEL = 'Cancel';
/** Same copy as the server's refusals in `convex/_lib/milestoneAssist.ts`. */
export const NO_RUNNER_READY_MESSAGE = 'No runner is ready. Try again when a runner is online.';
export const RUNNER_NEEDS_UPDATE_MESSAGE = 'The runner needs updating to use AI assist';
export const ASSIST_TIMED_OUT_MESSAGE = 'The AI took too long. Try again.';
/** The server expires a job after 2 minutes; the form gives up at the same time on its own. */
export const ASSIST_CLIENT_TIMEOUT_MS = 2 * 60_000;

export type AssistKind = 'brief' | 'doneWhen';

export type AssistState = {
  working: boolean;
  /** Text before the last AI replace. Non-null means Undo shows. */
  undo: string | null;
  error: string | null;
};

export const idleAssist: AssistState = { working: false, undo: null, error: null };

/** Both controls need a brief to work from. */
export function assistDisabled(brief: string, working: boolean): boolean {
  return working || brief.trim().length === 0;
}

export function assistStarted(state: AssistState): AssistState {
  return { ...state, working: true, error: null };
}

export function assistSucceeded(previous: string): AssistState {
  return { working: false, undo: previous, error: null };
}

export function assistFailed(state: AssistState, message: string): AssistState {
  return { ...state, working: false, error: message };
}

/** Cancel: the field is editable again, the text and any Undo stay as they were. */
export function assistCancelled(state: AssistState): AssistState {
  return { ...state, working: false, error: null };
}

/** A staff edit of the field drops Undo and any error. No-op while idle and clean. */
export function assistEdited(state: AssistState): AssistState {
  if (state.undo === null && state.error === null) return state;
  return { ...state, undo: null, error: null };
}

/** Undo restores the previous text once and then hides. */
export function assistUndone(state: AssistState): { state: AssistState; text: string | null } {
  return { state: { ...state, undo: null, error: null }, text: state.undo };
}

/** The assist job as `api.milestoneAssist.job` returns it. */
export type AssistJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'expired' | 'cancelled';
export type AssistJobView = {
  status: AssistJobStatus;
  result: { brief: string } | { doneWhen: string } | null;
  error: string | null;
};

export type AssistOutcome =
  | { kind: 'pending' }
  | { kind: 'done'; text: string }
  | { kind: 'failed'; message: string }
  | { kind: 'cancelled' };

/** True once the job has been open for 2 minutes. */
export function assistTimedOut(startedAt: number, now: number): boolean {
  return now - startedAt >= ASSIST_CLIENT_TIMEOUT_MS;
}

/**
 * What the form does with the job's latest state. Queued and running wait,
 * unless the 2-minute guard has passed. Done gives the text. Failed and
 * expired give the job's error (or the fallback). Cancelled ends quietly.
 */
export function assistJobOutcome(
  job: AssistJobView | null | undefined,
  startedAt: number,
  now: number,
  fallback: string,
): AssistOutcome {
  if (!job || job.status === 'queued' || job.status === 'running') {
    return assistTimedOut(startedAt, now) ? { kind: 'failed', message: ASSIST_TIMED_OUT_MESSAGE } : { kind: 'pending' };
  }
  if (job.status === 'cancelled') return { kind: 'cancelled' };
  if (job.status === 'done' && job.result) {
    return { kind: 'done', text: 'brief' in job.result ? job.result.brief : job.result.doneWhen };
  }
  if (job.status === 'expired') return { kind: 'failed', message: job.error ?? ASSIST_TIMED_OUT_MESSAGE };
  return { kind: 'failed', message: job.error ?? fallback };
}

/**
 * The open run for one field. Each press opens a new run; Cancel, a finished
 * job and closing the form clear it. A result is applied only while its run
 * is still the open one, so a late answer after Cancel or close is dropped.
 */
export type AssistRun = { id: number; startedAt: number };

export function assistRunOpened(previous: AssistRun | null, now: number): AssistRun {
  return { id: (previous?.id ?? 0) + 1, startedAt: now };
}

export function assistRunApplies(open: AssistRun | null, run: AssistRun): boolean {
  return open !== null && open.id === run.id;
}

/**
 * Fixture mode for `/preview`: canned text, no Convex. `?assist=error` makes
 * every call fail, `?assist=working` holds every call open (Cancel ends it),
 * `?assist=no-runner` refuses at once with the no-runner message and
 * `?assist=update` with the runner-needs-updating message, so each state can
 * be screenshot.
 */
export type FixtureAssistMode = 'ok' | 'error' | 'working' | 'no-runner' | 'update';

const FIXTURE_MODES: readonly FixtureAssistMode[] = ['error', 'working', 'no-runner', 'update'];

export function fixtureAssistMode(search: string): FixtureAssistMode {
  const value = new URLSearchParams(search).get('assist');
  return FIXTURE_MODES.find((mode) => mode === value) ?? 'ok';
}

export const FIXTURE_IMPROVED_BRIEF =
  'Staff can improve a milestone brief with one tap and generate concise, checkable Done when lines from it, in both the New milestone and Edit all details forms.';

export const FIXTURE_DONE_WHEN = [
  'Tapping the ai icon in Brief replaces the brief with a clearer, shorter version.',
  'Generate from Brief fills Done when with 3 to 5 short, checkable lines.',
  'Undo restores the previous text until the field is edited again.',
  'Nothing is saved until the form is saved.',
].join('\n');

export function fixtureAssist(kind: AssistKind, mode: FixtureAssistMode, delayMs = 700): Promise<string> {
  if (mode === 'working') return new Promise<string>(() => {});
  if (mode === 'no-runner') return Promise.reject(new Error(NO_RUNNER_READY_MESSAGE));
  if (mode === 'update') return Promise.reject(new Error(RUNNER_NEEDS_UPDATE_MESSAGE));
  return new Promise<string>((resolve, reject) => {
    setTimeout(() => {
      if (mode === 'error') reject(new Error(kind === 'brief' ? IMPROVE_BRIEF_FALLBACK_ERROR : GENERATE_DONE_WHEN_FALLBACK_ERROR));
      else resolve(kind === 'brief' ? FIXTURE_IMPROVED_BRIEF : FIXTURE_DONE_WHEN);
    }, delayMs);
  });
}
