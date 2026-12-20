/**
 * The in-app grilling modal as staff see it: a chat thread of runner
 * questions and staff answers. Which state a session is in, the copy for each
 * state and wait reason, and the composer's rules. Pure, so the markup tests
 * and the fixture previews share one reading. Copy matches Figma
 * Organism/GrillingModal (1376:37035) character for character.
 *
 * `loading` is the session not read yet; `none` is no session. A queued or
 * running session carries `wait` from `api.grillSessions.forTarget`: why it
 * still waits (no runner online, paused, busy, update needed, picking up, or
 * stalled) and how many runners are online. Sending, a send error and the
 * cancel confirm are modal states on top of the session state.
 *
 * The runner's Claude Code writes the rounds; the Portal runs no model.
 */
import { GRILL_MAX_ROUNDS, type GrillAnswer, type GrillQuestion, type GrillRound, type GrillSessionStatus, type GrillWaitReason } from '@convex/_lib/grillSession';

/** The intro over each round in the grilling modal (Figma Organism/GrillingModal, Scope=milestone). */
export const GRILL_MODAL_INTRO =
  'Answer each question, or accept the recommended answer. Send answers and the runner writes the next round. Done grilling, plan now ends it and starts planning.';

export type GrillScope = 'milestone' | 'project';

/**
 * Figma State values. `loading` is the session not read yet; `none` is no
 * session. `answered` is a round sent and waiting on Finish grilling or Next
 * round; `finishing` is the runner writing the closing summary.
 */
export type GrillViewState = 'loading' | 'none' | 'queued' | 'thinking' | 'questions' | 'history' | 'answered' | 'finishing' | 'done' | 'failed';

export const GRILL_VIEW_STATES: readonly Exclude<GrillViewState, 'none' | 'loading'>[] = [
  'queued',
  'thinking',
  'questions',
  'history',
  'answered',
  'finishing',
  'done',
  'failed',
];

/** Why an open session still waits, and how many runners are online. */
export type GrillWait = { reason: GrillWaitReason; onlineRunners: number };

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
  /** Queued or running only: why it still waits. Null otherwise. */
  wait?: GrillWait | null;
  /** Staff pressed Finish grilling: the runner writes the closing summary and asks nothing more. */
  finishRequested?: boolean;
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
export const GRILL_RETRY = 'Retry';
export const GRILL_SENDING = 'Sending answers';
export const GRILL_SENDING_STATUS = 'Sending';
export const GRILL_NOT_SENT = 'Not sent';
export const GRILL_SEND_ERROR = 'Your answers did not send. They are still here. Check your connection, then retry.';
export const GRILL_ANSWER_BELOW = 'Answer below';
export const GRILL_LOADING = 'Loading grilling';
export const GRILL_CANCEL = 'Cancel grilling';
export const GRILL_CANCEL_TITLE = 'Cancel grilling?';
export const GRILL_CANCEL_BODY = 'The runner stops and asks nothing more. Answers you already sent stay saved.';
export const GRILL_KEEP_WAITING = 'Keep waiting';
export const GRILL_RUNNER_LABEL = 'RUNNER';
export const GRILL_STAFF_LABEL = 'YOU';
export const GRILL_DONE_DIVIDER = 'DONE';
export const GRILL_NO_REPO_TITLE = 'No runner repository';
export const GRILL_NO_REPO_BODY =
  'This project has no runner repository, so a runner cannot grill it. Add the repository in Project details, then start grilling again.';
export const GRILL_OPEN_PROJECT_DETAILS = 'Open project details';
export const GRILL_NONE_TITLE = 'Grilling has not started';
export const GRILL_NONE_BODY = 'Start grilling queues it. The first free runner picks it up, and its Claude Code writes the questions here.';

/** After Send answers: the round shows as sent, and staff pick what comes next. */
export const GRILL_FINISH = 'Finish grilling';
export const GRILL_NEXT_ROUND = 'Next round';
export const GRILL_FINISHING_DIVIDER = 'FINISHING';
export const GRILL_FINISHING_TITLE = 'Writing the closing summary';
export const GRILL_FINISHING_HELPER: Record<GrillScope, string> = {
  milestone:
    "The runner's Claude Code is writing the closing summary from every round and saving it to the milestone Brief. It asks no more questions.",
  project:
    "The runner's Claude Code is writing the closing summary from every round and saving it to this project. It asks no more questions.",
};
export const GRILL_ENDED_TITLE = 'Claude ended grilling';

/** The read-only transcript. */
export const GRILL_TRANSCRIPT_HEAD = 'TRANSCRIPT · READ ONLY';
export const GRILL_OPEN_READ_ONLY = 'Open read only';
export const GRILL_SUMMARY_DIVIDER = 'SUMMARY';
export const GRILL_SUMMARY_TITLE = 'Summary';

/** The runner name in the Runner field, or the fallback when none has claimed it. */
export const GRILL_RUNNER_NONE = 'None yet';

/** Icon names from the Icon atom (Iconsax Linear). */
export type GrillStatusIcon = 'Clock' | 'Monitor' | 'Refresh' | 'Warning2' | 'TickCircle' | 'CloseCircle' | 'Code';

/** One wait reason as the queued or thinking bubble shows it. */
export type GrillWaitCopy = {
  title: string;
  body: string;
  icon: GrillStatusIcon;
  /** Warning draws the bubble with the warning border. */
  tone: 'default' | 'warning';
};

/** The closing sentence of a queued wait: a milestone can also skip to planning. */
const KEEP_WAITING_TAIL: Record<GrillScope, string> = {
  milestone: 'Keep waiting, cancel, or skip the questions with Done grilling, plan now.',
  project: 'Keep waiting or cancel.',
};

/** "6 minutes", "1 hour". Under a minute reads "under a minute". */
export function grillDuration(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return plural(minutes, 'minute', 'minutes');
  return plural(Math.floor(minutes / 60), 'hour', 'hours');
}

/**
 * The bubble copy for a wait reason. Stalled names the round the runner took
 * and how long it has been quiet (`detail`). `working` is the normal thinking
 * state and has no wait copy.
 */
export function grillWaitCopy(
  reason: GrillWaitReason,
  scope: GrillScope,
  detail: { round: number; quietFor: string } = { round: 1, quietFor: 'a while' },
): GrillWaitCopy | null {
  switch (reason) {
    case 'picking_up':
      return { title: GRILL_QUEUED_TITLE, body: GRILL_QUEUED_HELPER, icon: 'Clock', tone: 'default' };
    case 'no_runner_online':
      return {
        title: 'No runner is online',
        body: `Grilling is queued, but no runner is online to pick it up. Open the Warehaus Runner app on a Mac and grilling starts on its own. ${KEEP_WAITING_TAIL[scope]}`,
        icon: 'Monitor',
        tone: 'warning',
      };
    case 'runners_paused':
    case 'runners_busy':
      return {
        title: 'Every runner is busy',
        body: `Grilling is queued. The online runners are paused or working on other jobs, so grilling starts when one is free. ${KEEP_WAITING_TAIL[scope]}`,
        icon: 'Clock',
        tone: 'default',
      };
    case 'runner_update_needed':
      return {
        title: 'Runners need an update',
        body: `Grilling is queued, but the online runners are too old to grill. Update the Warehaus Runner app on the Mac and grilling starts on its own. ${KEEP_WAITING_TAIL[scope]}`,
        icon: 'Refresh',
        tone: 'warning',
      };
    case 'stalled':
      return {
        title: 'The runner went quiet',
        body: `The runner took round ${detail.round} but has sent no sign of life for ${detail.quietFor}. Its Mac may be asleep or offline. Keep waiting, or try again to put grilling back in the queue. Your answers so far are saved.`,
        icon: 'Warning2',
        tone: 'warning',
      };
    case 'working':
      return null;
  }
}

/** The Runners field on a queued bubble: how many are online and why none grills. */
export function grillRunnersLine(wait: GrillWait | null | undefined): string {
  if (!wait || wait.reason === 'picking_up') return GRILL_RUNNER_NONE;
  const online = `${wait.onlineRunners} online`;
  switch (wait.reason) {
    case 'no_runner_online':
      return 'None online';
    case 'runners_paused':
      return `${online} · paused`;
    case 'runners_busy':
      return `${online} · busy`;
    case 'runner_update_needed':
      return `${online} · too old to grill`;
    default:
      return online;
  }
}

/** Queued shows "RUNNER" while one is picking it up, "RUNNERS" when it explains why none is. */
export function grillRunnersLabel(wait: GrillWait | null | undefined): string {
  return !wait || wait.reason === 'picking_up' ? 'RUNNER' : 'RUNNERS';
}

/** True when a running session's runner has gone quiet. */
export function isStalled(session: Pick<GrillSessionData, 'status' | 'wait'>): boolean {
  return session.status === 'running' && session.wait?.reason === 'stalled';
}

/** Which Figma state a session shows. `undefined` is not read yet; `null` is no session. */
export function grillViewState(
  session: Pick<GrillSessionData, 'status' | 'rounds' | 'finishRequested'> | null | undefined,
): GrillViewState {
  if (session === undefined) return 'loading';
  if (!session) return 'none';
  switch (session.status) {
    case 'queued':
      return session.finishRequested ? 'finishing' : 'queued';
    case 'running':
      return session.finishRequested ? 'finishing' : 'thinking';
    case 'awaiting_answers':
      return session.rounds.length > 1 ? 'history' : 'questions';
    case 'answered':
      return 'answered';
    case 'done':
      return 'done';
    case 'failed':
    case 'cancelled':
      return 'failed';
  }
}

/** Next round shows on an answered session until it holds 12 rounds; then only Finish grilling. */
export function canNextRound(session: Pick<GrillSessionData, 'status' | 'rounds'>): boolean {
  return session.status === 'answered' && session.rounds.length < GRILL_MAX_ROUNDS;
}

/** "SENT · ROUND 2 OF 12" under the last answer of a sent round. */
export function sentLine(session: Pick<GrillSessionData, 'rounds'>): string {
  return `SENT · ROUND ${session.rounds.length} OF ${GRILL_MAX_ROUNDS}`;
}

/** The footer line beside Finish grilling and Next round. */
export function answeredHelper(session: Pick<GrillSessionData, 'status' | 'rounds'>): string {
  if (canNextRound(session)) return `Round ${session.rounds.length} sent. Start another round or finish.`;
  return `${GRILL_MAX_ROUNDS} of ${GRILL_MAX_ROUNDS} rounds. Finish grilling to write the brief.`;
}

/** A done session staff did not finish: Claude ended it on its own. */
export function endedByClaude(session: Pick<GrillSessionData, 'status' | 'finishRequested'>): boolean {
  return session.status === 'done' && session.finishRequested !== true;
}

/** The body of the ended bubble. */
export function endedHelper(scope: GrillScope, session: Pick<GrillSessionData, 'rounds'>): string {
  const rounds = plural(answeredRounds(session).length, 'round', 'rounds');
  return scope === 'milestone'
    ? `Claude had no more questions after ${rounds}. The summary is saved to the milestone Brief, and planning starts now.`
    : `Claude had no more questions after ${rounds}. The summary is saved to this project.`;
}

/** One question in the transcript, with its recommended answer and the answer staff gave. */
export type TranscriptQuestion = { question: GrillQuestion; answer: GrillAnswer | null };
export type TranscriptRound = { number: number; questions: TranscriptQuestion[]; answered: number };

/** Every round, oldest first, with its questions, recommended answers and answers. */
export function transcriptRounds(session: Pick<GrillSessionData, 'rounds'>): TranscriptRound[] {
  return session.rounds.map((round, index) => ({
    number: index + 1,
    questions: round.questions.map((question) => ({ question, answer: round.answers?.find((a) => a.id === question.id) ?? null })),
    answered: round.answers?.length ?? 0,
  }));
}

/** "20 Dec 2026", in Eastern time like the rest of the Portal. */
export function grillDate(at: number): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', day: 'numeric', month: 'short', year: 'numeric' }).formatToParts(at);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('day')} ${get('month')} ${get('year')}`;
}

/** "Saved to the milestone Brief on 20 Dec 2026." over the transcript summary. */
export function transcriptSavedLine(scope: GrillScope, session: Pick<GrillSessionData, 'updatedAt'>): string {
  return `${scope === 'milestone' ? 'Saved to the milestone Brief' : 'Saved to this project'} on ${grillDate(session.updatedAt)}.`;
}

/** "2 sessions · newest first". */
export function transcriptSessionsLine(count: number): string {
  return `${plural(count, 'session', 'sessions')} · newest first`;
}

/** "SESSION 2 · VIEWING" or "SESSION 1". Sessions are numbered oldest first. */
export function transcriptSessionLabel(number: number, viewing: boolean): string {
  return viewing ? `SESSION ${number} · VIEWING` : `SESSION ${number}`;
}

/** "20 Dec 2026 · 2 rounds · 5 answers". */
export function transcriptSessionLine(session: Pick<GrillSessionData, 'createdAt' | 'rounds'>): string {
  return `${grillDate(session.createdAt)} · ${doneCountLine(session)}`;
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

/** "ROUND 2" over the bubble that waits on the next round. */
export function nextRoundHeading(session: Pick<GrillSessionData, 'rounds'>): string {
  return `ROUND ${answeredRounds(session).length + 1}`;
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

/** The first question with no answer yet, or the last question when every one is answered. */
export function firstUnanswered(round: GrillRound, drafts: DraftAnswers): string | null {
  const open = round.questions.find((q) => !isAnswered(draftFor(drafts, q.id)));
  return open?.id ?? round.questions[round.questions.length - 1]?.id ?? null;
}

/** The next unanswered question after `from`, wrapping round; null when every one is answered. */
export function nextUnanswered(round: GrillRound, drafts: DraftAnswers, from: string | null): string | null {
  const start = Math.max(0, round.questions.findIndex((q) => q.id === from));
  for (let step = 1; step <= round.questions.length; step += 1) {
    const q = round.questions[(start + step) % round.questions.length]!;
    if (!isAnswered(draftFor(drafts, q.id))) return q.id;
  }
  return null;
}

/** "ANSWERING Q2 · TOKENS" over the composer. */
export function composerHeading(round: GrillRound, active: string | null): string {
  const index = round.questions.findIndex((q) => q.id === active);
  if (index < 0) return '';
  return `ANSWERING Q${index + 1} · ${round.questions[index]!.title.toUpperCase()}`;
}

/** What the staff bubble under a question shows for a draft, or null while it is empty. */
export function draftBubble(question: GrillQuestion, draft: DraftAnswer): { text: string; recommended: boolean } | null {
  if (draft.accepted) return { text: question.recommended, recommended: true };
  const text = draft.text.trim();
  return text ? { text, recommended: false } : null;
}

/**
 * What a key in the composer does. Cmd/Ctrl+Enter sends once every question
 * is answered. Plain Enter on an answered question moves to the next
 * unanswered one; Shift+Enter and Enter on an empty answer type a new line.
 */
export function composerKeyAction(
  key: { key: string; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; isComposing?: boolean },
  state: { canSend: boolean; answered: boolean; hasNext: boolean; sending: boolean },
): 'send' | 'next' | null {
  if (key.key !== 'Enter' || key.isComposing || state.sending) return null;
  if (key.metaKey || key.ctrlKey) return state.canSend ? 'send' : null;
  if (key.shiftKey) return null;
  return state.answered && state.hasNext ? 'next' : null;
}

/**
 * The `?grillSession=` previews: every session state, plus the wait reasons,
 * loading, the cancel confirm, sending, a send error and a project with no
 * runner repository, named as the Figma State values.
 */
export const GRILL_PREVIEW_STATES = [
  'loading',
  'queued',
  'no-runner',
  'runners-paused',
  'runners-busy',
  'runner-outdated',
  'no-repo',
  'cancel-confirm',
  'thinking',
  'stalled',
  'questions',
  'history',
  'sending',
  'send-error',
  'answered',
  'answered-last',
  'finishing',
  'done',
  'ended',
  'transcript',
  'failed',
] as const;

export type GrillPreviewState = (typeof GRILL_PREVIEW_STATES)[number];

/** `?grillSession=<state>` opens the modal in that state in fixture previews. */
export function grillSessionPreviewState(search: string | null | undefined): GrillPreviewState | null {
  const value = new URLSearchParams(search ?? '').get('grillSession');
  return GRILL_PREVIEW_STATES.find((state) => state === value) ?? null;
}

const FIXTURE_AT = Date.parse('2026-12-05T15:42:00Z');

const ROUND_ONE: GrillQuestion[] = [
  {
    id: 'audience',
    title: 'Who it is for',
    question: 'Who reads the runner numbers first?',
    choices: ['Staff', 'Peter', 'Clients'],
    recommended: 'Staff on the milestone page. Peter sees the same numbers, clients do not.',
  },
  {
    id: 'done',
    title: 'Done looks like',
    question: 'What tells you this milestone is done?',
    recommended: 'Each run shows its timings.',
  },
  {
    id: 'scope',
    title: 'Out of scope',
    question: 'Are runner hardware or plan changes part of this milestone?',
    choices: ['Software only', 'Software and hardware'],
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
    'Who it is for: Staff on the milestone page. Peter sees the same numbers.',
    'Done looks like: Each run shows its timings, and the runner page lists the slowest five runs this week.',
    'Out of scope: Runner hardware and plan changes.',
  ].join('\n'),
  project: [
    'Audience: Warehaus staff running client work. Clients see published milestones only.',
    'Goal: Every milestone plans, builds and ships from the Portal.',
    'Run: One runner session on one task, from claim to exit.',
    'Design task: Every visual milestone has a design task, approved before build.',
  ].join('\n'),
};

/** The answered rounds a fixture carries before its current state. */
function fixtureRoundOne(): GrillRound {
  return { questions: ROUND_ONE, answers: ROUND_ONE_ANSWERS };
}

const ROUND_TWO_ANSWERS: GrillAnswer[] = [
  { id: 'slow', answer: 'Flag only for now.', acceptedRecommended: true },
  { id: 'tokens', answer: 'Both, with the cost in USD.', acceptedRecommended: true },
];

function fixtureRoundTwo(): GrillRound {
  return { questions: ROUND_TWO, answers: ROUND_TWO_ANSWERS };
}

/** One fixture session per Figma state, for `?grillSession=` previews. */
export function fixtureGrillSession(state: Exclude<GrillViewState, 'none' | 'loading'>, scope: GrillScope, now = FIXTURE_AT): GrillSessionData {
  const base = { _id: `fixture-grill-${scope}`, createdAt: now - 5 * 60_000, updatedAt: now, runnerId: null, wait: null };
  switch (state) {
    case 'queued':
      return { ...base, status: 'queued', rounds: [], updatedAt: now, wait: { reason: 'picking_up', onlineRunners: 1 } };
    case 'thinking':
      return {
        ...base,
        status: 'running',
        rounds: [fixtureRoundOne()],
        updatedAt: now - 40_000,
        runnerId: 'Studio Mac',
        wait: { reason: 'working', onlineRunners: 1 },
      };
    case 'questions':
      return { ...base, status: 'awaiting_answers', rounds: [{ questions: ROUND_ONE }] };
    case 'history':
      return { ...base, status: 'awaiting_answers', rounds: [fixtureRoundOne(), { questions: ROUND_TWO }] };
    case 'answered':
      return { ...base, status: 'answered', rounds: [fixtureRoundOne(), fixtureRoundTwo()] };
    case 'finishing':
      return {
        ...base,
        status: 'running',
        finishRequested: true,
        rounds: [fixtureRoundOne()],
        updatedAt: now - 40_000,
        runnerId: 'Studio Mac',
        wait: { reason: 'working', onlineRunners: 1 },
      };
    case 'done':
      return { ...base, status: 'done', finishRequested: true, rounds: [fixtureRoundOne(), fixtureRoundTwo()], summary: FIXTURE_SUMMARY[scope] };
    case 'failed':
      return {
        ...base,
        status: 'failed',
        rounds: [fixtureRoundOne()],
        reason: "The runner's Claude Code exited before it wrote round 2.",
      };
  }
}

/** Fixture drafts that match the Figma round: Q1 accepted, Q2 typed, Q3 empty. */
export function fixtureDrafts(state: Exclude<GrillViewState, 'none' | 'loading'> | GrillPreviewState): DraftAnswers {
  if (state === 'questions') {
    return {
      audience: { text: '', accepted: true },
      done: { text: 'Each run shows its timings, and the runner page lists the slowest five runs this week.', accepted: false },
    };
  }
  if (state === 'history') return { slow: { text: '', accepted: true } };
  if (state === 'sending' || state === 'send-error') return { slow: { text: '', accepted: true }, tokens: { text: 'Both', accepted: false } };
  return {};
}

/** Everything a `?grillSession=` preview shows: the session and the modal state on top of it. */
export type GrillPreview = {
  /** Undefined while loading. */
  session: GrillSessionData | null | undefined;
  drafts: DraftAnswers;
  sending: boolean;
  sendError: boolean;
  confirmCancel: boolean;
  noRepo: boolean;
  /** The read-only transcript. */
  readOnly: boolean;
  /** Transcript only: every session on the target, newest first. */
  sessions?: GrillSessionData[];
};

/** The fixture for a preview state. */
export function fixturePreview(state: GrillPreviewState, scope: GrillScope, now = FIXTURE_AT): GrillPreview {
  const flags = { drafts: fixtureDrafts(state), sending: false, sendError: false, confirmCancel: false, noRepo: false, readOnly: false };
  const queued = (reason: GrillWaitReason, ago: number, onlineRunners: number): GrillSessionData => ({
    ...fixtureGrillSession('queued', scope, now),
    updatedAt: now - ago,
    wait: { reason, onlineRunners },
  });
  switch (state) {
    case 'loading':
      return { ...flags, session: undefined };
    case 'no-runner':
      return { ...flags, session: queued('no_runner_online', 4 * 60_000, 0) };
    case 'runners-paused':
      return { ...flags, session: queued('runners_paused', 6 * 60_000, 2) };
    case 'runners-busy':
      return { ...flags, session: queued('runners_busy', 6 * 60_000, 2) };
    case 'runner-outdated':
      return { ...flags, session: queued('runner_update_needed', 3 * 60_000, 1) };
    case 'no-repo':
      return { ...flags, session: null, noRepo: true };
    case 'cancel-confirm':
      return { ...flags, session: fixtureGrillSession('queued', scope, now), confirmCancel: true };
    case 'stalled':
      return {
        ...flags,
        session: { ...fixtureGrillSession('thinking', scope, now), updatedAt: now - 6 * 60_000, wait: { reason: 'stalled', onlineRunners: 0 } },
      };
    case 'sending':
      return { ...flags, session: fixtureGrillSession('history', scope, now), sending: true };
    case 'send-error':
      return { ...flags, session: fixtureGrillSession('history', scope, now), sendError: true };
    case 'answered-last': {
      // Round 12 sent: rounds 1 to 10 as round one, then the two Figma rounds.
      const rounds = [...Array.from({ length: GRILL_MAX_ROUNDS - 1 }, fixtureRoundOne), fixtureRoundTwo()];
      return { ...flags, session: { ...fixtureGrillSession('answered', scope, now), rounds } };
    }
    case 'ended':
      return { ...flags, session: { ...fixtureGrillSession('done', scope, now), finishRequested: undefined } };
    case 'transcript': {
      const latest = fixtureGrillSession('done', scope, now);
      const earlier: GrillSessionData = {
        ...latest,
        _id: `fixture-grill-${scope}-earlier`,
        createdAt: now - 8 * 24 * 60 * 60_000,
        updatedAt: now - 8 * 24 * 60 * 60_000 + 10 * 60_000,
        finishRequested: undefined,
        rounds: [fixtureRoundOne()],
      };
      return { ...flags, session: latest, readOnly: true, sessions: [latest, earlier] };
    }
    default:
      return { ...flags, session: fixtureGrillSession(state, scope, now) };
  }
}
