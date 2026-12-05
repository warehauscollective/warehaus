import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ANSWER_DUPLICATE,
  ANSWER_MISSING,
  ANSWER_TOO_LONG,
  ANSWER_UNKNOWN,
  GRILL_ANSWER_MAX_BYTES,
  GRILL_MAX_QUESTIONS,
  GRILL_MAX_ROUNDS,
  GRILL_REASON_MAX_BYTES,
  GRILL_SUMMARY_MAX_BYTES,
  QUESTION_ID_DUPLICATE,
  QUESTION_INVALID,
  ROUND_EMPTY,
  ROUND_TOO_MANY,
  ROUNDS_FULL,
  SESSION_NOT_AWAITING,
  SESSION_NOT_OPEN,
  SESSION_NOT_RUNNING,
  SUMMARY_EMPTY,
  SUMMARY_TOO_LONG,
  addRoundDecision,
  answerRoundDecision,
  cancelSessionDecision,
  failSessionDecision,
  finishSessionDecision,
  isOpenSession,
  renderSessionHistory,
  startSessionDecision,
  type GrillQuestion,
  type GrillRound,
  type GrillSessionState,
} from './grillSession';
import { GRILL_PLAN_RUNNING, GRILL_WRONG_STATUS, briefBytes } from './milestoneGrill';

const q = (id: string, extra: Partial<GrillQuestion> = {}): GrillQuestion => ({
  id,
  title: `Title ${id}`,
  question: `Question ${id}?`,
  recommended: `Recommended ${id}`,
  ...extra,
});

const awaiting = (questions: GrillQuestion[] = [q('a'), q('b')], earlier: GrillRound[] = []): GrillSessionState => ({
  status: 'awaiting_answers',
  rounds: [...earlier, { questions }],
});

describe('startSessionDecision', () => {
  it('creates a session on an Idea or Planning milestone', () => {
    for (const status of ['Idea', 'Planning']) {
      assert.deepEqual(startSessionDecision({ target: { kind: 'milestone', status }, open: null }), { ok: true, create: true });
    }
  });

  it('refuses any other milestone status with the milestone grilling reason', () => {
    for (const status of ['Awaiting Go', 'Building', 'Ready to Ship', 'Shipped', 'Parked']) {
      assert.deepEqual(startSessionDecision({ target: { kind: 'milestone', status }, open: null }), {
        ok: false,
        reason: GRILL_WRONG_STATUS,
      });
    }
  });

  it('refuses while a plan is being written, and allows a queued plan', () => {
    assert.deepEqual(startSessionDecision({ target: { kind: 'milestone', status: 'Planning', planning: 'running' }, open: null }), {
      ok: false,
      reason: GRILL_PLAN_RUNNING,
    });
    assert.deepEqual(startSessionDecision({ target: { kind: 'milestone', status: 'Planning', planning: 'queued' }, open: null }), {
      ok: true,
      create: true,
    });
  });

  it('returns an open session as it is', () => {
    for (const status of ['queued', 'running', 'awaiting_answers'] as const) {
      assert.deepEqual(startSessionDecision({ target: { kind: 'milestone', status: 'Idea' }, open: { status } }), { ok: true, create: false });
      assert.deepEqual(startSessionDecision({ target: { kind: 'project' }, open: { status } }), { ok: true, create: false });
    }
  });

  it('creates a new session after a closed one', () => {
    for (const status of ['done', 'failed', 'cancelled'] as const) {
      assert.deepEqual(startSessionDecision({ target: { kind: 'milestone', status: 'Idea' }, open: { status } }), { ok: true, create: true });
      assert.deepEqual(startSessionDecision({ target: { kind: 'project' }, open: { status } }), { ok: true, create: true });
    }
  });

  it('lets a project start with no status rule', () => {
    assert.deepEqual(startSessionDecision({ target: { kind: 'project' }, open: null }), { ok: true, create: true });
  });
});

describe('isOpenSession', () => {
  it('is open while queued, running or awaiting answers', () => {
    assert.equal(isOpenSession('queued'), true);
    assert.equal(isOpenSession('running'), true);
    assert.equal(isOpenSession('awaiting_answers'), true);
    assert.equal(isOpenSession('done'), false);
    assert.equal(isOpenSession('failed'), false);
    assert.equal(isOpenSession('cancelled'), false);
  });
});

describe('addRoundDecision', () => {
  const running: GrillSessionState = { status: 'running', rounds: [] };

  it('adds a round to a running session and waits for answers', () => {
    const result = addRoundDecision(running, [q('a', { id: ' a ', choices: [' x ', 'y'] })]);
    assert.ok(result.ok);
    assert.equal(result.status, 'awaiting_answers');
    assert.deepEqual(result.rounds, [{ questions: [{ ...q('a'), choices: ['x', 'y'] }] }]);
  });

  it('only takes a round while running', () => {
    for (const status of ['queued', 'awaiting_answers', 'done', 'failed', 'cancelled'] as const) {
      assert.deepEqual(addRoundDecision({ status, rounds: [] }, [q('a')]), { ok: false, reason: SESSION_NOT_RUNNING });
    }
  });

  it('caps rounds at 12', () => {
    const rounds = Array.from({ length: GRILL_MAX_ROUNDS }, () => ({ questions: [q('a')], answers: [] }));
    assert.deepEqual(addRoundDecision({ status: 'running', rounds }, [q('b')]), { ok: false, reason: ROUNDS_FULL });
    assert.ok(addRoundDecision({ status: 'running', rounds: rounds.slice(1) }, [q('b')]).ok);
  });

  it('needs 1 to 10 questions', () => {
    assert.deepEqual(addRoundDecision(running, []), { ok: false, reason: ROUND_EMPTY });
    const many = Array.from({ length: GRILL_MAX_QUESTIONS + 1 }, (_, i) => q(`q${i}`));
    assert.deepEqual(addRoundDecision(running, many), { ok: false, reason: ROUND_TOO_MANY });
    assert.ok(addRoundDecision(running, many.slice(1)).ok);
  });

  it('refuses a blank or oversized field, and duplicate ids', () => {
    assert.deepEqual(addRoundDecision(running, [q('a', { title: ' ' })]), { ok: false, reason: QUESTION_INVALID });
    assert.deepEqual(addRoundDecision(running, [q('a', { recommended: '' })]), { ok: false, reason: QUESTION_INVALID });
    assert.deepEqual(addRoundDecision(running, [q('a', { question: 'x'.repeat(2049) })]), { ok: false, reason: QUESTION_INVALID });
    assert.deepEqual(addRoundDecision(running, [q('a', { choices: ['ok', ''] })]), { ok: false, reason: QUESTION_INVALID });
    assert.deepEqual(addRoundDecision(running, [q('a'), q(' a')]), { ok: false, reason: QUESTION_ID_DUPLICATE });
  });
});

describe('answerRoundDecision', () => {
  it('stores answers in question order and queues the session', () => {
    const result = answerRoundDecision(awaiting(), [
      { id: 'b', answer: ' Second ', acceptedRecommended: false },
      { id: 'a', answer: 'First', acceptedRecommended: false },
    ]);
    assert.ok(result.ok);
    assert.equal(result.status, 'queued');
    assert.deepEqual(result.rounds[0].answers, [
      { id: 'a', answer: 'First', acceptedRecommended: false },
      { id: 'b', answer: 'Second', acceptedRecommended: false },
    ]);
  });

  it('fills an accepted recommendation with no text from the question', () => {
    const result = answerRoundDecision(awaiting([q('a')]), [{ id: 'a', answer: '', acceptedRecommended: true }]);
    assert.ok(result.ok);
    assert.deepEqual(result.rounds[0].answers, [{ id: 'a', answer: 'Recommended a', acceptedRecommended: true }]);
  });

  it('answers only the latest round and keeps earlier ones', () => {
    const earlier = { questions: [q('z')], answers: [{ id: 'z', answer: 'Old', acceptedRecommended: false }] };
    const result = answerRoundDecision(awaiting([q('a')], [earlier]), [{ id: 'a', answer: 'New', acceptedRecommended: false }]);
    assert.ok(result.ok);
    assert.deepEqual(result.rounds[0], earlier);
    assert.equal(result.rounds.length, 2);
  });

  it('works only while awaiting answers', () => {
    for (const status of ['queued', 'running', 'done', 'failed', 'cancelled'] as const) {
      assert.deepEqual(answerRoundDecision({ ...awaiting(), status }, []), { ok: false, reason: SESSION_NOT_AWAITING });
    }
    assert.deepEqual(answerRoundDecision({ status: 'awaiting_answers', rounds: [] }, []), { ok: false, reason: SESSION_NOT_AWAITING });
    const answered = { questions: [q('a')], answers: [{ id: 'a', answer: 'x', acceptedRecommended: false }] };
    assert.deepEqual(answerRoundDecision({ status: 'awaiting_answers', rounds: [answered] }, []), { ok: false, reason: SESSION_NOT_AWAITING });
  });

  it('needs every question answered', () => {
    assert.deepEqual(answerRoundDecision(awaiting(), [{ id: 'a', answer: 'x', acceptedRecommended: false }]), {
      ok: false,
      reason: ANSWER_MISSING,
    });
    assert.deepEqual(
      answerRoundDecision(awaiting(), [
        { id: 'a', answer: 'x', acceptedRecommended: false },
        { id: 'b', answer: '  ', acceptedRecommended: false },
      ]),
      { ok: false, reason: ANSWER_MISSING },
    );
  });

  it('refuses unknown and duplicate ids', () => {
    assert.deepEqual(answerRoundDecision(awaiting([q('a')]), [{ id: 'nope', answer: 'x', acceptedRecommended: false }]), {
      ok: false,
      reason: ANSWER_UNKNOWN,
    });
    assert.deepEqual(
      answerRoundDecision(awaiting([q('a')]), [
        { id: 'a', answer: 'x', acceptedRecommended: false },
        { id: 'a', answer: 'y', acceptedRecommended: false },
      ]),
      { ok: false, reason: ANSWER_DUPLICATE },
    );
  });

  it('caps each answer at 2 KB of UTF-8', () => {
    const atLimit = 'x'.repeat(GRILL_ANSWER_MAX_BYTES);
    assert.ok(answerRoundDecision(awaiting([q('a')]), [{ id: 'a', answer: atLimit, acceptedRecommended: false }]).ok);
    assert.deepEqual(answerRoundDecision(awaiting([q('a')]), [{ id: 'a', answer: `${atLimit}x`, acceptedRecommended: false }]), {
      ok: false,
      reason: ANSWER_TOO_LONG,
    });
    // 700 three-byte characters is 2100 bytes, over the cap though under 2048 characters.
    assert.deepEqual(answerRoundDecision(awaiting([q('a')]), [{ id: 'a', answer: '€'.repeat(700), acceptedRecommended: false }]), {
      ok: false,
      reason: ANSWER_TOO_LONG,
    });
  });
});

describe('cancelSessionDecision', () => {
  it('cancels an open session with an optional reason', () => {
    assert.deepEqual(cancelSessionDecision({ status: 'queued', rounds: [] }), { ok: true, wrote: true, status: 'cancelled' });
    assert.deepEqual(cancelSessionDecision({ status: 'awaiting_answers', rounds: [] }, ' Not needed '), {
      ok: true,
      wrote: true,
      status: 'cancelled',
      reason: 'Not needed',
    });
  });

  it('writes nothing when already cancelled and refuses a done or failed session', () => {
    assert.deepEqual(cancelSessionDecision({ status: 'cancelled', rounds: [] }), { ok: true, wrote: false });
    assert.deepEqual(cancelSessionDecision({ status: 'done', rounds: [] }), { ok: false, reason: SESSION_NOT_OPEN });
    assert.deepEqual(cancelSessionDecision({ status: 'failed', rounds: [] }), { ok: false, reason: SESSION_NOT_OPEN });
  });

  it('clips a long reason to 1 KB', () => {
    const result = cancelSessionDecision({ status: 'running', rounds: [] }, 'x'.repeat(5000));
    assert.ok(result.ok && result.wrote && result.reason);
    assert.ok(briefBytes(result.reason) <= GRILL_REASON_MAX_BYTES);
  });
});

describe('finishSessionDecision', () => {
  it('finishes an open session with a trimmed summary', () => {
    assert.deepEqual(finishSessionDecision({ status: 'queued', rounds: [] }, ' Settled. '), {
      ok: true,
      wrote: true,
      status: 'done',
      summary: 'Settled.',
    });
  });

  it('writes nothing for the same summary on a done session', () => {
    assert.deepEqual(finishSessionDecision({ status: 'done', rounds: [], summary: 'Settled.' }, 'Settled.'), { ok: true, wrote: false });
    assert.deepEqual(finishSessionDecision({ status: 'done', rounds: [], summary: 'Settled.' }, 'Other'), {
      ok: false,
      reason: SESSION_NOT_OPEN,
    });
  });

  it('needs a summary within 8 KB', () => {
    assert.deepEqual(finishSessionDecision({ status: 'running', rounds: [] }, '  '), { ok: false, reason: SUMMARY_EMPTY });
    assert.deepEqual(finishSessionDecision({ status: 'running', rounds: [] }, 'x'.repeat(GRILL_SUMMARY_MAX_BYTES + 1)), {
      ok: false,
      reason: SUMMARY_TOO_LONG,
    });
  });

  it('refuses a cancelled or failed session', () => {
    assert.deepEqual(finishSessionDecision({ status: 'cancelled', rounds: [] }, 'x'), { ok: false, reason: SESSION_NOT_OPEN });
    assert.deepEqual(finishSessionDecision({ status: 'failed', rounds: [] }, 'x'), { ok: false, reason: SESSION_NOT_OPEN });
  });
});

describe('failSessionDecision', () => {
  it('fails an open session, once', () => {
    assert.deepEqual(failSessionDecision({ status: 'running', rounds: [] }, 'Timed out'), {
      ok: true,
      wrote: true,
      status: 'failed',
      reason: 'Timed out',
    });
    assert.deepEqual(failSessionDecision({ status: 'failed', rounds: [] }, 'Again'), { ok: true, wrote: false });
    assert.deepEqual(failSessionDecision({ status: 'done', rounds: [] }, 'x'), { ok: false, reason: SESSION_NOT_OPEN });
  });
});

describe('renderSessionHistory', () => {
  it('says so when there are no rounds', () => {
    assert.equal(renderSessionHistory({ rounds: [] }), 'No rounds yet.');
  });

  it('lists each round with choices, the recommendation and the answer', () => {
    const text = renderSessionHistory({
      rounds: [
        {
          questions: [q('a', { choices: ['One', 'Two'] }), q('b')],
          answers: [
            { id: 'a', answer: 'One', acceptedRecommended: false },
            { id: 'b', answer: 'Recommended b', acceptedRecommended: true },
          ],
        },
        { questions: [q('c')] },
      ],
    });
    assert.match(text, /## Round 1/);
    assert.match(text, /### Title a \(a\)\nQuestion a\?\nChoices: One \| Two\nRecommended: Recommended a\nAnswer: One/);
    assert.match(text, /Answer \(accepted recommended\): Recommended b/);
    assert.match(text, /## Round 2[\s\S]*### Title c \(c\)[\s\S]*Answer: \(not answered yet\)/);
  });
});
