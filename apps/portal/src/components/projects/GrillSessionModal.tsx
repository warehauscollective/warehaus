'use client';

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { useMutation } from 'convex/react';
import { api } from '@convex/_generated/api';
import type { Id } from '@convex/_generated/dataModel';
import { GRILL_NO_REPOSITORY, type GrillQuestion, type GrillRound } from '@convex/_lib/grillSession';
import { userFacingErrorMessage } from '@convex/_lib/userFacingError';
import { Icon } from '@/components/ui/Icon';
import { PortalModal } from '@/components/ui/PortalModal';
import { ButtonSpinner } from '@/components/ui/primitives';
import { useSafeQuery } from '@/hooks/useSafeQuery';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import { GRILL_DONE } from './milestoneGrillView';
import {
  GRILL_ACCEPT,
  GRILL_ACCEPTED_PLACEHOLDER,
  GRILL_ANSWER_BELOW,
  GRILL_ANSWER_PLACEHOLDER,
  GRILL_CANCEL,
  GRILL_CANCEL_BODY,
  GRILL_CANCEL_TITLE,
  GRILL_CLOSE,
  GRILL_DONE_DIVIDER,
  GRILL_DONE_HEAD,
  GRILL_DONE_HELPER,
  GRILL_DONE_TITLE,
  GRILL_ENDED_TITLE,
  GRILL_FAILED_TITLE,
  GRILL_FINISH,
  GRILL_FINISHING_DIVIDER,
  GRILL_FINISHING_HELPER,
  GRILL_FINISHING_TITLE,
  GRILL_KEEP_WAITING,
  GRILL_LOADING,
  GRILL_MODAL_TITLE,
  GRILL_NO_REPO_BODY,
  GRILL_NO_REPO_TITLE,
  GRILL_NONE_BODY,
  GRILL_NONE_TITLE,
  GRILL_NEXT_ROUND,
  GRILL_NOT_SENT,
  GRILL_OPEN_PROJECT_DETAILS,
  GRILL_OPEN_READ_ONLY,
  GRILL_QUEUED_HELPER,
  GRILL_QUEUED_TITLE,
  GRILL_RECOMMENDED_NOTE,
  GRILL_RETRY,
  GRILL_ROUND_INTRO,
  GRILL_RUNNER_LABEL,
  GRILL_RUNNER_NONE,
  GRILL_SEND,
  GRILL_SEND_ERROR,
  GRILL_SENDING,
  GRILL_SENDING_STATUS,
  GRILL_STAFF_LABEL,
  GRILL_SUMMARY_DIVIDER,
  GRILL_SUMMARY_TITLE,
  GRILL_THINKING_HELPER,
  GRILL_TRANSCRIPT_HEAD,
  GRILL_TRY_AGAIN,
  answeredHelper,
  answeredLine,
  answeredRounds,
  answersPayload,
  canNextRound,
  canSend,
  composerHeading,
  composerKeyAction,
  currentRound,
  doneCountLine,
  draftBubble,
  draftFor,
  earlierRoundHeading,
  endedByClaude,
  endedHelper,
  failedHelper,
  failedReason,
  firstUnanswered,
  fixturePreview,
  grillAgo,
  grillDuration,
  grillRunnersLabel,
  grillRunnersLine,
  grillViewState,
  grillWaitCopy,
  isAnswered,
  isStalled,
  nextRoundHeading,
  nextUnanswered,
  pickChoice,
  roundHeading,
  sentLine,
  summaryFields,
  thinkingTitle,
  toggleAccept,
  transcriptRounds,
  transcriptSavedLine,
  transcriptSessionLabel,
  transcriptSessionLine,
  transcriptSessionsLine,
  typeAnswer,
  type DraftAnswers,
  type GrillPreviewState,
  type GrillScope,
  type GrillSessionData,
  type GrillStatusIcon,
  type GrillViewState,
} from './grillSessionView';

export type GrillTargetRef =
  | { kind: 'milestone'; milestoneId: string; name: string }
  | { kind: 'project'; projectId: string; name: string };

const mono: CSSProperties = { margin: 0, fontSize: 10, lineHeight: 'normal', letterSpacing: '0.4px', color: 'var(--muted)', textTransform: 'uppercase' };
const text14: CSSProperties = { margin: 0, fontSize: 14, lineHeight: '21px', color: 'var(--fg)', overflowWrap: 'anywhere' };
const muted14: CSSProperties = { ...text14, color: 'var(--muted)' };
const small: CSSProperties = { margin: 0, fontSize: 12, lineHeight: '18px', color: 'var(--muted)', whiteSpace: 'nowrap' };
const column = (gap: number): CSSProperties => ({ display: 'flex', flexDirection: 'column', gap });

type Tone = 'default' | 'warning' | 'danger' | 'active';
const TONE_BORDER: Record<Tone, string> = {
  default: 'var(--border)',
  warning: 'var(--portal-warning)',
  danger: 'var(--danger)',
  active: 'var(--border-2)',
};

function Mono({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <p className="ds-mono" style={{ ...mono, ...style }}>
      {children}
    </p>
  );
}

type ButtonKind = 'primary' | 'outline' | 'ghost' | 'danger';
const BUTTON_KIND: Record<ButtonKind, CSSProperties> = {
  primary: { background: 'var(--accent)', color: 'var(--accent-fg)', border: '1px solid var(--accent)' },
  outline: { background: 'transparent', color: 'var(--fg)', border: '1px solid var(--border-2)' },
  ghost: { background: 'transparent', color: 'var(--muted)', border: '1px solid transparent' },
  danger: { background: 'transparent', color: 'var(--danger)', border: '1px solid var(--danger)' },
};

/** Atom/Button as the grilling chat uses it: primary, secondary, ghost and danger, full width on a phone. */
function Button({
  kind,
  testId,
  onClick,
  disabled = false,
  busy = false,
  full = false,
  children,
}: {
  kind: ButtonKind;
  testId?: string;
  onClick?: () => void;
  disabled?: boolean;
  busy?: boolean;
  full?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      onClick={onClick}
      style={{
        ...BUTTON_KIND[kind],
        boxSizing: 'border-box',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        flex: '0 0 auto',
        width: full ? '100%' : undefined,
        padding: '12px 16px',
        borderRadius: 9,
        fontFamily: 'inherit',
        fontSize: 14,
        lineHeight: 'normal',
        fontWeight: 500,
        whiteSpace: 'nowrap',
        cursor: disabled || busy ? 'default' : 'pointer',
        opacity: disabled && !busy ? 0.5 : 1,
      }}
    >
      {busy ? <ButtonSpinner /> : null}
      {children}
    </button>
  );
}

function Radio({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      style={{
        boxSizing: 'border-box',
        width: 16,
        height: 16,
        flex: '0 0 auto',
        borderRadius: 8,
        border: on ? '5px solid var(--accent)' : '1px solid var(--muted)',
        background: on ? 'var(--accent-fg)' : 'transparent',
      }}
    />
  );
}

function Check({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      style={{
        boxSizing: 'border-box',
        width: 16,
        height: 16,
        flex: '0 0 auto',
        borderRadius: 4,
        border: `1px solid ${on ? 'var(--accent)' : 'var(--muted)'}`,
        background: on ? 'var(--accent)' : 'transparent',
        color: 'var(--accent-fg)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {on ? <Icon name="Check" size="2xs" color="accent-fg" /> : null}
    </span>
  );
}

/** The thread scrolls inside the modal and jumps to the newest message when `scrollKey` changes. */
function Thread({ scrollKey, align = 'end', children }: { scrollKey: string; align?: 'start' | 'end'; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [scrollKey]);
  return (
    <div
      ref={ref}
      data-testid="grill-thread"
      role="log"
      aria-live="polite"
      style={{ flex: '1 1 auto', minHeight: 0, overflowX: 'hidden', overflowY: 'auto', paddingBottom: 16, display: 'flex', flexDirection: 'column' }}
    >
      <div style={{ ...column(14), marginTop: align === 'end' ? 'auto' : 0 }}>{children}</div>
    </div>
  );
}

/** Pinned under the thread. Buttons sit right on desktop and stack full width on a phone. */
function Footer({ phone, children, testId = 'grill-footer' }: { phone: boolean; children: ReactNode; testId?: string }) {
  return (
    <div
      data-testid={testId}
      style={{
        flex: '0 0 auto',
        borderTop: '1px solid var(--border)',
        paddingTop: 14,
        display: 'flex',
        flexDirection: phone ? 'column-reverse' : 'row',
        alignItems: phone ? 'stretch' : 'center',
        justifyContent: 'flex-end',
        gap: 8,
      }}
    >
      {children}
    </div>
  );
}

function Divider({ children }: { children: ReactNode }) {
  const line: CSSProperties = { flex: '1 0 0', minWidth: 1, height: 1, background: 'var(--border)' };
  return (
    <div data-testid="grill-divider" style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%' }}>
      <span style={line} />
      <Mono style={{ whiteSpace: 'nowrap' }}>{children}</Mono>
      <span style={line} />
    </div>
  );
}

/** A runner message: the avatar, RUNNER and the bubble, left-aligned. */
function RunnerMessage({
  tone = 'default',
  gap = 10,
  testId,
  question,
  onClick,
  children,
}: {
  tone?: Tone;
  gap?: number;
  testId?: string;
  question?: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <div data-testid="grill-message-runner" style={{ display: 'flex', alignItems: 'flex-start', gap: 10, width: '100%' }}>
      <span
        aria-hidden
        style={{
          boxSizing: 'border-box',
          width: 24,
          height: 24,
          flex: '0 0 auto',
          borderRadius: 12,
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name="Monitor" size="sm" color="muted" />
      </span>
      <div style={{ ...column(4), flex: '1 1 0', minWidth: 0, maxWidth: 480 }}>
        <Mono>{GRILL_RUNNER_LABEL}</Mono>
        <div
          data-testid={testId}
          data-question={question}
          data-tone={tone}
          onClick={onClick}
          style={{
            ...column(gap),
            boxSizing: 'border-box',
            width: '100%',
            background: 'var(--surface-2)',
            border: `1px solid ${TONE_BORDER[tone]}`,
            borderRadius: '4px 12px 12px 12px',
            padding: '12px 14px',
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

/** A staff answer: YOU and the accent bubble, right-aligned. */
function StaffMessage({
  phone,
  text,
  recommended,
  dim,
  status,
  onClick,
  label,
}: {
  phone: boolean;
  text: string;
  recommended: boolean;
  dim?: number;
  status?: ReactNode;
  onClick?: () => void;
  label?: string;
}) {
  const bubble: CSSProperties = {
    ...column(2),
    boxSizing: 'border-box',
    maxWidth: phone ? 260 : 400,
    background: 'var(--accent)',
    color: 'var(--accent-fg)',
    borderRadius: '12px 4px 12px 12px',
    padding: '10px 14px',
    opacity: dim,
    textAlign: 'left',
    border: 0,
    fontFamily: 'inherit',
  };
  const content = (
    <>
      <span style={{ fontSize: 14, lineHeight: '21px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</span>
      {recommended ? <span style={{ fontSize: 12, lineHeight: '18px', opacity: 0.65 }}>{GRILL_RECOMMENDED_NOTE}</span> : null}
    </>
  );
  return (
    <div data-testid="grill-message-staff" style={{ display: 'flex', justifyContent: 'flex-end', width: '100%' }}>
      <div style={{ ...column(4), alignItems: 'flex-end', minWidth: 0 }}>
        <Mono style={{ whiteSpace: 'nowrap' }}>{GRILL_STAFF_LABEL}</Mono>
        {onClick ? (
          <button type="button" aria-label={label} onClick={onClick} style={{ ...bubble, cursor: 'pointer' }}>
            {content}
          </button>
        ) : (
          <div style={bubble}>{content}</div>
        )}
        {status}
      </div>
    </div>
  );
}

function QuestionHead({ number, title }: { number: number; title: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <span
        className="ds-mono"
        style={{ border: '1px solid var(--border-2)', borderRadius: 4, padding: '2px 6px', fontSize: 11, lineHeight: 'normal', fontWeight: 500, letterSpacing: '0.44px', color: 'var(--muted)' }}
      >
        Q{number}
      </span>
      <p style={{ margin: 0, flex: '1 1 0', minWidth: 0, fontSize: 14, lineHeight: '21px', fontWeight: 600, color: 'var(--fg)', overflowWrap: 'anywhere' }}>{title}</p>
    </div>
  );
}

/** An answered round: each question, compact, and the answer under it. `status` sits under the last answer. */
function AnsweredRound({ round, number, phone, status }: { round: GrillRound; number: number; phone: boolean; status?: ReactNode }) {
  return (
    <>
      <Divider>{earlierRoundHeading(number, round.answers?.length ?? 0)}</Divider>
      {round.questions.map((question, index) => {
        const answer = round.answers?.find((a) => a.id === question.id);
        const last = index === round.questions.length - 1;
        return (
          <div key={question.id} style={{ display: 'contents' }}>
            <RunnerMessage testId="grill-earlier-question" question={question.id}>
              <QuestionHead number={index + 1} title={question.title} />
              <p style={muted14}>{question.question}</p>
            </RunnerMessage>
            {answer ? (
              <StaffMessage phone={phone} text={answer.answer} recommended={answer.acceptedRecommended} status={last ? status : undefined} />
            ) : null}
          </div>
        );
      })}
    </>
  );
}

function AnsweredRounds({ session, phone, lastStatus }: { session: GrillSessionData; phone: boolean; lastStatus?: ReactNode }) {
  const rounds = answeredRounds(session);
  return (
    <>
      {rounds.map((round, index) => (
        <AnsweredRound key={index} round={round} number={index + 1} phone={phone} status={index === rounds.length - 1 ? lastStatus : undefined} />
      ))}
    </>
  );
}

/** The saved summary: the head, the count line and each field. */
function SavedSummary({ session, scope }: { session: GrillSessionData; scope: GrillScope }) {
  return (
    <div data-testid="grill-saved" style={{ ...column(10), background: 'var(--bg)', borderRadius: 8, padding: 12 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <Mono style={{ flex: '1 1 0' }}>{GRILL_DONE_HEAD[scope]}</Mono>
        <p style={small}>{doneCountLine(session)}</p>
      </div>
      {summaryFields(session.summary).map((field, index) => (
        <div key={index} style={column(2)} data-testid="grill-saved-field">
          {field.label ? <Mono>{field.label}</Mono> : null}
          <p style={{ margin: 0, fontSize: 13, lineHeight: '20px', color: 'var(--fg)', overflowWrap: 'anywhere' }}>{field.body}</p>
        </div>
      ))}
    </div>
  );
}

/** A question in the read-only transcript: the question, its recommended answer, then the answer staff gave. */
function TranscriptRounds({ session, phone }: { session: GrillSessionData; phone: boolean }) {
  return (
    <>
      {transcriptRounds(session).map((round) => (
        <div key={round.number} style={{ display: 'contents' }}>
          <Divider>{earlierRoundHeading(round.number, round.answered)}</Divider>
          {round.questions.map(({ question, answer }, index) => (
            <div key={question.id} style={{ display: 'contents' }}>
              <RunnerMessage testId="grill-transcript-question" question={question.id}>
                <QuestionHead number={index + 1} title={question.title} />
                <p style={muted14}>{question.question}</p>
                <div style={{ ...column(4), background: 'var(--bg)', borderRadius: 8, padding: '10px 12px' }}>
                  <Mono>Recommended</Mono>
                  <p style={text14}>{question.recommended}</p>
                </div>
              </RunnerMessage>
              {answer ? <StaffMessage phone={phone} text={answer.answer} recommended={answer.acceptedRecommended} /> : null}
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

/** Pinned over the transcript: every session on the target, newest first, and which one shows. */
function TranscriptSessions({
  sessions,
  viewing,
  onOpen,
}: {
  sessions: GrillSessionData[];
  viewing: string;
  onOpen?: (sessionId: string) => void;
}) {
  return (
    <div
      data-testid="grill-transcript-sessions"
      style={{ ...column(10), flex: '0 0 auto', boxSizing: 'border-box', width: '100%', background: 'var(--bg)', borderRadius: 8, padding: 12, marginBottom: 14 }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <Mono style={{ flex: '1 1 0' }}>{GRILL_TRANSCRIPT_HEAD}</Mono>
        <p style={small}>{transcriptSessionsLine(sessions.length)}</p>
      </div>
      {sessions.map((session, index) => {
        const number = sessions.length - index;
        const current = session._id === viewing;
        return (
          <div key={session._id} data-testid="grill-transcript-session" data-viewing={current || undefined} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ ...column(2), flex: '1 1 0', minWidth: 0 }}>
              <Mono>{transcriptSessionLabel(number, current)}</Mono>
              <p style={{ margin: 0, fontSize: 13, lineHeight: '20px', color: 'var(--fg)', overflowWrap: 'anywhere' }}>{transcriptSessionLine(session)}</p>
            </div>
            {current || !onOpen ? null : (
              <Button kind="ghost" testId="grill-open-session" onClick={() => onOpen(session._id)}>
                {GRILL_OPEN_READ_ONLY}
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}

type Field = { label: string; value: string };

function Fields({ fields }: { fields: Field[] }) {
  return (
    <div style={column(10)}>
      {fields.map((field) => (
        <div key={field.label} style={column(2)} data-testid="grill-field">
          <Mono>{field.label}</Mono>
          <p style={{ margin: 0, fontSize: 13, lineHeight: '20px', color: 'var(--fg)', overflowWrap: 'anywhere' }}>{field.value}</p>
        </div>
      ))}
    </div>
  );
}

function TypingDots() {
  return (
    <span aria-hidden style={{ display: 'inline-flex', alignItems: 'center', gap: 4, width: 26, height: 6, flex: '0 0 auto' }}>
      {[0, 1, 2].map((dot) => (
        <span
          key={dot}
          className="animate-pulse"
          style={{ width: 6, height: 6, borderRadius: 3, background: 'var(--muted)', animationDelay: `${dot * 150}ms` }}
        />
      ))}
    </span>
  );
}

/** A runner status bubble: icon and title, the body, then fields. */
function StatusMessage({
  icon,
  title,
  body,
  tone = 'default',
  fields = [],
  children,
}: {
  icon: GrillStatusIcon | 'typing';
  title: string;
  body: ReactNode;
  tone?: Tone;
  fields?: Field[];
  children?: ReactNode;
}) {
  return (
    <RunnerMessage tone={tone} gap={12} testId="grill-status">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }} data-testid="grill-session-status">
        {icon === 'typing' ? <TypingDots /> : <Icon name={icon} size="md" color="muted" />}
        <p style={{ margin: 0, flex: '1 1 0', minWidth: 0, fontSize: 15, lineHeight: '23px', fontWeight: 600, color: 'var(--fg)' }}>{title}</p>
      </div>
      {body}
      {fields.length > 0 ? <Fields fields={fields} /> : null}
      {children}
    </RunnerMessage>
  );
}

function CancelConfirm({ busy, onKeep, onCancel }: { busy: boolean; onKeep: () => void; onCancel: () => void }) {
  return (
    <div data-testid="grill-cancel-confirm" style={{ flex: '0 0 auto', borderTop: '1px solid var(--border)', paddingTop: 14 }}>
      <div
        role="alertdialog"
        aria-label={GRILL_CANCEL_TITLE}
        style={{ ...column(6), background: 'var(--surface-2)', border: '1px solid var(--danger)', borderRadius: 10, padding: 14 }}
      >
        <p style={{ ...text14, fontWeight: 600 }}>{GRILL_CANCEL_TITLE}</p>
        <p style={muted14}>{GRILL_CANCEL_BODY}</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
          <Button kind="outline" testId="grill-keep-waiting" disabled={busy} onClick={onKeep}>
            {GRILL_KEEP_WAITING}
          </Button>
          <Button kind="danger" testId="grill-cancel-confirm-button" busy={busy} onClick={onCancel}>
            {GRILL_CANCEL}
          </Button>
        </div>
      </div>
    </div>
  );
}

function QuestionMessage({
  question,
  number,
  active,
  drafts,
  disabled,
  onPick,
  onSelect,
}: {
  question: GrillQuestion;
  number: number;
  active: boolean;
  drafts: DraftAnswers;
  disabled: boolean;
  onPick: (choice: string) => void;
  onSelect: () => void;
}) {
  const draft = draftFor(drafts, question.id);
  return (
    <RunnerMessage tone={active ? 'active' : 'default'} testId="grill-question" question={question.id} onClick={disabled ? undefined : onSelect}>
      <QuestionHead number={number} title={question.title} />
      <p style={text14}>{question.question}</p>
      {question.choices && question.choices.length > 0 ? (
        <div role="radiogroup" aria-label={question.title} style={column(8)}>
          {question.choices.map((choice) => {
            const on = draft.text === choice || (draft.accepted && question.recommended.startsWith(choice));
            return (
              <button
                key={choice}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={disabled}
                onClick={(event) => {
                  event.stopPropagation();
                  onPick(choice);
                }}
                style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'none', border: 0, padding: 0, cursor: disabled ? 'default' : 'pointer', color: 'var(--fg)', fontFamily: 'inherit', fontSize: 14, lineHeight: '21px', textAlign: 'left' }}
              >
                <Radio on={on} />
                <span>{choice}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      <div style={{ ...column(4), background: 'var(--bg)', borderRadius: 8, padding: '10px 12px' }}>
        <Mono>Recommended</Mono>
        <p style={text14}>{question.recommended}</p>
      </div>
      {active ? (
        <div data-testid="grill-current" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span aria-hidden style={{ width: 6, height: 6, borderRadius: 3, background: 'var(--fg)' }} />
          <p style={small}>{GRILL_ANSWER_BELOW}</p>
        </div>
      ) : null}
    </RunnerMessage>
  );
}

/**
 * The round staff answer now, in the thread, and the composer pinned under
 * it. The composer answers one question at a time: the active one, which
 * starts on the first unanswered question. Picking a choice or accepting the
 * recommendation moves on to the next unanswered one; Enter on an answered
 * question does too; Cmd/Ctrl+Enter sends. The drafts live here, so they
 * survive a send error and Retry resends them.
 */
function RoundForm({
  session,
  round,
  scope,
  phone,
  sending,
  sendError,
  busy,
  initialDrafts,
  onSend,
  onFinish,
}: {
  session: GrillSessionData;
  round: GrillRound;
  scope: GrillScope;
  phone: boolean;
  sending: boolean;
  sendError: boolean;
  busy: boolean;
  initialDrafts: DraftAnswers;
  onSend: (answers: ReturnType<typeof answersPayload>) => void;
  onFinish?: () => void;
}) {
  const [drafts, setDrafts] = useState<DraftAnswers>(initialDrafts);
  const [active, setActive] = useState<string | null>(() => firstUnanswered(round, initialDrafts));
  const box = useRef<HTMLTextAreaElement>(null);
  const number = session.rounds.length;
  const ready = canSend(round, drafts);
  const locked = sending || busy;
  const activeQuestion = round.questions.find((q) => q.id === active) ?? null;
  const draft = draftFor(drafts, active ?? '');

  // A new round: focus the answer box on its first unanswered question.
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
  }, []);

  const select = (id: string) => {
    setActive(id);
    box.current?.focus({ preventScroll: true });
  };
  const advance = (next: DraftAnswers, from: string) => {
    const following = nextUnanswered(round, next, from);
    if (following) setActive(following);
  };
  const send = () => {
    if (ready && !locked) onSend(answersPayload(round, drafts));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const action = composerKeyAction(
      { key: event.key, metaKey: event.metaKey, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing },
      { canSend: ready, answered: isAnswered(draft), hasNext: active != null && nextUnanswered(round, drafts, active) != null, sending: locked },
    );
    if (!action) return;
    event.preventDefault();
    if (action === 'send') send();
    else if (active) advance(drafts, active);
  };

  const finish =
    scope === 'milestone' && onFinish ? (
      <Button kind="outline" testId="grill-finish" full={phone} disabled={locked} onClick={onFinish}>
        {GRILL_DONE}
      </Button>
    ) : null;
  const sendButton = (
    <Button kind="primary" testId="grill-send" full={phone} busy={sending} disabled={!ready || busy} onClick={send}>
      {sending ? GRILL_SENDING : sendError ? GRILL_RETRY : GRILL_SEND}
    </Button>
  );
  const accept = activeQuestion ? (
    <button
      type="button"
      role="checkbox"
      aria-checked={draft.accepted}
      data-testid="grill-accept"
      disabled={locked}
      onClick={() => {
        const next = toggleAccept(drafts, activeQuestion.id);
        setDrafts(next);
        if (!draft.accepted) advance(next, activeQuestion.id);
      }}
      style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'none', border: 0, padding: 0, cursor: locked ? 'default' : 'pointer', color: 'var(--fg)', fontFamily: 'inherit', fontSize: 13, lineHeight: '20px', fontWeight: 500, whiteSpace: 'nowrap', opacity: sending ? 0.5 : 1 }}
    >
      <Check on={draft.accepted} />
      <span>{GRILL_ACCEPT}</span>
    </button>
  ) : null;

  return (
    <>
      <Thread scrollKey={`${session._id}-${number}`}>
        <AnsweredRounds session={session} phone={phone} />
        <Divider>
          <span data-testid="grill-round-heading">{roundHeading(number, round.questions.length)}</span>
        </Divider>
        {answeredRounds(session).length === 0 ? <p style={{ ...muted14, fontSize: 13, lineHeight: '20px' }}>{GRILL_ROUND_INTRO[scope]}</p> : null}
        {round.questions.map((question, index) => {
          const bubble = draftBubble(question, draftFor(drafts, question.id));
          const last = index === round.questions.length - 1 || round.questions.slice(index + 1).every((q) => !draftBubble(q, draftFor(drafts, q.id)));
          return (
            <div key={question.id} style={{ display: 'contents' }}>
              <QuestionMessage
                question={question}
                number={index + 1}
                active={!locked && !sendError && question.id === active}
                drafts={drafts}
                disabled={locked}
                onPick={(choice) => {
                  const next = pickChoice(drafts, question.id, choice);
                  setDrafts(next);
                  setActive(question.id);
                  advance(next, question.id);
                }}
                onSelect={() => select(question.id)}
              />
              {bubble ? (
                <StaffMessage
                  phone={phone}
                  text={bubble.text}
                  recommended={bubble.recommended}
                  dim={sending ? 0.8 : sendError ? 0.6 : undefined}
                  label={`Edit your answer to Q${index + 1}`}
                  onClick={locked ? undefined : () => select(question.id)}
                  status={
                    last && sending ? (
                      <p data-testid="grill-sending" style={small}>
                        {GRILL_SENDING_STATUS}
                      </p>
                    ) : last && sendError ? (
                      <span data-testid="grill-not-sent" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <Icon name="Warning2" size="xs" color="danger" />
                        <span style={{ ...small, color: 'var(--danger)' }}>{GRILL_NOT_SENT}</span>
                      </span>
                    ) : undefined
                  }
                />
              ) : null}
            </div>
          );
        })}
      </Thread>
      <div data-testid="grill-composer" style={{ ...column(10), flex: '0 0 auto', borderTop: '1px solid var(--border)', paddingTop: 14 }}>
        {sendError ? (
          <div
            role="alert"
            data-testid="grill-send-error"
            style={{ display: 'flex', alignItems: 'flex-start', gap: 8, background: 'var(--bg)', border: '1px solid var(--danger)', borderRadius: 8, padding: '10px 12px' }}
          >
            <Icon name="Warning2" size="md" color="danger" />
            <p style={{ margin: 0, flex: '1 1 0', minWidth: 0, fontSize: 13, lineHeight: '20px', color: 'var(--fg)' }}>{GRILL_SEND_ERROR}</p>
          </div>
        ) : null}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Mono style={{ flex: '1 1 0', minWidth: 0 }}>
            <label htmlFor="grill-answer-box" data-testid="grill-composer-heading">
              {composerHeading(round, active)}
            </label>
          </Mono>
          <p data-testid="grill-answered" style={small}>
            {answeredLine(round, drafts)}
          </p>
        </div>
        <textarea
          ref={box}
          id="grill-answer-box"
          data-testid="grill-answer"
          value={draft.text}
          disabled={locked || !activeQuestion}
          maxLength={2048}
          aria-keyshortcuts="Meta+Enter Control+Enter"
          placeholder={draft.accepted ? GRILL_ACCEPTED_PLACEHOLDER : GRILL_ANSWER_PLACEHOLDER}
          onChange={(event) => active && setDrafts(typeAnswer(drafts, active, event.target.value))}
          onKeyDown={onKeyDown}
          style={{
            boxSizing: 'border-box',
            width: '100%',
            height: phone ? 72 : 64,
            resize: 'none',
            background: 'var(--bg)',
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: '10px 12px',
            color: 'var(--fg)',
            fontFamily: 'inherit',
            fontSize: 14,
            lineHeight: '21px',
            opacity: sending ? 0.5 : 1,
          }}
        />
        {phone ? (
          <>
            {accept}
            <div style={column(8)}>
              {sendButton}
              {finish}
            </div>
          </>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {accept}
            <span style={{ flex: '1 0 0' }} />
            {finish}
            {sendButton}
          </div>
        )}
      </div>
    </>
  );
}

function Skeleton({ width, height, radius = 6 }: { width: number | string; height: number; radius?: number }) {
  return <span aria-hidden className="animate-pulse" style={{ display: 'block', width, maxWidth: '100%', height, borderRadius: radius, background: 'var(--surface-2)', flex: '0 0 auto' }} />;
}

/**
 * The modal's body for one session: a chat thread that scrolls, and the
 * composer or footer pinned under it. No Convex hooks, so the markup tests
 * and fixture previews render it directly. `session` undefined is loading.
 */
export function GrillSessionView({
  session,
  scope,
  targetName,
  now,
  phone = false,
  busy = false,
  sending = false,
  sendError = false,
  noRepo = false,
  error = null,
  initialDrafts = {},
  initialConfirmCancel = false,
  readOnly = false,
  sessions,
  onClose,
  onSend,
  onRetry,
  onCancel,
  onFinish,
  onFinishGrilling,
  onNextRound,
  onOpenSession,
  onOpenProjectDetails,
}: {
  session: GrillSessionData | null | undefined;
  scope: GrillScope;
  targetName: string;
  now: number;
  phone?: boolean;
  busy?: boolean;
  /** Send answers is in flight. */
  sending?: boolean;
  /** The last send failed; the drafts are still in the composer. */
  sendError?: boolean;
  /** Starting was refused: the project has no runner repository. */
  noRepo?: boolean;
  error?: string | null;
  initialDrafts?: DraftAnswers;
  initialConfirmCancel?: boolean;
  /** The read-only transcript: every round, then the summary, and only Close. */
  readOnly?: boolean;
  /** Read only: every session on the target, newest first, listed over the transcript. */
  sessions?: GrillSessionData[];
  onClose: () => void;
  onSend: (answers: ReturnType<typeof answersPayload>) => void;
  /** Failed, stalled or no session: start grilling again. */
  onRetry: () => void;
  /** Queued or thinking: cancel the open session. */
  onCancel?: () => void;
  /** Milestone only: Done grilling, plan now. */
  onFinish?: () => void;
  /** Answered: Finish grilling, so the runner writes the closing summary. */
  onFinishGrilling?: () => void;
  /** Answered, under 12 rounds: Next round. */
  onNextRound?: () => void;
  /** Read only: show another session. */
  onOpenSession?: (sessionId: string) => void;
  onOpenProjectDetails?: () => void;
}) {
  const [confirmCancel, setConfirmCancel] = useState(initialConfirmCancel);
  const state: GrillViewState = noRepo && !session ? 'none' : grillViewState(session);
  const shownState = readOnly && session ? 'transcript' : state;
  const targetLabel = scope === 'milestone' ? 'MILESTONE' : 'PROJECT';
  // The cancel confirm belongs to one waiting state; a new state closes it.
  const confirmedIn = useRef(state);
  useEffect(() => {
    if (confirmedIn.current !== state) setConfirmCancel(false);
    confirmedIn.current = state;
  }, [state]);
  // Keep the round form mounted while a send is in flight, so its drafts are there if the send fails.
  const formKey = useRef<string | null>(null);
  if (session && (!sending || formKey.current === null)) formKey.current = `${session._id}-${session.rounds.length}`;

  const close = (kind: ButtonKind = 'outline') => (
    <Button kind={kind} testId="grill-close" full={phone} onClick={onClose}>
      {GRILL_CLOSE}
    </Button>
  );
  const finish =
    scope === 'milestone' && onFinish ? (
      <Button kind="outline" testId="grill-finish" full={phone} disabled={busy} onClick={onFinish}>
        {GRILL_DONE}
      </Button>
    ) : null;
  const waitingFooter = (retry: boolean) =>
    confirmCancel && onCancel ? (
      <CancelConfirm busy={busy} onKeep={() => setConfirmCancel(false)} onCancel={onCancel} />
    ) : (
      <Footer phone={phone}>
        {phone ? null : <span style={{ flex: '1 0 0' }} />}
        {onCancel ? (
          <Button kind="ghost" testId="grill-cancel" full={phone} disabled={busy} onClick={() => setConfirmCancel(true)}>
            {GRILL_CANCEL}
          </Button>
        ) : null}
        {finish}
        {retry ? (
          <Button kind="primary" testId="grill-retry" full={phone} busy={busy} onClick={onRetry}>
            {GRILL_TRY_AGAIN}
          </Button>
        ) : null}
      </Footer>
    );

  let content: ReactNode;
  if (readOnly && session) {
    content = (
      <>
        {sessions && sessions.length > 0 ? <TranscriptSessions sessions={sessions} viewing={session._id} onOpen={onOpenSession} /> : null}
        <Thread scrollKey={`transcript-${session._id}`} align="start">
          <TranscriptRounds session={session} phone={phone} />
          {session.summary?.trim() ? (
            <>
              <Divider>{GRILL_SUMMARY_DIVIDER}</Divider>
              <StatusMessage icon="TickCircle" title={GRILL_SUMMARY_TITLE} body={<p style={muted14}>{transcriptSavedLine(scope, session)}</p>}>
                <SavedSummary session={session} scope={scope} />
              </StatusMessage>
            </>
          ) : null}
        </Thread>
        <Footer phone={phone}>
          {phone ? null : <span style={{ flex: '1 0 0' }} />}
          {close()}
        </Footer>
      </>
    );
  } else if (state === 'loading') {
    content = (
      <>
        <Thread scrollKey="loading" align="start">
          <div data-testid="grill-loading" style={column(14)}>
            <div style={{ display: 'flex', gap: 10 }}>
              <Skeleton width={24} height={24} radius={12} />
              <Skeleton width={480} height={92} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Skeleton width={240} height={40} />
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <Skeleton width={24} height={24} radius={12} />
              <Skeleton width={480} height={120} />
            </div>
          </div>
        </Thread>
        <div style={{ flex: '0 0 auto', borderTop: '1px solid var(--border)', paddingTop: 14, display: 'flex', justifyContent: 'center' }}>
          <p role="status" style={small}>
            {GRILL_LOADING}
          </p>
        </div>
      </>
    );
  } else if (!session) {
    content = noRepo ? (
      <>
        <Thread scrollKey="no-repo" align="start">
          <StatusMessage
            icon="Code"
            tone="warning"
            title={GRILL_NO_REPO_TITLE}
            body={<p style={muted14}>{GRILL_NO_REPO_BODY}</p>}
            fields={[
              { label: targetLabel, value: targetName },
              { label: 'REPOSITORY', value: 'None' },
            ]}
          />
        </Thread>
        <Footer phone={phone}>
          {phone ? null : <span style={{ flex: '1 0 0' }} />}
          {close()}
          {onOpenProjectDetails ? (
            <Button kind="primary" testId="grill-open-project" full={phone} onClick={onOpenProjectDetails}>
              {GRILL_OPEN_PROJECT_DETAILS}
            </Button>
          ) : null}
        </Footer>
      </>
    ) : (
      <>
        <Thread scrollKey="none" align="start">
          <StatusMessage icon="Clock" title={GRILL_NONE_TITLE} body={<p style={muted14}>{GRILL_NONE_BODY}</p>} fields={[{ label: targetLabel, value: targetName }]} />
        </Thread>
        <Footer phone={phone}>
          {phone ? null : <span style={{ flex: '1 0 0' }} />}
          {close()}
          <Button kind="primary" testId="grill-start" full={phone} busy={busy} onClick={onRetry}>
            {GRILL_MODAL_TITLE.project}
          </Button>
        </Footer>
      </>
    );
  } else if (state === 'queued') {
    const copy = grillWaitCopy(session.wait?.reason ?? 'picking_up', scope) ?? { title: GRILL_QUEUED_TITLE, body: GRILL_QUEUED_HELPER, icon: 'Clock' as const, tone: 'default' as const };
    const carried = answeredRounds(session).length > 0;
    content = (
      <>
        <Thread scrollKey={`queued-${session.rounds.length}`} align={carried ? 'end' : 'start'}>
          <AnsweredRounds session={session} phone={phone} />
          {carried ? <Divider>{nextRoundHeading(session)}</Divider> : null}
          <StatusMessage
            icon={copy.icon}
            tone={copy.tone}
            title={copy.title}
            body={
              <p style={muted14} data-testid="grill-wait" data-wait={session.wait?.reason ?? 'picking_up'}>
                {copy.body}
              </p>
            }
            fields={[
              { label: grillRunnersLabel(session.wait), value: grillRunnersLine(session.wait) },
              { label: 'QUEUED', value: grillAgo(session.updatedAt, now) },
              { label: targetLabel, value: targetName },
            ]}
          />
        </Thread>
        {waitingFooter(false)}
      </>
    );
  } else if (state === 'thinking') {
    const stalled = isStalled(session);
    const copy = stalled
      ? grillWaitCopy('stalled', scope, { round: answeredRounds(session).length + 1, quietFor: grillDuration(now - session.updatedAt) })
      : null;
    content = (
      <>
        <Thread scrollKey={`thinking-${session.rounds.length}-${stalled}`}>
          <AnsweredRounds session={session} phone={phone} />
          <Divider>{nextRoundHeading(session)}</Divider>
          {copy ? (
            <StatusMessage
              icon={copy.icon}
              tone={copy.tone}
              title={copy.title}
              body={
                <p style={muted14} data-testid="grill-wait" data-wait="stalled">
                  {copy.body}
                </p>
              }
              fields={[
                { label: 'RUNNER', value: session.runnerId ?? 'Runner' },
                { label: 'LAST SIGN OF LIFE', value: grillAgo(session.updatedAt, now) },
              ]}
            />
          ) : (
            <StatusMessage
              icon="typing"
              title={thinkingTitle(session)}
              body={<p style={muted14}>{GRILL_THINKING_HELPER[scope]}</p>}
              fields={[
                { label: 'RUNNER', value: session.runnerId ?? 'Runner' },
                { label: 'STARTED', value: grillAgo(session.updatedAt, now) },
              ]}
            />
          )}
        </Thread>
        {waitingFooter(stalled)}
      </>
    );
  } else if (state === 'questions' || state === 'history') {
    const round = currentRound(session);
    content = round ? (
      <RoundForm
        key={formKey.current ?? session._id}
        session={session}
        round={round}
        scope={scope}
        phone={phone}
        sending={sending}
        sendError={sendError}
        busy={busy}
        initialDrafts={initialDrafts}
        onSend={onSend}
        onFinish={onFinish}
      />
    ) : null;
  } else if (state === 'answered') {
    const next = canNextRound(session);
    const half: CSSProperties | undefined = phone ? { flex: '1 1 0', display: 'flex' } : undefined;
    content = (
      <>
        <Thread scrollKey={`answered-${session.rounds.length}`}>
          <AnsweredRounds
            session={session}
            phone={phone}
            lastStatus={
              <Mono style={{ whiteSpace: 'nowrap' }}>
                <span data-testid="grill-sent">{sentLine(session)}</span>
              </Mono>
            }
          />
        </Thread>
        <div
          data-testid="grill-footer"
          style={{ flex: '0 0 auto', borderTop: '1px solid var(--border)', paddingTop: 14, display: 'flex', alignItems: 'center', gap: 8 }}
        >
          {phone ? null : (
            <p data-testid="grill-answered-helper" style={{ ...muted14, flex: '1 1 0', minWidth: 0 }}>
              {answeredHelper(session)}
            </p>
          )}
          <span style={half ?? { display: 'contents' }}>
            <Button kind={next ? 'outline' : 'primary'} testId="grill-finish-grilling" full={phone} busy={busy} onClick={onFinishGrilling}>
              {GRILL_FINISH}
            </Button>
          </span>
          {next ? (
            <span style={half ?? { display: 'contents' }}>
              <Button kind="primary" testId="grill-next-round" full={phone} disabled={busy} onClick={onNextRound}>
                {GRILL_NEXT_ROUND}
              </Button>
            </span>
          ) : null}
        </div>
      </>
    );
  } else if (state === 'finishing') {
    content = (
      <>
        <Thread scrollKey={`finishing-${session.rounds.length}`}>
          <AnsweredRounds session={session} phone={phone} />
          <Divider>{GRILL_FINISHING_DIVIDER}</Divider>
          <StatusMessage
            icon="typing"
            title={GRILL_FINISHING_TITLE}
            body={<p style={muted14}>{GRILL_FINISHING_HELPER[scope]}</p>}
            fields={[
              { label: 'RUNNER', value: session.runnerId ?? GRILL_RUNNER_NONE },
              { label: session.status === 'running' ? 'STARTED' : 'QUEUED', value: grillAgo(session.updatedAt, now) },
            ]}
          />
        </Thread>
        <Footer phone={phone}>
          {phone ? null : <span style={{ flex: '1 0 0' }} />}
          {close()}
        </Footer>
      </>
    );
  } else if (state === 'done') {
    const ended = endedByClaude(session);
    content = (
      <>
        <Thread scrollKey={`done-${session.rounds.length}`}>
          <AnsweredRounds session={session} phone={phone} />
          <Divider>{GRILL_DONE_DIVIDER}</Divider>
          <StatusMessage
            icon="TickCircle"
            title={ended ? GRILL_ENDED_TITLE : GRILL_DONE_TITLE}
            body={<p style={muted14}>{ended ? endedHelper(scope, session) : GRILL_DONE_HELPER[scope]}</p>}
          >
            <SavedSummary session={session} scope={scope} />
          </StatusMessage>
        </Thread>
        <Footer phone={phone}>
          {phone ? null : <span style={{ flex: '1 0 0' }} />}
          {close()}
        </Footer>
      </>
    );
  } else {
    content = (
      <>
        <Thread scrollKey={`failed-${session.rounds.length}`}>
          <AnsweredRounds session={session} phone={phone} />
          <Divider>{nextRoundHeading(session)}</Divider>
          <StatusMessage
            icon="CloseCircle"
            tone="danger"
            title={GRILL_FAILED_TITLE}
            body={
              <>
                <p style={text14} data-testid="grill-reason">
                  {failedReason(session)}
                </p>
                <p style={muted14}>{failedHelper(scope, session)}</p>
              </>
            }
          />
        </Thread>
        <Footer phone={phone}>
          {phone ? null : <span style={{ flex: '1 0 0' }} />}
          {close()}
          <Button kind="primary" testId="grill-retry" full={phone} busy={busy} onClick={onRetry}>
            {GRILL_TRY_AGAIN}
          </Button>
        </Footer>
      </>
    );
  }
  return (
    <div
      data-testid="grill-session"
      data-grill-state={shownState}
      data-grill-read-only={readOnly || undefined}
      data-grill-scope={scope}
      data-grill-sending={sending || undefined}
      style={{ ...column(0), boxSizing: 'border-box', flex: '1 1 auto', minHeight: 0, height: '100%', padding: '8px 24px 24px' }}
    >
      {content}
      {error ? (
        <p role="alert" data-testid="grill-error" style={{ margin: '10px 0 0', fontSize: 12, lineHeight: '18px', color: 'var(--danger-text)' }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The in-app grilling modal on a milestone (Grill first) or a project (Start
 * grilling). It reads `api.grillSessions.forTarget`; Send answers calls
 * `answer`, Finish grilling calls `finish`, Next round calls `nextRound`,
 * Cancel grilling calls `cancel`, and Try again calls `start`
 * (after `cancel` when a stalled session is still open). Done grilling, plan
 * now calls `onFinish`, where the page cancels the open session and calls
 * milestones.finishGrilling. Close only closes: the copy promises staff can
 * come back, so the session keeps going.
 *
 * `readOnly` opens the transcript instead: it reads
 * `api.grillSessions.transcriptForTarget` (every session, newest first, at
 * most 10), shows `sessionId` or the latest, and offers only Close.
 */
export function GrillSessionModal({
  target,
  fixtures,
  fixtureState,
  hostSlug,
  onClose,
  onFinish,
  onOpenProjectDetails,
  readOnly: readOnlyProp = false,
  sessionId: chosenSessionId,
}: {
  target: GrillTargetRef;
  fixtures: boolean;
  /** Fixture previews only: the Figma state to show. */
  fixtureState?: GrillPreviewState | null;
  hostSlug?: string;
  onClose: () => void;
  /** Milestone only: cancels the open session, then calls milestones.finishGrilling. */
  onFinish?: () => Promise<unknown>;
  /** No runner repository: where staff add one. */
  onOpenProjectDetails?: () => void;
  /** The read-only transcript: every round, then the summary, and only Close. */
  readOnly?: boolean;
  /** Read only: the session to show first. The latest when absent. */
  sessionId?: string;
}) {
  const scope: GrillScope = target.kind;
  const phone = useMaxWidth(767);
  const ids = target.kind === 'milestone'
    ? { milestoneId: target.milestoneId as Id<'milestones'> }
    : { projectId: target.projectId as Id<'projects'> };
  const preview = fixtures ? fixturePreview(fixtureState ?? 'questions', scope, Date.now()) : null;
  const readOnly = preview ? preview.readOnly : readOnlyProp;
  const query = useSafeQuery<GrillSessionData | null>(api.grillSessions.forTarget, fixtures || readOnly ? 'skip' : { ...ids, hostSlug });
  const transcript = useSafeQuery<GrillSessionData[]>(api.grillSessions.transcriptForTarget, fixtures || !readOnly ? 'skip' : { ...ids, hostSlug });
  const [viewing, setViewing] = useState<string | undefined>(chosenSessionId);
  const answer = useMutation(api.grillSessions.answer);
  const nextRound = useMutation(api.grillSessions.nextRound);
  const finishGrilling = useMutation(api.grillSessions.finish);
  const start = useMutation(api.grillSessions.start);
  const cancel = useMutation(api.grillSessions.cancel);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(false);
  const [noRepo, setNoRepo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, []);

  const sessions: GrillSessionData[] | undefined = preview ? preview.sessions : transcript.data ?? undefined;
  const session: GrillSessionData | null | undefined = preview
    ? (sessions?.find((s) => s._id === viewing) ?? preview.session)
    : readOnly
      ? transcript.loading
        ? undefined
        : (sessions?.find((s) => s._id === viewing) ?? sessions?.[0] ?? null)
      : query.loading
        ? undefined
        : (query.data ?? null);
  const sessionId = session?._id as Id<'grillSessions'> | undefined;

  const run = async (action: () => Promise<unknown>, fallback: string) => {
    if (fixtures) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      const message = userFacingErrorMessage(err, fallback);
      if (message === GRILL_NO_REPOSITORY) setNoRepo(true);
      else setError(message);
    } finally {
      setBusy(false);
    }
  };
  const sendAnswers = async (answers: ReturnType<typeof answersPayload>) => {
    if (fixtures || !sessionId) return;
    setSending(true);
    setSendError(false);
    setError(null);
    try {
      await answer({ hostSlug, sessionId, answers });
    } catch {
      setSendError(true);
    } finally {
      setSending(false);
    }
  };
  const restart = () =>
    run(async () => {
      if (
        session &&
        sessionId &&
        (session.status === 'queued' || session.status === 'running' || session.status === 'awaiting_answers' || session.status === 'answered')
      ) {
        await cancel({ hostSlug, sessionId, reason: 'Restarted after the runner went quiet.' });
      }
      await start({ hostSlug, ...ids });
    }, 'Could not start grilling again.');

  return (
    <PortalModal
      testId="grill-session-dialog"
      label={GRILL_MODAL_TITLE[scope]}
      header="default"
      width={640}
      narrow={phone}
      sheet={phone ? 'bottom' : 'center'}
      maxHeight={phone ? 'calc(100dvh - 12px)' : 'calc(100dvh - 48px)'}
      scroll={false}
      focusPanel
      showFooter={false}
      onClose={onClose}
    >
      <GrillSessionView
        session={session}
        scope={scope}
        targetName={target.name}
        now={now}
        phone={phone}
        busy={busy}
        sending={preview ? preview.sending : sending}
        sendError={preview ? preview.sendError : sendError}
        noRepo={preview ? preview.noRepo : noRepo}
        error={error ?? (readOnly ? transcript.error : query.error)}
        readOnly={readOnly}
        sessions={sessions}
        onOpenSession={setViewing}
        onFinishGrilling={
          sessionId || fixtures
            ? () => void run(() => finishGrilling({ hostSlug, sessionId: sessionId as Id<'grillSessions'> }), 'Could not finish grilling.')
            : undefined
        }
        onNextRound={
          sessionId || fixtures
            ? () => void run(() => nextRound({ hostSlug, sessionId: sessionId as Id<'grillSessions'> }), 'Could not start the next round.')
            : undefined
        }
        initialDrafts={preview ? preview.drafts : {}}
        initialConfirmCancel={preview ? preview.confirmCancel : false}
        onClose={onClose}
        onSend={(answers) => void sendAnswers(answers)}
        onRetry={() => void restart()}
        onCancel={
          sessionId || fixtures
            ? () => void run(() => cancel({ hostSlug, sessionId: sessionId as Id<'grillSessions'> }), 'Could not cancel grilling.')
            : undefined
        }
        onFinish={
          scope === 'milestone' && onFinish
            ? () =>
                void run(async () => {
                  await onFinish();
                  onClose();
                }, 'Could not finish grilling.')
            : undefined
        }
        onOpenProjectDetails={onOpenProjectDetails}
      />
    </PortalModal>
  );
}
