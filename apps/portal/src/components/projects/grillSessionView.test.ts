import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  GRILL_VIEW_STATES,
  answeredLine,
  answersPayload,
  canSend,
  doneCountLine,
  earlierAnswer,
  failedHelper,
  failedReason,
  fixtureDrafts,
  fixtureGrillSession,
  grillAgo,
  grillSessionPreviewState,
  grillViewState,
  pickChoice,
  roundHeading,
  earlierRoundHeading,
  summaryFields,
  thinkingTitle,
  toggleAccept,
  typeAnswer,
  type GrillScope,
  type GrillSessionData,
} from './grillSessionView';

Object.assign(globalThis, { React });
const { GrillSessionView } = await import('./GrillSessionModal');

const NOW = Date.parse('2026-12-05T15:42:00Z');

const view = (session: GrillSessionData | null, scope: GrillScope, extra: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(GrillSessionView, {
      session,
      scope,
      targetName: scope === 'milestone' ? 'Optimize Runner Performance and Visibility' : 'Warehaus Portal',
      now: NOW,
      onClose: () => undefined,
      onSend: () => undefined,
      onRetry: () => undefined,
      onFinish: scope === 'milestone' ? () => undefined : undefined,
      ...extra,
    }),
  );

describe('grilling state mapping', () => {
  it('maps each session status to its Figma state', () => {
    assert.equal(grillViewState(null), 'none');
    assert.equal(grillViewState({ status: 'queued', rounds: [] }), 'queued');
    assert.equal(grillViewState({ status: 'running', rounds: [] }), 'thinking');
    const one = fixtureGrillSession('questions', 'milestone');
    assert.equal(grillViewState(one), 'questions');
    assert.equal(grillViewState(fixtureGrillSession('history', 'milestone')), 'history');
    assert.equal(grillViewState({ status: 'done', rounds: [] }), 'done');
    assert.equal(grillViewState({ status: 'failed', rounds: [] }), 'failed');
    assert.equal(grillViewState({ status: 'cancelled', rounds: [] }), 'failed');
  });

  it('every fixture shows the state it is named for', () => {
    for (const scope of ['milestone', 'project'] as const) {
      for (const state of GRILL_VIEW_STATES) assert.equal(grillViewState(fixtureGrillSession(state, scope)), state);
    }
  });

  it('reads the preview state from the search string', () => {
    assert.equal(grillSessionPreviewState('?grillSession=history&details=grill'), 'history');
    assert.equal(grillSessionPreviewState('?grillSession=nope'), null);
    assert.equal(grillSessionPreviewState(''), null);
  });
});

describe('grilling copy', () => {
  it('headings, counts and times', () => {
    assert.equal(roundHeading(1, 3), 'ROUND 1 · 3 QUESTIONS');
    assert.equal(roundHeading(2, 1), 'ROUND 2 · 1 QUESTION');
    assert.equal(earlierRoundHeading(1, 3), 'ROUND 1 · 3 ANSWERS');
    assert.equal(thinkingTitle(fixtureGrillSession('thinking', 'milestone')), 'Writing round 2');
    assert.equal(doneCountLine(fixtureGrillSession('done', 'milestone')), '2 rounds · 5 answers');
    assert.equal(grillAgo(NOW - 2_000, NOW), 'Just now');
    assert.equal(grillAgo(NOW - 12_000, NOW), '12s ago');
    assert.equal(grillAgo(NOW - 5 * 60_000, NOW), '5m ago');
    assert.equal(grillAgo(NOW - 3 * 3_600_000, NOW), '3h ago');
  });

  it('failed: the reason, or why it closed, and what was kept', () => {
    const failed = fixtureGrillSession('failed', 'milestone');
    assert.equal(failedReason(failed), 'The runner lost its Claude Code session while writing round 2 (exit code 1).');
    assert.equal(failedReason({ status: 'cancelled' }), 'Grilling was cancelled.');
    assert.equal(
      failedHelper('milestone', failed),
      'Your answers through round 1 are saved to the Brief. Try again queues grilling and picks up from the last round.',
    );
    assert.equal(
      failedHelper('project', failed),
      'Your answers through round 1 are saved to the project. Try again queues grilling and picks up from the last round.',
    );
    assert.match(failedHelper('project', { rounds: [] }), /starts from the first round/);
  });

  it('an accepted recommendation is marked in the history', () => {
    const q = { id: 'a', title: 'T', question: 'Q?', recommended: 'R.' };
    assert.equal(earlierAnswer(q, { id: 'a', answer: 'R.', acceptedRecommended: true }), 'R.  (recommended)');
    assert.equal(earlierAnswer(q, { id: 'a', answer: 'Mine.', acceptedRecommended: false }), 'Mine.');
  });

  it('reads the summary into labelled fields', () => {
    assert.deepEqual(summaryFields('Who it is for: Staff.\nStill open: None.'), [
      { label: 'WHO IT IS FOR', body: 'Staff.' },
      { label: 'STILL OPEN', body: 'None.' },
    ]);
    assert.deepEqual(summaryFields('## Goal\nShip from the Portal.\n\nA plain note\nthat wraps.'), [
      { label: 'GOAL', body: 'Ship from the Portal.' },
      { label: null, body: 'A plain note that wraps.' },
    ]);
    assert.deepEqual(summaryFields(''), []);
  });
});

describe('answer form', () => {
  const round = fixtureGrillSession('questions', 'milestone').rounds[0]!;

  it('accept, type and pick, and the answered line', () => {
    let drafts = {};
    assert.equal(answeredLine(round, drafts), '0 of 3 answered');
    drafts = toggleAccept(drafts, 'audience');
    drafts = typeAnswer(drafts, 'done', 'My answer');
    assert.equal(answeredLine(round, drafts), '2 of 3 answered');
    assert.equal(canSend(round, drafts), false);
    drafts = pickChoice(drafts, 'scope', 'Yes');
    assert.equal(canSend(round, drafts), true);
    assert.deepEqual(answersPayload(round, drafts), [
      { id: 'audience', answer: '', acceptedRecommended: true },
      { id: 'done', answer: 'My answer', acceptedRecommended: false },
      { id: 'scope', answer: 'Yes', acceptedRecommended: false },
    ]);
  });

  it('typing replaces an accepted recommendation; unticking empties it', () => {
    let drafts = toggleAccept({}, 'audience');
    drafts = typeAnswer(drafts, 'audience', 'Different');
    assert.deepEqual(drafts, { audience: { text: 'Different', accepted: false } });
    drafts = toggleAccept(toggleAccept(drafts, 'audience'), 'audience');
    assert.equal(answeredLine(round, drafts), '0 of 3 answered');
    assert.equal(canSend(round, typeAnswer({}, 'done', '   ')), false);
  });

  it('the fixture drafts match the Figma round', () => {
    assert.equal(answeredLine(round, fixtureDrafts('questions')), '2 of 3 answered');
  });
});

describe('grilling modal body', () => {
  it('renders every state for a milestone and a project, at 1440 and 390', () => {
    for (const scope of ['milestone', 'project'] as const) {
      for (const state of GRILL_VIEW_STATES) {
        for (const phone of [false, true]) {
          const html = view(fixtureGrillSession(state, scope, NOW), scope, { phone, initialDrafts: fixtureDrafts(state) });
          assert.match(html, new RegExp(`data-grill-state="${state}"`));
          assert.match(html, new RegExp(`data-grill-scope="${scope}"`));
        }
      }
    }
  });

  it('queued: waiting for a runner, the target and Close only', () => {
    const html = view(fixtureGrillSession('queued', 'milestone', NOW), 'milestone');
    assert.match(html, /Waiting for a runner/);
    assert.match(html, /its Claude Code writes the questions here\. You can close this and come back\./);
    assert.match(html, /None yet/);
    assert.match(html, /Just now/);
    assert.match(html, /Optimize Runner Performance and Visibility/);
    assert.doesNotMatch(html, /grill-send|grill-finish/);
    assert.match(view(fixtureGrillSession('queued', 'project', NOW), 'project'), /PROJECT|Project<\/p>/);
  });

  it('thinking: writing the next round, with the runner', () => {
    const html = view(fixtureGrillSession('thinking', 'milestone', NOW), 'milestone');
    assert.match(html, /Writing round 2/);
    assert.match(html, /reading this milestone, its Brief and your answers so far/);
    assert.match(html, /peter-mbp-prod/);
    assert.match(html, /12s ago/);
    assert.match(view(fixtureGrillSession('thinking', 'project', NOW), 'project'), /reading this project, its brief and glossary/);
  });

  it('questions: each question, recommended answer, choices and the send row', () => {
    const html = view(fixtureGrillSession('questions', 'milestone', NOW), 'milestone', { initialDrafts: fixtureDrafts('questions') });
    assert.match(html, /ROUND 1 · 3 QUESTIONS/);
    assert.equal(html.match(/data-testid="grill-question"/g)?.length, 3);
    assert.match(html, /Who reads the runner numbers first\?/);
    assert.match(html, /RECOMMENDED|Recommended/);
    assert.match(html, /Accept recommended/);
    assert.match(html, /Accepted\. Type here to answer differently\./);
    assert.match(html, /Type your answer/);
    assert.match(html, /2 of 3 answered/);
    assert.match(html, /Done grilling, plan now/);
    assert.match(html, /<button(?=[^>]*data-testid="grill-send")(?=[^>]*disabled)/);
    assert.match(html, /Done grilling, plan now ends it and starts planning\./);
  });

  it('project rounds have no Done grilling, plan now', () => {
    const html = view(fixtureGrillSession('questions', 'project', NOW), 'project');
    assert.doesNotMatch(html, /grill-finish/);
    assert.match(html, /Grilling ends when the runner has no more questions\./);
  });

  it('history: earlier rounds read-only above the current round', () => {
    const html = view(fixtureGrillSession('history', 'milestone', NOW), 'milestone', { initialDrafts: fixtureDrafts('history') });
    assert.match(html, /ROUND 1 · 3 ANSWERS/);
    assert.match(html, /Q1 · Who it is for/);
    assert.match(html, /clients do not\.  \(recommended\)/);
    assert.match(html, /ROUND 2 · 2 QUESTIONS/);
    assert.match(html, /1 of 2 answered/);
  });

  it('done: what was saved and Close', () => {
    const milestone = view(fixtureGrillSession('done', 'milestone', NOW), 'milestone');
    assert.match(milestone, /Grilling done/);
    assert.match(milestone, /MILESTONE BRIEF/);
    assert.match(milestone, /WHO IT IS FOR/);
    assert.match(milestone, /Saved to the milestone Brief\./);
    const project = view(fixtureGrillSession('done', 'project', NOW), 'project');
    assert.match(project, /Saved to this project\. The runner reads the brief, glossary and decisions/);
    assert.match(project, /AUDIENCE/);
  });

  it('failed: reason and Try again', () => {
    const html = view(fixtureGrillSession('failed', 'milestone', NOW), 'milestone');
    assert.match(html, /Grilling stopped/);
    assert.match(html, /exit code 1/);
    // The label sits inside the loading-aware ButtonContent wrapper.
    assert.match(html, /data-testid="grill-retry"[^>]*>(?:(?!<\/button>)[\s\S])*>Try again</);
  });

  it('no session yet reads as waiting, and an error shows', () => {
    const html = view(null, 'project', { error: 'Could not send the answers.' });
    assert.match(html, /data-grill-state="none"/);
    assert.match(html, /Waiting for a runner/);
    assert.match(html, /role="alert"[^>]*>Could not send the answers\./);
  });
});
