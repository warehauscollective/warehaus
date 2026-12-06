/**
 * The milestone Brief and Grill first card as staff see them. Pure, so the
 * markup tests and the preview fixtures share one reading of the brief.
 */
import type { MilestoneRoadmapView } from '@convex/_lib/milestones';

export type BriefAnswer = { question: string | null; answer: string };

export type BriefState = 'grilled' | 'grilling' | 'none';

export const BRIEF_READ_NOTE = 'The runner reads the Brief when it plans and when it builds each task.';
export const BRIEF_OPEN_NOTE = 'Answers appear here as the bot saves them. Planning waits for Done grilling, plan now.';
export const BRIEF_NONE_BODY =
  'No grilled answers yet. Grill first on an Idea or Planning milestone to add them before the tasks are written.';
export const GRILL_FIRST = 'Grill first';
export const GRILL_DONE = 'Done grilling, plan now';
/** Opens the grilling modal while grilling is open. Was Copy grilling prompt. */
export const GRILL_ANSWER = 'Answer questions';
/** The intro over each round in the grilling modal (Figma Organism/GrillingModal, Scope=milestone). */
export const GRILL_MODAL_INTRO =
  'Answer each question, or accept the recommended answer. Send answers and the runner writes the next round. Done grilling, plan now ends it and starts planning.';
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
