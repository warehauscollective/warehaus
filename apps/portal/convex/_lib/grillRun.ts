/**
 * The runner's side of a grilling session, as pure rules: how a grilling
 * turn's report is read before anything is written. A turn reports either the
 * next round of questions or that the session is done with its summary, and
 * either can carry saves. Writes live in `grillRunStore.ts`; the session rules
 * in `grillSession.ts`.
 */

import { redactSecrets } from './agentRun';
import type { GrillQuestion } from './grillSession';
import { BRIEF_TOO_LONG, MILESTONE_BRIEF_MAX_BYTES, briefBytes } from './milestoneGrill';
import {
  BRIEF_FIELDS,
  CONTEXT_LIMITS,
  cleanContextLine,
  cleanContextText,
  decisionError,
  lengthError,
  termError,
  type BriefFieldKey,
} from './projectContext';

/** Terms and decisions one grilling report may save. Each one is a write. */
export const GRILL_SAVE_MAX_TERMS = 20;
export const GRILL_SAVE_MAX_DECISIONS = 20;

export const GRILL_NOT_A_GRILL = 'That run is not a grilling run';
export const GRILL_REPORT_INVALID = 'A grilling report has questions, or done with a summary';
export const GRILL_QUESTIONS_INVALID = 'Questions are a list of { id, title, question, recommended, choices? } with text fields';
export const GRILL_SAVES_INVALID = 'Saves are an object';
export const GRILL_MILESTONE_SAVES = 'A milestone grilling session saves only its brief, as text';
export const GRILL_PROJECT_BRIEF = 'A project brief is an object of goal, audience, outOfScope and doneWhen';
export const GRILL_TERMS_INVALID = `Terms are a list of at most ${GRILL_SAVE_MAX_TERMS} { term, definition }`;
export const GRILL_DECISIONS_INVALID = `Decisions are a list of at most ${GRILL_SAVE_MAX_DECISIONS} { title, body? }`;
export const GRILL_DEFAULT_FAILURE = 'The grilling turn failed';

export type MilestoneGrillSaves = { kind: 'milestone'; brief?: string };
export type ProjectGrillSaves = {
  kind: 'project';
  brief?: Partial<Record<BriefFieldKey, string>>;
  terms: Array<{ term: string; definition: string }>;
  decisions: Array<{ title: string; body: string }>;
};
export type GrillSaves = MilestoneGrillSaves | ProjectGrillSaves;

export type GrillReport =
  | { kind: 'round'; questions: GrillQuestion[]; saves: GrillSaves | null }
  | { kind: 'done'; summary: string; saves: GrillSaves | null };

type Fail = { ok: false; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

const text = (value: unknown) => (typeof value === 'string' ? redactSecrets(value) : null);

/** Questions with the right shape. Their content and limits are checked by `addRoundDecision`. */
function readQuestions(value: unknown): GrillQuestion[] | null {
  if (!Array.isArray(value)) return null;
  const out: GrillQuestion[] = [];
  for (const row of value) {
    if (!isRecord(row)) return null;
    const id = text(row.id);
    const title = text(row.title);
    const question = text(row.question);
    const recommended = text(row.recommended);
    if (id == null || title == null || question == null || recommended == null) return null;
    let choices: string[] | undefined;
    if (row.choices !== undefined && row.choices !== null) {
      if (!Array.isArray(row.choices) || !row.choices.every((c) => typeof c === 'string')) return null;
      choices = (row.choices as string[]).map(redactSecrets);
    }
    out.push({ id, title, question, recommended, ...(choices && choices.length > 0 ? { choices } : {}) });
  }
  return out;
}

/**
 * The saves a report carries, checked against the target and the project
 * context limits before any write. A milestone saves its brief as text; a
 * project saves brief fields, glossary terms and decisions.
 */
export function readGrillSaves(target: 'milestone' | 'project', value: unknown): { ok: true; saves: GrillSaves | null } | Fail {
  if (value === undefined || value === null) return { ok: true, saves: null };
  if (!isRecord(value)) return { ok: false, reason: GRILL_SAVES_INVALID };
  if (target === 'milestone') {
    if (value.terms !== undefined || value.decisions !== undefined) return { ok: false, reason: GRILL_MILESTONE_SAVES };
    if (value.brief === undefined) return { ok: true, saves: null };
    if (typeof value.brief !== 'string') return { ok: false, reason: GRILL_MILESTONE_SAVES };
    const brief = redactSecrets(value.brief.trim());
    if (briefBytes(brief) > MILESTONE_BRIEF_MAX_BYTES) return { ok: false, reason: BRIEF_TOO_LONG };
    return { ok: true, saves: { kind: 'milestone', brief } };
  }

  let brief: Partial<Record<BriefFieldKey, string>> | undefined;
  if (value.brief !== undefined) {
    if (!isRecord(value.brief)) return { ok: false, reason: GRILL_PROJECT_BRIEF };
    brief = {};
    for (const key of Object.keys(value.brief)) {
      const field = BRIEF_FIELDS.find((f) => f.key === key);
      const raw = value.brief[key];
      if (!field || typeof raw !== 'string') return { ok: false, reason: GRILL_PROJECT_BRIEF };
      const body = cleanContextText(redactSecrets(raw));
      const tooLong = lengthError(field.label, body, CONTEXT_LIMITS.briefField);
      if (tooLong) return { ok: false, reason: tooLong };
      brief[field.key] = body;
    }
  }

  const terms: ProjectGrillSaves['terms'] = [];
  if (value.terms !== undefined) {
    if (!Array.isArray(value.terms) || value.terms.length > GRILL_SAVE_MAX_TERMS) return { ok: false, reason: GRILL_TERMS_INVALID };
    for (const row of value.terms) {
      if (!isRecord(row) || typeof row.term !== 'string' || typeof row.definition !== 'string') {
        return { ok: false, reason: GRILL_TERMS_INVALID };
      }
      const term = cleanContextLine(redactSecrets(row.term));
      const definition = cleanContextText(redactSecrets(row.definition));
      const error = termError(term, definition);
      if (error) return { ok: false, reason: error };
      terms.push({ term, definition });
    }
  }

  const decisions: ProjectGrillSaves['decisions'] = [];
  if (value.decisions !== undefined) {
    if (!Array.isArray(value.decisions) || value.decisions.length > GRILL_SAVE_MAX_DECISIONS) {
      return { ok: false, reason: GRILL_DECISIONS_INVALID };
    }
    for (const row of value.decisions) {
      if (!isRecord(row) || typeof row.title !== 'string' || (row.body !== undefined && typeof row.body !== 'string')) {
        return { ok: false, reason: GRILL_DECISIONS_INVALID };
      }
      const title = cleanContextLine(redactSecrets(row.title));
      const body = cleanContextText(redactSecrets(typeof row.body === 'string' ? row.body : ''));
      const error = decisionError(title, body);
      if (error) return { ok: false, reason: error };
      decisions.push({ title, body });
    }
  }

  return { ok: true, saves: { kind: 'project', ...(brief ? { brief } : {}), terms, decisions } };
}

/**
 * Reads a grilling turn's report: `{ questions, saves? }` or
 * `{ done: true, summary, saves? }`. Credentials are masked in every string.
 */
export function readGrillReport(
  target: 'milestone' | 'project',
  input: { questions?: unknown; done?: unknown; summary?: unknown; saves?: unknown },
): { ok: true; report: GrillReport } | Fail {
  const saves = readGrillSaves(target, input.saves);
  if (!saves.ok) return saves;
  if (input.done === true) {
    if (typeof input.summary !== 'string') return { ok: false, reason: GRILL_REPORT_INVALID };
    return { ok: true, report: { kind: 'done', summary: redactSecrets(input.summary), saves: saves.saves } };
  }
  if (input.done !== undefined && input.done !== false) return { ok: false, reason: GRILL_REPORT_INVALID };
  if (input.questions === undefined) return { ok: false, reason: GRILL_REPORT_INVALID };
  const questions = readQuestions(input.questions);
  if (!questions) return { ok: false, reason: GRILL_QUESTIONS_INVALID };
  return { ok: true, report: { kind: 'round', questions, saves: saves.saves } };
}

/** Counts of what a report saved, for the answer and the feed line. */
export function savedCounts(saves: GrillSaves | null): { brief: boolean; terms: number; decisions: number } {
  if (!saves) return { brief: false, terms: 0, decisions: 0 };
  if (saves.kind === 'milestone') return { brief: saves.brief !== undefined, terms: 0, decisions: 0 };
  return { brief: saves.brief !== undefined && Object.keys(saves.brief).length > 0, terms: saves.terms.length, decisions: saves.decisions.length };
}
