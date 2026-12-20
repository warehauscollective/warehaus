/**
 * Grilling sessions: rounds of questions the runner writes and answers staff
 * give in the Portal. The Portal never calls a model. These are the pure
 * rules; writes live in `grillSessionStore.ts`.
 *
 * A session moves queued, running, awaiting_answers, then answered when a
 * round is answered. It waits there until staff press Next round (queued for
 * the next round) or Finish grilling (queued with `finishRequested`, so the
 * runner writes the summary), until it is done, failed or cancelled. Starting on a
 * milestone follows the milestone grilling rule in `milestoneGrill.ts`.
 */

import { GRILLING_PROTOCOL } from '@warehaus/runner-protocol';
import { STUCK_RUN_AFTER_MS } from './agentRun';
import { RUN_SILENT_BLOCK_AFTER_MS } from './buildRun';
import { GRILL_PLAN_RUNNING, GRILL_WRONG_STATUS, briefBytes } from './milestoneGrill';
import { RUNNER_READY_WITHIN_MS } from './runnerHealth';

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
export const SESSION_NOT_ANSWERED = 'This grilling session is not waiting on Next round or Finish grilling.';
export const SESSION_FINISHING = 'This grilling session is finishing, so it takes no more questions.';
export const GRILL_NO_REPOSITORY = 'This project has no repository for a runner, so grilling cannot start.';

export type GrillSessionStatus = 'queued' | 'running' | 'awaiting_answers' | 'answered' | 'done' | 'failed' | 'cancelled';
export type GrillQuestion = { id: string; title: string; question: string; choices?: string[]; recommended: string };
export type GrillAnswer = { id: string; answer: string; acceptedRecommended: boolean };
export type GrillRound = { questions: GrillQuestion[]; answers?: GrillAnswer[] };
export type GrillSessionState = {
  status: GrillSessionStatus;
  rounds: GrillRound[];
  summary?: string;
  reason?: string;
  /** Staff pressed Finish grilling. */
  finishRequested?: boolean;
};

type Fail = { ok: false; reason: string };

const OPEN: readonly GrillSessionStatus[] = ['queued', 'running', 'awaiting_answers', 'answered'];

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
 * written. An open session on the same target is returned as it is. A new
 * session needs the project to have a repository (`hasRepo`): no runner is
 * ever handed one without it, so it would sit queued forever.
 */
export function startSessionDecision(input: {
  target: { kind: 'milestone'; status: string; planning?: string | null } | { kind: 'project' };
  open: { status: GrillSessionStatus } | null;
  /** False when the project has no repository for a runner. Absent reads as true. */
  hasRepo?: boolean;
}): { ok: true; create: false } | { ok: true; create: true } | Fail {
  if (input.target.kind === 'milestone') {
    const { status, planning } = input.target;
    if (status !== 'Idea' && status !== 'Planning') return { ok: false, reason: GRILL_WRONG_STATUS };
    if (input.open && isOpenSession(input.open.status)) return { ok: true, create: false };
    if (planning === 'running') return { ok: false, reason: GRILL_PLAN_RUNNING };
  } else if (input.open && isOpenSession(input.open.status)) {
    return { ok: true, create: false };
  }
  if (input.hasRepo === false) return { ok: false, reason: GRILL_NO_REPOSITORY };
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
 * waits for answers. At most 12 rounds and 10 questions a round. A session
 * staff asked to finish takes no more questions.
 */
export function addRoundDecision(
  session: GrillSessionState,
  questions: GrillQuestion[],
): { ok: true; rounds: GrillRound[]; status: 'awaiting_answers' } | Fail {
  if (session.status !== 'running') return { ok: false, reason: SESSION_NOT_RUNNING };
  if (session.finishRequested === true) return { ok: false, reason: SESSION_FINISHING };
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
 * stores the recommended answer. The session then waits as answered until
 * staff press Next round or Finish grilling. No new round starts on its own.
 */
export function answerRoundDecision(
  session: GrillSessionState,
  answers: GrillAnswer[],
): { ok: true; rounds: GrillRound[]; status: 'answered' } | Fail {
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
  return { ok: true, rounds: [...session.rounds.slice(0, -1), { ...last, answers: ordered }], status: 'answered' };
}

/**
 * Next round: an answered session goes back to the queue for the runner to
 * write the next round. Refused once the session holds 12 rounds.
 */
export function nextRoundDecision(session: GrillSessionState): { ok: true; status: 'queued' } | Fail {
  if (session.status !== 'answered') return { ok: false, reason: SESSION_NOT_ANSWERED };
  if (session.rounds.length >= GRILL_MAX_ROUNDS) return { ok: false, reason: ROUNDS_FULL };
  return { ok: true, status: 'queued' };
}

/**
 * Finish grilling: an answered session goes back to the queue marked to
 * finish, so the runner writes the closing summary from every round and asks
 * nothing more.
 */
export function requestFinishDecision(session: GrillSessionState): { ok: true; status: 'queued'; finishRequested: true } | Fail {
  if (session.status !== 'answered') return { ok: false, reason: SESSION_NOT_ANSWERED };
  return { ok: true, status: 'queued', finishRequested: true };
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

/**
 * Why an open session is still waiting, for the grilling modal. A queued
 * session waits on a runner to claim it; a running one on the runner's turn.
 * An awaiting_answers or answered session waits on staff, so it has no wait
 * reason.
 */
export type GrillWaitReason =
  | 'no_runner_online'
  | 'runners_paused'
  | 'runner_update_needed'
  | 'runners_busy'
  | 'picking_up'
  | 'stalled'
  | 'working';

export type GrillWaitRunner = {
  lastSeenAt?: number | null;
  pausedAt?: number | null;
  protocolVersion?: number | null;
  /** Its last claim sent `grilling: true`. */
  grilling?: boolean | null;
};

/** A queued session younger than this reads as being picked up; after it, every ready runner reads as busy. */
export const GRILL_PICKUP_GRACE_MS = 2 * 60_000;

/**
 * Why a queued or running session is still waiting. `runners` are the live
 * registered runners. A runner is online when seen inside the window the
 * runner status chip uses (10 minutes). A queued session checks, in order:
 * none online, every online runner paused, none whose last claim said it can
 * grill (grilling is switched on by `grilling: true`, not a protocol version),
 * then picking up for its first 2 minutes and busy after. A running session
 * is stalled once the stuck sweep would block its run: 15 minutes after its
 * last sign of life, or 30 minutes after the session last moved when the run
 * has none. Pure.
 */
export function grillWaitReason(input: {
  status: 'queued' | 'running';
  updatedAt: number;
  now: number;
  runners: readonly GrillWaitRunner[];
  runAliveAt?: number | null;
}): { reason: GrillWaitReason; onlineRunners: number } {
  const online = input.runners.filter((r) => r.lastSeenAt != null && input.now - r.lastSeenAt < RUNNER_READY_WITHIN_MS);
  const onlineRunners = online.length;
  if (input.status === 'running') {
    const stalled =
      input.runAliveAt != null
        ? input.now - input.runAliveAt >= RUN_SILENT_BLOCK_AFTER_MS
        : input.now - input.updatedAt >= STUCK_RUN_AFTER_MS;
    return { reason: stalled ? 'stalled' : 'working', onlineRunners };
  }
  if (onlineRunners === 0) return { reason: 'no_runner_online', onlineRunners };
  const awake = online.filter((r) => r.pausedAt == null);
  if (awake.length === 0) return { reason: 'runners_paused', onlineRunners };
  if (!awake.some(canGrill)) return { reason: 'runner_update_needed', onlineRunners };
  const reason = input.now - input.updatedAt < GRILL_PICKUP_GRACE_MS ? 'picking_up' : 'runners_busy';
  return { reason, onlineRunners };
}

/** A runner that said it can grill, on a protocol that grills. */
function canGrill(runner: GrillWaitRunner): boolean {
  return runner.grilling === true && (runner.protocolVersion ?? 1) >= GRILLING_PROTOCOL;
}

/**
 * The answered rounds of an ended session, carried into the next one so Try
 * again picks up from the last round. A round still waiting on answers is
 * dropped: the runner asks it again. A session cancelled or failed after its
 * answers were sent (answered, or queued for Next round or Finish grilling)
 * carries every round.
 */
export function carriedRounds(previous: { status: GrillSessionStatus; rounds: GrillRound[] } | null): GrillRound[] {
  if (!previous || (previous.status !== 'failed' && previous.status !== 'cancelled')) return [];
  return previous.rounds.filter((round) => round.answers != null).slice(0, GRILL_MAX_ROUNDS);
}
