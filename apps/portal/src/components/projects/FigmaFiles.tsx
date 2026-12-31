'use client';

import { useState, type ReactNode } from 'react';
import {
  BUILT_SLOTS,
  SLOT_LABEL,
  SLOT_NOT_FIGMA,
  SOURCE_LINK_LIMIT,
  SOURCE_LINK_LIMIT_REACHED,
  SOURCE_LINK_NAME_MAX,
  builtFileLinks,
  designSystemLink,
  isFigmaUrl,
  linkSlot,
  normalizeSourceLink,
  type BuiltSlot,
  type FileSlot,
  type SourceLink,
  type SourceLinkInput,
} from '@convex/_lib/sourceLinks';
import { Icon } from '@/components/ui/Icon';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/ActionMenu';
import { PortalToast } from '@/components/ui/PortalToast';
import { OutlineButton, PrimaryButton } from '@/components/ui/primitives';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import {
  LinkFormDialog,
  LinkName,
  LinksPanel,
  RemoveLinkDialog,
  TextField,
  cardStyle,
  eyebrow,
  focusRing,
  meta12,
  muted13,
  type SourceLinkHandlers,
} from './sourceLinkParts';

export const FIGMA_FILES_LABEL = 'FIGMA FILES';
export const FIGMA_FILES_NOTE = 'The design system is the base. Every other file is built from it.';
export const FIGMA_FILES_NONE = 'No Figma files yet.';
export const BUILT_FROM = 'Built from the design system';
export const ADD_DESIGN_SYSTEM = 'Add the design system file';
export const ADD_DESIGN_SYSTEM_BODY = 'Every project needs one. The other files are built from it.';
export const NO_FILE_YET = 'No file yet';
export const ADD_ANOTHER_FILE = 'Add another file';

/** What a file in each slot holds, shown under its name. */
export const SLOT_HOLDS: Record<FileSlot, string> = {
  designSystem: 'Published library',
  app: 'Screens and overlays',
  website: 'Pages',
  marketing: 'Campaign artwork',
};

export type FileAction = 'open' | 'copy' | 'change' | 'rename' | 'remove';

/** The "…" menu of a file. The Design system file can be changed, never removed. */
export function fileMenuItems(slot: FileSlot): ActionMenuItem<FileAction>[] {
  return [
    { id: 'open', label: 'Open in Figma' },
    { id: 'copy', label: 'Copy link' },
    { id: 'change', label: 'Change file' },
    { id: 'rename', label: 'Rename' },
    ...(slot === 'designSystem' ? [] : [{ id: 'remove' as const, label: 'Remove file', danger: true }]),
  ];
}

/** The cells under the design system: every file, and for staff one empty slot for each kind with none. */
export function builtCells(links: readonly SourceLink[], withEmpty: boolean): Array<{ slot: BuiltSlot; link: SourceLink | null }> {
  const files = builtFileLinks(links);
  return BUILT_SLOTS.flatMap((slot): Array<{ slot: BuiltSlot; link: SourceLink | null }> => {
    const own = files.filter((link) => link.slot === slot);
    if (own.length) return own.map((link) => ({ slot, link }));
    return withEmpty ? [{ slot, link: null }] : [];
  });
}

export type FileFieldErrors = { url?: string; name?: string };

/** Which field a typed file fails on, or the link to save. */
export function fileDraftDecision(draft: {
  url: string;
  name: string;
  note?: string;
}): { ok: true; input: SourceLinkInput } | { ok: false; errors: FileFieldErrors } {
  const errors: FileFieldErrors = {};
  if (!isFigmaUrl(draft.url)) errors.url = SLOT_NOT_FIGMA;
  const named = normalizeSourceLink({ url: 'https://www.figma.com', kind: 'figma', name: draft.name });
  if (!named.ok) errors.name = named.error;
  if (errors.url || errors.name) return { ok: false, errors };
  const result = normalizeSourceLink({ ...draft, kind: 'figma' });
  if (!result.ok) return { ok: false, errors: { url: result.error } };
  return { ok: true, input: { ...result.link, note: result.link.note ?? null } };
}

type Dialog =
  | { mode: 'add'; slot: FileSlot }
  | { mode: 'change' | 'rename'; slot: FileSlot; link: SourceLink };

const DIALOG_TITLE = { add: 'Add Figma file', change: 'Change Figma file', rename: 'Rename Figma file' } as const;

function FileDialog({
  dialog,
  narrow,
  handlers,
  onClose,
}: {
  dialog: Dialog;
  narrow: boolean;
  handlers: SourceLinkHandlers;
  onClose: () => void;
}) {
  const link = dialog.mode === 'add' ? null : dialog.link;
  const [slot, setSlot] = useState<FileSlot>(dialog.slot);
  const [url, setUrl] = useState(link?.url ?? '');
  const [name, setName] = useState(link?.name ?? '');
  const [errors, setErrors] = useState<FileFieldErrors>({});
  const system = dialog.slot === 'designSystem';
  const adding = dialog.mode === 'add';
  const submit = () => {
    const decision = fileDraftDecision({ url, name, note: link?.note });
    if (!decision.ok) {
      setErrors(decision.errors);
      return false as const;
    }
    return link ? handlers.onUpdate(link.id, decision.input) : handlers.onAdd(decision.input, slot);
  };
  return (
    <LinkFormDialog
      testId="figma-file-dialog"
      title={adding && system ? 'Add design system file' : DIALOG_TITLE[dialog.mode]}
      subtitle={!adding ? undefined : system ? 'Every other file is built from it.' : 'It is built from the project’s design system.'}
      submitLabel={adding ? 'Add file' : 'Save'}
      narrow={narrow}
      onClose={onClose}
      onSubmit={submit}
    >
      {(busy) => (
        <>
          {adding && !system ? (
            <label className="relative flex flex-col" style={{ border: '1px solid var(--border-2)', borderRadius: 10 }}>
              <span className="ds-mono pointer-events-none absolute" style={{ ...eyebrow, fontSize: 10, lineHeight: '15px', top: 8, left: 12 }}>
                USE IT FOR
              </span>
              <select
                data-testid="figma-file-slot"
                value={slot}
                disabled={busy}
                onChange={(event) => setSlot(event.target.value as BuiltSlot)}
                className={focusRing}
                style={{
                  appearance: 'none',
                  width: '100%',
                  border: 0,
                  borderRadius: 10,
                  background: 'transparent',
                  color: 'var(--fg)',
                  fontSize: 14,
                  lineHeight: '21px',
                  padding: '25px 40px 8px 12px',
                }}
              >
                {BUILT_SLOTS.map((value) => (
                  <option key={value} value={value}>
                    {SLOT_LABEL[value]}
                  </option>
                ))}
              </select>
              <span className="pointer-events-none absolute" style={{ right: 12, bottom: 10, color: 'var(--muted)' }}>
                <Icon name="ArrowDown2" size="sm" />
              </span>
            </label>
          ) : null}
          {dialog.mode === 'rename' ? null : (
            <TextField
              label="Figma link"
              testId="figma-file-url"
              type="url"
              autoFocus
              value={url}
              error={errors.url}
              placeholder="https://www.figma.com/design/…"
              disabled={busy}
              onChange={(value) => {
                setUrl(value);
                setErrors((current) => ({ ...current, url: undefined }));
              }}
            />
          )}
          <TextField
            label="Name"
            testId="figma-file-name"
            autoFocus={dialog.mode === 'rename'}
            value={name}
            error={errors.name}
            maxLength={SOURCE_LINK_NAME_MAX}
            disabled={busy}
            onChange={(value) => {
              setName(value);
              setErrors((current) => ({ ...current, name: undefined }));
            }}
          />
        </>
      )}
    </LinkFormDialog>
  );
}

function SlotCard({
  slot,
  link,
  menu,
  onAdd,
  addDisabled = false,
}: {
  slot: FileSlot;
  link: SourceLink | null;
  menu?: ReactNode;
  onAdd?: () => void;
  addDisabled?: boolean;
}) {
  const system = slot === 'designSystem';
  const Add = system ? PrimaryButton : OutlineButton;
  return (
    <div
      data-testid="figma-file-slot-card"
      data-slot={slot}
      data-empty={link ? undefined : 'true'}
      className="flex min-w-0 flex-1 flex-col"
      style={{ ...cardStyle, ...(link ? {} : { borderStyle: 'dashed', ...(system ? { borderColor: 'var(--warning)' } : {}) }) }}
    >
      <div className="flex items-center justify-between gap-3" style={{ minHeight: 28 }}>
        <span className="flex flex-wrap items-center gap-2">
          <h3 className="ds-mono uppercase" style={eyebrow}>
            {SLOT_LABEL[slot]}
          </h3>
          {system ? (
            <span
              className="ds-mono"
              style={{ fontSize: 11, lineHeight: '17px', color: 'var(--fg)', border: '1px solid var(--border-2)', borderRadius: 999, padding: '3px 10px' }}
            >
              REQUIRED
            </span>
          ) : null}
        </span>
        {menu}
      </div>
      <div className="flex min-w-0 flex-col gap-0.5" style={{ marginTop: 12 }}>
        {link ? (
          <LinkName url={link.url} name={link.name} />
        ) : (
          <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', fontWeight: 500, color: system ? 'var(--fg)' : 'var(--muted)' }}>
            {system ? ADD_DESIGN_SYSTEM : NO_FILE_YET}
          </p>
        )}
        <p style={meta12}>
          {link ? `Figma · ${SLOT_HOLDS[slot]}` : system ? ADD_DESIGN_SYSTEM_BODY : 'Add one when the project has it.'}
        </p>
        {link?.note ? (
          <p data-testid="source-link-note" style={{ ...meta12, overflowWrap: 'anywhere' }}>
            {link.note}
          </p>
        ) : null}
      </div>
      {!link && onAdd ? (
        <div style={{ marginTop: 12 }}>
          <Add testId={`figma-file-add-${slot}`} disabled={addDisabled} onClick={onAdd}>
            Add file
          </Add>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The project's Figma files (ADR-0018): the required Design System file, then
 * the App, Website and Marketing files built from it. Staff edit them on
 * Project details; everywhere else only the filled slots show, read-only.
 */
export function FigmaFilesPanel({
  links,
  handlers,
  narrow: narrowProp,
  footer,
}: {
  links: readonly SourceLink[];
  /** Left out, the panel is read-only. */
  handlers?: SourceLinkHandlers;
  narrow?: boolean;
  /** Shown under the files when read-only. */
  footer?: ReactNode;
}) {
  const phone = useMaxWidth(767);
  const narrow = narrowProp ?? phone;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [removing, setRemoving] = useState<SourceLink | null>(null);
  const [copied, setCopied] = useState<'success' | 'error' | null>(null);
  const system = designSystemLink(links);
  const cells = builtCells(links, handlers != null);
  const count = links.filter((link) => linkSlot(link) !== null).length;
  const atLimit = links.length >= SOURCE_LINK_LIMIT;

  const act = (slot: FileSlot, link: SourceLink, action: FileAction) => {
    if (action === 'open') window.open(link.url, '_blank', 'noopener,noreferrer');
    else if (action === 'copy') {
      void copyLink(link.url).then((ok) => setCopied(ok ? 'success' : 'error'));
    } else if (action === 'remove') setRemoving(link);
    else setDialog({ mode: action, slot, link });
  };
  const card = (slot: FileSlot, link: SourceLink | null) => (
    <SlotCard
      slot={slot}
      link={link}
      addDisabled={atLimit}
      onAdd={handlers ? () => setDialog({ mode: 'add', slot }) : undefined}
      menu={
        handlers && link ? (
          <ActionMenu
            title={`${SLOT_LABEL[slot]} file`}
            label={link.name}
            items={fileMenuItems(slot)}
            onAction={(action) => act(slot, link, action)}
            testId="figma-file-menu"
            itemTestId="figma-file-item"
            sheetTestId="figma-file-sheet"
          />
        ) : undefined
      }
    />
  );

  return (
    <LinksPanel
      testId="project-figma-files"
      label={FIGMA_FILES_LABEL}
      count={count === 1 ? '1 file' : `${count} files`}
      readOnly={!handlers}
    >
      <p style={muted13}>{handlers || count ? FIGMA_FILES_NOTE : FIGMA_FILES_NONE}</p>
      {handlers || system ? card('designSystem', system) : null}
      {cells.length ? (
        <>
          <p style={muted13}>{BUILT_FROM}</p>
          <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 md:grid-cols-3" data-testid="figma-built-files">
            {cells.map(({ slot, link }) => (
              <li key={link?.id ?? slot} className="flex min-w-0">
                {card(slot, link)}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {handlers ? (
        <div className="flex flex-col items-start gap-2">
          <OutlineButton
            nowrap
            blueFocus
            testId="figma-file-add"
            disabled={atLimit}
            describedBy={atLimit ? 'figma-file-limit' : undefined}
            onClick={() => setDialog({ mode: 'add', slot: 'app' })}
          >
            {ADD_ANOTHER_FILE}
          </OutlineButton>
          {atLimit ? (
            <p id="figma-file-limit" style={muted13}>
              {SOURCE_LINK_LIMIT_REACHED}
            </p>
          ) : null}
        </div>
      ) : (
        footer
      )}
      {handlers && dialog ? (
        <FileDialog dialog={dialog} narrow={narrow} handlers={handlers} onClose={() => setDialog(null)} />
      ) : null}
      {handlers && removing ? (
        <RemoveLinkDialog
          title="Remove Figma file?"
          body="Design tasks and staff stop seeing it on this project. The file in Figma is not deleted."
          name={removing.name}
          confirmLabel="Remove file"
          narrow={narrow}
          onClose={() => setRemoving(null)}
          onConfirm={() => handlers.onRemove(removing.id)}
        />
      ) : null}
      {copied ? <CopyToast kind={copied} onDismiss={() => setCopied(null)} /> : null}
    </LinksPanel>
  );
}

/** True once the link is on the clipboard. */
export async function copyLink(url: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}

export function CopyToast({ kind, onDismiss }: { kind: 'success' | 'error'; onDismiss: () => void }) {
  return (
    <PortalToast
      kind={kind}
      message={kind === 'success' ? 'Link copied' : 'Couldn’t copy the link'}
      onDismiss={onDismiss}
      testId="source-link-toast"
    />
  );
}
