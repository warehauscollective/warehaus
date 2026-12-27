'use client';

import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { useMutation } from 'convex/react';
import { TAB_PILL_HOST, TabPanelFade, TabPill, useTabDirection, useTabPillId } from '@/components/ui/tabMotion';
import { api } from '@convex/_generated/api';
import type { Id } from '@convex/_generated/dataModel';
import { BRIEF_FIELDS, CONTEXT_LIMITS, type BriefFieldKey, type ContextView } from '@convex/_lib/projectContext';
import { userFacingErrorMessage } from '@convex/_lib/userFacingError';
import type { SourceLink } from '@convex/_lib/sourceLinks';
import { designSystemView } from '@convex/_lib/agentContext';
import { SourceLinkKindTag, sourceLinkHost } from './ProjectSourceLinks';
import { OutlineButton, PrimaryButton } from '@/components/ui/primitives';
import { useSafeQuery } from '@/hooks/useSafeQuery';
import {
  FIXTURE_PROJECT_CONTEXT,
  briefMeta,
  contextDate,
  contextSubTabs,
  countMeta,
  type ContextSubTab,
} from '@/lib/data/projectContextView';
import { FieldLabel, Panel, fieldStyle } from './milestoneChrome';
import { ReadingWidth } from '@/components/layout/PageWidth';

export type ProjectContextState = {
  view: ContextView | null;
  loading: boolean;
  error: string | null;
};

/**
 * Staff read of one project's context. Clients never run this query: the
 * context is staff only, and a client sees the Resources section alone.
 */
export function useProjectContext(input: {
  projectId: string;
  staff: boolean;
  fixtures: boolean;
  live: boolean;
  hostSlug?: string;
}): ProjectContextState {
  const query = useSafeQuery<ContextView>(
    api.projectContext.get,
    input.live && input.staff && !input.fixtures
      ? { projectId: input.projectId as Id<'projects'>, hostSlug: input.hostSlug }
      : 'skip',
  );
  if (!input.staff) return { view: null, loading: false, error: null };
  if (input.fixtures) return { view: FIXTURE_PROJECT_CONTEXT, loading: false, error: null };
  return { view: query.data ?? null, loading: query.loading, error: query.error };
}

const chipStyle = {
  boxSizing: 'border-box',
  height: 27,
  padding: '4px 12px',
  borderRadius: 999,
  background: 'var(--surface-2)',
  border: '1px solid var(--border)',
  color: 'var(--muted)',
  fontSize: 11,
  lineHeight: '17px',
  whiteSpace: 'nowrap',
} as const;

function ContextChip({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <span data-testid={testId} className="ds-mono inline-flex shrink-0 items-center" style={chipStyle}>
      {children}
    </span>
  );
}

/** Shown under the project title while no brief field is set. Staff only. */
export function ContextIncompleteChip() {
  return (
    <div className="flex">
      <ContextChip testId="context-incomplete">Context incomplete</ContextChip>
    </div>
  );
}

function SubTabRow({
  tabs,
  active,
  onChange,
}: {
  tabs: { id: ContextSubTab; label: string }[];
  active: ContextSubTab;
  onChange: (id: ContextSubTab) => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const index = tabs.findIndex((tab) => tab.id === active);
    const next = tabs[(index + step + tabs.length) % tabs.length];
    onChange(next.id);
    event.currentTarget.querySelector<HTMLButtonElement>(`#context-tab-${next.id}`)?.focus();
  };
  const pillId = useTabPillId('context');
  return (
    <div
      role="tablist"
      aria-label="Context sections"
      data-testid="context-sections"
      onKeyDown={onKeyDown}
      className="flex gap-[18px] overflow-x-auto lg:gap-7"
      style={{ borderBottom: '1px solid var(--border)' }}
    >
      {tabs.map((tab) => {
        const selected = tab.id === active;
        return (
          <button
            key={tab.id}
            id={`context-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={`context-panel-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            className={`shrink-0 ${TAB_PILL_HOST}`}
            style={{
              padding: '0 0 10px',
              marginBottom: -1,
              background: 'transparent',
              border: 0,
              borderBottom: '2px solid transparent',
              color: selected ? 'var(--fg)' : 'var(--muted)',
              fontFamily: 'var(--font-body)',
              fontSize: 14,
              lineHeight: '21px',
              whiteSpace: 'nowrap',
              cursor: 'pointer',
            }}
          >
            {/* The underline slides between tabs; it sits on the 2px bottom edge. */}
            {selected ? (
              <TabPill layoutId={pillId} style={{ top: 'auto', bottom: -2, height: 2, borderRadius: 0, background: 'var(--fg)' }} />
            ) : null}
            <span>{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}

const muted = { fontSize: 14, lineHeight: '21px', color: 'var(--muted)' } as const;
const meta = { fontSize: 12, lineHeight: '18px', color: 'var(--muted)' } as const;
const rule = { borderTop: '1px solid var(--border)', paddingTop: 16 } as const;

function SectionHeader({ label, note }: { label: string; note: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <FieldLabel>{label}</FieldLabel>
      <p style={meta}>{note}</p>
    </div>
  );
}

function BriefSection({
  view,
  project,
  fixtures,
  hostSlug,
}: {
  view: ContextView;
  project: { id: string };
  fixtures: boolean;
  hostSlug?: string;
}) {
  const saveBrief = useMutation(api.projectContext.saveBrief);
  const [draft, setDraft] = useState<Record<BriefFieldKey, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = view.summary.briefFieldsSet > 0;

  const open = () => {
    setError(null);
    setDraft(Object.fromEntries(view.brief.map((field) => [field.key, field.body])) as Record<BriefFieldKey, string>);
  };
  const save = async () => {
    if (!draft) return;
    if (fixtures) {
      setDraft(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveBrief({ projectId: project.id as Id<'projects'>, hostSlug, ...draft });
      setDraft(null);
    } catch (err) {
      setError(userFacingErrorMessage(err, 'The brief was not saved. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  if (draft) {
    return (
      <Panel testId="context-brief">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <SectionHeader label="BRIEF" note="Editing" />
          {BRIEF_FIELDS.map((field) => (
            <label key={field.key} className="flex flex-col gap-1">
              <span style={meta}>{field.label}</span>
              <textarea
                rows={2}
                maxLength={CONTEXT_LIMITS.briefField}
                value={draft[field.key]}
                onChange={(event) => setDraft({ ...draft, [field.key]: event.target.value })}
                style={{ ...fieldStyle, resize: 'vertical' }}
              />
            </label>
          ))}
          {error ? (
            <p role="alert" style={{ fontSize: 14, color: 'var(--danger-text)' }}>
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <PrimaryButton type="submit" loading={busy}>
              {busy ? 'Saving' : 'Save brief'}
            </PrimaryButton>
            <OutlineButton onClick={() => setDraft(null)} disabled={busy}>
              Cancel
            </OutlineButton>
          </div>
        </form>
      </Panel>
    );
  }

  return (
    <Panel testId="context-brief">
      <div className="flex flex-col gap-4">
        <SectionHeader label="BRIEF" note={briefMeta(view)} />
        {started ? (
          view.brief
            .filter((field) => field.body !== '')
            .map((field) => (
              <div key={field.key} className="flex flex-col gap-1">
                <p style={meta}>{field.label}</p>
                <p style={{ ...muted, whiteSpace: 'pre-wrap' }}>{field.body}</p>
              </div>
            ))
        ) : (
          <p style={muted}>No brief yet. Start a grilling session in Grok or Claude to settle what this project is.</p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <OutlineButton onClick={open} testId="context-edit-brief">
            {started ? 'Edit brief' : 'Write brief'}
          </OutlineButton>
          <ContextChip>Staff only</ContextChip>
        </div>
      </div>
    </Panel>
  );
}

export const DESIGN_SYSTEM_FROM_DETAILS = 'From Project details';
export const DESIGN_SYSTEM_MARKED_NOTE = 'Marked on Project details. Design tasks, the planner and the design check work in this file.';
export const DESIGN_SYSTEM_PICK_NOTE =
  'No Figma link is marked as the design system file. Design tasks are given the list of Figma links until staff mark one on Project details.';
export const DESIGN_SYSTEM_NONE_NOTE =
  'This project has no Figma source link yet. Add the design system file on Project details and mark it there.';
export const CHANGE_ON_DETAILS = 'Change on Project details';
export const PICK_ON_DETAILS = 'Pick on Project details';

/**
 * The project's one Figma design-system file (ADR-0012): the Figma source link
 * staff mark on Project Details. Read-only here, with a way to Project
 * Details. Design tasks and the planner are given this link. Staff only.
 */
export function DesignSystemSection({
  view,
  sourceLinks,
  onOpenDetails,
}: {
  view: ContextView;
  sourceLinks?: readonly SourceLink[];
  onOpenDetails?: () => void;
}) {
  // The Agent context module's one design-system rule (ADR-0016): the live
  // read carries it; fixtures and a bare view work it out from the links.
  const designSystem = view.designSystem ?? designSystemView(sourceLinks, sourceLinks ?? []);
  const url = designSystem.marked?.url ?? null;
  const name = designSystem.marked?.name ?? null;
  const hasFigma = designSystem.figma.length > 0;
  const note = url ? DESIGN_SYSTEM_MARKED_NOTE : hasFigma ? DESIGN_SYSTEM_PICK_NOTE : DESIGN_SYSTEM_NONE_NOTE;
  return (
    <Panel testId="context-design-system">
      <div className="flex flex-col gap-4">
        <SectionHeader label="DESIGN SYSTEM (FIGMA)" note={url ? DESIGN_SYSTEM_FROM_DETAILS : 'Not set'} />
        {url ? (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            data-testid="context-design-system-link"
            className="flex min-w-0 items-center gap-3"
            style={{
              padding: '12px 16px',
              borderRadius: 12,
              border: '1px solid var(--border)',
              color: 'var(--fg)',
              textDecoration: 'none',
            }}
          >
            <SourceLinkKindTag kind="figma" />
            <span className="flex min-w-0 flex-col">
              <span style={{ fontSize: 15, lineHeight: '23px', fontWeight: 500, overflowWrap: 'anywhere' }}>{name ?? url}</span>
              <span className="ds-mono" style={{ ...meta, fontSize: 11, lineHeight: '17px', overflowWrap: 'anywhere' }}>
                {sourceLinkHost(url)}
              </span>
            </span>
          </a>
        ) : null}
        <p style={muted} data-testid="context-design-system-note">
          {note}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          {onOpenDetails ? (
            <OutlineButton onClick={onOpenDetails} testId="context-design-system-open-details">
              {url ? CHANGE_ON_DETAILS : PICK_ON_DETAILS}
            </OutlineButton>
          ) : null}
          <ContextChip>Staff only</ContextChip>
        </div>
      </div>
    </Panel>
  );
}

function GlossarySection({ view }: { view: ContextView }) {
  return (
    <Panel testId="context-glossary">
      <div className="flex flex-col gap-4">
        <SectionHeader label="GLOSSARY" note={countMeta(view.terms.length, 'term', 'terms', 'No terms')} />
        {view.terms.length === 0 ? (
          <p style={muted}>No terms yet. They are added as grilling settles them.</p>
        ) : (
          <dl className="flex flex-col gap-4">
            {view.terms.map((row) => (
              <div key={row.term} className="flex flex-col gap-1 lg:flex-row lg:gap-6" style={rule}>
                <dt className="shrink-0 lg:w-[200px]" style={{ fontSize: 14, lineHeight: '21px', fontWeight: 500, color: 'var(--fg)' }}>
                  {row.term}
                </dt>
                <dd className="min-w-0 flex-1" style={{ ...muted, whiteSpace: 'pre-wrap' }}>
                  {row.definition}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </Panel>
  );
}

function DecisionsSection({ view }: { view: ContextView }) {
  return (
    <Panel testId="context-decisions">
      <div className="flex flex-col gap-4">
        <SectionHeader label="DECISIONS" note={countMeta(view.decisions.length, 'recorded', 'recorded', 'None')} />
        {view.decisions.length === 0 ? (
          <p style={muted}>No decisions recorded. Hard-to-reverse choices land here.</p>
        ) : (
          <ol className="flex flex-col gap-4">
            {view.decisions.map((row) => (
              <li key={row.id} className="flex flex-col gap-1 lg:flex-row lg:items-baseline lg:gap-4" style={rule}>
                <span className="ds-mono shrink-0" style={{ fontSize: 11, lineHeight: '17px', color: 'var(--muted)' }}>
                  {row.id}
                  <span className="lg:hidden"> · {contextDate(row.recordedAt)}</span>
                </span>
                <span className="min-w-0 flex-1">
                  <span style={{ ...muted, display: 'block' }}>{row.title}</span>
                  {row.body ? (
                    <span style={{ ...meta, display: 'block', marginTop: 4, whiteSpace: 'pre-wrap' }}>{row.body}</span>
                  ) : null}
                </span>
                <span className="hidden shrink-0 lg:inline" style={meta}>
                  {contextDate(row.recordedAt)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Panel>
  );
}

/**
 * The project Context tab. Staff get four sub-tabs: Brief, Glossary, Decisions,
 * Resources. A client gets the resources alone, with no sub-tabs.
 */
export function ProjectContextTab({
  project,
  staff,
  fixtures,
  hostSlug,
  context,
  resources,
  onOpenDetails,
}: {
  project: { id: string; name: string; sourceLinks?: readonly SourceLink[] };
  staff: boolean;
  fixtures: boolean;
  hostSlug?: string;
  context: ProjectContextState;
  resources: ReactNode;
  /** Opens the Project details tab, where staff mark the design-system file. */
  onOpenDetails?: () => void;
}) {
  const [tab, setTab] = useState<ContextSubTab>('brief');
  const { view } = context;
  const subTabs = contextSubTabs(view);
  const direction = useTabDirection(subTabs.findIndex((item) => item.id === tab));
  if (!staff) return <>{resources}</>;
  const section = () => {
    if (tab === 'resources') return resources;
    if (context.error) {
      return (
        <Panel>
          <p role="alert" style={{ fontSize: 14, color: 'var(--danger-text)' }}>
            Context could not load. Resources are still available.
          </p>
        </Panel>
      );
    }
    if (!view) return <p style={muted}>{context.loading ? 'Loading context' : 'Context is not available yet.'}</p>;
    if (tab === 'brief') {
      return (
        <ReadingWidth>
          <div className="flex flex-col gap-6">
            <BriefSection view={view} project={project} fixtures={fixtures} hostSlug={hostSlug} />
            <DesignSystemSection view={view} sourceLinks={project.sourceLinks} onOpenDetails={onOpenDetails} />
          </div>
        </ReadingWidth>
      );
    }
    if (tab === 'glossary') return <GlossarySection view={view} />;
    return <DecisionsSection view={view} />;
  };
  return (
    <div className="flex flex-col gap-6" data-testid="project-context">
      <SubTabRow tabs={subTabs} active={tab} onChange={setTab} />
      <TabPanelFade
        panelKey={tab}
        direction={direction}
        role="tabpanel"
        id={`context-panel-${tab}`}
        aria-labelledby={`context-tab-${tab}`}
      >
        {section()}
      </TabPanelFade>
    </div>
  );
}
