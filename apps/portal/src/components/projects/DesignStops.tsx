'use client';

import { useState, type ReactNode } from 'react';
import { peterMayApproveDesign, publishStopShows } from '@convex/_lib/designApproval';
import { affectsLine, PARTS_UNKNOWN_LINE, publishSummary, type FigmaLinkView, type LibraryPart } from '@convex/_lib/designPublish';
import { isSetupTask } from '@convex/_lib/designGate';
import type { MilestoneRoadmapView } from '@convex/_lib/milestones';
import { userFacingErrorMessage } from '@convex/_lib/userFacingError';
import { OutlineButton, PrimaryButton } from '@/components/ui/primitives';
import { DesignChangesDialog, type DesignChangesInput } from './DesignChangesDialog';

/**
 * The two places design work waits on Peter (ADR-0018): publish the design
 * system, then approve the designs. Figma: Warehaus Studio App, Projects
 * Pages, section 1654:11164.
 */

export const PUBLISH_WAITING_LINE = 'WAITING FOR PETER TO PUBLISH';
export const PUBLISH_ERROR = 'Couldn’t save Published. Nothing changed. Try again.';
const APPROVE_ERROR = 'Couldn’t save your approval. Nothing changed. Try again.';

type DesignChanges = (input: DesignChangesInput) => Promise<unknown>;

/** The tasks Request design changes can revise: at the publish stop, the ones that changed the library. */
export function designChangeTasks(milestone: Pick<MilestoneRoadmapView, 'rows' | 'designGate'>): { id: string; name: string }[] {
  const design = milestone.rows.filter((row) => row.kind === 'design');
  const library = design.filter((row) => row.designStep === 'system' || isSetupTask(row));
  const rows = milestone.designGate?.publishPending && library.length > 0 ? library : design;
  return rows.map((row) => ({ id: row.id, name: row.name }));
}

/** One press that saves at once, with its busy state and error. */
function usePress(run: (() => Promise<unknown>) | undefined, fallback: string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const press = () => {
    if (!run || busy) return;
    setBusy(true);
    setError(null);
    void run()
      .catch((err) => setError(userFacingErrorMessage(err, fallback)))
      .finally(() => setBusy(false));
  };
  return { busy, error, press };
}

/** Peter's two buttons at a stop: the press that moves it on, and Request design changes. */
function StopActions({
  milestone,
  label,
  testId,
  onPress,
  fallback,
  onRequestDesignChanges,
  narrow,
  cover = false,
  className,
}: {
  milestone: MilestoneRoadmapView;
  label: string;
  testId: string;
  onPress?: () => Promise<unknown>;
  fallback: string;
  onRequestDesignChanges?: DesignChanges;
  narrow: boolean;
  cover?: boolean;
  className: string;
}) {
  const [changesOpen, setChangesOpen] = useState(false);
  const { busy, error, press } = usePress(onPress, fallback);
  return (
    <>
      <div className="flex min-w-0 flex-col gap-2">
        <div className={className}>
          {/* The button keeps room for its spinner, so 8 here reads as the 16 in Figma. */}
          <PrimaryButton testId={testId} height={42} paddingInline={8} loading={busy} onClick={press}>
            {label}
          </PrimaryButton>
          {onRequestDesignChanges ? (
            <OutlineButton testId={`${testId}-changes`} nowrap height={42} paddingInline={16} disabled={busy} onClick={() => setChangesOpen(true)}>
              Request design changes
            </OutlineButton>
          ) : null}
        </div>
        {error ? (
          <p role="alert" data-testid={`${testId}-error`} style={{ margin: 0, color: 'var(--danger-text)', fontSize: 13, lineHeight: '18px' }}>
            {error}
          </p>
        ) : null}
      </div>
      {changesOpen && onRequestDesignChanges ? (
        <DesignChangesDialog
          designTasks={designChangeTasks(milestone)}
          onSend={onRequestDesignChanges}
          onClose={() => setChangesOpen(false)}
          narrow={narrow}
          cover={cover}
        />
      ) : null}
    </>
  );
}

/** The publish stop on the milestone tile, under its link row. Staff see the line; Peter gets the buttons. */
export function TilePublishStop({
  milestone,
  staff,
  isPeter,
  narrow,
  cover,
  onPublished,
  onRequestDesignChanges,
}: {
  milestone: MilestoneRoadmapView;
  staff: boolean;
  isPeter: boolean;
  narrow: boolean;
  cover?: boolean;
  onPublished?: () => Promise<unknown>;
  onRequestDesignChanges?: DesignChanges;
}) {
  if (!milestone.designPublish || !publishStopShows({ staff, status: milestone.status, gate: milestone.designGate })) return null;
  return (
    <div
      data-testid="tile-publish-stop"
      className={narrow ? 'flex w-full flex-col gap-4' : 'flex w-full flex-col gap-4 md:flex-row md:flex-wrap md:items-center md:justify-between'}
      style={{ borderTop: '1px solid var(--border)', paddingTop: 16 }}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <p className="ds-mono" style={{ margin: 0, fontSize: 11, lineHeight: '14px', fontWeight: 500, color: 'var(--warning)' }}>
          {PUBLISH_WAITING_LINE}
        </p>
        <p data-testid="tile-publish-summary" style={{ margin: 0, fontSize: 14, lineHeight: '21px', color: 'var(--fg)' }}>
          {publishSummary(milestone.designPublish)}
        </p>
      </div>
      {isPeter ? (
        <StopActions
          milestone={milestone}
          label="Published"
          testId="tile-published"
          onPress={onPublished}
          fallback={PUBLISH_ERROR}
          onRequestDesignChanges={onRequestDesignChanges}
          narrow={narrow}
          cover={cover}
          className="flex flex-wrap items-center gap-2"
        />
      ) : null}
    </div>
  );
}

const PART_BADGES: Record<LibraryPart['change'], { label: string; color: string; border: string; background: string }> = {
  new: { label: 'NEW', color: 'var(--success-text)', border: 'var(--success-text)', background: 'transparent' },
  changed: { label: 'CHANGED', color: 'var(--fg)', border: 'var(--border)', background: 'transparent' },
  breaking: {
    label: 'BREAKING',
    color: 'var(--danger-text)',
    border: 'var(--danger)',
    background: 'color-mix(in srgb, var(--danger) 16%, transparent)',
  },
};

const rowStyle = { border: '1px solid var(--border)', borderRadius: 8, background: 'var(--surface)', padding: '12px 16px' } as const;
const nameStyle = { fontSize: 14, lineHeight: '20px', fontWeight: 500, color: 'var(--fg)', overflowWrap: 'anywhere' } as const;
const metaStyle = { margin: 0, fontSize: 12, lineHeight: '18px', color: 'var(--muted)', overflowWrap: 'anywhere' } as const;

function PartRow({ part }: { part: LibraryPart }) {
  const badge = PART_BADGES[part.change];
  const meta = [part.layer, part.note].filter(Boolean).join(' · ');
  const affects = part.change === 'breaking' ? affectsLine(part.affects) : null;
  return (
    <li data-testid="publish-part" className="flex flex-col gap-1" style={rowStyle}>
      <span className="flex flex-col items-start gap-1 md:flex-row md:items-center md:gap-3">
        <span style={nameStyle}>{part.name}</span>
        <span
          className="ds-mono"
          style={{
            boxSizing: 'border-box',
            display: 'inline-flex',
            alignItems: 'center',
            height: 24,
            padding: '4px 10px',
            borderRadius: 999,
            border: `1px solid ${badge.border}`,
            background: badge.background,
            color: badge.color,
            fontSize: 11,
            lineHeight: '14px',
            fontWeight: 500,
          }}
        >
          {badge.label}
        </span>
      </span>
      {meta ? <p style={metaStyle}>{meta}</p> : null}
      {affects ? <p style={{ ...metaStyle, fontSize: 13 }}>{affects}</p> : null}
    </li>
  );
}

function StopCard({ status, title, line, testId, children }: { status: string; title: string; line: string; testId: string; children?: ReactNode }) {
  return (
    <section
      data-testid={testId}
      className="flex flex-col gap-4 px-6 py-6 md:px-7"
      style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--panel-radius, 12px)' }}
    >
      <div className="flex flex-col" style={{ gap: 6 }}>
        <p className="ds-mono" style={{ margin: 0, fontSize: 11, lineHeight: '14px', fontWeight: 500, textTransform: 'uppercase', color: 'var(--warning)' }}>
          {status} · Waiting for Peter
        </p>
        <h2 style={{ margin: 0, fontSize: 18, lineHeight: '23px', fontWeight: 600 }}>{title}</h2>
        <p style={{ margin: 0, fontSize: 14, lineHeight: '18px', color: 'var(--muted)' }}>{line}</p>
      </div>
      {children}
    </section>
  );
}

/** The milestone page's panel for whichever design stop waits on Peter. Null when neither does. */
export function MilestoneDesignStop({
  milestone,
  staff,
  isPeter,
  narrow,
  onPublished,
  onApproveDesign,
  onRequestDesignChanges,
}: {
  milestone: MilestoneRoadmapView;
  staff: boolean;
  isPeter: boolean;
  narrow: boolean;
  onPublished?: () => Promise<unknown>;
  onApproveDesign?: () => Promise<unknown>;
  onRequestDesignChanges?: DesignChanges;
}) {
  const gate = milestone.designGate;
  const publish = milestone.designPublish;
  const actions = 'flex flex-col items-start gap-2 md:flex-row md:items-center';
  if (publish && publishStopShows({ staff, status: milestone.status, gate })) {
    return (
      <StopCard
        testId="milestone-publish-stop"
        status={milestone.status}
        title={isPeter ? 'Publish the design system' : 'Waiting for Peter to publish'}
        line={
          isPeter
            ? 'Publish these parts in Figma, then press Published. Screens tasks start after that.'
            : 'Peter publishes these parts in Figma. Screens tasks start after that.'
        }
      >
        {publish.parts.length > 0 ? (
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {publish.parts.map((part) => (
              <PartRow key={`${part.layer}/${part.name}`} part={part} />
            ))}
          </ul>
        ) : (
          <p style={metaStyle}>{PARTS_UNKNOWN_LINE}</p>
        )}
        {isPeter ? (
          <StopActions
            milestone={milestone}
            label="Published"
            testId="milestone-published"
            onPress={onPublished}
            fallback={PUBLISH_ERROR}
            onRequestDesignChanges={onRequestDesignChanges}
            narrow={narrow}
            className={actions}
          />
        ) : null}
      </StopCard>
    );
  }
  const setup = gate?.setupLocked === true;
  const ready = setup ? (gate?.openSetup ?? 0) === 0 : gate?.phase === 'design-approval';
  if (!ready || !peterMayApproveDesign({ staff, isPeter, status: milestone.status, designApprovedAt: milestone.designApprovedAt, gate })) return null;
  return (
    <StopCard
      testId="milestone-approve-stop"
      status={milestone.status}
      title={setup ? 'Approve the design system' : 'Approve the designs'}
      line={
        setup
          ? 'The design system is set up. Other tasks stay locked until you approve.'
          : 'The screens are ready to review. Build tasks stay locked until you approve.'
      }
    >
      <StopActions
        milestone={milestone}
        label="Approve designs"
        testId="milestone-approve-designs"
        onPress={onApproveDesign}
        fallback={APPROVE_ERROR}
        onRequestDesignChanges={onRequestDesignChanges}
        narrow={narrow}
        className={actions}
      />
    </StopCard>
  );
}

const FILE_GROUPS: { file: FigmaLinkView['file']; label: string }[] = [
  { file: 'screens', label: 'App screens' },
  { file: 'system', label: 'Design system' },
  { file: null, label: 'Other' },
];

/** The panel shows once a link's file is known. Before that the Details panel lists the links, as it did. */
export function showsFigmaLinksPanel(links: readonly FigmaLinkView[] | undefined): boolean {
  return (links ?? []).some((link) => link.file != null);
}

/** The milestone's section links, grouped by Figma file. Staff only: the query sends clients none. */
export function FigmaLinksPanel({ links }: { links?: readonly FigmaLinkView[] }) {
  if (!links || !showsFigmaLinksPanel(links)) return null;
  return (
    <section
      data-testid="milestone-figma-links"
      className="flex flex-col gap-4"
      style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--panel-radius, 12px)', padding: 20 }}
    >
      <div className="flex items-center justify-between gap-4">
        <h2 className="ds-mono" style={{ margin: 0, fontSize: 11, lineHeight: '17px', fontWeight: 400, color: 'var(--muted)' }}>
          FIGMA LINKS
        </h2>
        <p style={metaStyle}>{links.length === 1 ? '1 section' : `${links.length} sections`}</p>
      </div>
      {FILE_GROUPS.map(({ file, label }) => {
        const group = links.filter((link) => link.file === file);
        if (group.length === 0) return null;
        return (
          <div key={label} className="flex flex-col gap-4">
            <h3 style={{ ...metaStyle, fontWeight: 400 }}>{label}</h3>
            <ul className="m-0 flex list-none flex-col gap-4 p-0">
              {group.map((link) => (
                <li key={link.url}>
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noreferrer"
                    data-testid="milestone-figma-link"
                    className="flex flex-col gap-1"
                    style={{ ...rowStyle, textDecoration: 'none' }}
                  >
                    <span style={nameStyle}>{link.label}</span>
                    {link.detail ? <span style={metaStyle}>{link.detail}</span> : null}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
