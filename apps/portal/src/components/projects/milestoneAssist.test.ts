import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  FIXTURE_DONE_WHEN,
  FIXTURE_IMPROVED_BRIEF,
  GENERATE_DONE_WHEN_LABEL,
  IMPROVE_BRIEF_LABEL,
  assistDisabled,
  assistEdited,
  assistFailed,
  assistStarted,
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
    assert.match(fields, /api\.milestoneAssist\.improveBrief/);
    assert.match(fields, /api\.milestoneAssist\.generateDoneWhen/);
    assert.match(fields, /useAction/);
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
    assert.equal(await fixtureAssist('brief', 'ok', 0), FIXTURE_IMPROVED_BRIEF);
    const lines = (await fixtureAssist('doneWhen', 'ok', 0)).split('\n');
    assert.equal(lines.length >= 3 && lines.length <= 5, true);
    assert.equal(FIXTURE_DONE_WHEN.split('\n').length, lines.length);
    await assert.rejects(fixtureAssist('brief', 'error', 0));
    assert.match(fields, /fixtures \? fixtureAssist\('brief'/);
  });
});
