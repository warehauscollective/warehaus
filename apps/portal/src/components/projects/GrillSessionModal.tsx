'use client';

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useMutation } from 'convex/react';
import { api } from '@convex/_generated/api';
import type { Id } from '@convex/_generated/dataModel';
import type { GrillQuestion, GrillRound } from '@convex/_lib/grillSession';
import { userFacingErrorMessage } from '@convex/_lib/userFacingError';
import { Icon } from '@/components/ui/Icon';
import { PortalModal } from '@/components/ui/PortalModal';
import { ButtonSpinner, OutlineButton, PrimaryButton } from '@/components/ui/primitives';
import { useSafeQuery } from '@/hooks/useSafeQuery';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import { GRILL_DONE } from './milestoneGrillView';
import {
  GRILL_ACCEPT,
  GRILL_ACCEPTED_PLACEHOLDER,
  GRILL_ANSWER_PLACEHOLDER,
  GRILL_CLOSE,
  GRILL_DONE_HEAD,
  GRILL_DONE_HELPER,
  GRILL_DONE_TITLE,
  GRILL_FAILED_TITLE,
  GRILL_MODAL_TITLE,
  GRILL_QUEUED_HELPER,
  GRILL_QUEUED_TITLE,
  GRILL_ROUND_INTRO,
  GRILL_SEND,
  GRILL_THINKING_HELPER,
  GRILL_TRY_AGAIN,
  answeredLine,
  answeredRounds,
  answersPayload,
  canSend,
  currentRound,
  doneCountLine,
  draftFor,
  earlierAnswer,
  earlierRoundHeading,
  failedHelper,
  failedReason,
  fixtureDrafts,
  fixtureGrillSession,
  grillAgo,
  grillViewState,
  pickChoice,
  roundHeading,
  summaryFields,
  thinkingTitle,
  toggleAccept,
  typeAnswer,
  type DraftAnswers,
  type GrillScope,
  type GrillSessionData,
  type GrillViewState,
} from './grillSessionView';

export type GrillTargetRef =
  | { kind: 'milestone'; milestoneId: string; name: string }
  | { kind: 'project'; projectId: string; name: string };

const key: CSSProperties = { margin: 0, fontSize: 10, lineHeight: '13px', letterSpacing: '0.4px', color: 'var(--muted)', textTransform: 'uppercase' };
const body: CSSProperties = { margin: 0, fontSize: 14, lineHeight: '21px', color: 'var(--fg)', overflowWrap: 'anywhere' };
const muted: CSSProperties = { ...body, color: 'var(--muted)' };
const statusLabel: CSSProperties = { margin: 0, fontSize: 16, lineHeight: '21px', fontWeight: 600, color: 'var(--fg)' };
const card: CSSProperties = {
  background: 'var(--surface-2)',
  border: '1px solid var(--border)',
  borderRadius: 10,
  padding: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
};
const inset: CSSProperties = { background: 'var(--bg)', borderRadius: 8, padding: 12, display: 'flex', flexDirection: 'column', gap: 6 };
const column = (gap: number): CSSProperties => ({ display: 'flex', flexDirection: 'column', gap });

function Key({ children }: { children: ReactNode }) {
  return (
    <p className="ds-mono" style={key}>
      {children}
    </p>
  );
}

function Field({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div style={column(4)} data-testid={testId}>
      <Key>{label}</Key>
      <p style={body}>{value}</p>
    </div>
  );
}

function Status({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }} data-testid="grill-session-status">
      {icon}
      <p style={statusLabel}>{children}</p>
    </div>
  );
}

function Actions({ phone, meta, children }: { phone: boolean; meta?: ReactNode; children: ReactNode }) {
  if (phone) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 12 }}>
        {children}
        {meta}
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <div style={{ flex: '1 1 0', minWidth: 0 }}>{meta}</div>
      {children}
    </div>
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

function QuestionCard({
  question,
  number,
  drafts,
  disabled,
  onDrafts,
}: {
  question: GrillQuestion;
  number: number;
  drafts: DraftAnswers;
  disabled: boolean;
  onDrafts: (next: DraftAnswers) => void;
}) {
  const draft = draftFor(drafts, question.id);
  const inputId = `grill-answer-${question.id}`;
  return (
    <div style={card} data-testid="grill-question" data-question={question.id}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span
          className="ds-mono"
          style={{ border: '1px solid var(--border-2)', borderRadius: 4, padding: '2px 6px', fontSize: 11, lineHeight: '16px', fontWeight: 500, letterSpacing: '0.44px', color: 'var(--muted)' }}
        >
          Q{number}
        </span>
        <p style={{ margin: 0, flex: '1 1 0', minWidth: 0, fontSize: 14, lineHeight: '20px', fontWeight: 600, color: 'var(--fg)' }}>{question.title}</p>
      </div>
      <p style={body}>{question.question}</p>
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
                onClick={() => onDrafts(pickChoice(drafts, question.id, choice))}
                style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'none', border: 0, padding: 0, cursor: disabled ? 'default' : 'pointer', color: 'var(--fg)', fontSize: 14, lineHeight: '20px', textAlign: 'left' }}
              >
                <Radio on={on} />
                <span>{choice}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      <div style={inset}>
        <Key>Recommended</Key>
        <p style={body}>{question.recommended}</p>
        <button
          type="button"
          role="checkbox"
          aria-checked={draft.accepted}
          data-testid="grill-accept"
          disabled={disabled}
          onClick={() => onDrafts(toggleAccept(drafts, question.id))}
          style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'none', border: 0, padding: 0, cursor: disabled ? 'default' : 'pointer', color: 'var(--fg)', fontSize: 13, lineHeight: '18px', fontWeight: 500 }}
        >
          <Check on={draft.accepted} />
          <span>{GRILL_ACCEPT}</span>
        </button>
      </div>
      <div style={column(6)}>
        <label className="ds-mono" htmlFor={inputId} style={key}>
          Your answer
        </label>
        <textarea
          id={inputId}
          data-testid="grill-answer"
          value={draft.text}
          disabled={disabled}
          maxLength={2048}
          rows={2}
          placeholder={draft.accepted ? GRILL_ACCEPTED_PLACEHOLDER : GRILL_ANSWER_PLACEHOLDER}
          onChange={(event) => onDrafts(typeAnswer(drafts, question.id, event.target.value))}
          style={{
            boxSizing: 'border-box',
            width: '100%',
            minHeight: 64,
            resize: 'vertical',
            background: 'var(--bg)',
            border: `1px solid ${draft.text.trim() !== '' ? 'var(--border-2)' : 'var(--border)'}`,
            borderRadius: 8,
            padding: '10px 12px',
            color: 'var(--fg)',
            fontFamily: 'inherit',
            fontSize: 14,
            lineHeight: '21px',
          }}
        />
      </div>
    </div>
  );
}

function EarlierRound({ round, number, open: initiallyOpen }: { round: GrillRound; number: number; open: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <div
      data-testid="grill-earlier-round"
      style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'none', border: 0, padding: 0, cursor: 'pointer', color: 'var(--muted)', width: '100%' }}
      >
        <span className="ds-mono" style={{ ...key, flex: '1 1 0', textAlign: 'left' }}>
          {earlierRoundHeading(number, round.answers?.length ?? 0)}
        </span>
        <Icon name={open ? 'ArrowDown2' : 'ArrowRight2'} size="sm" color="muted" />
      </button>
      {open
        ? round.questions.map((question, index) => (
            <div key={question.id} style={{ ...column(4), fontSize: 13 }}>
              <p style={{ margin: 0, lineHeight: '18px', fontWeight: 600, color: 'var(--fg)' }}>
                Q{index + 1} · {question.title}
              </p>
              <p style={{ margin: 0, lineHeight: '19px', color: 'var(--muted)' }}>{question.question}</p>
              <p style={{ margin: 0, lineHeight: '19px', color: 'var(--fg)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {earlierAnswer(question, round.answers?.find((answer) => answer.id === question.id))}
              </p>
            </div>
          ))
        : null}
    </div>
  );
}

function RoundForm({
  session,
  round,
  scope,
  phone,
  busy,
  initialDrafts,
  onSend,
  onFinish,
}: {
  session: GrillSessionData;
  round: GrillRound;
  scope: GrillScope;
  phone: boolean;
  busy: boolean;
  initialDrafts: DraftAnswers;
  onSend: (answers: ReturnType<typeof answersPayload>) => void;
  onFinish?: () => void;
}) {
  const [drafts, setDrafts] = useState<DraftAnswers>(initialDrafts);
  // Which control started the pending action, so only that one shows the spinner.
  const [pressed, setPressed] = useState<'send' | 'finish' | null>(null);
  const send = () => {
    setPressed('send');
    onSend(answersPayload(round, drafts));
  };
  const finish = () => {
    setPressed('finish');
    onFinish?.();
  };
  const earlier = answeredRounds(session);
  const number = session.rounds.length;
  const ready = canSend(round, drafts);
  return (
    <>
      {earlier.map((done, index) => (
        <EarlierRound key={index} round={done} number={index + 1} open={index === earlier.length - 1} />
      ))}
      <div style={column(6)}>
        <p className="ds-mono" style={key} data-testid="grill-round-heading">
          {roundHeading(number, round.questions.length)}
        </p>
        <p style={muted}>{GRILL_ROUND_INTRO[scope]}</p>
      </div>
      <div style={column(12)}>
        {round.questions.map((question, index) => (
          <QuestionCard key={question.id} question={question} number={index + 1} drafts={drafts} disabled={busy} onDrafts={setDrafts} />
        ))}
      </div>
      <Actions
        phone={phone}
        meta={
          <p data-testid="grill-answered" style={{ margin: 0, fontSize: 12, lineHeight: '18px', color: 'var(--muted)' }}>
            {answeredLine(round, drafts)}
          </p>
        }
      >
        {phone ? (
          <>
            <PrimaryButton testId="grill-send" height={42} paddingInline={16} disabled={!ready || busy} loading={busy && pressed === 'send'} onClick={send}>
              {GRILL_SEND}
            </PrimaryButton>
            {scope === 'milestone' && onFinish ? (
              <OutlineButton testId="grill-finish" height={42} paddingInline={16} disabled={busy} loading={busy && pressed === 'finish'} onClick={finish}>
                {GRILL_DONE}
              </OutlineButton>
            ) : null}
          </>
        ) : (
          <>
            {scope === 'milestone' && onFinish ? (
              <OutlineButton testId="grill-finish" height={42} paddingInline={16} disabled={busy} loading={busy && pressed === 'finish'} onClick={finish}>
                {GRILL_DONE}
              </OutlineButton>
            ) : null}
            <PrimaryButton testId="grill-send" height={42} paddingInline={16} disabled={!ready || busy} loading={busy && pressed === 'send'} onClick={send}>
              {GRILL_SEND}
            </PrimaryButton>
          </>
        )}
      </Actions>
    </>
  );
}

/**
 * The modal's body for one session. No Convex hooks, so the markup tests and
 * fixture previews render it directly.
 */
export function GrillSessionView({
  session,
  scope,
  targetName,
  now,
  phone = false,
  busy = false,
  error = null,
  initialDrafts = {},
  onClose,
  onSend,
  onRetry,
  onFinish,
}: {
  session: GrillSessionData | null;
  scope: GrillScope;
  targetName: string;
  now: number;
  phone?: boolean;
  busy?: boolean;
  error?: string | null;
  initialDrafts?: DraftAnswers;
  onClose: () => void;
  onSend: (answers: ReturnType<typeof answersPayload>) => void;
  onRetry: () => void;
  /** Milestone only: Done grilling, plan now. */
  onFinish?: () => void;
}) {
  const state: GrillViewState = grillViewState(session);
  const close = (
    <OutlineButton testId="grill-close" height={42} paddingInline={16} onClick={onClose}>
      {GRILL_CLOSE}
    </OutlineButton>
  );
  let content: ReactNode;
  if (!session || state === 'none') {
    content = (
      <>
        <Status icon={<ButtonSpinner />}>{GRILL_QUEUED_TITLE}</Status>
        <p style={muted}>{GRILL_QUEUED_HELPER}</p>
        <Actions phone={phone}>{close}</Actions>
      </>
    );
  } else if (state === 'queued') {
    content = (
      <>
        <Status icon={<Icon name="Clock" size="sm" color="muted" />}>{GRILL_QUEUED_TITLE}</Status>
        <p style={muted}>{GRILL_QUEUED_HELPER}</p>
        <div style={column(12)}>
          <Field label="Runner" value="None yet" />
          <Field label="Queued" value={grillAgo(session.updatedAt, now)} />
          <Field label={scope === 'milestone' ? 'Milestone' : 'Project'} value={targetName} />
        </div>
        <Actions phone={phone}>{close}</Actions>
      </>
    );
  } else if (state === 'thinking') {
    content = (
      <>
        <Status icon={<span style={{ width: 20, height: 20, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)' }}><ButtonSpinner /></span>}>
          {thinkingTitle(session)}
        </Status>
        <p style={muted}>{GRILL_THINKING_HELPER[scope]}</p>
        <div style={column(12)}>
          <Field label="Runner" value={session.runnerId ?? 'Runner'} />
          <Field label="Round" value={String(session.rounds.length + 1)} />
          <Field label="Started" value={grillAgo(session.updatedAt, now)} />
        </div>
        <Actions phone={phone}>{close}</Actions>
      </>
    );
  } else if (state === 'questions' || state === 'history') {
    const round = currentRound(session);
    content = round ? (
      <RoundForm
        key={`${session._id}-${session.rounds.length}`}
        session={session}
        round={round}
        scope={scope}
        phone={phone}
        busy={busy}
        initialDrafts={initialDrafts}
        onSend={onSend}
        onFinish={onFinish}
      />
    ) : null;
  } else if (state === 'done') {
    const fields = summaryFields(session.summary);
    content = (
      <>
        <Status icon={<Icon name="TickCircle" size="sm" color="muted" />}>{GRILL_DONE_TITLE}</Status>
        <p style={muted}>{GRILL_DONE_HELPER[scope]}</p>
        <div style={{ ...card, gap: 14 }} data-testid="grill-saved">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--muted)' }}>
            <p className="ds-mono" style={{ ...key, flex: '1 1 0' }}>
              {GRILL_DONE_HEAD[scope]}
            </p>
            <p style={{ margin: 0, fontSize: 12, lineHeight: '18px', whiteSpace: 'nowrap' }}>{doneCountLine(session)}</p>
          </div>
          <div style={column(10)}>
            {fields.map((field, index) =>
              field.label ? (
                <Field key={index} label={field.label} value={field.body} testId="grill-saved-field" />
              ) : (
                <p key={index} style={body} data-testid="grill-saved-field">
                  {field.body}
                </p>
              ),
            )}
          </div>
        </div>
        <Actions phone={phone}>
          <PrimaryButton testId="grill-close" height={42} paddingInline={16} onClick={onClose}>
            {GRILL_CLOSE}
          </PrimaryButton>
        </Actions>
      </>
    );
  } else {
    content = (
      <>
        <Status icon={<Icon name="Warning2" size="sm" color="muted" />}>{GRILL_FAILED_TITLE}</Status>
        <div style={{ ...card, borderRadius: 8, padding: 14, gap: 6 }} data-testid="grill-reason">
          <Key>Reason</Key>
          <p style={body}>{failedReason(session)}</p>
        </div>
        <p style={muted}>{failedHelper(scope, session)}</p>
        <Actions phone={phone}>
          {phone ? null : close}
          <PrimaryButton testId="grill-retry" height={42} paddingInline={16} loading={busy} onClick={onRetry}>
            {GRILL_TRY_AGAIN}
          </PrimaryButton>
          {phone ? close : null}
        </Actions>
      </>
    );
  }
  return (
    <div data-testid="grill-session" data-grill-state={state} data-grill-scope={scope} style={{ ...column(20), padding: '8px 24px 24px' }}>
      {content}
      {error ? (
        <p role="alert" data-testid="grill-error" style={{ margin: 0, fontSize: 12, lineHeight: '18px', color: 'var(--danger-text)' }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The in-app grilling modal on a milestone (Grill first) or a project (Start
 * grilling). It reads `api.grillSessions.forTarget`; Send answers calls
 * `answer` and Try again calls `start`. Done grilling, plan now calls
 * `onFinish`, where the page cancels the open session (`cancel`) and calls
 * milestones.finishGrilling. Close only closes: the copy promises staff can
 * come back, so the session keeps going.
 */
export function GrillSessionModal({
  target,
  fixtures,
  fixtureState,
  hostSlug,
  onClose,
  onFinish,
}: {
  target: GrillTargetRef;
  fixtures: boolean;
  /** Fixture previews only: the Figma state to show. */
  fixtureState?: Exclude<GrillViewState, 'none'> | null;
  hostSlug?: string;
  onClose: () => void;
  /** Milestone only: cancels the open session, then calls milestones.finishGrilling. */
  onFinish?: () => Promise<unknown>;
}) {
  const scope: GrillScope = target.kind;
  const phone = useMaxWidth(767);
  const ids = target.kind === 'milestone'
    ? { milestoneId: target.milestoneId as Id<'milestones'> }
    : { projectId: target.projectId as Id<'projects'> };
  const query = useSafeQuery<GrillSessionData | null>(api.grillSessions.forTarget, fixtures ? 'skip' : { ...ids, hostSlug });
  const answer = useMutation(api.grillSessions.answer);
  const start = useMutation(api.grillSessions.start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, []);

  const state = fixtureState ?? 'questions';
  const session = fixtures ? fixtureGrillSession(state, scope, now) : (query.data ?? null);
  const run = async (action: () => Promise<unknown>, fallback: string) => {
    if (fixtures) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(userFacingErrorMessage(err, fallback));
    } finally {
      setBusy(false);
    }
  };
  const sessionId = session?._id as Id<'grillSessions'> | undefined;

  return (
    <PortalModal
      testId="grill-session-dialog"
      label={GRILL_MODAL_TITLE[scope]}
      header="default"
      width={640}
      narrow={phone}
      sheet={phone ? 'bottom' : 'center'}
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
        error={error ?? query.error}
        initialDrafts={fixtures ? fixtureDrafts(state) : {}}
        onClose={onClose}
        onSend={(answers) => {
          if (!sessionId) return;
          void run(() => answer({ hostSlug, sessionId, answers }), 'Could not send the answers.');
        }}
        onRetry={() => void run(() => start({ hostSlug, ...ids }), 'Could not start grilling again.')}
        onFinish={
          scope === 'milestone' && onFinish
            ? () =>
                void run(async () => {
                  await onFinish();
                  onClose();
                }, 'Could not finish grilling.')
            : undefined
        }
      />
    </PortalModal>
  );
}
