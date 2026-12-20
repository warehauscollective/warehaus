import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  NO_RUNNER_READY as SERVER_NO_RUNNER_READY,
  RUNNER_NEEDS_UPDATE as SERVER_RUNNER_NEEDS_UPDATE,
  ASSIST_TIMED_OUT_MESSAGE as SERVER_TIMED_OUT,
  ASSIST_TIMEOUT_MS as SERVER_TIMEOUT_MS,
} from '../../../convex/_lib/milestoneAssist';
import {
  ASSIST_CLIENT_TIMEOUT_MS,
  ASSIST_TIMED_OUT_MESSAGE,
  CANCEL_ASSIST_LABEL,
  FIXTURE_DONE_WHEN,
  FIXTURE_IMPROVED_BRIEF,
  GENERATE_DONE_WHEN_LABEL,
  IMPROVE_BRIEF_LABEL,
  NO_RUNNER_READY_MESSAGE,
  RUNNER_NEEDS_UPDATE_MESSAGE,
  assistCancelled,
  assistDisabled,
  assistEdited,
  assistFailed,
  assistJobOutcome,
  assistRunApplies,
  assistRunOpened,
  assistStarted,
  assistTimedOut,
  assistSucceeded,
  assistUndone,
  fixtureAssist,
  fixtureAssistMode,
  idleAssist,
} from './milestoneAssist';

const forms = readFileSync(new URL('./MilestoneForms.tsx', import.meta.url), 'utf8');
const fields = forms.slice(forms.indexOf('function FormFields'), forms.indexOf('function ProjectResources'));

describe('milestone assist', () => {
  it('labels the ai icon and the Generate from Brief button', () => {
    assert.equal(GENERATE_DONE_WHEN_LABEL, 'Generate from Brief');
    assert.equal(IMPROVE_BRIEF_LABEL, 'Improve brief with AI');
    assert.match(fields, /aria-label=\{IMPROVE_BRIEF_LABEL\}/);
    assert.match(fields, /<Icon name="MagicStar"/);
    assert.match(fields, /\{GENERATE_DONE_WHEN_LABEL\}/);
    assert.match(fields, /useMutation\(api\.milestoneAssist\.request\)/);
    assert.match(fields, /assistOptions\('improve_brief'\)/);
    assert.match(fields, /assistOptions\('done_when'\)/);
  });

  it('queues a runner job and watches it, with no direct AI call', () => {
    assert.match(forms, /useSafeQuery<AssistJobView>\(api\.milestoneAssist\.job, jobId \? \{ jobId \} : 'skip'\)/);
    assert.match(fields, /useMutation\(api\.milestoneAssist\.cancel\)/);
    assert.equal(forms.includes('useAction'), false);
    assert.equal(forms.includes('improveBrief'), false);
    assert.equal(forms.includes('generateDoneWhen'), false);
  });

  it('reads each job state: waits while queued or running, then done, failed, expired or cancelled', () => {
    const fallback = 'Could not improve the brief. Try again.';
    const at = 1_000;
    assert.deepEqual(assistJobOutcome(undefined, at, at, fallback), { kind: 'pending' });
    assert.deepEqual(assistJobOutcome({ status: 'queued', result: null, error: null }, at, at + 5_000, fallback), { kind: 'pending' });
    assert.deepEqual(assistJobOutcome({ status: 'running', result: null, error: null }, at, at + 5_000, fallback), { kind: 'pending' });
    assert.deepEqual(assistJobOutcome({ status: 'done', result: { brief: 'Better' }, error: null }, at, at, fallback), { kind: 'done', text: 'Better' });
    assert.deepEqual(assistJobOutcome({ status: 'done', result: { doneWhen: 'a\nb\nc' }, error: null }, at, at, fallback), {
      kind: 'done',
      text: 'a\nb\nc',
    });
    assert.deepEqual(assistJobOutcome({ status: 'failed', result: null, error: 'The AI could not answer. Try again.' }, at, at, fallback), {
      kind: 'failed',
      message: 'The AI could not answer. Try again.',
    });
    assert.deepEqual(assistJobOutcome({ status: 'failed', result: null, error: null }, at, at, fallback), { kind: 'failed', message: fallback });
    assert.deepEqual(assistJobOutcome({ status: 'expired', result: null, error: null }, at, at, fallback), {
      kind: 'failed',
      message: ASSIST_TIMED_OUT_MESSAGE,
    });
    assert.deepEqual(assistJobOutcome({ status: 'cancelled', result: null, error: null }, at, at, fallback), { kind: 'cancelled' });
  });

  it('gives up after 2 minutes on the client too, with a try-again error', () => {
    assert.equal(ASSIST_CLIENT_TIMEOUT_MS, 120_000);
    assert.equal(ASSIST_CLIENT_TIMEOUT_MS, SERVER_TIMEOUT_MS);
    assert.equal(ASSIST_TIMED_OUT_MESSAGE, SERVER_TIMED_OUT);
    assert.match(ASSIST_TIMED_OUT_MESSAGE, /Try again/);
    assert.equal(assistTimedOut(0, 119_999), false);
    assert.equal(assistTimedOut(0, 120_000), true);
    assert.deepEqual(assistJobOutcome({ status: 'running', result: null, error: null }, 0, 120_000, 'x'), {
      kind: 'failed',
      message: ASSIST_TIMED_OUT_MESSAGE,
    });
    assert.match(forms, /run.startedAt \+ ASSIST_CLIENT_TIMEOUT_MS/);
  });

  it('Cancel restores the editable field, keeps the text and Undo, and sits beside the working line', () => {
    const working = assistStarted(assistSucceeded('before'));
    assert.deepEqual(assistCancelled(working), { working: false, undo: 'before', error: null });
    assert.equal(CANCEL_ASSIST_LABEL, 'Cancel');
    assert.match(forms, /function AssistWorking\([^)]*onCancel/);
    assert.match(fields, /data-testid="milestone-brief"[\s\S]*testId="milestone-brief-cancel" onCancel=\{brief\.cancel\}/);
    assert.match(fields, /testId="milestone-goals-cancel" onCancel=\{doneWhen\.cancel\}/);
    assert.match(forms, /cancelJob: \(jobId\) => cancelAssist\(\{ jobId \}\)/);
  });

  it('reuses the Building indicator loader for Cancel instead of copying its CSS', () => {
    assert.match(forms, /import \{ BuildingIndicator \} from '\.\/BuildingIndicator'/);
    assert.match(forms, /<BuildingIndicator state="live"/);
  });

  it('drops a late result after Cancel or after the form closes', () => {
    const first = assistRunOpened(null, 0);
    const second = assistRunOpened(first, 10);
    assert.equal(second.id, first.id + 1);
    assert.equal(assistRunApplies(first, first), true);
    // Cancel or unmount clears the open run: nothing applies afterwards.
    assert.equal(assistRunApplies(null, first), false);
    // A new press replaces the run: the old one's answer is ignored.
    assert.equal(assistRunApplies(second, first), false);
    // The unmount cleanup cancels the open job on the server.
    assert.match(forms, /\(\) => \(\) => \{[\s\S]*?runRef\.current = null;[\s\S]*?cancelJob\(id\)/);
  });

  it('shows the no-runner and needs-update messages, the same copy as the server', () => {
    assert.equal(NO_RUNNER_READY_MESSAGE, 'No runner is ready. Try again when a runner is online.');
    assert.equal(RUNNER_NEEDS_UPDATE_MESSAGE, 'The runner needs updating to use AI assist');
    assert.equal(NO_RUNNER_READY_MESSAGE, SERVER_NO_RUNNER_READY);
    assert.equal(RUNNER_NEEDS_UPDATE_MESSAGE, SERVER_RUNNER_NEEDS_UPDATE);
    // A refused request fails at once through FieldError; nothing is watched.
    assert.match(forms, /userFacingErrorMessage\(err, fallback\)/);
  });

  it('disables both controls while the brief is empty after trim', () => {
    assert.equal(assistDisabled('', false), true);
    assert.equal(assistDisabled('   \n ', false), true);
    assert.equal(assistDisabled('Ship the form', false), false);
    assert.equal(assistDisabled('Ship the form', true), true);
    assert.match(fields, /disabled=\{assistDisabled\(objective, brief\.state\.working\)\}/);
    assert.match(fields, /disabled=\{assistDisabled\(objective, false\)\}/);
  });

  it('locks only the field whose call runs', () => {
    assert.match(fields, /readOnly=\{brief\.state\.working\}/);
    assert.match(fields, /readOnly=\{doneWhen\.state\.working\}/);
    assert.equal(fields.includes('disabled={brief.state.working}'), false);
    assert.equal(fields.includes('disabled={doneWhen.state.working}'), false);
    assert.equal((fields.match(/readOnly=/g) ?? []).length, 2);
    assert.equal(assistStarted(idleAssist).working, true);
  });

  it('offers a one-step Undo that restores the previous text', () => {
    const done = assistSucceeded('old brief');
    assert.deepEqual(done, { working: false, undo: 'old brief', error: null });
    const undone = assistUndone(done);
    assert.equal(undone.text, 'old brief');
    assert.equal(undone.state.undo, null);
    assert.equal(assistUndone(undone.state).text, null);
  });

  it('clears Undo on the next edit of the field', () => {
    const edited = assistEdited(assistSucceeded(''));
    assert.equal(edited.undo, null);
    assert.equal(assistEdited(idleAssist), idleAssist);
  });

  it('keeps the text and Undo on failure and shows the error under the field', () => {
    const failed = assistFailed(assistStarted(assistSucceeded('before')), 'AI assist is not set up.');
    assert.deepEqual(failed, { working: false, undo: 'before', error: 'AI assist is not set up.' });
    assert.match(forms, /userFacingErrorMessage\(err, fallback\)/);
    assert.match(fields, /<FieldError id="milestone-brief-error">/);
    assert.match(fields, /<FieldError id="milestone-goals-error">/);
  });

  it('returns canned text in fixture mode, with error and working previews', async () => {
    assert.equal(fixtureAssistMode(''), 'ok');
    assert.equal(fixtureAssistMode('?assist=error'), 'error');
    assert.equal(fixtureAssistMode('?assist=working'), 'working');
    assert.equal(fixtureAssistMode('?assist=no-runner'), 'no-runner');
    assert.equal(fixtureAssistMode('?assist=update'), 'update');
    assert.equal(fixtureAssistMode('?assist=other'), 'ok');
    await assert.rejects(fixtureAssist('brief', 'no-runner', 0), { message: NO_RUNNER_READY_MESSAGE });
    await assert.rejects(fixtureAssist('doneWhen', 'update', 0), { message: RUNNER_NEEDS_UPDATE_MESSAGE });
    assert.equal(await fixtureAssist('brief', 'ok', 0), FIXTURE_IMPROVED_BRIEF);
    const lines = (await fixtureAssist('doneWhen', 'ok', 0)).split('\n');
    assert.equal(lines.length >= 3 && lines.length <= 5, true);
    assert.equal(FIXTURE_DONE_WHEN.split('\n').length, lines.length);
    await assert.rejects(fixtureAssist('brief', 'error', 0));
    assert.match(forms, /if \(options\.fixtures\) \{[\s\S]*?fixtureAssist\(kind, fixtureAssistMode/);
  });
});
