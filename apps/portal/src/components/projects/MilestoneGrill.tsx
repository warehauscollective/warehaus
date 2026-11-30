'use client';

import { useState, type CSSProperties } from 'react';
import type { MilestoneRoadmapView } from '@convex/_lib/milestones';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import { milestoneGrillingPrompt } from '@/lib/data/projectContextView';
import { GrillingPromptModal } from './ProjectContext';
import {
  BRIEF_NONE_BODY,
  BRIEF_OPEN_NOTE,
  BRIEF_READ_NOTE,
  GRILL_COPY,
  GRILL_DONE,
  GRILL_FIRST,
  GRILL_MODAL_INTRO,
  briefAnswers,
  briefMetaLine,
  briefState,
  grillCard,
  grillSavedLine,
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
 * is open, the on-hold card with Done grilling, plan now.
 */
export function MilestoneGrillCard({
  milestone,
  projectName,
  busy = false,
  error = null,
  onStart,
  onFinish,
  modalOpen,
  onModal,
}: {
  milestone: GrillMilestone;
  projectName?: string | null;
  busy?: boolean;
  error?: string | null;
  /** Calls milestones.startGrilling, then opens the prompt. */
  onStart: () => void;
  /** Calls milestones.finishGrilling. */
  onFinish: () => void;
  modalOpen: boolean;
  onModal: (open: boolean) => void;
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
            {kind === 'hold'
              ? 'Planning is on hold. Paste the grilling prompt into Grok or Claude. The answers save to the Brief below, and the runner reads them when it plans and builds each task.'
              : 'The runner writes the task list from the brief. Grill first to answer questions about this milestone before it plans. Planning waits until you are done.'}
          </p>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={buttons}>
            {kind === 'hold' ? (
              <>
                <button type="button" data-testid="milestone-grill-done" disabled={busy} onClick={onFinish} style={primary}>
                  {GRILL_DONE}
                </button>
                <button type="button" data-testid="milestone-grill-copy" onClick={() => onModal(true)} style={outline}>
                  {GRILL_COPY}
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
      {modalOpen ? (
        <GrillingPromptModal
          testId="milestone-grilling-dialog"
          label={GRILL_FIRST}
          intro={GRILL_MODAL_INTRO}
          note={BRIEF_READ_NOTE}
          prompt={milestoneGrillingPrompt({ ...milestone, projectName })}
          onClose={() => onModal(false)}
        />
      ) : null}
    </>
  );
}

/**
 * The milestone Brief: the settled answers from grilling. Staff only. The
 * not-grilled state shows only where Grill first is offered.
 */
export function MilestoneBriefSection({ milestone }: { milestone: Pick<MilestoneRoadmapView, 'status' | 'grill'> }) {
  const state = briefState(milestone.grill);
  if (state === 'none' && milestone.status !== 'Idea' && milestone.status !== 'Planning') return null;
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
        {briefMetaLine(milestone.grill)}
      </p>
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
