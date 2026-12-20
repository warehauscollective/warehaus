'use client';

import type { CSSProperties } from 'react';
import type { MilestoneRoadmapView } from '@convex/_lib/milestones';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import {
  BRIEF_NONE_BODY,
  BRIEF_OPEN_NOTE,
  BRIEF_READ_NOTE,
  GRILL_ANSWER,
  GRILL_DONE,
  GRILL_FIRST,
  GRILL_HOLD_BODY,
  GRILL_OFFER_BODY,
  briefAnswers,
  briefMetaLine,
  briefState,
  grillCard,
  grillOpenBody,
  grillSavedLine,
  grillSessionOpen,
  grillShortSummary,
  grillSummaryLine,
  BRIEF_GRILL_OPEN_TITLE,
  BRIEF_GRILL_RESUME,
  BRIEF_GRILL_SUMMARY_TITLE,
  BRIEF_GRILL_TRANSCRIPT,
  type BriefGrillSession,
} from './milestoneGrillView';

const card: CSSProperties = {
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: 12,
  padding: '28px 32px',
  display: 'flex',
  flexDirection: 'column',
  gap: 20,
};

const button: CSSProperties = {
  borderRadius: 9,
  fontSize: 14,
  fontWeight: 500,
  lineHeight: '21px',
  height: 42,
  padding: '0 16px',
  cursor: 'pointer',
};
const primary: CSSProperties = { ...button, background: 'var(--accent)', color: 'var(--accent-fg)', border: 0 };
const outline: CSSProperties = { ...button, background: 'transparent', color: 'var(--fg)', border: '1px solid var(--border-2)' };
const mono: CSSProperties = { margin: 0, fontSize: 11, lineHeight: '17px', color: 'var(--muted)' };

type GrillMilestone = Pick<MilestoneRoadmapView, 'id' | 'name' | 'objective' | 'goals' | 'status' | 'planning' | 'grill'>;

/**
 * Staff card on an Idea or Planning milestone: Grill first, or, while grilling
 * is open, the on-hold card with Done grilling, plan now and Answer questions.
 * The grilling modal itself (GrillSessionModal) is opened by the page.
 */
export function MilestoneGrillCard({
  milestone,
  busy = false,
  error = null,
  onStart,
  onFinish,
  onOpen,
}: {
  milestone: GrillMilestone;
  busy?: boolean;
  error?: string | null;
  /** Calls grillSessions.start, which also opens milestone grilling, then opens the modal. */
  onStart: () => void;
  /** Cancels the open session and calls milestones.finishGrilling. */
  onFinish: () => void;
  /** Opens the grilling modal. */
  onOpen: () => void;
}) {
  const phone = useMaxWidth(767);
  const kind = grillCard(milestone);
  if (!kind) return null;
  const stage = milestone.status.toUpperCase();
  const buttons: CSSProperties = phone
    ? { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 12 }
    : { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 };
  return (
    <>
      <section data-testid="milestone-grill-card" data-grill={kind} style={phone ? { ...card, padding: 20 } : card}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <p className="ds-mono" style={{ margin: 0, fontSize: 12, lineHeight: '18px', fontWeight: 500, color: 'var(--muted)' }}>
            {kind === 'hold' ? `${stage} · ON HOLD` : stage}
          </p>
          <h2 style={{ margin: 0, fontSize: 20, lineHeight: '28px', fontWeight: 600 }}>
            {kind === 'hold' ? 'Grilling first' : milestone.planning === 'queued' ? 'Waiting for a runner to plan' : 'Grill before planning'}
          </h2>
          <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', color: 'var(--muted)' }}>
            {kind === 'hold' ? GRILL_HOLD_BODY : GRILL_OFFER_BODY}
          </p>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={buttons}>
            {kind === 'hold' ? (
              <>
                <button type="button" data-testid="milestone-grill-done" disabled={busy} onClick={onFinish} style={primary}>
                  {GRILL_DONE}
                </button>
                <button type="button" data-testid="milestone-grill-answer" onClick={onOpen} style={outline}>
                  {GRILL_ANSWER}
                </button>
              </>
            ) : (
              <button type="button" data-testid="milestone-grill-first" disabled={busy} onClick={onStart} style={outline}>
                {GRILL_FIRST}
              </button>
            )}
          </div>
          {kind === 'hold' ? (
            <p data-testid="milestone-grill-saved" style={{ margin: 0, fontSize: 12, lineHeight: '18px', color: 'var(--muted)' }}>
              {grillSavedLine(milestone.grill)}
            </p>
          ) : null}
          {error ? (
            <p role="alert" style={{ margin: 0, fontSize: 12, lineHeight: '18px', color: 'var(--danger)' }}>
              {error}
            </p>
          ) : null}
        </div>
      </section>
    </>
  );
}

/**
 * The milestone Brief: the settled answers from grilling. Staff only. The
 * not-grilled state shows only where Grill first is offered.
 *
 * With `grillSession` (the latest, from `api.grillSessions.forMilestone`) the
 * meta line reads "Grilled in N rounds · <date>" over the short summary and
 * View transcript, or "Grilling in progress · N rounds" over Resume and View
 * transcript.
 */
export function MilestoneBriefSection({
  milestone,
  grillSession = null,
  onResume,
  onViewTranscript,
}: {
  milestone: Pick<MilestoneRoadmapView, 'status' | 'grill'>;
  grillSession?: BriefGrillSession | null;
  /** Reopens the grilling modal on the open session. */
  onResume?: () => void;
  /** Opens the grilling modal read only. */
  onViewTranscript?: () => void;
}) {
  const state = briefState(milestone.grill);
  if (state === 'none' && !grillSession && milestone.status !== 'Idea' && milestone.status !== 'Planning') return null;
  const answers = briefAnswers(milestone.grill?.brief);
  const divider: CSSProperties = { borderTop: '1px solid var(--border)', paddingTop: 16 };
  return (
    <section
      data-testid="milestone-brief"
      data-brief={state}
      style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24 }}
    >
      <h2 style={{ margin: 0, fontSize: 20, lineHeight: '30px', fontWeight: 500 }}>Brief</h2>
      <p className="ds-mono" data-testid="milestone-brief-meta" style={{ ...mono, marginTop: 4, fontSize: 10, lineHeight: '15px', textTransform: 'uppercase' }}>
        {grillSession ? grillSummaryLine(grillSession) : briefMetaLine(milestone.grill)}
      </p>
      {grillSession ? (
        <BriefGrillBlock session={grillSession} onResume={onResume} onViewTranscript={onViewTranscript} style={{ ...divider, marginTop: 16 }} />
      ) : null}
      {state === 'none' ? (
        <p style={{ margin: '16px 0 0', fontSize: 14, lineHeight: '21px', color: 'var(--muted)' }}>{BRIEF_NONE_BODY}</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 16 }}>
          {answers.map((item, index) => (
            <div key={`${index}-${item.question ?? ''}`} data-testid="milestone-brief-answer" style={divider}>
              {item.question ? <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', fontWeight: 500 }}>{item.question}</p> : null}
              <p style={{ margin: item.question ? '4px 0 0' : 0, fontSize: 14, lineHeight: '21px', color: 'var(--muted)', overflowWrap: 'anywhere' }}>
                {item.answer}
              </p>
            </div>
          ))}
          <p className="ds-mono" data-testid="milestone-brief-note" style={{ ...mono, ...(answers.length === 0 ? divider : {}) }}>
            {state === 'grilling' ? BRIEF_OPEN_NOTE : BRIEF_READ_NOTE}
          </p>
        </div>
      )}
    </section>
  );
}

/** The grilling summary in the Brief: the short summary or where the open session stands, and its buttons. */
function BriefGrillBlock({
  session,
  onResume,
  onViewTranscript,
  style,
}: {
  session: BriefGrillSession;
  onResume?: () => void;
  onViewTranscript?: () => void;
  style: CSSProperties;
}) {
  const open = grillSessionOpen(session);
  const body = open ? grillOpenBody(session) : grillShortSummary(session.summary);
  return (
    <div data-testid="milestone-brief-grill" data-grill-session={open ? 'open' : 'done'} style={{ ...style, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', fontWeight: 500 }}>{open ? BRIEF_GRILL_OPEN_TITLE : BRIEF_GRILL_SUMMARY_TITLE}</p>
      {body ? (
        <p data-testid="milestone-brief-grill-summary" style={{ margin: 0, fontSize: 14, lineHeight: '21px', color: 'var(--muted)', overflowWrap: 'anywhere' }}>
          {body}
        </p>
      ) : null}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        {open ? (
          <button type="button" data-testid="milestone-brief-resume" onClick={onResume} style={primary}>
            {BRIEF_GRILL_RESUME}
          </button>
        ) : null}
        <button type="button" data-testid="milestone-brief-transcript" onClick={onViewTranscript} style={outline}>
          {BRIEF_GRILL_TRANSCRIPT}
        </button>
      </div>
    </div>
  );
}
