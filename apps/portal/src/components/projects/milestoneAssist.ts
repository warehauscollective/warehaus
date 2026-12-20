/**
 * Pure state for the milestone form's AI assist controls: the ai icon in the
 * Brief field (Improve brief) and Generate from Brief in the Done when label
 * row. Shared by New milestone and Edit all details through `FormFields`.
 *
 * One assist state per field. A call locks only its own field. Success
 * replaces the text in place and keeps the previous text for a one-step Undo,
 * which clears on the next edit of that field. Failure leaves the text alone
 * and shows a short error under the field. Nothing here saves anything.
 */

export const IMPROVE_BRIEF_LABEL = 'Improve brief with AI';
export const GENERATE_DONE_WHEN_LABEL = 'Generate from Brief';
export const UNDO_LABEL = 'Undo';
export const IMPROVE_BRIEF_WORKING = 'Improving brief…';
export const GENERATE_DONE_WHEN_WORKING = 'Writing Done when…';
export const IMPROVE_BRIEF_FALLBACK_ERROR = 'Could not improve the brief. Try again.';
export const GENERATE_DONE_WHEN_FALLBACK_ERROR = 'Could not write Done when. Try again.';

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

/** A staff edit of the field drops Undo and any error. No-op while idle and clean. */
export function assistEdited(state: AssistState): AssistState {
  if (state.undo === null && state.error === null) return state;
  return { ...state, undo: null, error: null };
}

/** Undo restores the previous text once and then hides. */
export function assistUndone(state: AssistState): { state: AssistState; text: string | null } {
  return { state: { ...state, undo: null, error: null }, text: state.undo };
}

/**
 * Fixture mode for `/preview`: canned text, no Convex. `?assist=error` makes
 * every call fail and `?assist=working` holds every call open, so the error
 * and working states can be screenshot.
 */
export type FixtureAssistMode = 'ok' | 'error' | 'working';

export function fixtureAssistMode(search: string): FixtureAssistMode {
  const value = new URLSearchParams(search).get('assist');
  return value === 'error' || value === 'working' ? value : 'ok';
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
  return new Promise<string>((resolve, reject) => {
    setTimeout(() => {
      if (mode === 'error') reject(new Error(kind === 'brief' ? IMPROVE_BRIEF_FALLBACK_ERROR : GENERATE_DONE_WHEN_FALLBACK_ERROR));
      else resolve(kind === 'brief' ? FIXTURE_IMPROVED_BRIEF : FIXTURE_DONE_WHEN);
    }, delayMs);
  });
}
