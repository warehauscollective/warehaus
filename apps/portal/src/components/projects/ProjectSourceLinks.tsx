'use client';

import { Icon } from '@/components/ui/Icon';
import { useState, type CSSProperties, type FormEvent } from 'react';
import { useMutation } from 'convex/react';
import { api } from '@convex/_generated/api';
import type { Id } from '@convex/_generated/dataModel';
import {
  SOURCE_LINK_LIMIT,
  SOURCE_LINK_LIMIT_REACHED,
  SOURCE_LINK_NAME_MAX,
  SOURCE_LINK_NOTE_MAX,
  SOURCE_LINK_URL_INVALID,
  designSystemLink,
  keepDesignSystemMark,
  markDesignSystemLink,
  moveSourceLink,
  normalizeSourceLink,
  type SourceLink,
  type SourceLinkInput,
  type SourceLinkKind,
} from '@convex/_lib/sourceLinks';
import { userFacingErrorMessage } from '@convex/_lib/userFacingError';
import { PortalModal } from '@/components/ui/PortalModal';
import { OutlineButton, PrimaryButton } from '@/components/ui/primitives';
import { useMaxWidth } from '@/lib/design/useMaxWidth';

export const SOURCE_LINKS_LABEL = 'SOURCE LINKS';
export const SOURCE_LINKS_HELP =
  'The Figma files and docs this project’s work reads from. The first link is the main source. Design tasks work in the Figma file marked Design system.';
export const SOURCE_LINKS_EMPTY = 'No source links yet.';
export const SOURCE_LINKS_EMPTY_STAFF = 'Add the Figma files and docs that runners and staff should read first.';
export const MAIN_SOURCE = 'Main source';
export const ADD_SOURCE_LINK = 'Add source link';
export const SOURCE_LINK_SAVE_ERROR = 'Couldn’t save the source link. Nothing changed.';
export const SOURCE_LINK_REMOVE_ERROR = 'Couldn’t remove the source link. Nothing changed.';
export const SOURCE_LINK_MOVE_ERROR = 'Couldn’t reorder the source links. Nothing changed.';
export const REMOVE_TITLE = 'Remove source link?';
export const REMOVE_BODY = 'Runners and staff stop seeing it as a source for this project.';
export const NOTE_PLACEHOLDER = 'What it is the source for';
export const DESIGN_SYSTEM = 'Design system';
export const MARK_DESIGN_SYSTEM = 'Mark as design system';
export const UNMARK_DESIGN_SYSTEM = 'Unmark';
export const SOURCE_LINK_MARK_ERROR = 'Couldn’t change the design system file. Nothing changed.';
export const PICK_DESIGN_SYSTEM_TITLE = 'Pick the design system file';
export const PICK_DESIGN_SYSTEM_BODY =
  'No Figma link is marked as the design system file. Design tasks are given the list of Figma links until you mark the one they should work in.';

/** True when the project has Figma links but none is marked as the design-system file. */
export function needsDesignSystemPick(links: readonly SourceLink[]): boolean {
  return links.some((link) => link.kind === 'figma') && designSystemLink(links) == null;
}

export const KIND_LABEL: Record<SourceLinkKind, string> = { figma: 'Figma', doc: 'Doc', other: 'Other' };
const KINDS: readonly SourceLinkKind[] = ['figma', 'doc', 'other'];

export type SourceLinkHandlers = {
  onAdd: (input: SourceLinkInput) => Promise<void>;
  onUpdate: (id: string, input: SourceLinkInput) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onReorder: (ids: string[]) => Promise<void>;
  /** Marks one Figma link as the design-system file; null clears the mark. */
  onSetDesignSystem: (id: string | null) => Promise<void>;
};

export type SourceLinkFieldErrors = { url?: string; name?: string };

/** Which field a typed link fails on, or the normalized input to save. */
export function sourceLinkDraftDecision(
  draft: SourceLinkInput,
): { ok: true; input: SourceLinkInput } | { ok: false; errors: SourceLinkFieldErrors } {
  const result = normalizeSourceLink(draft);
  if (result.ok) return { ok: true, input: { ...result.link, note: result.link.note ?? null } };
  const errors: SourceLinkFieldErrors = {};
  if (result.error === SOURCE_LINK_URL_INVALID) errors.url = result.error;
  else errors.name = result.error;
  // Show a missing name too when the URL is the first failure.
  if (errors.url && !draft.name.trim()) {
    const named = normalizeSourceLink({ ...draft, url: 'https://example.com' });
    if (!named.ok) errors.name = named.error;
  }
  return { ok: false, errors };
}

/** The host shown under a link, without www. */
export function sourceLinkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

const eyebrow: CSSProperties = { margin: 0, fontSize: 10, lineHeight: '15px', letterSpacing: '0.8px', color: 'var(--muted)' };
const muted13: CSSProperties = { margin: 0, fontSize: 13, lineHeight: '20px', color: 'var(--muted)' };
const errorText: CSSProperties = { margin: 0, fontSize: 13, lineHeight: '20px', color: 'var(--danger-text)' };

const iconButton: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 32,
  height: 32,
  borderRadius: 8,
  border: '1px solid var(--border)',
  background: 'transparent',
  color: 'var(--muted)',
  cursor: 'pointer',
  flexShrink: 0,
};

const inputStyle = (invalid: boolean): CSSProperties => ({
  width: '100%',
  border: invalid ? '1px solid var(--danger)' : '1px solid var(--border)',
  borderRadius: 10,
  background: 'var(--surface-2)',
  color: 'var(--fg)',
  padding: '10px 12px',
  fontSize: 14,
  lineHeight: '21px',
});

const textButton: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: 32,
  padding: '0 10px',
  borderRadius: 8,
  border: 0,
  background: 'transparent',
  color: 'var(--muted)',
  fontSize: 14,
  lineHeight: '21px',
  whiteSpace: 'nowrap',
  cursor: 'pointer',
  flexShrink: 0,
};

const badge: CSSProperties = {
  fontSize: 10,
  lineHeight: '15px',
  letterSpacing: '0.8px',
  textTransform: 'uppercase',
  borderRadius: 6,
  padding: '2px 6px',
};

const focusRing =
  'focus-visible:[--tw-outline-style:solid] focus-visible:outline-2 focus-visible:outline-[var(--info)] focus-visible:outline-offset-2';

export function SourceLinkKindTag({ kind }: { kind: SourceLinkKind }) {
  return (
    <span
      data-testid="source-link-kind"
      className="ds-mono"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        flexShrink: 0,
        border: '1px solid var(--border)',
        borderRadius: 6,
        padding: '2px 6px',
        fontSize: 10,
        lineHeight: '15px',
        letterSpacing: '0.8px',
        textTransform: 'uppercase',
        color: 'var(--muted)',
      }}
    >
      {kind === 'figma' ? <Icon name="Figma" size="2xs" /> : kind === 'doc' ? <Icon name="DocumentText" size="2xs" /> : <Icon name="Link" size="2xs" />}
      {KIND_LABEL[kind]}
    </span>
  );
}

function SourceLinkRow({
  link,
  index,
  count,
  editable,
  busy,
  onEdit,
  onRemove,
  onMove,
  onMark,
}: {
  link: SourceLink;
  index: number;
  count: number;
  editable: boolean;
  busy: boolean;
  onEdit?: () => void;
  onRemove?: () => void;
  onMove?: (to: number) => void;
  onMark?: () => void;
}) {
  const main = index === 0;
  const marked = link.designSystem === true && link.kind === 'figma';
  return (
    <li
      data-testid="source-link-row"
      data-main={main ? 'true' : undefined}
      className="flex items-start gap-3"
      style={{ padding: '12px 0', borderTop: index === 0 ? 0 : '1px solid var(--border)' }}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SourceLinkKindTag kind={link.kind} />
          <a
            href={link.url}
            target="_blank"
            rel="noreferrer"
            data-testid="source-link-name"
            className={focusRing}
            style={{ color: 'var(--fg)', fontSize: 15, lineHeight: '23px', fontWeight: 500, overflowWrap: 'anywhere' }}
          >
            {link.name}
          </a>
          {main ? (
            <span
              data-testid="source-link-main"
              className="ds-mono"
              style={{ ...badge, color: 'var(--accent-fg)', background: 'var(--accent)' }}
            >
              {MAIN_SOURCE}
            </span>
          ) : null}
          {marked ? (
            <span
              data-testid="source-link-design-system"
              className="ds-mono"
              style={{ ...badge, color: 'var(--fg)', border: '1px solid var(--border)' }}
            >
              {DESIGN_SYSTEM}
            </span>
          ) : null}
        </div>
        {link.note ? (
          <p data-testid="source-link-note" style={{ ...muted13, color: 'var(--fg)', overflowWrap: 'anywhere' }}>
            {link.note}
          </p>
        ) : null}
        <p className="ds-mono" style={{ ...muted13, fontSize: 11, lineHeight: '17px', overflowWrap: 'anywhere' }}>
          {sourceLinkHost(link.url)}
        </p>
      </div>
      {editable ? (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1" data-testid="source-link-controls">
          {link.kind === 'figma' ? (
            <button
              type="button"
              aria-label={marked ? `Unmark ${link.name} as the design system file` : `Mark ${link.name} as the design system file`}
              aria-pressed={marked}
              data-testid="source-link-mark"
              disabled={busy}
              onClick={onMark}
              className={focusRing}
              style={{ ...textButton, opacity: busy ? 0.4 : 1, cursor: busy ? 'not-allowed' : 'pointer' }}
            >
              {marked ? UNMARK_DESIGN_SYSTEM : MARK_DESIGN_SYSTEM}
            </button>
          ) : null}
          <button
            type="button"
            aria-label={`Move ${link.name} up`}
            data-testid="source-link-up"
            disabled={busy || index === 0}
            onClick={() => onMove?.(index - 1)}
            className={focusRing}
            style={{ ...iconButton, opacity: busy || index === 0 ? 0.4 : 1, cursor: busy || index === 0 ? 'not-allowed' : 'pointer' }}
          >
            <Icon name="ArrowUp2" size="sm" />
          </button>
          <button
            type="button"
            aria-label={`Move ${link.name} down`}
            data-testid="source-link-down"
            disabled={busy || index === count - 1}
            onClick={() => onMove?.(index + 1)}
            className={focusRing}
            style={{
              ...iconButton,
              opacity: busy || index === count - 1 ? 0.4 : 1,
              cursor: busy || index === count - 1 ? 'not-allowed' : 'pointer',
            }}
          >
            <Icon name="ArrowDown2" size="sm" />
          </button>
          <button
            type="button"
            aria-label={`Edit ${link.name}`}
            data-testid="source-link-edit"
            disabled={busy}
            onClick={onEdit}
            className={focusRing}
            style={iconButton}
          >
            <Icon name="Edit2" size="sm" />
          </button>
          <button
            type="button"
            aria-label={`Remove ${link.name}`}
            data-testid="source-link-remove"
            disabled={busy}
            onClick={onRemove}
            className={focusRing}
            style={{ ...iconButton, color: 'var(--danger)' }}
          >
            <Icon name="X" size="sm" />
          </button>
        </div>
      ) : null}
    </li>
  );
}

const EMPTY_DRAFT: SourceLinkInput = { url: '', kind: 'figma', name: '', note: '' };

function SourceLinkForm({
  initial,
  submitLabel,
  onCancel,
  onSubmit,
}: {
  initial: SourceLinkInput;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (input: SourceLinkInput) => Promise<void>;
}) {
  const [draft, setDraft] = useState<SourceLinkInput>(initial);
  const [errors, setErrors] = useState<SourceLinkFieldErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (patch: Partial<SourceLinkInput>) => {
    setDraft((current) => ({ ...current, ...patch }));
    if ('url' in patch && errors.url) setErrors((e) => ({ ...e, url: undefined }));
    if ('name' in patch && errors.name) setErrors((e) => ({ ...e, name: undefined }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const decision = sourceLinkDraftDecision(draft);
    if (!decision.ok) {
      setErrors(decision.errors);
      return;
    }
    setBusy(true);
    setSaveError(null);
    try {
      await onSubmit(decision.input);
    } catch (err) {
      setSaveError(userFacingErrorMessage(err, SOURCE_LINK_SAVE_ERROR));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3" data-testid="source-link-form" style={{ marginTop: 12 }}>
      <label className="flex flex-col gap-2">
        <span style={{ fontSize: 14 }}>URL</span>
        <input
          autoFocus
          data-testid="source-link-url"
          type="url"
          value={draft.url}
          placeholder="https://www.figma.com/design/…"
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          disabled={busy}
          aria-invalid={errors.url ? true : undefined}
          aria-describedby={errors.url ? 'source-link-url-error' : undefined}
          onChange={(event) => set({ url: event.target.value })}
          className={`ds-mono ${focusRing}`}
          style={inputStyle(Boolean(errors.url))}
        />
        {errors.url ? (
          <span id="source-link-url-error" role="alert" style={errorText}>
            {errors.url}
          </span>
        ) : null}
      </label>
      <fieldset className="flex flex-col gap-2" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend style={{ fontSize: 14, marginBottom: 8 }}>Kind</legend>
        <div role="radiogroup" aria-label="Kind" className="flex gap-2" data-testid="source-link-kind-picker">
          {KINDS.map((kind) => {
            const on = draft.kind === kind;
            return (
              <button
                key={kind}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={busy}
                data-testid={`source-link-kind-${kind}`}
                onClick={() => set({ kind })}
                className={focusRing}
                style={{
                  border: on ? '1px solid var(--fg)' : '1px solid var(--border)',
                  background: on ? 'var(--surface-2)' : 'transparent',
                  color: on ? 'var(--fg)' : 'var(--muted)',
                  borderRadius: 9,
                  padding: '8px 14px',
                  fontSize: 14,
                  lineHeight: '21px',
                  cursor: 'pointer',
                }}
              >
                {KIND_LABEL[kind]}
              </button>
            );
          })}
        </div>
      </fieldset>
      <label className="flex flex-col gap-2">
        <span style={{ fontSize: 14 }}>Name</span>
        <input
          data-testid="source-link-name-input"
          value={draft.name}
          maxLength={SOURCE_LINK_NAME_MAX}
          placeholder="Warehaus Studio"
          disabled={busy}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? 'source-link-name-error' : undefined}
          onChange={(event) => set({ name: event.target.value })}
          className={focusRing}
          style={inputStyle(Boolean(errors.name))}
        />
        {errors.name ? (
          <span id="source-link-name-error" role="alert" style={errorText}>
            {errors.name}
          </span>
        ) : null}
      </label>
      <label className="flex flex-col gap-2">
        <span style={{ fontSize: 14 }}>
          Note <span style={{ color: 'var(--muted)' }}>(optional)</span>
        </span>
        <input
          data-testid="source-link-note-input"
          value={draft.note ?? ''}
          maxLength={SOURCE_LINK_NOTE_MAX}
          placeholder={NOTE_PLACEHOLDER}
          disabled={busy}
          onChange={(event) => set({ note: event.target.value.replace(/[\r\n]+/g, ' ') })}
          className={focusRing}
          style={inputStyle(false)}
        />
      </label>
      {saveError ? (
        <p role="alert" data-testid="source-link-save-error" style={errorText}>
          {saveError}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <OutlineButton testId="source-link-cancel" disabled={busy} onClick={onCancel}>
          Cancel
        </OutlineButton>
        <PrimaryButton type="submit" loading={busy} testId="source-link-save">
          {busy ? 'Saving…' : submitLabel}
        </PrimaryButton>
      </div>
    </form>
  );
}

type Editing = { mode: 'add' } | { mode: 'edit'; id: string } | null;

/**
 * A project's source links. Everyone sees the ordered list, the first marked
 * as the main source. Staff also add, edit, remove (with confirm) and reorder.
 */
export function ProjectSourceLinksView({
  links,
  readOnly = false,
  handlers,
  narrow: narrowProp,
  panel = true,
}: {
  links: readonly SourceLink[];
  readOnly?: boolean;
  handlers?: SourceLinkHandlers;
  narrow?: boolean;
  /** Draw its own panel. The Context > Resources panel passes false. */
  panel?: boolean;
}) {
  const phone = useMaxWidth(767);
  const narrow = narrowProp ?? phone;
  const editable = !readOnly && handlers != null;
  const [editing, setEditing] = useState<Editing>(null);
  const [removing, setRemoving] = useState<SourceLink | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);
  const [markError, setMarkError] = useState<string | null>(null);
  const atLimit = links.length >= SOURCE_LINK_LIMIT;

  const move = async (id: string, to: number) => {
    if (!handlers || moving) return;
    const next = moveSourceLink(links, id, to);
    if (!next) return;
    setMoving(true);
    setMoveError(null);
    try {
      await handlers.onReorder(next.map((link) => link.id));
    } catch (err) {
      setMoveError(userFacingErrorMessage(err, SOURCE_LINK_MOVE_ERROR));
    } finally {
      setMoving(false);
    }
  };

  const mark = async (id: string | null) => {
    if (!handlers || marking) return;
    setMarking(true);
    setMarkError(null);
    try {
      await handlers.onSetDesignSystem(id);
    } catch (err) {
      setMarkError(userFacingErrorMessage(err, SOURCE_LINK_MARK_ERROR));
    } finally {
      setMarking(false);
    }
  };

  const confirmRemove = async () => {
    if (!handlers || !removing || removeBusy) return;
    setRemoveBusy(true);
    setRemoveError(null);
    try {
      await handlers.onRemove(removing.id);
      setRemoving(null);
    } catch (err) {
      setRemoveError(userFacingErrorMessage(err, SOURCE_LINK_REMOVE_ERROR));
    } finally {
      setRemoveBusy(false);
    }
  };

  const editingLink = editing?.mode === 'edit' ? links.find((link) => link.id === editing.id) ?? null : null;

  const body = (
    <>
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <p className="ds-mono" style={eyebrow}>
            {SOURCE_LINKS_LABEL}
          </p>
          <p style={{ ...muted13, marginTop: 6 }}>{SOURCE_LINKS_HELP}</p>
        </div>
        {editable && editing == null ? (
          <OutlineButton
            nowrap
            blueFocus
            testId="source-link-add"
            disabled={atLimit}
            describedBy={atLimit ? 'source-link-limit' : undefined}
            onClick={() => setEditing({ mode: 'add' })}
          >
            {ADD_SOURCE_LINK}
          </OutlineButton>
        ) : null}
      </div>
      {editable && atLimit ? (
        <p id="source-link-limit" data-testid="source-link-limit" style={{ ...muted13, marginTop: 8 }}>
          {SOURCE_LINK_LIMIT_REACHED}
        </p>
      ) : null}
      {editable && needsDesignSystemPick(links) ? (
        <div
          role="status"
          data-testid="source-links-pick-design-system"
          className="flex items-start gap-3"
          style={{
            marginTop: 16,
            padding: '16px 24px',
            borderRadius: 12,
            border: '1px solid var(--border)',
            background: 'var(--surface-2)',
          }}
        >
          <span style={{ color: 'var(--muted)', marginTop: 2 }}>
            <Icon name="InfoCircle" size="sm" />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', fontWeight: 600, color: 'var(--fg)' }}>{PICK_DESIGN_SYSTEM_TITLE}</p>
            <p style={muted13}>{PICK_DESIGN_SYSTEM_BODY}</p>
          </div>
        </div>
      ) : null}
      {editing?.mode === 'add' && handlers ? (
        <SourceLinkForm
          initial={EMPTY_DRAFT}
          submitLabel="Add link"
          onCancel={() => setEditing(null)}
          onSubmit={async (input) => {
            await handlers.onAdd(input);
            setEditing(null);
          }}
        />
      ) : null}
      {links.length === 0 ? (
        <div data-testid="source-links-empty" style={{ marginTop: 12 }}>
          <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', color: 'var(--muted)' }}>{SOURCE_LINKS_EMPTY}</p>
          {editable ? <p style={{ ...muted13, marginTop: 4 }}>{SOURCE_LINKS_EMPTY_STAFF}</p> : null}
        </div>
      ) : (
        <ol data-testid="source-links-list" className="flex flex-col" style={{ listStyle: 'none', margin: '8px 0 0', padding: 0 }}>
          {links.map((link, index) =>
            editingLink && editingLink.id === link.id && handlers ? (
              <li key={link.id} style={{ borderTop: index === 0 ? 0 : '1px solid var(--border)' }}>
                <SourceLinkForm
                  initial={{ url: link.url, kind: link.kind, name: link.name, note: link.note ?? '' }}
                  submitLabel="Save link"
                  onCancel={() => setEditing(null)}
                  onSubmit={async (input) => {
                    await handlers.onUpdate(link.id, input);
                    setEditing(null);
                  }}
                />
              </li>
            ) : (
              <SourceLinkRow
                key={link.id}
                link={link}
                index={index}
                count={links.length}
                editable={editable}
                busy={moving || marking || editing != null}
                onEdit={() => setEditing({ mode: 'edit', id: link.id })}
                onRemove={() => {
                  setRemoveError(null);
                  setRemoving(link);
                }}
                onMove={(to) => void move(link.id, to)}
                onMark={() => void mark(link.designSystem ? null : link.id)}
              />
            ),
          )}
        </ol>
      )}
      {moveError ? (
        <p role="alert" style={{ ...errorText, marginTop: 8 }}>
          {moveError}
        </p>
      ) : null}
      {markError ? (
        <p role="alert" data-testid="source-link-mark-error" style={{ ...errorText, marginTop: 8 }}>
          {markError}
        </p>
      ) : null}
      {removing ? (
        <PortalModal
          testId="remove-source-link-dialog"
          label={REMOVE_TITLE}
          header="compact"
          showIcon
          headerIcon={<Icon name="Warning2" size="lg" />}
          width={520}
          narrow={narrow}
          sheet={narrow ? 'bottom' : 'center'}
          sheetClearance={narrow ? '67px' : undefined}
          focusCancel
          blueFocus
          showFooter={false}
          locked={removeBusy}
          onClose={() => {
            if (!removeBusy) setRemoving(null);
          }}
        >
          <div className="flex flex-col gap-4" style={{ padding: '0 24px 24px' }}>
            <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', color: 'var(--fg)', overflowWrap: 'anywhere' }}>{removing.name}</p>
            <p
              role={removeError ? 'alert' : undefined}
              style={{ margin: 0, fontSize: 14, lineHeight: '21px', color: removeError ? 'var(--danger)' : 'var(--muted)' }}
            >
              {removeError ?? REMOVE_BODY}
            </p>
            <div className="flex justify-start gap-2">
              <OutlineButton testId="remove-source-link-cancel" disabled={removeBusy} onClick={() => setRemoving(null)}>
                Cancel
              </OutlineButton>
              <button
                type="button"
                data-testid="remove-source-link-confirm"
                disabled={removeBusy}
                onClick={() => void confirmRemove()}
                style={{
                  background: 'transparent',
                  color: 'var(--danger)',
                  border: '1px solid var(--danger)',
                  borderRadius: 9,
                  fontSize: 14,
                  fontWeight: 500,
                  lineHeight: '21px',
                  padding: '12px 16px',
                  cursor: removeBusy ? 'progress' : 'pointer',
                  opacity: removeBusy ? 0.7 : 1,
                }}
              >
                {removeBusy ? 'Removing…' : 'Remove link'}
              </button>
            </div>
          </div>
        </PortalModal>
      ) : null}
    </>
  );

  if (!panel) return <div data-testid="project-source-links" data-readonly={editable ? undefined : 'true'}>{body}</div>;
  return (
    <section
      data-testid="project-source-links"
      data-readonly={editable ? undefined : 'true'}
      style={{
        background: 'var(--surface)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--panel-radius, 12px)',
        padding: 24,
      }}
    >
      {body}
    </section>
  );
}

/** Live list. Staff edit through api.projectSourceLinks; fixture previews edit locally and write nothing. */
export function ProjectSourceLinks({
  projectId,
  links,
  readOnly,
  fixtures,
  hostSlug,
}: {
  projectId: string;
  links: readonly SourceLink[];
  readOnly: boolean;
  fixtures: boolean;
  hostSlug?: string;
}) {
  const add = useMutation(api.projectSourceLinks.add);
  const update = useMutation(api.projectSourceLinks.update);
  const remove = useMutation(api.projectSourceLinks.remove);
  const reorder = useMutation(api.projectSourceLinks.reorder);
  const setDesignSystem = useMutation(api.projectSourceLinks.setDesignSystem);
  const [local, setLocal] = useState<SourceLink[]>(() => [...links]);
  if (readOnly) return <ProjectSourceLinksView links={links} readOnly />;
  if (fixtures) {
    return (
      <ProjectSourceLinksView
        links={local}
        handlers={{
          onAdd: async (input) => {
            const result = normalizeSourceLink(input);
            if (!result.ok) throw new Error(result.error);
            if (local.length >= SOURCE_LINK_LIMIT) throw new Error(SOURCE_LINK_LIMIT_REACHED);
            setLocal((current) => [...current, { id: `fixture-${Date.now()}`, ...result.link }]);
          },
          onUpdate: async (id, input) => {
            const result = normalizeSourceLink(input);
            if (!result.ok) throw new Error(result.error);
            setLocal((current) => current.map((link) => (link.id === id ? keepDesignSystemMark(link, { id, ...result.link }) : link)));
          },
          onRemove: async (id) => setLocal((current) => current.filter((link) => link.id !== id)),
          onReorder: async (ids) =>
            setLocal((current) => ids.map((id) => current.find((link) => link.id === id)).filter((link): link is SourceLink => link != null)),
          onSetDesignSystem: async (id) => {
            const result = markDesignSystemLink(local, id);
            if (!result.ok) throw new Error(result.error);
            setLocal(result.links);
          },
        }}
      />
    );
  }
  const project = projectId as Id<'projects'>;
  return (
    <ProjectSourceLinksView
      links={links}
      handlers={{
        onAdd: async (input) => {
          await add({ hostSlug, projectId: project, ...input });
        },
        onUpdate: async (id, input) => {
          await update({ hostSlug, projectId: project, id, ...input });
        },
        onRemove: async (id) => {
          await remove({ hostSlug, projectId: project, id });
        },
        onReorder: async (ids) => {
          await reorder({ hostSlug, projectId: project, ids });
        },
        onSetDesignSystem: async (id) => {
          await setDesignSystem({ hostSlug, projectId: project, id });
        },
      }}
    />
  );
}
