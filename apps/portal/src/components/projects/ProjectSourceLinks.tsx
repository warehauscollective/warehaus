'use client';

import { useState, type ReactNode } from 'react';
import { useMutation } from 'convex/react';
import { api } from '@convex/_generated/api';
import type { Id } from '@convex/_generated/dataModel';
import {
  BUILT_SLOTS,
  SLOT_LABEL,
  SOURCE_LINK_LIMIT,
  SOURCE_LINK_LIMIT_REACHED,
  SOURCE_LINK_NAME_MAX,
  SOURCE_LINK_NOTE_MAX,
  SOURCE_LINK_URL_INVALID,
  addSourceLink,
  designSystemLink,
  normalizeSourceLink,
  otherSourceLinks,
  removeSourceLink,
  reorderSourceLinks,
  setLinkSlot,
  updateSourceLink,
  type FileSlot,
  type LinksResult,
  type SourceLink,
  type SourceLinkInput,
  type SourceLinkKind,
} from '@convex/_lib/sourceLinks';
import { userFacingErrorMessage } from '@convex/_lib/userFacingError';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/ActionMenu';
import { OutlineButton } from '@/components/ui/primitives';
import { useMaxWidth } from '@/lib/design/useMaxWidth';
import { CopyToast, FigmaFilesPanel, copyLink } from './FigmaFiles';
import {
  LinkFormDialog,
  LinkName,
  LinksPanel,
  RemoveLinkDialog,
  TextField,
  cardStyle,
  errorText,
  focusRing,
  meta12,
  muted13,
  type SourceLinkHandlers,
} from './sourceLinkParts';

export type { SourceLinkHandlers } from './sourceLinkParts';

export const OTHER_LINKS_LABEL = 'OTHER LINKS';
export const OTHER_LINKS_EMPTY = 'No other links yet.';
export const OTHER_LINKS_EMPTY_STAFF = 'Add the docs that runners and staff should read first.';
export const ADD_LINK = 'Add link';
export const SOURCE_LINK_CHANGE_ERROR = 'Couldn’t change the link. Nothing changed.';
export const KIND_LABEL: Record<SourceLinkKind, string> = { figma: 'Figma', doc: 'Doc', other: 'Other' };
const KINDS: readonly SourceLinkKind[] = ['figma', 'doc', 'other'];

export type SourceLinkAction = `use-${FileSlot}` | 'copy' | 'up' | 'down' | 'edit' | 'remove';

/** The "…" menu of one link. A Figma link here fills no slot yet, so staff can put it in one. */
export function sourceLinkMenuItems(
  link: SourceLink,
  index: number,
  count: number,
  hasDesignSystem: boolean,
): ActionMenuItem<SourceLinkAction>[] {
  const slots: FileSlot[] = link.kind === 'figma' ? [...(hasDesignSystem ? [] : ['designSystem' as const]), ...BUILT_SLOTS] : [];
  return [
    ...slots.map((slot) => ({ id: `use-${slot}` as const, label: `Use as ${SLOT_LABEL[slot]} file` })),
    { id: 'copy', label: 'Copy link' },
    { id: 'up', label: 'Move up', disabled: index === 0 },
    { id: 'down', label: 'Move down', disabled: index === count - 1 },
    { id: 'edit', label: 'Edit link' },
    { id: 'remove', label: 'Remove link', danger: true },
  ];
}

/** The ids of every link after two of them trade places. */
export function swappedIds(links: readonly SourceLink[], a: string, b: string): string[] {
  return links.map(({ id }) => (id === a ? b : id === b ? a : id));
}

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

function LinkDialog({
  link,
  narrow,
  handlers,
  onClose,
}: {
  link: SourceLink | null;
  narrow: boolean;
  handlers: SourceLinkHandlers;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<SourceLinkInput>({
    url: link?.url ?? '',
    kind: link?.kind ?? 'doc',
    name: link?.name ?? '',
    note: link?.note ?? '',
  });
  const [errors, setErrors] = useState<SourceLinkFieldErrors>({});
  const set = (patch: Partial<SourceLinkInput>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setErrors((current) => ({ ...current, ...('url' in patch ? { url: undefined } : {}), ...('name' in patch ? { name: undefined } : {}) }));
  };
  return (
    <LinkFormDialog
      testId="source-link-dialog"
      title={link ? 'Edit link' : ADD_LINK}
      submitLabel={link ? 'Save' : ADD_LINK}
      narrow={narrow}
      onClose={onClose}
      onSubmit={() => {
        const decision = sourceLinkDraftDecision(draft);
        if (!decision.ok) {
          setErrors(decision.errors);
          return false;
        }
        return link ? handlers.onUpdate(link.id, decision.input) : handlers.onAdd(decision.input);
      }}
    >
      {(busy) => (
        <>
          <TextField
            label="Link"
            testId="source-link-url"
            type="url"
            autoFocus
            value={draft.url}
            error={errors.url}
            placeholder="https://"
            disabled={busy}
            onChange={(url) => set({ url })}
          />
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
                    border: `1px solid var(${on ? '--fg' : '--border'})`,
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
          <TextField
            label="Name"
            testId="source-link-name-input"
            value={draft.name}
            error={errors.name}
            maxLength={SOURCE_LINK_NAME_MAX}
            disabled={busy}
            onChange={(name) => set({ name })}
          />
          <TextField
            label="Note (optional)"
            testId="source-link-note-input"
            value={draft.note ?? ''}
            maxLength={SOURCE_LINK_NOTE_MAX}
            placeholder="What it is the source for"
            disabled={busy}
            onChange={(note) => set({ note })}
          />
        </>
      )}
    </LinkFormDialog>
  );
}

/** One link that fills no slot: name, "Doc · notion.so" and the note. */
function LinkRow({ link, menu }: { link: SourceLink; menu?: ReactNode }) {
  return (
    <div className="flex items-center gap-3" style={{ ...cardStyle, padding: '12px 16px' }}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <LinkName url={link.url} name={link.name} />
        <p data-testid="source-link-kind" style={{ ...meta12, overflowWrap: 'anywhere' }}>
          {KIND_LABEL[link.kind]} · {sourceLinkHost(link.url)}
        </p>
        {link.note ? (
          <p data-testid="source-link-note" style={{ ...meta12, overflowWrap: 'anywhere' }}>
            {link.note}
          </p>
        ) : null}
      </div>
      {menu ? (
        <span className="inline-flex shrink-0" data-testid="source-link-controls">
          {menu}
        </span>
      ) : null}
    </div>
  );
}

/** Docs and other links, and Figma links staff have not put in a slot. Staff add, edit, move and remove them. */
export function OtherLinksPanel({
  links,
  handlers,
  narrow: narrowProp,
}: {
  /** Every source link of the project; the panel shows the ones in no slot. */
  links: readonly SourceLink[];
  /** Left out, the panel is read-only. */
  handlers?: SourceLinkHandlers;
  narrow?: boolean;
}) {
  const phone = useMaxWidth(767);
  const narrow = narrowProp ?? phone;
  const [editing, setEditing] = useState<{ link: SourceLink | null } | null>(null);
  const [removing, setRemoving] = useState<SourceLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<'success' | 'error' | null>(null);
  const rows = otherSourceLinks(links);
  const hasDesignSystem = designSystemLink(links) != null;
  const atLimit = links.length >= SOURCE_LINK_LIMIT;

  const run = async (change: Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await change;
    } catch (err) {
      setError(userFacingErrorMessage(err, SOURCE_LINK_CHANGE_ERROR));
    } finally {
      setBusy(false);
    }
  };
  const act = (link: SourceLink, index: number, action: SourceLinkAction) => {
    if (!handlers || busy) return;
    if (action === 'edit') setEditing({ link });
    else if (action === 'remove') setRemoving(link);
    else if (action === 'copy') void copyLink(link.url).then((ok) => setCopied(ok ? 'success' : 'error'));
    else if (action === 'up' || action === 'down') {
      const other = rows[index + (action === 'up' ? -1 : 1)];
      if (other) void run(handlers.onReorder(swappedIds(links, link.id, other.id)));
    } else void run(handlers.onSetSlot(link.id, action.slice('use-'.length) as FileSlot));
  };

  return (
    <LinksPanel
      testId="project-source-links"
      label={OTHER_LINKS_LABEL}
      count={rows.length ? (rows.length === 1 ? '1 link' : `${rows.length} links`) : null}
      readOnly={!handlers}
    >
      {rows.length === 0 ? (
        <div data-testid="source-links-empty">
          <p style={muted13}>{OTHER_LINKS_EMPTY}</p>
          {handlers ? <p style={muted13}>{OTHER_LINKS_EMPTY_STAFF}</p> : null}
        </div>
      ) : (
        <ol data-testid="source-links-list" className="m-0 flex list-none flex-col gap-4 p-0">
          {rows.map((link, index) => (
            <li key={link.id} data-testid="source-link-row">
              <LinkRow
                link={link}
                menu={
                  handlers ? (
                    <ActionMenu
                      title="Link"
                      label={link.name}
                      items={sourceLinkMenuItems(link, index, rows.length, hasDesignSystem)}
                      onAction={(action) => act(link, index, action)}
                      disabled={busy}
                      testId="source-link-menu"
                      itemTestId="source-link-item"
                      sheetTestId="source-link-sheet"
                    />
                  ) : undefined
                }
              />
            </li>
          ))}
        </ol>
      )}
      {handlers ? (
        <div className="flex flex-col items-start gap-2">
          <OutlineButton
            nowrap
            blueFocus
            testId="source-link-add"
            disabled={atLimit}
            describedBy={atLimit ? 'source-link-limit' : undefined}
            onClick={() => setEditing({ link: null })}
          >
            {ADD_LINK}
          </OutlineButton>
          {atLimit ? (
            <p id="source-link-limit" data-testid="source-link-limit" style={muted13}>
              {SOURCE_LINK_LIMIT_REACHED}
            </p>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p role="alert" data-testid="source-link-error" style={errorText}>
          {error}
        </p>
      ) : null}
      {handlers && editing ? (
        <LinkDialog link={editing.link} narrow={narrow} handlers={handlers} onClose={() => setEditing(null)} />
      ) : null}
      {handlers && removing ? (
        <RemoveLinkDialog
          title="Remove link?"
          body="Runners and staff stop seeing it as a source for this project."
          name={removing.name}
          confirmLabel="Remove link"
          narrow={narrow}
          onClose={() => setRemoving(null)}
          onConfirm={() => handlers.onRemove(removing.id)}
        />
      ) : null}
      {copied ? <CopyToast kind={copied} onDismiss={() => setCopied(null)} /> : null}
    </LinksPanel>
  );
}

/** Both sections, as Project details shows them. */
export function ProjectSourceLinksView(props: { links: readonly SourceLink[]; handlers?: SourceLinkHandlers; narrow?: boolean }) {
  return (
    <div className="flex flex-col gap-5">
      <FigmaFilesPanel {...props} />
      <OtherLinksPanel {...props} />
    </div>
  );
}

function linksOrThrow(result: LinksResult): SourceLink[] {
  if (!result.ok) throw new Error(result.error);
  return result.links;
}

function linkOrThrow(id: string, input: SourceLinkInput): SourceLink {
  const result = normalizeSourceLink(input);
  if (!result.ok) throw new Error(result.error);
  return { id, ...result.link };
}

/** Live links. Staff edit through api.projectSourceLinks; fixture previews edit locally and write nothing. */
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
  const setSlot = useMutation(api.projectSourceLinks.setSlot);
  const [local, setLocal] = useState<SourceLink[]>(() => [...links]);
  if (readOnly) return <ProjectSourceLinksView links={links} />;
  if (fixtures) {
    return (
      <ProjectSourceLinksView
        links={local}
        handlers={{
          onAdd: async (input, slot) => setLocal(linksOrThrow(addSourceLink(local, linkOrThrow(`fixture-${Date.now()}`, input), slot))),
          onUpdate: async (id, input) => setLocal(linksOrThrow(updateSourceLink(local, linkOrThrow(id, input)))),
          onRemove: async (id) => setLocal(linksOrThrow(removeSourceLink(local, id))),
          onReorder: async (ids) => setLocal(reorderSourceLinks(local, ids) ?? local),
          onSetSlot: async (id, slot) => setLocal(linksOrThrow(setLinkSlot(local, id, slot))),
        }}
      />
    );
  }
  const scope = { hostSlug, projectId: projectId as Id<'projects'> };
  return (
    <ProjectSourceLinksView
      links={links}
      handlers={{
        onAdd: async (input, slot) => {
          await add({ ...scope, ...input, ...(slot ? { slot } : {}) });
        },
        onUpdate: async (id, input) => {
          await update({ ...scope, id, ...input });
        },
        onRemove: async (id) => {
          await remove({ ...scope, id });
        },
        onReorder: async (ids) => {
          await reorder({ ...scope, ids });
        },
        onSetSlot: async (id, slot) => {
          await setSlot({ ...scope, id, slot });
        },
      }}
    />
  );
}
