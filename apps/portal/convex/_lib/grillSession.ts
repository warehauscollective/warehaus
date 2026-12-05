/**
 * Grilling sessions: rounds of questions the runner writes and answers staff
 * give in the Portal. The Portal never calls a model. These are the pure
 * rules; writes live in `grillSessionStore.ts`.
 *
 * A session moves queued, running, awaiting_answers, then back to queued when
 * a round is answered, until it is done, failed or cancelled. Starting on a
 * milestone follows the milestone grilling rule in `milestoneGrill.ts`.
 */

import { GRILL_PLAN_RUNNING, GRILL_WRONG_STATUS, briefBytes } from './milestoneGrill';

export const GRILL_MAX_ROUNDS = 12;
export const GRILL_MAX_QUESTIONS = 10;
export const GRILL_MAX_CHOICES = 6;
/** Each answer is at most 2 KB of UTF-8. */
export const GRILL_ANSWER_MAX_BYTES = 2 * 1024;
export const GRILL_TITLE_MAX_BYTES = 200;
export const GRILL_QUESTION_MAX_BYTES = 2 * 1024;
export const GRILL_CHOICE_MAX_BYTES = 500;
export const GRILL_ID_MAX_BYTES = 64;
/** The summary is at most 8 KB, the same as a milestone brief. */
export const GRILL_SUMMARY_MAX_BYTES = 8 * 1024;
export const GRILL_REASON_MAX_BYTES = 1024;

export const SESSION_NOT_AWAITING = 'This grilling session is not waiting for answers.';
export const SESSION_NOT_OPEN = 'This grilling session is already closed.';
export const SESSION_NOT_RUNNING = 'This grilling session is not being worked.';
export const ANSWER_MISSING = 'Answer every question before sending.';
export const ANSWER_UNKNOWN = 'An answer names a question that is not in this round.';
export const ANSWER_DUPLICATE = 'A question was answered twice.';
export const ANSWER_TOO_LONG = 'An answer is longer than 2 KB.';
export const ROUNDS_FULL = 'A grilling session holds at most 12 rounds.';
export const ROUND_EMPTY = 'A round needs at least one question.';
export const ROUND_TOO_MANY = 'A round holds at most 10 questions.';
export const QUESTION_INVALID = 'A question needs an id, a title, the question and a recommended answer, each within its limit.';
export const QUESTION_ID_DUPLICATE = 'Two questions in the round share an id.';
export const SUMMARY_EMPTY = 'A finished session needs a summary.';
export const SUMMARY_TOO_LONG = 'The summary is longer than 8 KB.';

export type GrillSessionStatus = 'queued' | 'running' | 'awaiting_answers' | 'done' | 'failed' | 'cancelled';
export type GrillQuestion = { id: string; title: string; question: string; choices?: string[]; recommended: string };
export type GrillAnswer = { id: string; answer: string; acceptedRecommended: boolean };
export type GrillRound = { questions: GrillQuestion[]; answers?: GrillAnswer[] };
export type GrillSessionState = { status: GrillSessionStatus; rounds: GrillRound[]; summary?: string; reason?: string };

type Fail = { ok: false; reason: string };

const OPEN: readonly GrillSessionStatus[] = ['queued', 'running', 'awaiting_answers'];

/** True while a session is still being worked or waits on staff. */
export function isOpenSession(status: GrillSessionStatus): boolean {
  return OPEN.includes(status);
}

function clip(text: string, maxBytes: number): string {
  if (briefBytes(text) <= maxBytes) return text;
  let out = text;
  while (briefBytes(out) > maxBytes - 3) out = out.slice(0, -1);
  return `${out}...`;
}

/**
 * Start a session. A milestone must be Idea or Planning with no plan being
 * written. An open session on the same target is returned as it is.
 */
export function startSessionDecision(input: {
  target: { kind: 'milestone'; status: string; planning?: string | null } | { kind: 'project' };
  open: { status: GrillSessionStatus } | null;
}): { ok: true; create: false } | { ok: true; create: true } | Fail {
  if (input.target.kind === 'milestone') {
    const { status, planning } = input.target;
    if (status !== 'Idea' && status !== 'Planning') return { ok: false, reason: GRILL_WRONG_STATUS };
    if (input.open && isOpenSession(input.open.status)) return { ok: true, create: false };
    if (planning === 'running') return { ok: false, reason: GRILL_PLAN_RUNNING };
    return { ok: true, create: true };
  }
  if (input.open && isOpenSession(input.open.status)) return { ok: true, create: false };
  return { ok: true, create: true };
}

function validQuestion(q: GrillQuestion): boolean {
  const id = q.id.trim();
  if (id === '' || briefBytes(id) > GRILL_ID_MAX_BYTES) return false;
  if (q.title.trim() === '' || briefBytes(q.title) > GRILL_TITLE_MAX_BYTES) return false;
  if (q.question.trim() === '' || briefBytes(q.question) > GRILL_QUESTION_MAX_BYTES) return false;
  if (q.recommended.trim() === '' || briefBytes(q.recommended) > GRILL_ANSWER_MAX_BYTES) return false;
  if (q.choices) {
    if (q.choices.length > GRILL_MAX_CHOICES) return false;
    if (q.choices.some((c) => c.trim() === '' || briefBytes(c) > GRILL_CHOICE_MAX_BYTES)) return false;
  }
  return true;
}

/**
 * Add the next round of questions. Only a running session takes one; it then
 * waits for answers. At most 12 rounds and 10 questions a round.
 */
export function addRoundDecision(
  session: GrillSessionState,
  questions: GrillQuestion[],
): { ok: true; rounds: GrillRound[]; status: 'awaiting_answers' } | Fail {
  if (session.status !== 'running') return { ok: false, reason: SESSION_NOT_RUNNING };
  if (session.rounds.length >= GRILL_MAX_ROUNDS) return { ok: false, reason: ROUNDS_FULL };
  if (questions.length === 0) return { ok: false, reason: ROUND_EMPTY };
  if (questions.length > GRILL_MAX_QUESTIONS) return { ok: false, reason: ROUND_TOO_MANY };
  if (!questions.every(validQuestion)) return { ok: false, reason: QUESTION_INVALID };
  const cleaned = questions.map((q) => ({
    id: q.id.trim(),
    title: q.title.trim(),
    question: q.question.trim(),
    ...(q.choices ? { choices: q.choices.map((c) => c.trim()) } : {}),
    recommended: q.recommended.trim(),
  }));
  if (new Set(cleaned.map((q) => q.id)).size !== cleaned.length) return { ok: false, reason: QUESTION_ID_DUPLICATE };
  return { ok: true, rounds: [...session.rounds, { questions: cleaned }], status: 'awaiting_answers' };
}

/**
 * Answer the latest round. Only while the session awaits answers, and every
 * question needs exactly one answer. An accepted recommendation with no text
 * stores the recommended answer. The session goes back to queued for the
 * runner's next turn.
 */
export function answerRoundDecision(
  session: GrillSessionState,
  answers: GrillAnswer[],
): { ok: true; rounds: GrillRound[]; status: 'queued' } | Fail {
  if (session.status !== 'awaiting_answers') return { ok: false, reason: SESSION_NOT_AWAITING };
  const last = session.rounds[session.rounds.length - 1];
  if (!last || last.answers) return { ok: false, reason: SESSION_NOT_AWAITING };
  const byId = new Map(last.questions.map((q) => [q.id, q]));
  const seen = new Set<string>();
  const cleaned: GrillAnswer[] = [];
  for (const a of answers) {
    const question = byId.get(a.id);
    if (!question) return { ok: false, reason: ANSWER_UNKNOWN };
    if (seen.has(a.id)) return { ok: false, reason: ANSWER_DUPLICATE };
    seen.add(a.id);
    const text = a.answer.trim() === '' && a.acceptedRecommended ? question.recommended : a.answer.trim();
    if (text === '') return { ok: false, reason: ANSWER_MISSING };
    if (briefBytes(text) > GRILL_ANSWER_MAX_BYTES) return { ok: false, reason: ANSWER_TOO_LONG };
    cleaned.push({ id: a.id, answer: text, acceptedRecommended: a.acceptedRecommended });
  }
  if (seen.size !== last.questions.length) return { ok: false, reason: ANSWER_MISSING };
  // Answers keep the question order, whatever order they were sent in.
  const ordered = last.questions.map((q) => cleaned.find((a) => a.id === q.id)!);
  return { ok: true, rounds: [...session.rounds.slice(0, -1), { ...last, answers: ordered }], status: 'queued' };
}

/** Cancel an open session. A cancelled one writes nothing; a done or failed one is refused. */
export function cancelSessionDecision(
  session: GrillSessionState,
  reason?: string,
): { ok: true; wrote: false } | { ok: true; wrote: true; status: 'cancelled'; reason?: string } | Fail {
  if (session.status === 'cancelled') return { ok: true, wrote: false };
  if (!isOpenSession(session.status)) return { ok: false, reason: SESSION_NOT_OPEN };
  const text = reason?.trim() ?? '';
  return { ok: true, wrote: true, status: 'cancelled', ...(text ? { reason: clip(text, GRILL_REASON_MAX_BYTES) } : {}) };
}

/** Finish an open session with its summary. The same summary on a done session writes nothing. */
export function finishSessionDecision(
  session: GrillSessionState,
  summary: string,
): { ok: true; wrote: false } | { ok: true; wrote: true; status: 'done'; summary: string } | Fail {
  const text = summary.trim();
  if (session.status === 'done' && session.summary === text) return { ok: true, wrote: false };
  if (!isOpenSession(session.status)) return { ok: false, reason: SESSION_NOT_OPEN };
  if (text === '') return { ok: false, reason: SUMMARY_EMPTY };
  if (briefBytes(text) > GRILL_SUMMARY_MAX_BYTES) return { ok: false, reason: SUMMARY_TOO_LONG };
  return { ok: true, wrote: true, status: 'done', summary: text };
}

/** Fail an open session with a short reason. A failed one writes nothing. */
export function failSessionDecision(
  session: GrillSessionState,
  reason: string,
): { ok: true; wrote: false } | { ok: true; wrote: true; status: 'failed'; reason: string } | Fail {
  if (session.status === 'failed') return { ok: true, wrote: false };
  if (!isOpenSession(session.status)) return { ok: false, reason: SESSION_NOT_OPEN };
  const text = reason.trim() || 'The grilling turn failed.';
  return { ok: true, wrote: true, status: 'failed', reason: clip(text, GRILL_REASON_MAX_BYTES) };
}

/**
 * The session so far as plain text, for the runner's next turn. Each round
 * lists its questions with the recommended answer and, once answered, the
 * answer given.
 */
export function renderSessionHistory(session: { rounds: GrillRound[] }): string {
  if (session.rounds.length === 0) return 'No rounds yet.';
  const blocks = session.rounds.map((round, index) => {
    const answers = new Map((round.answers ?? []).map((a) => [a.id, a]));
    const lines = [`## Round ${index + 1}`];
    for (const q of round.questions) {
      lines.push('', `### ${q.title} (${q.id})`, q.question);
      if (q.choices && q.choices.length > 0) lines.push(`Choices: ${q.choices.join(' | ')}`);
      lines.push(`Recommended: ${q.recommended}`);
      const a = answers.get(q.id);
      if (a) lines.push(a.acceptedRecommended ? `Answer (accepted recommended): ${a.answer}` : `Answer: ${a.answer}`);
      else lines.push('Answer: (not answered yet)');
    }
    return lines.join('\n');
  });
  return blocks.join('\n\n');
}
