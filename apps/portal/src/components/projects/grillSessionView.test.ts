import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  GRILL_PREVIEW_STATES,
  GRILL_SEND_ERROR,
  GRILL_VIEW_STATES,
  answeredHelper,
  answeredLine,
  canNextRound,
  endedByClaude,
  grillDate,
  sentLine,
  transcriptRounds,
  composerHeading,
  composerKeyAction,
  draftBubble,
  firstUnanswered,
  fixturePreview,
  grillDuration,
  grillRunnersLine,
  grillWaitCopy,
  nextUnanswered,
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

const view = (session: GrillSessionData | null | undefined, scope: GrillScope, extra: Record<string, unknown> = {}) =>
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
    assert.equal(grillViewState(undefined), 'loading');
    assert.equal(grillViewState(null), 'none');
    assert.equal(grillViewState({ status: 'queued', rounds: [] }), 'queued');
    assert.equal(grillViewState({ status: 'running', rounds: [] }), 'thinking');
    const one = fixtureGrillSession('questions', 'milestone');
    assert.equal(grillViewState(one), 'questions');
    assert.equal(grillViewState(fixtureGrillSession('history', 'milestone')), 'history');
    assert.equal(grillViewState({ status: 'done', rounds: [] }), 'done');
    assert.equal(grillViewState({ status: 'failed', rounds: [] }), 'failed');
    assert.equal(grillViewState({ status: 'cancelled', rounds: [] }), 'failed');
    assert.equal(grillViewState({ status: 'answered', rounds: [] }), 'answered');
    assert.equal(grillViewState({ status: 'queued', rounds: [], finishRequested: true }), 'finishing');
    assert.equal(grillViewState({ status: 'running', rounds: [], finishRequested: true }), 'finishing');
  });

  it('Next round stops at 12 rounds; a done session staff did not finish was ended by Claude', () => {
    const answered = fixtureGrillSession('answered', 'milestone');
    assert.equal(canNextRound(answered), true);
    const last = fixturePreview('answered-last', 'milestone', NOW).session!;
    assert.equal(last.rounds.length, 12);
    assert.equal(canNextRound(last), false);
    assert.equal(canNextRound({ status: 'awaiting_answers', rounds: [] }), false);
    assert.equal(sentLine(answered), 'SENT · ROUND 2 OF 12');
    assert.equal(answeredHelper(answered), 'Round 2 sent. Start another round or finish.');
    assert.equal(answeredHelper(last), '12 of 12 rounds. Finish grilling to write the brief.');
    assert.equal(endedByClaude(fixtureGrillSession('done', 'milestone')), false);
    assert.equal(endedByClaude(fixturePreview('ended', 'milestone', NOW).session!), true);
  });

  it('the transcript holds every round with its questions, recommended answers and answers', () => {
    const rounds = transcriptRounds({ rounds: [...fixtureGrillSession('done', 'milestone').rounds, { questions: fixtureGrillSession('questions', 'milestone').rounds[0]!.questions }] });
    assert.equal(rounds.length, 3);
    assert.equal(rounds[0]!.number, 1);
    assert.equal(rounds[0]!.answered, 3);
    assert.equal(rounds[0]!.questions[0]!.question.recommended, 'Staff on the milestone page. Peter sees the same numbers, clients do not.');
    assert.equal(rounds[0]!.questions[1]!.answer?.acceptedRecommended, false);
    assert.equal(rounds[2]!.answered, 0);
    assert.equal(rounds[2]!.questions[0]!.answer, null);
    assert.equal(grillDate(Date.parse('2026-12-20T15:00:00Z')), '20 Dec 2026');
  });

  it('every fixture shows the state it is named for', () => {
    for (const scope of ['milestone', 'project'] as const) {
      for (const state of GRILL_VIEW_STATES) assert.equal(grillViewState(fixtureGrillSession(state, scope)), state);
    }
  });

  it('reads the preview state from the search string', () => {
    assert.equal(grillSessionPreviewState('?grillSession=history&details=grill'), 'history');
    for (const state of ['loading', 'no-runner', 'runners-busy', 'runner-outdated', 'no-repo', 'cancel-confirm', 'stalled', 'sending', 'send-error', 'answered', 'answered-last', 'finishing', 'ended', 'transcript'] as const) {
      assert.equal(grillSessionPreviewState(`?grillSession=${state}`), state);
    }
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
    assert.equal(failedReason(failed), "The runner's Claude Code exited before it wrote round 2.");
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
    drafts = pickChoice(drafts, 'scope', 'Software only');
    assert.equal(canSend(round, drafts), true);
    assert.deepEqual(answersPayload(round, drafts), [
      { id: 'audience', answer: '', acceptedRecommended: true },
      { id: 'done', answer: 'My answer', acceptedRecommended: false },
      { id: 'scope', answer: 'Software only', acceptedRecommended: false },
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

describe('wait reasons', () => {
  it('each reason has its own copy; a milestone can skip to planning, a project cannot', () => {
    const tails = { milestone: 'Keep waiting, cancel, or skip the questions with Done grilling, plan now.', project: 'Keep waiting or cancel.' };
    for (const scope of ['milestone', 'project'] as const) {
      const none = grillWaitCopy('no_runner_online', scope)!;
      assert.equal(none.title, 'No runner is online');
      assert.equal(
        none.body,
        `Grilling is queued, but no runner is online to pick it up. Open the Warehaus Runner app on a Mac and grilling starts on its own. ${tails[scope]}`,
      );
      assert.equal(none.tone, 'warning');
      assert.equal(grillWaitCopy('runners_busy', scope)!.title, 'Every runner is busy');
      assert.deepEqual(grillWaitCopy('runners_paused', scope), grillWaitCopy('runners_busy', scope));
      assert.equal(
        grillWaitCopy('runner_update_needed', scope)!.body,
        `Grilling is queued, but the online runners are too old to grill. Update the Warehaus Runner app on the Mac and grilling starts on its own. ${tails[scope]}`,
      );
      assert.equal(grillWaitCopy('picking_up', scope)!.title, 'Waiting for a runner');
      assert.equal(grillWaitCopy('working', scope), null);
    }
    assert.equal(
      grillWaitCopy('stalled', 'milestone', { round: 2, quietFor: '6 minutes' })!.body,
      'The runner took round 2 but has sent no sign of life for 6 minutes. Its Mac may be asleep or offline. Keep waiting, or try again to put grilling back in the queue. Your answers so far are saved.',
    );
  });

  it('the runners line and durations', () => {
    assert.equal(grillRunnersLine({ reason: 'no_runner_online', onlineRunners: 0 }), 'None online');
    assert.equal(grillRunnersLine({ reason: 'runners_busy', onlineRunners: 2 }), '2 online · busy');
    assert.equal(grillRunnersLine({ reason: 'runners_paused', onlineRunners: 2 }), '2 online · paused');
    assert.equal(grillRunnersLine({ reason: 'runner_update_needed', onlineRunners: 1 }), '1 online · too old to grill');
    assert.equal(grillRunnersLine({ reason: 'picking_up', onlineRunners: 1 }), 'None yet');
    assert.equal(grillRunnersLine(null), 'None yet');
    assert.equal(grillDuration(30_000), 'under a minute');
    assert.equal(grillDuration(60_000), '1 minute');
    assert.equal(grillDuration(6 * 60_000), '6 minutes');
    assert.equal(grillDuration(2 * 3_600_000), '2 hours');
  });
});

describe('composer', () => {
  const round = fixtureGrillSession('questions', 'milestone').rounds[0]!;

  it('starts on the first unanswered question and moves on to the next one', () => {
    assert.equal(firstUnanswered(round, {}), 'audience');
    assert.equal(firstUnanswered(round, fixtureDrafts('questions')), 'scope');
    assert.equal(nextUnanswered(round, { audience: { text: '', accepted: true } }, 'audience'), 'done');
    assert.equal(nextUnanswered(round, { scope: { text: 'x', accepted: false } }, 'scope'), 'audience');
    const all = { audience: { text: 'a', accepted: false }, done: { text: 'b', accepted: false }, scope: { text: 'c', accepted: false } };
    assert.equal(nextUnanswered(round, all, 'audience'), null);
    assert.equal(firstUnanswered(round, all), 'scope');
    assert.equal(composerHeading(round, 'scope'), 'ANSWERING Q3 · OUT OF SCOPE');
  });

  it('a draft shows as a staff bubble: the recommended answer when accepted', () => {
    const q = round.questions[0]!;
    assert.deepEqual(draftBubble(q, { text: '', accepted: true }), { text: q.recommended, recommended: true });
    assert.deepEqual(draftBubble(q, { text: ' Mine ', accepted: false }), { text: 'Mine', recommended: false });
    assert.equal(draftBubble(q, { text: '  ', accepted: false }), null);
  });

  it('Cmd/Ctrl+Enter sends when every question is answered; Enter moves on', () => {
    const ready = { canSend: true, answered: true, hasNext: false, sending: false };
    assert.equal(composerKeyAction({ key: 'Enter', metaKey: true }, ready), 'send');
    assert.equal(composerKeyAction({ key: 'Enter', ctrlKey: true }, ready), 'send');
    assert.equal(composerKeyAction({ key: 'Enter', metaKey: true }, { ...ready, canSend: false }), null);
    assert.equal(composerKeyAction({ key: 'Enter', metaKey: true }, { ...ready, sending: true }), null);
    assert.equal(composerKeyAction({ key: 'Enter', metaKey: true, isComposing: true }, ready), null);
    assert.equal(composerKeyAction({ key: 'Enter' }, { ...ready, hasNext: true }), 'next');
    assert.equal(composerKeyAction({ key: 'Enter' }, { ...ready, answered: false, hasNext: true }), null);
    assert.equal(composerKeyAction({ key: 'Enter', shiftKey: true }, { ...ready, hasNext: true }), null);
    assert.equal(composerKeyAction({ key: 'a', metaKey: true }, ready), null);
  });
});

describe('grilling modal body', () => {
  const preview = (state: (typeof GRILL_PREVIEW_STATES)[number], scope: GrillScope, extra: Record<string, unknown> = {}) => {
    const p = fixturePreview(state, scope, NOW);
    return view(p.session, scope, {
      initialDrafts: p.drafts,
      sending: p.sending,
      sendError: p.sendError,
      noRepo: p.noRepo,
      initialConfirmCancel: p.confirmCancel,
      readOnly: p.readOnly,
      sessions: p.sessions,
      onCancel: () => undefined,
      ...extra,
    });
  };

  it('renders every preview state for a milestone and a project, at 1440 and 390', () => {
    for (const scope of ['milestone', 'project'] as const) {
      for (const state of GRILL_PREVIEW_STATES) {
        for (const phone of [false, true]) {
          const html = preview(state, scope, { phone });
          assert.match(html, /data-testid="grill-session"/);
          assert.match(html, new RegExp(`data-grill-scope="${scope}"`));
        }
      }
      for (const state of GRILL_VIEW_STATES) assert.match(view(fixtureGrillSession(state, scope, NOW), scope), new RegExp(`data-grill-state="${state}"`));
    }
  });

  it('loading is not the same as no session', () => {
    const loading = preview('loading', 'milestone');
    assert.match(loading, /data-grill-state="loading"/);
    assert.match(loading, /Loading grilling/);
    assert.doesNotMatch(loading, /Waiting for a runner/);
    const none = view(null, 'project', { error: 'Could not start grilling.' });
    assert.match(none, /data-grill-state="none"/);
    assert.match(none, /Grilling has not started/);
    assert.match(none, /data-testid="grill-start"[^>]*>Start grilling</);
    assert.match(none, /role="alert"[^>]*>Could not start grilling\./);
  });

  it('queued: waiting for a runner, the target, Cancel grilling and Done grilling, plan now', () => {
    const html = preview('queued', 'milestone');
    assert.match(html, /data-wait="picking_up"/);
    assert.match(html, /Waiting for a runner/);
    assert.match(html, /its Claude Code writes the questions here\. You can close this and come back\./);
    assert.match(html, /None yet/);
    assert.match(html, /Just now/);
    assert.match(html, /Optimize Runner Performance and Visibility/);
    assert.match(html, /data-testid="grill-cancel"[^>]*>Cancel grilling</);
    assert.match(html, /data-testid="grill-finish"/);
    assert.doesNotMatch(html, /grill-send/);
    const project = preview('queued', 'project');
    assert.match(project, />PROJECT</);
    assert.doesNotMatch(project, /grill-finish/);
  });

  it('queued: says why it waits, with the runner count', () => {
    const none = preview('no-runner', 'milestone');
    assert.match(none, /data-wait="no_runner_online"/);
    assert.match(none, /No runner is online/);
    assert.match(none, /None online/);
    assert.match(none, /4m ago/);
    assert.match(none, /data-tone="warning"/);
    const busy = preview('runners-busy', 'project');
    assert.match(busy, /Every runner is busy/);
    assert.match(busy, /2 online · busy/);
    assert.match(busy, /Keep waiting or cancel\./);
    assert.match(preview('runners-paused', 'milestone'), /2 online · paused/);
    const old = preview('runner-outdated', 'milestone');
    assert.match(old, /Runners need an update/);
    assert.match(old, /1 online · too old to grill/);
  });

  it('cancel confirm: Keep waiting or Cancel grilling', () => {
    const html = preview('cancel-confirm', 'milestone');
    assert.match(html, /Cancel grilling\?/);
    assert.match(html, /The runner stops and asks nothing more\. Answers you already sent stay saved\./);
    assert.match(html, /data-testid="grill-keep-waiting"[^>]*>Keep waiting</);
    assert.match(html, /data-testid="grill-cancel-confirm-button"[^>]*>Cancel grilling</);
    assert.doesNotMatch(html, /data-testid="grill-cancel"/);
  });

  it('no Cancel grilling without a cancel action', () => {
    assert.doesNotMatch(view(fixtureGrillSession('queued', 'milestone', NOW), 'milestone'), /grill-cancel/);
  });

  it('thinking: writing the next round inline in the thread, with the runner', () => {
    const html = preview('thinking', 'milestone');
    assert.match(html, /ROUND 1 · 3 ANSWERS/);
    assert.match(html, />ROUND 2</);
    assert.match(html, /Writing round 2/);
    assert.match(html, /reading this milestone, its Brief and your answers so far/);
    assert.match(html, /Studio Mac/);
    assert.match(html, /40s ago/);
    assert.match(html, /data-testid="grill-cancel"/);
    assert.doesNotMatch(html, /went quiet/);
    assert.match(preview('thinking', 'project'), /reading this project, its brief and glossary/);
  });

  it('stalled: the warning, the last sign of life and Try again', () => {
    const html = preview('stalled', 'milestone');
    assert.match(html, /The runner went quiet/);
    assert.match(html, /The runner took round 2 but has sent no sign of life for 6 minutes\./);
    assert.match(html, /LAST SIGN OF LIFE/);
    assert.match(html, /6m ago/);
    assert.match(html, /data-testid="grill-retry"[^>]*>Try again</);
    assert.match(html, /data-testid="grill-cancel"/);
  });

  it('questions: runner messages left, staff drafts right, and the composer', () => {
    const html = preview('questions', 'milestone');
    assert.match(html, /ROUND 1 · 3 QUESTIONS/);
    assert.equal(html.match(/data-testid="grill-question"/g)?.length, 3);
    assert.equal(html.match(/data-testid="grill-message-staff"/g)?.length, 2);
    assert.match(html, /Who reads the runner numbers first\?/);
    assert.match(html, />Recommended</);
    assert.match(html, /\(recommended\)/);
    assert.match(html, /Accept recommended/);
    assert.match(html, /ANSWERING Q3 · OUT OF SCOPE/);
    assert.equal(html.match(/data-testid="grill-current"/g)?.length, 1);
    assert.match(html, /Answer below/);
    assert.match(html, /Type your answer/);
    assert.match(html, /2 of 3 answered/);
    assert.match(html, /Done grilling, plan now/);
    assert.match(html, /<button(?=[^>]*data-testid="grill-send")(?=[^>]*disabled)/);
    assert.match(html, /Done grilling, plan now ends it and starts planning\./);
    assert.match(html, /aria-keyshortcuts="Meta\+Enter Control\+Enter"/);
  });

  it('project rounds have no Done grilling, plan now', () => {
    const html = preview('questions', 'project');
    assert.doesNotMatch(html, /grill-finish/);
    assert.match(html, /Grilling ends when the runner has no more questions\./);
  });

  it('history: earlier rounds inline in the thread above the current round', () => {
    const html = preview('history', 'milestone');
    assert.doesNotMatch(html, /grill-earlier-round/);
    assert.match(html, /ROUND 1 · 3 ANSWERS/);
    assert.equal(html.match(/data-testid="grill-earlier-question"/g)?.length, 3);
    assert.match(html, /Who it is for/);
    assert.match(html, /ROUND 2 · 2 QUESTIONS/);
    assert.match(html, /ANSWERING Q2 · TOKENS/);
    assert.match(html, /1 of 2 answered/);
    assert.doesNotMatch(html, /ends it and starts planning/);
  });

  it('sending: the drafts go dim, Sending, and Send answers is busy', () => {
    const html = preview('sending', 'milestone');
    assert.match(html, /data-grill-sending="true"/);
    assert.match(html, /data-testid="grill-sending"[^>]*>Sending</);
    assert.match(html, /<button(?=[^>]*data-testid="grill-send")(?=[^>]*aria-busy="true")(?=[^>]*disabled)/);
    assert.match(html, /Sending answers/);
    assert.match(html, /<textarea(?=[^>]*disabled)/);
    assert.match(html, /2 of 2 answered/);
    assert.doesNotMatch(html, /data-testid="grill-current"/);
  });

  it('send error: the drafts stay, Not sent, and Retry resends them', () => {
    const p = fixturePreview('send-error', 'milestone', NOW);
    const round = p.session!.rounds[1]!;
    assert.equal(canSend(round, p.drafts), true);
    assert.deepEqual(answersPayload(round, p.drafts), [
      { id: 'slow', answer: '', acceptedRecommended: true },
      { id: 'tokens', answer: 'Both', acceptedRecommended: false },
    ]);
    const html = preview('send-error', 'milestone');
    assert.match(html, /data-testid="grill-send-error"/);
    assert.ok(html.includes(GRILL_SEND_ERROR));
    assert.match(html, /Not sent/);
    assert.match(html, />Both</);
    assert.match(html, /2 of 2 answered/);
    assert.match(html, /<button(?=[^>]*data-testid="grill-send")(?![^>]*disabled)[^>]*>Retry</);
  });

  it('no repository: why grilling cannot start', () => {
    const html = preview('no-repo', 'project');
    assert.match(html, /No runner repository/);
    assert.match(html, /This project has no runner repository, so a runner cannot grill it\./);
    assert.match(html, />REPOSITORY</);
    assert.match(html, />None</);
    assert.match(html, /data-testid="grill-close"/);
    assert.doesNotMatch(html, /grill-open-project/);
    assert.match(preview('no-repo', 'project', { onOpenProjectDetails: () => undefined }), /Open project details/);
  });

  it('done: what was saved and Close', () => {
    const milestone = preview('done', 'milestone');
    assert.match(milestone, />DONE</);
    assert.match(milestone, /Grilling done/);
    assert.match(milestone, /MILESTONE BRIEF/);
    assert.match(milestone, /WHO IT IS FOR/);
    assert.match(milestone, /2 rounds · 5 answers/);
    assert.match(milestone, /Saved to the milestone Brief\./);
    const project = preview('done', 'project');
    assert.match(project, /Saved to this project\. The runner reads the brief, glossary and decisions/);
    assert.match(project, /AUDIENCE/);
  });

  it('failed: reason, what was kept, Close and Try again', () => {
    const html = preview('failed', 'milestone');
    assert.match(html, /Grilling stopped/);
    assert.match(html, /exited before it wrote round 2/);
    assert.match(html, /data-tone="danger"/);
    assert.match(html, /Your answers through round 1 are saved to the Brief\./);
    assert.match(html, /data-testid="grill-close"/);
    assert.match(html, /data-testid="grill-retry"[^>]*>Try again</);
  });

  it('answered: the sent round, SENT · ROUND 2 OF 12, Finish grilling and Next round, no composer', () => {
    for (const phone of [false, true]) {
      const html = preview('answered', 'milestone', { phone });
      assert.match(html, /data-grill-state="answered"/);
      assert.match(html, /data-testid="grill-sent"[^>]*>SENT · ROUND 2 OF 12</);
      assert.match(html, /data-testid="grill-finish-grilling"[^>]*>Finish grilling</);
      assert.match(html, /data-testid="grill-next-round"[^>]*>Next round</);
      assert.doesNotMatch(html, /grill-composer|grill-send"|grill-cancel/);
      assert.equal(html.match(/data-testid="grill-message-staff"/g)?.length, 5);
    }
    assert.match(preview('answered', 'project'), /Round 2 sent\. Start another round or finish\./);
    assert.doesNotMatch(preview('answered', 'milestone', { phone: true }), /grill-answered-helper/);
  });

  it('answered at round 12: only Finish grilling, as the primary button', () => {
    const html = preview('answered-last', 'milestone');
    assert.match(html, /SENT · ROUND 12 OF 12/);
    assert.match(html, /12 of 12 rounds\. Finish grilling to write the brief\./);
    assert.match(html, /data-testid="grill-finish-grilling"/);
    assert.doesNotMatch(html, /grill-next-round|Next round/);
  });

  it('finishing: the closing summary is being written, no questions, only Close', () => {
    const html = preview('finishing', 'milestone');
    assert.match(html, /data-grill-state="finishing"/);
    assert.match(html, />FINISHING</);
    assert.match(html, /Writing the closing summary/);
    assert.match(html, /saving it to the milestone Brief\. It asks no more questions\./);
    assert.match(html, /Studio Mac/);
    assert.match(html, /data-testid="grill-close"/);
    assert.doesNotMatch(html, /grill-next-round|grill-finish|grill-composer|grill-cancel/);
    assert.match(preview('finishing', 'project'), /saving it to this project\./);
  });

  it('ended by Claude: the summary and only Close, no Next round', () => {
    const html = preview('ended', 'milestone');
    assert.match(html, /data-grill-state="done"/);
    assert.match(html, /Claude ended grilling/);
    assert.match(html, /Claude had no more questions after 2 rounds\. The summary is saved to the milestone Brief, and planning starts now\./);
    assert.match(html, /WHO IT IS FOR/);
    assert.match(html, /data-testid="grill-close"/);
    assert.doesNotMatch(html, /grill-next-round|grill-finish|grill-retry|grill-composer/);
  });

  it('transcript: read only, sessions newest first, every round with its recommendation, the summary and only Close', () => {
    for (const phone of [false, true]) {
      const html = preview('transcript', 'milestone', { phone, onOpenSession: () => undefined });
      assert.match(html, /data-grill-state="transcript"/);
      assert.match(html, /data-grill-read-only="true"/);
      assert.match(html, /TRANSCRIPT · READ ONLY/);
      assert.match(html, /2 sessions · newest first/);
      assert.match(html, /SESSION 2 · VIEWING/);
      assert.match(html, />SESSION 1</);
      assert.match(html, /data-testid="grill-open-session"[^>]*>Open read only</);
      assert.equal(html.match(/data-testid="grill-transcript-question"/g)?.length, 5);
      assert.equal(html.match(/>Recommended</g)?.length, 5);
      assert.match(html, />ROUND 2 · 2 ANSWERS</);
      assert.match(html, />SUMMARY</);
      assert.match(html, /Saved to the milestone Brief on /);
      assert.match(html, /WHO IT IS FOR/);
      // Close is the only button besides opening another session.
      const buttons = html.match(/<button[^>]*data-testid="([^"]+)"/g)?.map((tag) => /data-testid="([^"]+)"/.exec(tag)![1]);
      assert.deepEqual(buttons, ['grill-open-session', 'grill-close']);
      assert.doesNotMatch(html, /grill-composer|grill-answer|grill-cancel|grill-next-round|grill-finish|textarea/);
    }
    const one = view(fixtureGrillSession('done', 'project', NOW), 'project', { readOnly: true });
    const buttons = one.match(/<button[^>]*>/g) ?? [];
    assert.equal(buttons.length, 1);
    assert.match(buttons[0]!, /data-testid="grill-close"/);
    assert.match(one, /Saved to this project on /);
    assert.doesNotMatch(one, /grill-transcript-sessions/);
  });
});

describe('Brief short summary', () => {
  it('reuses the summary fields and drops their labels', async () => {
    const { grillShortSummary } = await import('./milestoneGrillView');
    const summary = 'Who it is for: Staff on the milestone page.\n\n## Goal\nShip from the Portal';
    assert.deepEqual(summaryFields(summary).map((f) => f.body), ['Staff on the milestone page.', 'Ship from the Portal']);
    assert.equal(grillShortSummary(summary), 'Staff on the milestone page. Ship from the Portal.');
  });
});
