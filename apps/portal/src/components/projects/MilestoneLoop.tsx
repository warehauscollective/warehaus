'use client';

import { Icon } from '@/components/ui/Icon';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useMutation } from 'convex/react';
import { api } from '@convex/_generated/api';
import type { Id } from '@convex/_generated/dataModel';
import { buildTaskState, FEED_LABEL, type AgentEventType, type RunTool } from '@convex/_lib/agentRun';
import type { MilestoneRoadmapView } from '@convex/_lib/milestones';
import { FIX_RERUN, blockedCause, causeFix, fixLabel, type CauseFix } from '@convex/_lib/troubleshoot';
import { userFacingErrorMessage } from '@convex/_lib/userFacingError';
import { requestTroubleshootFocus } from '@/components/tasks/troubleshootFocus';
import { useSafeQuery } from '@/hooks/useSafeQuery';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import { autoGrow, submitTitle, titleKeyAction, titleTextareaStyle } from '@/lib/design/titleField';
import { UPDATED_STAMP_TICK_MS, updatedStampText } from '@/lib/data/updatedStamp';
import { feedTime } from './MilestoneRunFeed';
import { OpenInMogbotButton } from './OpenInMogbotButton';
import type { MilestoneTaskActions } from './milestoneBoard';

export const LOOP_AWAITING = 'Move to Awaiting Go';
export const LOOP_TRY = 'Try again';
/** Drafted card: archive the planner's drafts and plan again (ADR-0005). */
export const LOOP_REGENERATE = 'Regenerate';
/** A Blocked task row's fix, and the card's own button when the block is not on a task. */
export const LOOP_RERUN = FIX_RERUN;
export const LOOP_GENERATING_REASON = 'Tasks are still being drafted.';
export const LOOP_EMPTY_REASON = 'Add at least one task before moving to Awaiting Go.';
export const LOOP_FAILED_REASON = 'Tasks couldn’t be drafted. Try again, or add a task yourself.';
export const LOOP_ADD = 'Add a task to this milestone';
export const LOOP_ADD_HINT = '↵ to add · Manual';
/** Frame copy for fixture captures only. A live milestone shows its real time through `UpdatedStamp`. */
export const LOOP_UPDATED = 'Updated just now';
export const LOOP_DRAFTS = 'All drafts · editable';
export const LOOP_DRAFT = 'DRAFT';

export type LoopKind = 'generating' | 'drafted' | 'awaiting' | 'empty' | 'failed' | 'building' | 'cursor' | 'blocked';

export type LoopTask = {
  id: string;
  order: number;
  title: string;
  meta?: string;
  metaTone?: 'muted' | 'danger';
  draft?: boolean;
  editing?: boolean;
  /** Done while Building. The title reads muted. */
  done?: boolean;
  /** The task the agent is on now. A blue mark leads the row. */
  current?: boolean;
  /** A Blocked task's one fix: Rerun, or Answer and rerun for Needs input. */
  fix?: CauseFix;
};

export type LoopEvent = { time: string; type: string; summary: string };

export type LoopModel = {
  kind: LoopKind;
  eyebrow: string;
  eyebrowTone: 'muted' | 'danger';
  heading: string;
  body: string;
  released?: string;
  progress?: string;
  agentLine?: string;
  prLabel?: string;
  prUrl?: string;
  branchLine?: string;
  events?: LoopEvent[];
  tasks: LoopTask[];
  taskSummary?: string;
  showTasks: boolean;
  addTask: boolean;
  /** "↵ to add · Manual" beside the add field. Every add field shows it except Empty. */
  addHint?: boolean;
  awaiting: 'hidden' | 'enabled' | 'disabled';
  awaitingReason?: string;
  tryAgain: boolean;
  /** Drafted: archive the planner's drafts and plan again. */
  regenerate?: boolean;
  /** Rerun on the card itself: a blocked run with no Blocked task to rerun, such as a planning run. */
  retry: boolean;
  /** Page subtitle without the desktop-only stamp. */
  subtitle?: string;
  /** Shown after the subtitle at 1440. Omitted at 390. */
  desktopStamp?: string;
};

const TITLES = [
  'Design project overview',
  'Design milestone detail',
  'Approve responsive layout',
  'Build milestone overview',
  'Connect resource links',
  'Outline run feed copy',
] as const;

const CLAUDE_EVENTS: LoopEvent[] = [
  { time: '11:42 AM', type: 'RUN', summary: 'Run started · task 04 Build milestone overview · peter-mbp · Claude Code' },
  { time: '11:31 AM', type: 'COMMIT', summary: 'Commit 91ae3c0 · Approve responsive layout · pushed to milestone/client-experience-launch' },
  { time: '11:18 AM', type: 'TOOL', summary: 'Edited MilestoneReview.tsx · ran 14 tests · all passed' },
];

const CURSOR_EVENTS: LoopEvent[] = [
  { time: '11:42 AM', type: 'RUN', summary: 'Run started · task 04 Build milestone overview · Cursor cloud agent' },
  CLAUDE_EVENTS[1],
  CLAUDE_EVENTS[2],
];

function numbered(titles: readonly string[], map: (title: string, index: number) => LoopTask): LoopTask[] {
  return titles.map((title, index) => map(title, index));
}

/** Frame copy for a fixture capture. Apostrophes and quotes are typographic, as in the frames. */
export function fixtureLoopModel(kind: string): LoopModel | null {
  const tasks = numbered(TITLES, (title, index) => ({ id: `loop-${index + 1}`, order: index + 1, title }));
  if (kind === 'generating') {
    return {
      kind: 'generating',
      eyebrow: 'PLANNING',
      eyebrowTone: 'muted',
      heading: 'Drafting tasks',
      body: 'A planning run is reading the milestone details and the repository. You can keep reading the brief while tasks are prepared.',
      progress: 'Planning run in progress',
      tasks: [],
      showTasks: false,
      addTask: false,
      awaiting: 'disabled',
      awaitingReason: LOOP_GENERATING_REASON,
      tryAgain: false,
      retry: false,
      subtitle: 'Milestone · Drafting tasks',
      desktopStamp: LOOP_UPDATED,
    };
  }
  if (kind === 'drafted') {
    return {
      kind: 'drafted',
      eyebrow: 'PLANNING',
      eyebrowTone: 'muted',
      heading: '6 drafted tasks',
      body: 'Review and edit the drafted tasks, then move this milestone to Awaiting Go.',
      tasks: tasks.map((task, index) => ({ ...task, draft: true, editing: index === 3 })),
      taskSummary: LOOP_DRAFTS,
      showTasks: true,
      addTask: true,
      addHint: true,
      awaiting: 'enabled',
      tryAgain: false,
      regenerate: true,
      retry: false,
      subtitle: 'Milestone · 6 drafted tasks',
      desktopStamp: LOOP_UPDATED,
    };
  }
  if (kind === 'awaiting') {
    // Awaiting Go reuses the drafted layout: the plan waits for Go, and staff can still add a task by hand.
    return {
      kind: 'awaiting',
      eyebrow: 'AWAITING GO',
      eyebrowTone: 'muted',
      heading: '6 tasks',
      body: 'The plan is ready and waits for Go. You can still add a task.',
      tasks: tasks.map((task) => ({ ...task, draft: true })),
      showTasks: true,
      addTask: true,
      addHint: true,
      awaiting: 'hidden',
      tryAgain: false,
      retry: false,
      subtitle: 'Milestone · 6 tasks',
      desktopStamp: LOOP_UPDATED,
    };
  }
  if (kind === 'empty') {
    return {
      kind: 'empty',
      eyebrow: 'PLANNING',
      eyebrowTone: 'muted',
      heading: 'No tasks were drafted',
      body: 'The planning run finished without adding any tasks. Add a task yourself, or try drafting again.',
      tasks: [],
      showTasks: false,
      addTask: true,
      awaiting: 'disabled',
      awaitingReason: LOOP_EMPTY_REASON,
      tryAgain: true,
      retry: false,
      subtitle: 'Milestone · No tasks yet',
      desktopStamp: LOOP_UPDATED,
    };
  }
  if (kind === 'failed') {
    return {
      kind: 'failed',
      eyebrow: 'PLANNING',
      eyebrowTone: 'danger',
      heading: 'Couldn’t draft tasks',
      body: 'The milestone and its details are unchanged. Try again, or add a task yourself.',
      tasks: [],
      showTasks: false,
      // The frame has no add field. Product Design Lead's call: the card says "add a task yourself", so it gets the drafted one.
      addTask: true,
      addHint: true,
      awaiting: 'disabled',
      awaitingReason: LOOP_FAILED_REASON,
      tryAgain: true,
      retry: false,
      subtitle: 'Milestone · Couldn’t draft tasks',
      desktopStamp: LOOP_UPDATED,
    };
  }
  if (kind === 'building' || kind === 'cursor') {
    const cursor = kind === 'cursor';
    const commits = ['4c1e9aa', '7d02b1f', '91ae3c0'];
    return {
      kind: cursor ? 'cursor' : 'building',
      eyebrow: 'BUILDING',
      eyebrowTone: 'muted',
      heading: '3 of 6 tasks done',
      body: 'Now building: Build milestone overview',
      agentLine: cursor ? 'Running with Cursor cloud agent' : 'Running with Claude Code (on Peter’s Mac) · peter-mbp',
      prLabel: 'Open pull request · PR #152',
      prUrl: 'https://github.com/warehauscollective/warehaus/pull/152',
      branchLine: cursor
        ? 'milestone/client-experience-launch · Cursor cloud agent'
        : 'milestone/client-experience-launch · peter-mbp · Claude Code',
      events: cursor ? CURSOR_EVENTS : CLAUDE_EVENTS,
      tasks: tasks.map((task, index) => {
        if (index < 3) return { ...task, meta: `Done · ${commits[index]}`, done: true };
        if (index === 3) return { ...task, meta: cursor ? 'In progress · Cursor' : 'In progress · peter-mbp', current: true };
        return { ...task, meta: 'To do' };
      }),
      taskSummary: '3 done · 1 in progress · 2 to do',
      showTasks: true,
      addTask: true,
      addHint: true,
      awaiting: 'hidden',
      tryAgain: false,
      retry: false,
      subtitle: 'Milestone · 3 of 6 tasks done',
      desktopStamp: LOOP_UPDATED,
    };
  }
  if (kind === 'blocked') {
    return {
      kind: 'blocked',
      eyebrow: 'BUILDING · BLOCKED',
      eyebrowTone: 'danger',
      heading: 'The run is blocked',
      body: 'The Claude Code runner on peter-mbp stopped responding while building “Build milestone overview.”',
      released: 'Released Nov 22, 4:10 PM ET, after it was stuck for 10 minutes.',
      prLabel: 'Open pull request · PR #152',
      prUrl: 'https://github.com/warehauscollective/warehaus/pull/152',
      branchLine: 'milestone/client-experience-launch · last seen 4:00 PM ET',
      tasks: tasks.map((task, index) => {
        if (index < 3) return { ...task, meta: `Done · ${['4c1e9aa', '7d02b1f', '91ae3c0'][index]}`, done: true };
        if (index === 3) return { ...task, meta: 'Blocked · runner stopped responding', metaTone: 'danger', fix: 'rerun' };
        return { ...task, meta: 'To do' };
      }),
      taskSummary: '3 done · 1 blocked · 2 to do',
      showTasks: true,
      addTask: true,
      addHint: true,
      awaiting: 'hidden',
      tryAgain: false,
      retry: false,
      subtitle: 'Milestone · Run blocked',
      desktopStamp: LOOP_UPDATED,
    };
  }
  return null;
}

const card: CSSProperties = {
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: 12,
  padding: '28px 32px',
  display: 'flex',
  flexDirection: 'column',
  gap: 20,
};

const primary: CSSProperties = {
  background: 'var(--accent)',
  color: 'var(--accent-fg)',
  border: 0,
  borderRadius: 9,
  fontSize: 14,
  fontWeight: 500,
  lineHeight: '21px',
  height: 42,
  padding: '0 16px',
  cursor: 'pointer',
};

const outline: CSSProperties = {
  background: 'transparent',
  color: 'var(--fg)',
  border: '1px solid var(--border-2)',
  borderRadius: 9,
  fontSize: 14,
  fontWeight: 500,
  lineHeight: '21px',
  height: 44,
  padding: '0 16px',
  cursor: 'pointer',
};

function reasonId(testId: string): string {
  return `${testId}-reason`;
}

function DisabledPrimary({ label, reason, testId }: { label: string; reason: string; testId: string }) {
  const id = reasonId(testId);
  return (
    <span tabIndex={0} aria-disabled="true" aria-describedby={id} title={reason} style={{ display: 'inline-flex', cursor: 'not-allowed' }}>
      <button type="button" disabled tabIndex={-1} data-testid={testId} style={{ ...primary, opacity: 0.4, cursor: 'not-allowed' }}>
        {label}
      </button>
    </span>
  );
}

function SkeletonRows() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%' }}>
      {[0, 1, 2].map((row) => (
        <div key={row} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '6px 0' }}>
          <span style={{ width: 28, height: 10, borderRadius: 4, background: 'var(--muted)' }} />
          <span style={{ flex: 1, height: 10, borderRadius: 4, background: 'var(--muted)' }} />
          <span style={{ width: 72, height: 10, borderRadius: 4, background: 'var(--muted)' }} />
        </div>
      ))}
    </div>
  );
}

/** Inline edit ring. A literal blue border, with the browser focus outline off so it cannot paint as --fg. */
const editField: CSSProperties = {
  flex: 1,
  minWidth: 0,
  border: '2px solid #3b82f6',
  borderRadius: 4,
  outline: 'none',
  boxShadow: 'none',
  background: 'transparent',
  color: 'var(--fg)',
  fontSize: 14,
  lineHeight: '21px',
  padding: '4px 8px',
};

/**
 * Staff loop card for Planning and Building. A blocked run's action is Rerun,
 * on each Blocked task's row (Answer and rerun for Needs input, which opens
 * the task). Ready to Ship stays with the runner.
 */
export function MilestoneLoopView({
  model,
  busy,
  onAwaiting,
  onTryAgain,
  onRegenerate,
  onRetry,
  onFix,
  onAdd,
  onRename,
  mogbot = null,
}: {
  model: LoopModel;
  busy?: boolean;
  /** Staff who connected Mogbot: Open in Mogbot under the branch line (Figma 1158:41901, building, cursor and blocked). */
  mogbot?: { url: string; runActive: boolean } | null;
  onAwaiting?: () => void;
  onTryAgain?: () => void;
  onRegenerate?: () => void;
  onRetry?: () => void;
  /** A Blocked task row's fix. */
  onFix?: (task: LoopTask) => void;
  /** Resolves true when the task was added; the field clears only then. */
  onAdd?: (title: string) => Promise<boolean>;
  onRename?: (id: string, title: string) => void;
}) {
  const phone = useMaxWidth(767);
  const showMogbot = mogbot != null && loopKindHoldsMogbot(model.kind);
  const [adding, setAdding] = useState('');
  const [addPending, setAddPending] = useState(false);
  const addField = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => autoGrow(addField.current), [adding]);
  const submitAdd = async () => {
    if (!onAdd || addPending) return;
    setAddPending(true);
    try {
      const result = await submitTitle(adding, onAdd);
      if (result.outcome === 'saved') setAdding(result.next);
    } finally {
      setAddPending(false);
    }
  };
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const awaitingReason = model.awaitingReason ?? '';
  return (
    <div className="flex flex-col gap-6" data-testid="milestone-loop" data-loop={model.kind}>
      <section style={phone ? { ...card, padding: 20 } : card}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <p className="ds-mono" style={{ margin: 0, fontSize: 12, lineHeight: '18px', fontWeight: 500, color: model.eyebrowTone === 'danger' ? 'var(--danger)' : 'var(--muted)' }}>
            {model.eyebrow}
          </p>
          <h2 style={{ margin: 0, fontSize: 20, lineHeight: '28px', fontWeight: 600 }}>{model.heading}</h2>
          <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', color: 'var(--muted)' }}>{model.body}</p>
          {model.released ? <p style={{ margin: 0, fontSize: 14, lineHeight: '21px' }}>{model.released}</p> : null}
          {model.agentLine ? <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', fontWeight: 500 }}>{model.agentLine}</p> : null}
        </div>
        {model.progress ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', fontWeight: 500 }}>{model.progress}</p>
            <div style={{ height: 4, borderRadius: 2, background: 'var(--muted)' }}>
              <div style={{ width: 120, height: 4, borderRadius: 2, background: '#3b82f6' }} />
            </div>
            <SkeletonRows />
          </div>
        ) : null}
        {model.prLabel || showMogbot ? (
          <div data-testid="loop-branch-pr" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {!model.prLabel ? null : model.prUrl ? (
              <a href={model.prUrl} style={{ fontSize: 14, lineHeight: '21px', fontWeight: 500, color: '#3b82f6' }}>
                {model.prLabel}
              </a>
            ) : (
              <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', fontWeight: 500, color: '#3b82f6' }}>{model.prLabel}</p>
            )}
            {model.branchLine ? (
              <p className="ds-mono" style={{ margin: 0, fontSize: 11, lineHeight: '17px', color: 'var(--muted)' }}>
                {model.branchLine}
              </p>
            ) : null}
            {showMogbot && mogbot ? (
              <div style={{ marginTop: 8 }}>
                <OpenInMogbotButton url={mogbot.url} runActive={mogbot.runActive} narrow={phone} />
              </div>
            ) : null}
          </div>
        ) : null}
        {model.events && model.events.length > 0 ? (
          <div>
            <p className="ds-mono" style={{ margin: 0, fontSize: 11, lineHeight: '17px', color: 'var(--muted)' }}>
              LATEST FROM THE RUN
            </p>
            {model.events.map((event) => (
              <div
                key={`${event.time}-${event.type}`}
                style={{ display: 'flex', gap: 16, padding: '10px 0', alignItems: 'flex-start' }}
              >
                <div className="ds-mono" style={{ display: 'flex', gap: 10, color: 'var(--muted)', flex: '0 0 auto' }}>
                  <span style={{ width: 68, fontSize: 11, lineHeight: '21px' }}>{event.time}</span>
                  <span style={{ width: 72, fontSize: 10, lineHeight: '21px' }}>{event.type}</span>
                </div>
                <p style={{ margin: 0, flex: 1, minWidth: 0, fontSize: 14, lineHeight: '21px', overflowWrap: 'anywhere' }}>{event.summary}</p>
              </div>
            ))}
          </div>
        ) : null}
        {model.awaiting !== 'hidden' || model.tryAgain || model.retry || model.regenerate ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
              {model.tryAgain ? (
                <button type="button" data-testid="milestone-try-again" disabled={busy} onClick={onTryAgain} style={outline}>
                  {LOOP_TRY}
                </button>
              ) : null}
              {model.regenerate && onRegenerate ? (
                <button type="button" data-testid="milestone-regenerate" disabled={busy} onClick={onRegenerate} style={outline}>
                  {LOOP_REGENERATE}
                </button>
              ) : null}
              {model.awaiting === 'enabled' ? (
                <button type="button" data-testid="milestone-awaiting" disabled={busy} onClick={onAwaiting} style={primary}>
                  {LOOP_AWAITING}
                </button>
              ) : null}
              {model.awaiting === 'disabled' ? (
                <DisabledPrimary label={LOOP_AWAITING} reason={awaitingReason} testId="milestone-awaiting" />
              ) : null}
              {model.retry ? (
                <button type="button" data-testid="milestone-retry" disabled={busy} onClick={onRetry} style={primary}>
                  {LOOP_RERUN}
                </button>
              ) : null}
            </div>
            {model.awaiting === 'disabled' ? (
              <p id={reasonId('milestone-awaiting')} style={{ margin: 0, fontSize: 12, lineHeight: '18px', color: 'var(--muted)' }}>
                {awaitingReason}
              </p>
            ) : null}
          </div>
        ) : null}
      </section>
      {model.showTasks || model.addTask ? (
        <section
          style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: phone ? 20 : '20px 24px' }}
          data-testid="milestone-loop-tasks"
        >
          {model.showTasks ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, paddingBottom: 12 }}>
              <p className="ds-mono" style={{ margin: 0, fontSize: 11, lineHeight: '17px', color: 'var(--muted)' }}>
                {`TASKS · ${model.tasks.length}`}
              </p>
              {model.taskSummary ? (
                <p className="ds-mono" style={{ margin: 0, fontSize: 11, lineHeight: '17px', color: 'var(--muted)' }}>
                  {model.taskSummary}
                </p>
              ) : null}
            </div>
          ) : null}
          {model.tasks.map((task) => {
            const open = editing === task.id || task.editing;
            return (
              <div key={task.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '14px 0' }}>
                {task.current ? (
                  <span
                    aria-hidden="true"
                    data-testid="milestone-loop-current"
                    style={{ flex: '0 0 auto', width: 6, height: 6, borderRadius: 3, background: '#3b82f6' }}
                  />
                ) : null}
                <span className="ds-mono" style={{ flex: '0 0 auto', fontSize: 11, lineHeight: '17px', color: 'var(--muted)', minWidth: 14 }}>
                  {String(task.order).padStart(2, '0')}
                </span>
                {open && onRename ? (
                  <input
                    autoFocus
                    aria-label="Task title"
                    value={editing === task.id ? draft : task.title}
                    onChange={(event) => setDraft(event.target.value)}
                    onBlur={() => {
                      if (editing === task.id && draft.trim() && draft.trim() !== task.title) onRename(task.id, draft.trim());
                      setEditing(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        if (draft.trim()) onRename(task.id, draft.trim());
                        setEditing(null);
                      }
                    }}
                    style={editField}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (!onRename) return;
                      setEditing(task.id);
                      setDraft(task.title);
                    }}
                    style={
                      task.editing
                        ? { ...editField, textAlign: 'left', cursor: onRename ? 'text' : 'default' }
                        : {
                            flex: 1,
                            textAlign: 'left',
                            background: 'none',
                            border: 0,
                            borderRadius: 4,
                            color: task.done ? 'var(--muted)' : 'var(--fg)',
                            fontSize: 14,
                            lineHeight: '21px',
                            padding: 0,
                            cursor: onRename ? 'text' : 'default',
                          }
                    }
                  >
                    {task.title}
                  </button>
                )}
                {task.draft ? (
                  <span className="ds-mono" style={{ fontSize: 10, lineHeight: '15px', fontWeight: 500, color: 'var(--muted)', background: 'color-mix(in srgb, var(--muted) 16%, transparent)', borderRadius: 4, padding: '2px 6px' }}>
                    {LOOP_DRAFT}
                  </span>
                ) : null}
                {task.meta ? (
                  <span className="ds-mono" style={{ fontSize: 11, lineHeight: '17px', color: task.metaTone === 'danger' ? 'var(--danger)' : 'var(--muted)', marginLeft: 'auto' }}>
                    {task.meta}
                  </span>
                ) : null}
                {task.fix ? (
                  <button
                    type="button"
                    data-testid="milestone-loop-fix"
                    data-fix={task.fix}
                    disabled={busy}
                    onClick={() => onFix?.(task)}
                    style={{ ...outline, flex: '0 0 auto', whiteSpace: 'nowrap' }}
                  >
                    {fixLabel(task.fix)}
                  </button>
                ) : null}
              </div>
            );
          })}
          {model.addTask ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void submitAdd();
              }}
              style={{
                display: 'flex',
                gap: 10,
                alignItems: 'flex-start',
                border: '1px solid var(--border)',
                borderRadius: 8,
                padding: '12px 14px',
                color: 'var(--muted)',
              }}
            >
              <Icon name="Add" size="sm" style={{ flex: '0 0 auto', marginTop: 2 }} />
              <textarea
                ref={addField}
                rows={1}
                aria-label={LOOP_ADD}
                placeholder={LOOP_ADD}
                value={adding}
                aria-busy={addPending || undefined}
                onChange={(event) => setAdding(event.target.value)}
                onKeyDown={(event) => {
                  const action = titleKeyAction(event.nativeEvent);
                  if (action === 'submit') {
                    event.preventDefault();
                    void submitAdd();
                  } else if (action === 'escape') {
                    event.preventDefault();
                    setAdding('');
                  }
                }}
                style={{ ...titleTextareaStyle, flex: '1 1 auto' }}
              />
              {model.addHint ? (
                <span className="ds-mono" data-testid="milestone-loop-add-hint" style={{ flex: '0 0 auto', marginTop: 2, fontSize: 11, lineHeight: '17px', whiteSpace: 'nowrap' }}>
                  {LOOP_ADD_HINT}
                </span>
              ) : null}
            </form>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

type Progress = {
  agent: RunTool;
  agentLabel: string;
  planningBlockedReason: string | null;
  branch: string | null;
  prUrl: string | null;
  run: { status: string; tool: string; blockedReason: string | null; runnerId: string; endedAt: number | null; lastSeenAt: number | null } | null;
  tasks: { id: string; order: number; title: string; state: string; commit: string | null; blockedReason: string | null; blockedCause?: string | null }[];
  events: { id: string; type: string; summary: string; at: number }[];
};

function releasedStamp(at: number): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(at));
}

function prNumber(url: string | null | undefined): string | null {
  const match = url ? /\/pull\/(\d+)/.exec(url) : null;
  return match ? match[1] : null;
}

export function liveLoopModel(milestone: MilestoneRoadmapView, progress: Progress | null): LoopModel | null {
  const rows = milestone.rows.flatMap((row) => [row, ...row.children]);
  const planning = milestone.planning;
  let kind: LoopKind | null = null;
  if (milestone.status === 'Planning') {
    if (planning === 'queued' || planning === 'running') kind = 'generating';
    else if (planning === 'blocked') kind = 'failed';
    else kind = rows.length === 0 ? 'empty' : 'drafted';
  } else if (milestone.status === 'Building') {
    const blocked = rows.some((row) => row.blockedReason) || progress?.run?.status === 'failed' || progress?.run?.blockedReason;
    kind = blocked ? 'blocked' : 'building';
  } else if (milestone.status === 'Awaiting Go') {
    kind = 'awaiting';
  }
  if (!kind) return null;
  if (kind === 'generating' || kind === 'empty' || kind === 'failed' || kind === 'drafted' || kind === 'awaiting') {
    const base = fixtureLoopModel(kind);
    if (!base) return null;
    if (kind !== 'drafted' && kind !== 'awaiting') return { ...base, desktopStamp: undefined };
    const tasks = rows.map((row, index) => ({
      id: row.id,
      order: index + 1,
      title: row.name,
      draft: true,
    }));
    if (kind === 'awaiting') {
      const count = `${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'}`;
      return {
        ...base,
        desktopStamp: undefined,
        heading: count,
        subtitle: `Milestone · ${count}`,
        tasks,
        showTasks: tasks.length > 0,
      };
    }
    const drafted = `${tasks.length} drafted ${tasks.length === 1 ? 'task' : 'tasks'}`;
    return {
      ...base,
      desktopStamp: undefined,
      heading: drafted,
      subtitle: `Milestone · ${drafted}`,
      tasks,
      awaiting: tasks.length > 0 ? 'enabled' : 'disabled',
      awaitingReason: tasks.length > 0 ? undefined : LOOP_EMPTY_REASON,
    };
  }
  const agent = progress?.agent ?? 'claude_code';
  const cursor = agent === 'cursor';
  const runner = progress?.run?.runnerId;
  const current = progress?.tasks.find((task) => task.state === 'in_progress' || task.state === 'claimed') ?? progress?.tasks.find((task) => task.state === 'blocked');
  const done = (progress?.tasks ?? []).filter((task) => task.state === 'done').length;
  const total = progress?.tasks.length || rows.length;
  const blockedTask = (progress?.tasks ?? []).find((task) => task.state === 'blocked' || task.blockedReason);
  const number = prNumber(progress?.prUrl ?? milestone.prUrl);
  const branch = progress?.branch ?? milestone.branch;
  const tasks = (progress?.tasks ?? rows.map((row, index) => ({
    id: row.id,
    order: index + 1,
    title: row.name,
    state: buildTaskState(row),
    commit: row.commit ?? null,
    blockedReason: row.blockedReason ?? null,
    blockedCause: row.blockedCause ?? null,
  }))).map((task): LoopTask => {
    if (task.state === 'done') return { id: task.id, order: task.order, title: task.title, meta: task.commit ? `Done · ${task.commit}` : 'Done', done: true };
    if (task.state === 'blocked') {
      // A task a person moved to Blocked has no cause and no fix: it waits on them, not on a rerun.
      const cause = blockedCause(task.blockedCause);
      return {
        id: task.id,
        order: task.order,
        title: task.title,
        meta: `Blocked · ${task.blockedReason || 'the run stopped'}`,
        metaTone: 'danger' as const,
        ...(cause ? { fix: causeFix(cause) } : {}),
      };
    }
    if (task.state === 'in_progress' || task.state === 'claimed') {
      return { id: task.id, order: task.order, title: task.title, meta: cursor ? 'In progress · Cursor' : `In progress${runner ? ` · ${runner}` : ''}`, current: true };
    }
    return { id: task.id, order: task.order, title: task.title, meta: 'To do' };
  });
  const blockedCount = tasks.filter((task) => task.metaTone === 'danger').length;
  const activeCount = tasks.filter((task) => task.meta?.startsWith('In progress')).length;
  const todoCount = tasks.filter((task) => task.meta === 'To do').length;
  if (kind === 'blocked') {
    const who = cursor ? 'Cursor cloud agent' : `Claude Code runner${runner ? ` on ${runner}` : ''}`;
    const name = blockedTask?.title ?? current?.title ?? 'a task';
    const reason = blockedTask?.blockedReason || progress?.run?.blockedReason || milestone.planningBlockedReason;
    return {
      kind: 'blocked',
      eyebrow: 'BUILDING · BLOCKED',
      eyebrowTone: 'danger',
      heading: 'The run is blocked',
      body: reason && !/went quiet/i.test(reason) ? reason : `The ${who} stopped responding while building “${name}.”`,
      released: progress?.run?.endedAt ? `Released ${releasedStamp(progress.run.endedAt)}.` : undefined,
      prLabel: number ? `Open pull request · PR #${number}` : undefined,
      prUrl: progress?.prUrl ?? milestone.prUrl ?? undefined,
      branchLine: [branch, progress?.run?.lastSeenAt ? `last seen ${feedTime(progress.run.lastSeenAt)} ET` : null].filter(Boolean).join(' · ') || undefined,
      tasks,
      taskSummary: `${done} done · ${blockedCount} blocked · ${todoCount} to do`,
      showTasks: tasks.length > 0,
      addTask: true,
      addHint: true,
      awaiting: 'hidden',
      tryAgain: false,
      // Each Blocked task has its own Rerun. The card keeps one only when no task carries the block.
      retry: !tasks.some((task) => task.fix),
      subtitle: 'Milestone · Run blocked',
    };
  }
  return {
    kind: 'building',
    eyebrow: 'BUILDING',
    eyebrowTone: 'muted',
    heading: `${done} of ${total} tasks done`,
    body: current ? `Now building: ${current.title}` : 'Waiting for the next task.',
    agentLine: cursor ? 'Running with Cursor cloud agent' : `Running with Claude Code (on Peter’s Mac)${runner ? ` · ${runner}` : ''}`,
    prLabel: number ? `Open pull request · PR #${number}` : undefined,
    prUrl: progress?.prUrl ?? milestone.prUrl ?? undefined,
    branchLine: [branch, runner && !cursor ? runner : null, cursor ? 'Cursor cloud agent' : agent === 'claude_code' ? 'Claude Code' : null].filter(Boolean).join(' · ') || undefined,
    events: (progress?.events ?? []).slice(0, 3).map((event) => ({
      time: feedTime(event.at),
      type: event.type in FEED_LABEL ? FEED_LABEL[event.type as AgentEventType] : event.type.toUpperCase(),
      summary: event.summary,
    })),
    tasks,
    taskSummary: `${done} done · ${activeCount} in progress · ${blockedCount} blocked · ${todoCount} to do`.replace(' · 0 blocked', ''),
    showTasks: tasks.length > 0,
    addTask: true,
    addHint: true,
    awaiting: 'hidden',
    tryAgain: false,
    retry: false,
    subtitle: `Milestone · ${done} of ${total} tasks done`,
  };
}

/** Desktop reading of the page subtitle, including the 1440 stamp when the frame has one. */
export function loopSubtitle(model: LoopModel | null): string | null {
  if (!model?.subtitle) return null;
  return model.desktopStamp ? `${model.subtitle} · ${model.desktopStamp}` : model.subtitle;
}

/**
 * "Updated 5m ago" from a real time. Renders nothing on the server and on the
 * first client render, then reads the clock after mount, so the two renders
 * match. Re-reads once a minute. Shown from 1024px up, hidden at 390.
 */
export function UpdatedStamp({ at }: { at: number }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), UPDATED_STAMP_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const text = now == null ? null : updatedStampText(at, now);
  if (!text) return null;
  return (
    <span className="portal-detail-stamp" data-testid="milestone-updated-stamp">
      {` · ${text}`}
    </span>
  );
}

/**
 * The subtitle, with the stamp in a span that shows only from 1024px up.
 * `stamp` is fixed frame copy for a fixture capture. `updatedAt` is a live
 * milestone's real last-change time.
 */
export function loopSubtitleLine(text: string, stamp?: string, updatedAt?: number | null): ReactNode {
  if (stamp) {
    return (
      <>
        {text}
        <span className="portal-detail-stamp">{` · ${stamp}`}</span>
      </>
    );
  }
  if (typeof updatedAt !== 'number') return text;
  return (
    <>
      {text}
      <UpdatedStamp at={updatedAt} />
    </>
  );
}

export type LoopPageSubtitle = { text: string; updatedAt?: number };

/**
 * Page subtitle for a live milestone, "Milestone · [status]", and the time it
 * last changed. Fixture captures use the frame line instead.
 */
export function milestoneLoopSubtitle(milestone: MilestoneRoadmapView): LoopPageSubtitle | null {
  const rows = milestone.rows.flatMap((row) => [row, ...row.children]);
  const stamp = typeof milestone.updatedAt === 'number' ? { updatedAt: milestone.updatedAt } : {};
  if (milestone.status === 'Planning') {
    if (milestone.planning === 'queued' || milestone.planning === 'running') return { text: 'Milestone · Drafting tasks', ...stamp };
    if (milestone.planning === 'blocked') return { text: 'Milestone · Couldn’t draft tasks', ...stamp };
    if (rows.length === 0) return { text: 'Milestone · No tasks yet', ...stamp };
    const drafted = `${rows.length} drafted ${rows.length === 1 ? 'task' : 'tasks'}`;
    return { text: `Milestone · ${drafted}`, ...stamp };
  }
  if (milestone.status === 'Building') {
    if (rows.some((row) => row.blockedReason)) return { text: 'Milestone · Run blocked', ...stamp };
    return { text: `Milestone · ${milestone.doneCount} of ${rows.length} tasks done`, ...stamp };
  }
  return null;
}

/** The loop kinds whose Branch · PR holds Open in Mogbot (Figma Organism/Milestone loop 1158:41901). */
export function loopKindHoldsMogbot(kind: LoopKind): boolean {
  return kind === 'building' || kind === 'cursor' || kind === 'blocked';
}

/**
 * Whether the Overview's milestone loop shows Open in Mogbot for this
 * milestone, so the Overview does not show a second one. Mirrors when
 * MilestoneLoopLive renders a building, cursor or blocked card.
 */
export function loopHoldsMogbot(milestone: Pick<MilestoneRoadmapView, 'status'>, fixtures: boolean, loopPreview: string | null): boolean {
  if (loopPreview) {
    const fixture = fixtureLoopModel(loopPreview);
    return fixture != null && loopKindHoldsMogbot(fixture.kind);
  }
  return !fixtures && milestone.status === 'Building';
}

export function MilestoneLoopLive({
  milestone,
  staff,
  fixtures,
  hostSlug,
  actions,
  onStatus,
  loopPreview = null,
  onOpenTask,
}: {
  milestone: MilestoneRoadmapView;
  staff: boolean;
  fixtures: boolean;
  hostSlug?: string;
  actions?: MilestoneTaskActions;
  onStatus?: (status: 'Awaiting Go') => void;
  /** Fixture capture. Set after mount from `?loop=`. */
  loopPreview?: string | null;
  /** Opens a task in the task modal, where Answer and rerun is typed. */
  onOpenTask?: (taskId: string) => void;
}) {
  const fixture = loopPreview ? fixtureLoopModel(loopPreview) : null;
  const live = useSafeQuery<Progress | null>(
    api.agent.buildingProgress,
    staff && !fixtures && !fixture && (milestone.status === 'Building' || milestone.status === 'Planning')
      ? { milestoneId: milestone.id as Id<'milestones'>, hostSlug }
      : 'skip',
  );
  const regenerate = useMutation(api.agent.regeneratePlan);
  const retry = useMutation(api.agent.retryBlocked);
  const rerunTask = useMutation(api.agent.rerunTask);
  const setStatus = useMutation(api.milestones.setStatus);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!staff) return null;
  const model = fixture ?? (fixtures ? null : liveLoopModel(milestone, live.data ?? null));
  if (!model) return null;
  /** Runs a mutation and resolves true when it succeeded. */
  const run = (work: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    return work()
      .then(() => true)
      .catch((caught: unknown) => {
        setError(userFacingErrorMessage(caught, "Couldn't update the milestone."));
        return false;
      })
      .finally(() => setBusy(false));
  };
  return (
    <>
      <MilestoneLoopView
        model={model}
        busy={busy}
        mogbot={milestone.mogbotUrl ? { url: milestone.mogbotUrl, runActive: milestone.runActive === true } : null}
        onAwaiting={() => {
          if (fixtures) {
            onStatus?.('Awaiting Go');
            return;
          }
          run(() => setStatus({ hostSlug, milestoneId: milestone.id as Id<'milestones'>, status: 'Awaiting Go', expectedStatus: 'Planning' }));
        }}
        onTryAgain={() => {
          if (fixtures) return;
          run(() => regenerate({ hostSlug, milestoneId: milestone.id as Id<'milestones'> }));
        }}
        onRegenerate={() => {
          if (fixtures) return;
          run(() => regenerate({ hostSlug, milestoneId: milestone.id as Id<'milestones'> }));
        }}
        onRetry={() => {
          if (fixtures) return;
          run(() => retry({ hostSlug, milestoneId: milestone.id as Id<'milestones'> }));
        }}
        onFix={(task) => {
          if (fixtures) return;
          if (task.fix === 'answer' && onOpenTask) {
            requestTroubleshootFocus(task.id);
            onOpenTask(task.id);
            return;
          }
          run(() => rerunTask({ hostSlug, taskId: task.id as Id<'tasks'> }));
        }}
        onAdd={
          actions
            ? (title) => {
                if (fixtures) return Promise.resolve(true);
                return run(() => actions.addTask({ hostSlug, milestoneId: milestone.id as Id<'milestones'>, title }));
              }
            : undefined
        }
        onRename={
          actions
            ? (id, title) => {
                if (fixtures) return;
                run(() => actions.editTask({ hostSlug, milestoneId: milestone.id as Id<'milestones'>, taskId: id as Id<'tasks'>, title }));
              }
            : undefined
        }
      />
      {error ? <p style={{ margin: 0, fontSize: 13, color: 'var(--danger)' }}>{error}</p> : null}
    </>
  );
}
