/**
 * The in-app grilling modal as staff see it: which state a session is in, the
 * copy for each state and the answer form's rules. Pure, so the markup tests
 * and the fixture previews share one reading. Copy matches Figma
 * Organism/GrillingModal (1376:37035) character for character.
 *
 * The runner's Claude Code writes the rounds; the Portal runs no model.
 */
import type { GrillAnswer, GrillQuestion, GrillRound, GrillSessionStatus } from '@convex/_lib/grillSession';
import { GRILL_MODAL_INTRO } from './milestoneGrillView';

export type GrillScope = 'milestone' | 'project';

/** Figma State values. `none` is no session yet. */
export type GrillViewState = 'none' | 'queued' | 'thinking' | 'questions' | 'history' | 'done' | 'failed';

export const GRILL_VIEW_STATES: readonly Exclude<GrillViewState, 'none'>[] = ['queued', 'thinking', 'questions', 'history', 'done', 'failed'];

/** What the modal reads from `api.grillSessions.forTarget`. */
export type GrillSessionData = {
  _id: string;
  status: GrillSessionStatus;
  rounds: GrillRound[];
  summary?: string;
  reason?: string;
  createdAt: number;
  updatedAt: number;
  /** The runner working the session, while one is. */
  runnerId?: string | null;
};

export const GRILL_MODAL_TITLE: Record<GrillScope, string> = { milestone: 'Grill first', project: 'Start grilling' };

export const GRILL_QUEUED_TITLE = 'Waiting for a runner';
export const GRILL_QUEUED_HELPER =
  'Grilling is queued. The first free runner picks it up, and its Claude Code writes the questions here. You can close this and come back.';
export const GRILL_THINKING_HELPER: Record<GrillScope, string> = {
  milestone: "The runner's Claude Code is reading this milestone, its Brief and your answers so far. The next questions show here in a minute or so.",
  project: "The runner's Claude Code is reading this project, its brief and glossary and your answers so far. The next questions show here in a minute or so.",
};
export const GRILL_ROUND_INTRO: Record<GrillScope, string> = {
  milestone: GRILL_MODAL_INTRO,
  project:
    'Answer each question, or accept the recommended answer. Send answers and the runner writes the next round. Grilling ends when the runner has no more questions.',
};
export const GRILL_DONE_TITLE = 'Grilling done';
export const GRILL_DONE_HELPER: Record<GrillScope, string> = {
  milestone: 'Saved to the milestone Brief. Planning starts now, and the runner reads the Brief when it plans and builds each task.',
  project: 'Saved to this project. The runner reads the brief, glossary and decisions when it plans and builds every milestone.',
};
export const GRILL_DONE_HEAD: Record<GrillScope, string> = { milestone: 'MILESTONE BRIEF', project: 'PROJECT' };
export const GRILL_FAILED_TITLE = 'Grilling stopped';
export const GRILL_CANCELLED_REASON = 'Grilling was cancelled.';
export const GRILL_SEND = 'Send answers';
export const GRILL_TRY_AGAIN = 'Try again';
export const GRILL_CLOSE = 'Close';
export const GRILL_ACCEPT = 'Accept recommended';
export const GRILL_ACCEPTED_PLACEHOLDER = 'Accepted. Type here to answer differently.';
export const GRILL_ANSWER_PLACEHOLDER = 'Type your answer';
export const GRILL_RECOMMENDED_NOTE = '(recommended)';

/** Which Figma state a session shows. */
export function grillViewState(session: Pick<GrillSessionData, 'status' | 'rounds'> | null | undefined): GrillViewState {
  if (!session) return 'none';
  switch (session.status) {
    case 'queued':
      return 'queued';
    case 'running':
      return 'thinking';
    case 'awaiting_answers':
      return session.rounds.length > 1 ? 'history' : 'questions';
    case 'done':
      return 'done';
    case 'failed':
    case 'cancelled':
      return 'failed';
  }
}

/** The round staff answer now: the last one, while it has no answers. */
export function currentRound(session: Pick<GrillSessionData, 'rounds'>): GrillRound | null {
  const last = session.rounds[session.rounds.length - 1];
  return last && !last.answers ? last : null;
}

/** Rounds already answered, oldest first. */
export function answeredRounds(session: Pick<GrillSessionData, 'rounds'>): GrillRound[] {
  return session.rounds.filter((round) => round.answers);
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "12s ago". Under five seconds reads "Just now". */
export function grillAgo(at: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  if (seconds < 5) return 'Just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  return `${Math.floor(minutes / 60)}h ago`;
}

/** "ROUND 2 · 2 QUESTIONS" over the round staff answer now. */
export function roundHeading(number: number, questions: number): string {
  return `ROUND ${number} · ${plural(questions, 'QUESTION', 'QUESTIONS')}`;
}

/** "ROUND 1 · 3 ANSWERS" over an earlier round. */
export function earlierRoundHeading(number: number, answers: number): string {
  return `ROUND ${number} · ${plural(answers, 'ANSWER', 'ANSWERS')}`;
}

/** "Writing round 2". */
export function thinkingTitle(session: Pick<GrillSessionData, 'rounds'>): string {
  return `Writing round ${session.rounds.length + 1}`;
}

/** "3 rounds · 8 answers" on the done summary. */
export function doneCountLine(session: Pick<GrillSessionData, 'rounds'>): string {
  const rounds = answeredRounds(session);
  const answers = rounds.reduce((sum, round) => sum + (round.answers?.length ?? 0), 0);
  return `${plural(rounds.length, 'round', 'rounds')} · ${plural(answers, 'answer', 'answers')}`;
}

/** The line under the failed reason. */
export function failedHelper(scope: GrillScope, session: Pick<GrillSessionData, 'rounds'>): string {
  const answered = answeredRounds(session).length;
  if (answered === 0) return 'No answers were saved yet. Try again queues grilling and starts from the first round.';
  const where = scope === 'milestone' ? 'the Brief' : 'the project';
  return `Your answers through round ${answered} are saved to ${where}. Try again queues grilling and picks up from the last round.`;
}

export function failedReason(session: Pick<GrillSessionData, 'status' | 'reason'>): string {
  const reason = session.reason?.trim();
  if (reason) return reason;
  return session.status === 'cancelled' ? GRILL_CANCELLED_REASON : 'The runner did not say why.';
}

/** One answered question in an earlier round. */
export function earlierAnswer(question: GrillQuestion, answer: GrillAnswer | undefined): string {
  if (!answer) return '';
  return answer.acceptedRecommended ? `${answer.answer}  ${GRILL_RECOMMENDED_NOTE}` : answer.answer;
}

export type SummaryField = { label: string | null; body: string };

function cleanHeading(line: string): string {
  return line.replace(/^\s*#+\s*/, '').replace(/^\*\*(.*)\*\*$/, '$1').replace(/:$/, '').trim();
}

/**
 * Read the session summary into labelled fields. "Label: text" lines and
 * "## Label" headings with text under them become fields; anything else is a
 * field with no label.
 */
export function summaryFields(summary: string | null | undefined): SummaryField[] {
  const text = (summary ?? '').replace(/\r\n/g, '\n').trim();
  if (text === '') return [];
  const fields: SummaryField[] = [];
  for (const block of text.split(/\n\s*\n/)) {
    const lines = block.split('\n').map((line) => line.trim()).filter((line) => line !== '');
    if (lines.length === 0) continue;
    const first = lines[0]!;
    if (/^#+\s/.test(first) && lines.length > 1) {
      fields.push({ label: cleanHeading(first).toUpperCase(), body: lines.slice(1).join(' ').replace(/^[-*]\s+/, '') });
      continue;
    }
    for (const line of lines) {
      const match = /^(?:[-*]\s+)?\**([^:*]{1,40}?)\**:\s+(.+)$/.exec(line);
      if (match) fields.push({ label: match[1]!.trim().toUpperCase(), body: match[2]!.trim() });
      else if (fields.length > 0 && fields[fields.length - 1]!.label === null) fields[fields.length - 1]!.body += ` ${line.replace(/^[-*]\s+/, '')}`;
      else fields.push({ label: null, body: line.replace(/^[-*]\s+/, '') });
    }
  }
  return fields;
}

/** One question's answer while staff fill the round. */
export type DraftAnswer = { text: string; accepted: boolean };
export type DraftAnswers = Record<string, DraftAnswer>;

export const EMPTY_DRAFT: DraftAnswer = { text: '', accepted: false };

export function draftFor(drafts: DraftAnswers, id: string): DraftAnswer {
  return drafts[id] ?? EMPTY_DRAFT;
}

/** Typing replaces an accepted recommendation with the typed answer. */
export function typeAnswer(drafts: DraftAnswers, id: string, text: string): DraftAnswers {
  return { ...drafts, [id]: { text, accepted: false } };
}

/** Picking a choice writes it as the answer. */
export function pickChoice(drafts: DraftAnswers, id: string, choice: string): DraftAnswers {
  return { ...drafts, [id]: { text: choice, accepted: false } };
}

/** Accepting clears the typed answer; unticking leaves the box empty. */
export function toggleAccept(drafts: DraftAnswers, id: string): DraftAnswers {
  const current = draftFor(drafts, id);
  return { ...drafts, [id]: { text: '', accepted: !current.accepted } };
}

export function isAnswered(draft: DraftAnswer): boolean {
  return draft.accepted || draft.text.trim() !== '';
}

/** "2 of 3 answered". */
export function answeredLine(round: GrillRound, drafts: DraftAnswers): string {
  const done = round.questions.filter((q) => isAnswered(draftFor(drafts, q.id))).length;
  return `${done} of ${round.questions.length} answered`;
}

export function canSend(round: GrillRound, drafts: DraftAnswers): boolean {
  return round.questions.length > 0 && round.questions.every((q) => isAnswered(draftFor(drafts, q.id)));
}

/**
 * What `api.grillSessions.answer` takes. An accepted recommendation sends no
 * text, and the server stores the recommended answer.
 */
export function answersPayload(round: GrillRound, drafts: DraftAnswers): GrillAnswer[] {
  return round.questions.map((q) => {
    const draft = draftFor(drafts, q.id);
    return { id: q.id, answer: draft.accepted ? '' : draft.text.trim(), acceptedRecommended: draft.accepted };
  });
}

/** `?grillSession=queued|thinking|questions|history|done|failed` opens the modal in that state in fixture previews. */
export function grillSessionPreviewState(search: string | null | undefined): Exclude<GrillViewState, 'none'> | null {
  const value = new URLSearchParams(search ?? '').get('grillSession');
  return GRILL_VIEW_STATES.find((state) => state === value) ?? null;
}

const FIXTURE_AT = Date.parse('2026-12-05T15:42:00Z');

const ROUND_ONE: GrillQuestion[] = [
  {
    id: 'audience',
    title: 'Who it is for',
    question: 'Who reads the runner numbers first?',
    choices: ['Staff on the milestone page', 'Peter on the Dashboard', 'Clients on the shared view'],
    recommended: 'Staff on the milestone page. Peter sees the same numbers, clients do not.',
  },
  {
    id: 'done',
    title: 'Done looks like',
    question: 'What tells you this milestone is done?',
    recommended: 'Each run shows queue time, build time and tokens, and a slow run is flagged.',
  },
  {
    id: 'scope',
    title: 'Out of scope',
    question: 'Are runner hardware or plan changes part of this milestone?',
    choices: ['Yes', 'No, software only'],
    recommended: 'No, software only.',
  },
];

const ROUND_ONE_ANSWERS: GrillAnswer[] = [
  { id: 'audience', answer: 'Staff on the milestone page. Peter sees the same numbers, clients do not.', acceptedRecommended: true },
  { id: 'done', answer: 'Each run shows its timings, and the runner page lists the slowest five runs this week.', acceptedRecommended: false },
  { id: 'scope', answer: 'No, software only.', acceptedRecommended: true },
];

const ROUND_TWO: GrillQuestion[] = [
  {
    id: 'slow',
    title: 'Slow runs',
    question: 'Should a slow run notify someone, or only show a flag?',
    choices: ['Flag only', 'Flag and notify the owner'],
    recommended: 'Flag only for now.',
  },
  {
    id: 'tokens',
    title: 'Tokens',
    question: 'Show token use as a count, a cost, or both?',
    choices: ['Count', 'Cost', 'Both'],
    recommended: 'Both, with the cost in USD.',
  },
];

const FIXTURE_SUMMARY: Record<GrillScope, string> = {
  milestone: [
    'Who it is for: Staff on the milestone page. Peter sees the same numbers, clients do not.',
    'Done looks like: Each run shows its timings, and the runner page lists the slowest five runs this week.',
    'Out of scope: Runner hardware and plan changes.',
    'Still open: None.',
  ].join('\n'),
  project: [
    'Audience: Warehaus staff running client work. Clients see published milestones only.',
    'Goal: Every milestone plans, builds and ships from the Portal.',
    'Run: One runner session on one task, from claim to exit.',
    'Design task: Every visual milestone has a design task, approved before build.',
  ].join('\n'),
};

/** One fixture session per Figma state, for `?grillSession=` previews. */
export function fixtureGrillSession(state: Exclude<GrillViewState, 'none'>, scope: GrillScope, now = FIXTURE_AT): GrillSessionData {
  const base = { _id: `fixture-grill-${scope}`, createdAt: now - 5 * 60_000, updatedAt: now, runnerId: null };
  switch (state) {
    case 'queued':
      return { ...base, status: 'queued', rounds: [], updatedAt: now };
    case 'thinking':
      return { ...base, status: 'running', rounds: [{ questions: ROUND_ONE, answers: ROUND_ONE_ANSWERS }], updatedAt: now - 12_000, runnerId: 'peter-mbp-prod' };
    case 'questions':
      return { ...base, status: 'awaiting_answers', rounds: [{ questions: ROUND_ONE }] };
    case 'history':
      return { ...base, status: 'awaiting_answers', rounds: [{ questions: ROUND_ONE, answers: ROUND_ONE_ANSWERS }, { questions: ROUND_TWO }] };
    case 'done':
      return {
        ...base,
        status: 'done',
        rounds: [
          { questions: ROUND_ONE, answers: ROUND_ONE_ANSWERS },
          { questions: ROUND_TWO, answers: [
            { id: 'slow', answer: 'Flag only for now.', acceptedRecommended: true },
            { id: 'tokens', answer: 'Both, with the cost in USD.', acceptedRecommended: true },
          ] },
        ],
        summary: FIXTURE_SUMMARY[scope],
      };
    case 'failed':
      return {
        ...base,
        status: 'failed',
        rounds: [{ questions: ROUND_ONE, answers: ROUND_ONE_ANSWERS }],
        reason: 'The runner lost its Claude Code session while writing round 2 (exit code 1).',
      };
  }
}

/** Fixture drafts that match the Figma round: Q1 accepted, Q2 typed, Q3 empty. */
export function fixtureDrafts(state: Exclude<GrillViewState, 'none'>): DraftAnswers {
  if (state === 'questions') {
    return {
      audience: { text: '', accepted: true },
      done: { text: 'Each run shows its timings, and the runner page lists the slowest five runs this week.', accepted: false },
    };
  }
  if (state === 'history') return { slow: { text: '', accepted: true } };
  return {};
}
