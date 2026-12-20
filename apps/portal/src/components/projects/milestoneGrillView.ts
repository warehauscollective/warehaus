/**
 * The milestone Brief and Grill first card as staff see them. Pure, so the
 * markup tests and the preview fixtures share one reading of the brief.
 */
import type { MilestoneRoadmapView } from '@convex/_lib/milestones';
import { GRILL_MODAL_INTRO, answeredRounds, fixturePreview, summaryFields, type GrillSessionData } from './grillSessionView';

export type BriefAnswer = { question: string | null; answer: string };

export type BriefState = 'grilled' | 'grilling' | 'none';

export const BRIEF_READ_NOTE = 'The runner reads the Brief when it plans and when it builds each task.';
export const BRIEF_OPEN_NOTE = 'Answers appear here as the bot saves them. Planning waits until grilling is finished.';
export const BRIEF_NONE_BODY =
  'No grilled answers yet. Grill first on an Idea or Planning milestone to add them before the tasks are written.';
export const GRILL_FIRST = 'Grill first';
export const GRILL_DONE = 'Done grilling, plan now';
/** Opens the grilling modal while grilling is open. Was Copy grilling prompt. */
export const GRILL_ANSWER = 'Answer questions';
/** The intro over each round in the grilling modal. Defined in grillSessionView, so the two modules do not import each other. */
export { GRILL_MODAL_INTRO };
export const GRILL_HOLD_BODY =
  "Planning is on hold. Answer the runner's questions in the grilling window. The answers save to the Brief below, and the runner reads them when it plans and builds each task.";
export const GRILL_OFFER_BODY =
  'The runner writes the task list from the brief. Grill first to answer questions about this milestone before it plans. Planning waits until you are done.';

function cleanQuestion(line: string): string {
  return line.replace(/^\s*(?:#+\s*|[-*]\s+|Q:\s*)/i, '').replace(/^\*\*(.*)\*\*$/, '$1').trim();
}

/**
 * Split a saved brief into answers. Blocks are separated by a blank line. A
 * block whose first line ends in "?" is a question and its answer; any other
 * block is an answer with no question.
 */
export function briefAnswers(brief: string | null | undefined): BriefAnswer[] {
  const text = (brief ?? '').replace(/\r\n/g, '\n').trim();
  if (text === '') return [];
  return text
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter((block) => block !== '')
    .map((block) => {
      const [first, ...rest] = block.split('\n');
      const question = cleanQuestion(first ?? '');
      if (question.endsWith('?') && rest.length > 0) {
        return { question, answer: rest.map((line) => line.replace(/^\s*A:\s*/i, '').trim()).join(' ').trim() };
      }
      return { question: null, answer: block.split('\n').map((line) => line.trim()).join(' ') };
    });
}

export function briefState(grill: MilestoneRoadmapView['grill']): BriefState {
  if (!grill) return 'none';
  return grill.status === 'open' ? 'grilling' : 'grilled';
}

/** "Nov 30, 10:42 AM", Eastern time like the review stamps. */
export function briefTime(at: number): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(new Date(at));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('month')} ${get('day')}, ${get('hour')}:${get('minute')} ${get('dayPeriod')}`;
}

function answersCount(count: number): string {
  return count === 1 ? '1 answer' : `${count} answers`;
}

/** The mono line under the Brief heading. */
export function briefMetaLine(grill: MilestoneRoadmapView['grill']): string {
  const state = briefState(grill);
  if (state === 'none' || !grill) return 'Not grilled';
  const count = briefAnswers(grill.brief).length;
  if (state === 'grilling') return count === 0 ? 'Grilling · No answers yet' : `Grilling · ${answersCount(count)} so far`;
  return `From grilling · ${answersCount(count)} · ${briefTime(grill.updatedAt)}`;
}

/** The line under the hold card's buttons. */
export function grillSavedLine(grill: MilestoneRoadmapView['grill']): string {
  const count = briefAnswers(grill?.brief).length;
  if (!grill || count === 0) return 'No answers saved to the Brief yet';
  const time = briefTime(grill.updatedAt).split(', ')[1] ?? '';
  return `${answersCount(count)} saved to the Brief · last at ${time}`;
}

/**
 * Which grilling card staff see on the overview. `offer` is the Grill first
 * button on an Idea or Planning milestone; `hold` is open grilling. None while
 * a plan is being written, since the server refuses to start then.
 */
export function grillCard(milestone: Pick<MilestoneRoadmapView, 'status' | 'planning' | 'grill'>): 'offer' | 'hold' | null {
  if (milestone.status !== 'Idea' && milestone.status !== 'Planning') return null;
  if (milestone.grill?.status === 'open') return 'hold';
  if (milestone.planning === 'running') return null;
  return 'offer';
}

/** The grill button under the status trigger on Idea and Planning. */
export const STATUS_GRILL_START = 'Grill to docs';
export const STATUS_GRILL_OPEN = 'Continue grilling';

export type StatusGrillAction = { label: string; mode: 'start' | 'open' };

/**
 * The per-phase grill button in the status box, on the tile and in the
 * details. `start` begins a milestone grilling session; `open` reopens the
 * grilling modal while one is open. Null on Awaiting Go and later, and while a
 * plan is being written.
 */
export function statusGrillAction(
  milestone: Pick<MilestoneRoadmapView, 'status' | 'planning' | 'grill'>,
): StatusGrillAction | null {
  const card = grillCard(milestone);
  if (card === 'offer') return { label: STATUS_GRILL_START, mode: 'start' };
  if (card === 'hold') return { label: STATUS_GRILL_OPEN, mode: 'open' };
  return null;
}

/** One grilling session as the milestone Brief reads it (`api.grillSessions.forMilestone`). */
export type BriefGrillSession = Pick<GrillSessionData, '_id' | 'status' | 'rounds' | 'summary' | 'finishRequested' | 'createdAt' | 'updatedAt'>;

export const BRIEF_GRILL_SUMMARY_TITLE = 'Grilling summary';
export const BRIEF_GRILL_OPEN_TITLE = 'Grilling is not finished';
export const BRIEF_GRILL_RESUME = 'Resume';
export const BRIEF_GRILL_TRANSCRIPT = 'View transcript';

/** Done, failed and cancelled sessions ask nothing more; the rest are still in progress. */
export function grillSessionOpen(session: Pick<BriefGrillSession, 'status'>): boolean {
  return session.status === 'queued' || session.status === 'running' || session.status === 'awaiting_answers' || session.status === 'answered';
}

function roundsCount(count: number): string {
  return count === 1 ? '1 round' : `${count} rounds`;
}

/**
 * The mono line under the Brief heading once a session exists: "Grilled in 2
 * rounds · Dec 20, 10:42 AM", or "Grilling in progress · 2 rounds". N counts
 * answered rounds.
 */
export function grillSummaryLine(session: Pick<BriefGrillSession, 'status' | 'rounds' | 'updatedAt'>): string {
  const rounds = answeredRounds(session).length;
  if (grillSessionOpen(session)) return `Grilling in progress · ${roundsCount(rounds)}`;
  return `Grilled in ${roundsCount(rounds)} · ${briefTime(session.updatedAt)}`;
}

const SHORT_SUMMARY_MAX = 280;

/**
 * The short summary in the Brief: the session summary's fields as one
 * paragraph, labels dropped, cut at a word near 280 characters. Empty when the
 * session has no summary.
 */
export function grillShortSummary(summary: string | null | undefined): string {
  const text = summaryFields(summary)
    .map((field) => field.body.trim())
    .filter((body) => body !== '')
    .map((body) => (/[.!?]$/.test(body) ? body : `${body}.`))
    .join(' ');
  if (text.length <= SHORT_SUMMARY_MAX) return text;
  const cut = text.slice(0, SHORT_SUMMARY_MAX);
  const space = cut.lastIndexOf(' ');
  return `${(space > 0 ? cut.slice(0, space) : cut).replace(/[\s.,;:]+$/, '')}…`;
}

/** The line under "Grilling is not finished": where the open session stands. */
export function grillOpenBody(session: Pick<BriefGrillSession, 'status' | 'rounds' | 'finishRequested'>): string {
  const answered = answeredRounds(session).length;
  if (session.finishRequested) return 'Finish grilling was pressed. The runner is writing the closing summary.';
  if (session.status === 'answered') return `Round ${answered} answers are sent. Resume to start the next round or finish grilling.`;
  if (session.status === 'awaiting_answers') return `Round ${answered + 1} is waiting for your answers. Resume to answer it.`;
  return `The runner is writing round ${answered + 1}. Resume to follow it.`;
}

/** Sessions newest first, by when each started. */
export function sessionsNewestFirst<T extends Pick<BriefGrillSession, 'createdAt'>>(sessions: readonly T[]): T[] {
  return [...sessions].sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * The sessions the Brief reads, newest first. Clients get none. Fixture
 * previews follow `?grill=`: done shows the finished session and an earlier
 * one (the transcript fixture); open shows a session waiting on Next round or
 * Finish grilling.
 */
export function briefGrillSessions(input: {
  staff: boolean;
  fixtures: boolean;
  milestone: Pick<MilestoneRoadmapView, 'grill'>;
  sessions: readonly BriefGrillSession[] | null | undefined;
}): BriefGrillSession[] {
  if (!input.staff) return [];
  if (!input.fixtures) return sessionsNewestFirst(input.sessions ?? []);
  if (input.milestone.grill?.status === 'done') return fixturePreview('transcript', 'milestone').sessions ?? [];
  if (input.milestone.grill?.status === 'open') {
    const session = fixturePreview('answered', 'milestone').session;
    return session ? [session] : [];
  }
  return [];
}
